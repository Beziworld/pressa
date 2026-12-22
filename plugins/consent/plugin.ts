import { createHash } from 'node:crypto';
import { frameSource } from '@/core/embed';
import { labels, t } from '@/core/i18n';
import { option } from '@/core/options';
import { findPost, formatDate, permalink } from '@/core/posts';
import type { Plugin } from '@/core/plugins';
import { escapeHtml } from '@/core/util';

/** Purposes a visitor decides about. What the site needs to work asks nobody. */
const PURPOSES = labels({ statistics: 'Statystyki', marketing: 'Marketing', media: 'Filmy i mapy z innych witryn' });
const ABOUT = labels({
  statistics: 'Pokazują nam, które strony są przydatne.', marketing: 'Służą reklamom i mierzeniu ich skutków.', media: 'Ich dostawcy dowiadują się, że je oglądasz.',
});
type Purpose = keyof typeof PURPOSES;
interface Choice { version: string; choices: Record<string, boolean> }
const TITLE = 'Ty decydujesz o prywatności';
const TEXT = 'Ta strona chce użyć dodatków, które przekazują dane innym firmom. Bez Twojej zgody ich nie włączymy, a strona i tak będzie działać.';
const isPurpose = (value: string): value is Purpose => Object.hasOwn(PURPOSES, value);

export default {
  slug: 'consent', name: 'Zgody odwiedzających', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Skrypty z wtyczki „Własny kod” oraz filmy i mapy czekają na zgodę. Baner pokazuje się tylko tam, gdzie jest o co pytać.',
  needs: { schedule: true },
  settings: [{ title: 'Baner', help: 'Przy każdym kodzie we wtyczce „Własny kod” wybierz, czemu służy. „Odrzuć” zawsze wygląda tak samo jak „Zgadzam się”.', fields: [
    { name: 'title', label: 'Nagłówek', type: 'text', get default() { return t(TITLE); } }, { name: 'text', label: 'Treść', type: 'textarea', get default() { return t(TEXT); } },
    { name: 'policy', label: 'Polityka prywatności', type: 'post', postType: 'page' },
    { name: 'media', label: 'Filmy i mapy też czekają na zgodę', type: 'toggle', default: true, help: 'W ich miejscu pojawi się przycisk, a połączenie z obcą witryną powstanie dopiero po kliknięciu.' },
    { name: 'keep_days', label: 'Przechowuj zapis zgód (dni)', type: 'number', default: 1095, min: 30, max: 3650 },
  ] }],
  register(api) {
    // The texts as they were written, because in every language of the site the version has to be the same.
    const stored = (): { title?: string; text?: string } => option('plugin_consent', {});
    /** A new text or a new purpose asks everybody again. */
    const version = (): string => createHash('sha256').update(JSON.stringify([stored().title ?? TITLE, stored().text ?? TEXT, Object.keys(PURPOSES)])).digest('hex').slice(0, 8);
    api.addStrings(() => [api.settings().title, api.settings().text]);

    // Code in a template is only text for the browser: nothing of it loads or runs.
    api.addFilter('consent:gate', (html: string, purpose: string) => (html.trim() && isPurpose(purpose) ? `<template data-consent="${purpose}">${html}</template>` : html));
    api.addFilter('content', (html) => (api.settings().media === false ? html : html.replace(/<iframe\b[^>]*\ssrc="([^"]+)"[^>]*>\s*<\/iframe>/g, (whole, source: string) => {
      const address = frameSource(source.replace(/&amp;/g, '&'));
      if (!address) return whole;
      const host = new URL(address).hostname.replace(/^www\./, '').replace('youtube-nocookie.com', 'youtube.com');
      return `<div class="consent-media" data-plugin="consent"><template data-consent="media">${whole}</template><p>${escapeHtml(t('Tu jest treść z {host}. Po jej włączeniu ta firma dowie się o Twojej wizycie.', { host }))}</p><p><button type="button" data-consent-once>${escapeHtml(t('Pokaż'))}</button> <a href="${escapeHtml(source.replace(/&amp;/g, '&'))}" rel="noopener" target="_blank">${escapeHtml(t('Otwórz w {host}', { host }))}</a></p></div>`;
    })), 100);
    api.addFilter('footer', async (html) => {
      const { title, text, policy } = api.settings();
      const page = await findPost(policy);
      const link = page?.status === 'publish' ? ` <a href="${escapeHtml(await permalink(page))}">${escapeHtml(page.title)}</a>` : '';
      const rows = (Object.keys(PURPOSES) as Purpose[]).map((name) => `<label data-purpose="${name}"><input type="checkbox" name="${name}"> <span><b>${escapeHtml(PURPOSES[name])}</b> ${escapeHtml(ABOUT[name])}</span></label>`).join('');
      return `${html}<section class="consent" data-plugin="consent" data-version="${version()}" aria-labelledby="consent-title" hidden><h2 id="consent-title" tabindex="-1">${escapeHtml(t(title || TITLE))}</h2><p>${escapeHtml(t(text || TEXT))}${link}</p><details><summary>${escapeHtml(t('Wybierz, na co się zgadzasz'))}</summary>${rows}<button type="button" data-consent-save>${escapeHtml(t('Zapisz mój wybór'))}</button><p class="consent-id" hidden>${escapeHtml(t('Numer Twojej decyzji:'))} <code></code></p></details><div class="consent-answers"><button type="button" data-consent-all>${escapeHtml(t('Zgadzam się'))}</button><button type="button" data-consent-none>${escapeHtml(t('Odrzuć'))}</button></div></section><button type="button" class="consent-open" data-consent-open hidden>${escapeHtml(t('Ustawienia prywatności'))}</button>`;
    }, 80);

    api.addRoute('save', async ({ request }) => {
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      const done = new Response(null, { status: 204 });
      const data = await request.text().then((text) => JSON.parse(text.slice(0, 1000))).catch(() => null);
      if (!data || !/^[0-9a-f-]{36}$/.test(String(data.id)) || data.version !== version()) return done;
      // Enough for a busy site, and too little for anybody to fill the database.
      if ((await api.records.count('choice', { since: new Date(Date.now() - 6e4).toISOString() })) >= 600) return done;
      await api.records.add('choice', { version: data.version, choices: Object.fromEntries(Object.keys(PURPOSES).filter((name) => typeof data.choices?.[name] === 'boolean').map((name) => [name, data.choices[name]])) } satisfies Choice, data.id);
      return done;
    });
    api.schedule('prune', 'Usuwanie starych zapisów zgód', () => api.records.prune('choice', new Date(Date.now() - (api.settings().keep_days ?? 1095) * 864e5).toISOString())).dailyAt('04:05');
    api.addScreen({
      slug: 'log', label: 'Zgody', icon: 'shield', group: 'reach',
      render: async ({ params }) => {
        const search = (params.get('id') ?? '').trim();
        const rows = await api.records.list<Choice>('choice', { perPage: 100, ...(search ? { ref: search } : {}) });
        const say = (choices: Record<string, boolean>): string => Object.entries(choices).filter(([name]) => isPurpose(name)).map(([name, yes]) => `${PURPOSES[name as Purpose]}: ${yes ? t('tak') : t('nie')}`).join(', ');
        const form = `<div class="filters"><p class="muted">${t('Zapis nie zawiera adresu IP ani nazwiska. Numer decyzji ma u siebie odwiedzający i może go podać, gdy pyta o swoją zgodę.')}</p><form class="inline"><input type="search" name="id" value="${escapeHtml(search)}" aria-label="${t('Numer decyzji')}" placeholder="${t('Numer decyzji')}"><button>${t('Szukaj')}</button></form></div>`;
        return `${form}${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kiedy')}</th><th>${t('Decyzja')}</th><th>${t('Wersja treści')}</th><th>${t('Numer decyzji')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td class="num">${formatDate(row.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td><td>${escapeHtml(say(row.data.choices))}</td><td><code>${escapeHtml(row.data.version)}</code></td><td><code>${escapeHtml(row.ref)}</code></td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma jeszcze żadnych decyzji.')}</div>`}`;
      },
    });
  },
} satisfies Plugin;
