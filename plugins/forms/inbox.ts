import { all, json } from '@/core/db';
import { labels, t } from '@/core/i18n';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { reasonText } from '@/core/spam';
import { escapeHtml } from '@/core/util';
import type { Answer, Entry, Form } from './plugin';
import { PERIODS, stepsHtml } from './steps';

export type State = 'new' | 'open' | 'done';
export const STATES: Record<State, string> = labels({ new: 'Nowe', open: 'W toku', done: 'Załatwione' });
const LOOKS: Record<State, string> = { new: 'pending', open: 'future', done: 'ok' };
const PAGE = 25;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const fold = (text: string): string =>
  text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
interface Row {
  id: number;
  created_at: string;
  data: Entry;
}
const stateOf = (entry: Entry): State => entry.state ?? 'new';
const status = (state: State): string => `<span class="status ${LOOKS[state]}">${escapeHtml(STATES[state])}</span>`;

const answerHtml = (id: number, item: Answer): string => {
  const place = item.file && `/pressa/forms/file?entry=${id}&amp;name=${escapeHtml(item.file)}`;
  const text = item.signature
    ? `${escapeHtml(item.value)}<br><img class="signature" src="${place}&amp;view=1" alt="${escapeHtml(t('Podpis: {name}', { name: item.value }))}" width="300" height="100">`
    : item.file
      ? `<a href="${place}">${escapeHtml(item.value)}</a>`
      : EMAIL.test(item.value)
        ? `<a href="mailto:${escapeHtml(item.value)}">${escapeHtml(item.value)}</a>`
        : escapeHtml(item.value || t('bez odpowiedzi')).replace(/\n/g, '<br>');
  return `<div><dt>${escapeHtml(item.label)}</dt><dd>${text}${item.consent ? `<br><small>${escapeHtml(item.consent)} (${t('wersja {version}', { version: item.version ?? '' })})</small>` : ''}</dd></div>`;
};
/** One entry in full, with the state and the note of the team. */
function entryHtml({ id, created_at, data }: Row, held: boolean): string {
  const work = held
    ? ''
    : `<form method="post" class="panel"><input type="hidden" name="id" value="${id}"><div class="fields"><label>${t('Stan')}<select name="state">${Object.entries(
        STATES,
      )
        .map(([value, name]) => `<option value="${value}"${value === stateOf(data) ? ' selected' : ''}>${escapeHtml(name)}</option>`)
        .join(
          '',
        )}</select></label><label class="wide">${t('Notatka dla zespołu')}<textarea name="note" rows="4" maxlength="5000">${escapeHtml(data.note ?? '')}</textarea></label></div><div class="form-foot"><button class="primary" name="_action" value="note">${t('Zapisz')}</button></div></form>`;
  return `<section class="panel"><div class="panel-head"><h2>${escapeHtml(data.form)}</h2>${data.made ? `<a href="/admin/open/${data.made}">${t('Utworzona treść')}</a>` : ''}${data.page ? `<a href="${escapeHtml(data.page)}" target="_blank">${escapeHtml(data.page)}</a>` : ''}<small>${formatDate(created_at, { dateStyle: 'medium', timeStyle: 'short' })}</small></div>${data.problem ? `<p class="notice warning">${escapeHtml(t('Treść nie powstała: {problem}', { problem: data.problem }))}</p>` : ''}${held ? `<p class="notice warning">${escapeHtml(data.held?.length ? t('Powód: {reasons}.', { reasons: reasonText(data.held) }) : t('Oznaczone ręcznie jako spam.'))}</p>` : ''}<dl class="answers">${data.values.map((item) => answerHtml(id, item)).join('')}</dl><form method="post" class="form-foot"><input type="hidden" name="id" value="${id}">${held ? `<button name="_action" value="release">${t('To nie spam')}</button>` : `<button class="plain" name="_action" value="spam">${t('To spam')}</button>`}<button class="plain danger" name="_action" value="remove" data-confirm-text="${t('Usunąć zgłoszenie na stałe?')}">${t('Usuń')}</button></form></section>${work}`;
}

/** The screen of entries: a list with search, one entry, what was held, and how far people get. */
export function inbox(api: PluginApi, forms: () => Form[], taken: (slug: string) => Promise<number>) {
  return async (params: URLSearchParams): Promise<string> => {
    const asked = params.get('list');
    const kind = asked === 'held' ? 'held' : 'entry';
    const waiting = await api.records.count('held');
    const tab = (name: string, label: string, count = 0): string =>
      `<a href="?${name && `list=${name}`}"${(asked === 'held' || asked === 'steps' ? asked : '') === name ? ' aria-current="page"' : ''}>${label}${count ? `<span class="count">${count}</span>` : ''}</a>`;
    const tabs = `<nav class="tabs" aria-label="${t('Zgłoszenia')}">${tab('', t('Zgłoszenia'))}${tab('held', t('Zatrzymane'), waiting)}${tab('steps', t('Wypełnianie'))}</nav>`;
    if (asked === 'steps') return tabs + (await stepsHtml(forms(), PERIODS.find((days) => days === Number(params.get('days'))) ?? 30));

    const id = Number(params.get('id'));
    if (id) {
      const [row] = await all<{ id: number; kind: string; data: string; created_at: string }>(
        "SELECT id, kind, data, created_at FROM {plugin_records} WHERE plugin = 'forms' AND kind IN ('entry', 'held') AND id = ?",
        id,
      );
      const held = row?.kind === 'held';
      const back = `<p><a href="?${held ? 'list=held' : ''}">${t('Wróć do listy')}</a></p>`;
      return row
        ? `${back}<div class="stack">${entryHtml({ id, created_at: row.created_at, data: json<Entry>(row.data, { form: '', values: [] }) }, held)}</div>`
        : `${back}<div class="panel empty">${t('Nie ma już tego zgłoszenia.')}</div>`;
    }

    const rows: Row[] = (
      await all<{ id: number; data: string; created_at: string }>(
        "SELECT id, data, created_at FROM {plugin_records} WHERE plugin = 'forms' AND kind = ? ORDER BY id DESC",
        kind,
      )
    ).map((row) => ({ ...row, id: Number(row.id), data: json<Entry>(row.data, { form: '', values: [] }) }));
    if (!rows.length)
      return `${tabs}<div class="panel empty">${kind === 'held' ? t('Nic nie zostało zatrzymane.') : t('Nikt nie wysłał jeszcze formularza.')}</div>`;
    const titles = [...new Set(rows.map((row) => row.data.form))].filter(Boolean).sort();
    const title = params.get('form') ?? '';
    const state = Object.hasOwn(STATES, params.get('state') ?? '') ? (params.get('state') as State) : '';
    const words = fold(params.get('q') ?? '')
      .split(/\s+/)
      .filter(Boolean);
    const found = rows.filter(({ data }) => {
      if ((title && data.form !== title) || (kind === 'entry' && state && stateOf(data) !== state)) return false;
      if (!words.length) return true;
      const text = fold([data.form, data.page ?? '', data.note ?? '', ...data.values.map((item) => item.value)].join('\n'));
      return words.every((word) => text.includes(word));
    });
    const pages = Math.max(1, Math.ceil(found.length / PAGE));
    const page = Math.min(pages, Math.max(1, Number(params.get('page')) || 1));
    const to = (number: number): string =>
      escapeHtml(`?${new URLSearchParams([...[...params].filter(([name]) => name !== 'page'), ['page', String(number)]])}`);
    const pick = (name: string, label: string, options: [string, string][], chosen: string): string =>
      `<select name="${name}" aria-label="${label}"><option value="">${label}</option>${options.map(([value, text]) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(text)}</option>`).join('')}</select>`;
    const filters = `<div class="filters"><form class="inline">${kind === 'held' ? '<input type="hidden" name="list" value="held">' : ''}<input type="search" name="q" value="${escapeHtml(params.get('q') ?? '')}" placeholder="${t('Szukaj w zgłoszeniach')}" aria-label="${t('Szukaj w zgłoszeniach')}">${
      titles.length > 1
        ? pick(
            'form',
            t('Każdy formularz'),
            titles.map((name) => [name, name]),
            title,
          )
        : ''
    }${kind === 'entry' ? pick('state', t('Każdy stan'), Object.entries(STATES), state) : ''}<button>${t('Filtruj')}</button></form></div>`;
    const list = found
      .slice((page - 1) * PAGE, page * PAGE)
      .map((row) => {
        const answers = row.data.values.filter((item) => item.value && !item.consent && !item.file);
        const who = answers.find((item) => EMAIL.test(item.value)) ?? answers[0];
        const rest = answers
          .filter((item) => item !== who)
          .map((item) => item.value)
          .join(' · ')
          .slice(0, 160);
        return `<tr><td><a href="?id=${row.id}"><strong>${escapeHtml(who?.value.slice(0, 120) || t('bez odpowiedzi'))}</strong></a>${rest ? `<br><small>${escapeHtml(rest)}</small>` : ''}${row.data.note ? `<br><small>${escapeHtml(t('Notatka: {text}', { text: row.data.note.slice(0, 160) }))}</small>` : ''}</td><td>${escapeHtml(row.data.form)}</td><td>${kind === 'held' ? escapeHtml(row.data.held?.length ? reasonText(row.data.held) : t('Oznaczone ręcznie jako spam.')) : status(stateOf(row.data))}</td><td>${formatDate(row.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`;
      })
      .join('');
    const table = list
      ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Od kogo')}</th><th>${t('Formularz')}</th><th>${kind === 'held' ? t('Powód') : t('Stan')}</th><th>${t('Data')}</th></tr></thead><tbody>${list}</tbody></table></div>`
      : `<div class="panel empty">${t('Nic nie pasuje do tego wyboru.')}</div>`;
    const limits =
      kind === 'held'
        ? ''
        : (
            await Promise.all(
              forms()
                .filter((form) => form.limit)
                .map(
                  async (form) =>
                    `<form method="post" class="form-foot"><input type="hidden" name="form" value="${escapeHtml(form.slug)}"><span>${escapeHtml(t('{title}: przyjęte {count} z {limit}', { title: form.title, count: await taken(form.slug), limit: form.limit! }))}</span><button class="plain" name="_action" value="reset" data-confirm-text="${t('Zacząć liczyć zgłoszenia od nowa?')}">${t('Licz od nowa')}</button></form>`,
                ),
            )
          ).join('');
    const extra =
      kind === 'held'
        ? `<p class="muted">${t('Nie wysłaliśmy o nich powiadomień. Znikną po {days} dniach.', { days: option('spam_days') })}</p>`
        : `<p class="muted">${t('Pobierz zgłoszenia jako arkusz (CSV):')} ${titles.map((name) => `<a data-sure href="/pressa/forms/export?form=${encodeURIComponent(name)}">${escapeHtml(name)}</a>`).join(', ')}</p>`;
    const pager =
      pages > 1
        ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a href="${to(page - 1)}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="${to(page + 1)}">${t('Następna')}</a>` : ''}</nav>`
        : '';
    return `${tabs}${filters}${limits && `<section class="panel"><h2>${t('Limity zgłoszeń')}</h2>${limits}</section>`}${table}${pager}${extra}`;
  };
}
