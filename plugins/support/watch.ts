import { judge } from '@/core/antispam';
import { all, count, get, insert, now, run } from '@/core/db';
import { isLanguage, mainLanguage, t, withLanguage } from '@/core/i18n';
import { handOver, sendMail } from '@/core/mail';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { findPost, permalink } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { plainPage } from '../newsletter/pages';
import { htmlOf } from './mail';
import { IMPACT, settingsOf, STATE, type Incident } from './model';

/** People who asked to be told about outages, and letters to them. */
interface Watcher {
  id: number;
  email: string;
  language: string;
  confirmed_at: string | null;
}
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const markOf = (id: number): string => `${id}.${sign(`hd-watch:${id}`)}`;
const byMark = async (mark: string): Promise<Watcher | null> => {
  const [id, own = ''] = mark.split('.');
  return signedEquals(`hd-watch:${id}`, own)
    ? ((await get<Watcher>('SELECT * FROM {x_support_watchers} WHERE id = ?', Number(id))) ?? null)
    : null;
};
export const watcherCount = (): Promise<number> => count('SELECT COUNT(*) FROM {x_support_watchers} WHERE confirmed_at IS NOT NULL');
const leaveUrl = (id: number): string => siteUrl(`/pressa/support/watch-off?p=${markOf(id)}`);

/** Puts a letter to every watcher into the outbox, which repeats those that did not go. */
export async function tellWatchers(
  api: PluginApi,
  one: Pick<Incident, 'id' | 'title' | 'state' | 'impact' | 'services'>,
  text: string,
): Promise<number> {
  const people = await all<Watcher>('SELECT * FROM {x_support_watchers} WHERE confirmed_at IS NOT NULL ORDER BY id');
  for (const person of people)
    await withLanguage(person.language || mainLanguage(), true, async () =>
      api.send('outage', person.email, {
        id: person.id,
        subject: `${t(one.title)}: ${STATE[one.state]}`,
        html: `<p><strong>${escapeHtml(IMPACT[one.impact])}</strong>${one.services.length ? `: ${escapeHtml(one.services.map((name) => t(name)).join(', '))}` : ''}</p><p>${htmlOf(text)}</p><p><small><a href="${escapeHtml(leaveUrl(person.id))}">${escapeHtml(t('Nie pisz do mnie o awariach'))}</a></small></p>`,
      }),
    );
  return people.length;
}
/** Tells the owner that a watched service stopped answering or answers again. */
export async function tellOutage(api: PluginApi, service: string, down: boolean): Promise<void> {
  const settings = settingsOf();
  const say = (text: string): string => t(text, { name: service }, mainLanguage());
  const title = down ? say('Nie działa: {name}') : say('Znowu działa: {name}');
  const text = down ? say('Dwa sprawdzenia z rzędu się nie udały.') : say('Usługa znowu odpowiada.');
  const url = siteUrl('/admin/x/support/status');
  if (settings.tell_down !== false) {
    const to = settings.notify || option('admin_email');
    if (to)
      await sendMail({
        to,
        subject: title,
        html: `<p>${escapeHtml(text)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(t('Otwórz w panelu', {}, mainLanguage()))}</a></p>`,
      }).catch((error) => console.error('[support]', error.message));
    await api.doAction('site:alarm', { source: 'support', title, text, url });
  }
  if (settings.watch && settings.watch_auto)
    await tellWatchers(api, { id: 0, title: service, state: down ? 'looking' : 'solved', impact: 'down', services: [] }, text);
}

export function addWatching(
  api: PluginApi,
  tooMany: (address: string, purpose: string, most: number, span: number) => Promise<boolean>,
): void {
  api.addChannel('outage', async ({ id, subject, html }: { id: number; subject: string; html: string }) => {
    const person = await get<Watcher>('SELECT * FROM {x_support_watchers} WHERE id = ? AND confirmed_at IS NOT NULL', id);
    if (person)
      await handOver({
        to: person.email,
        subject,
        html,
        headers: {
          'List-Unsubscribe': `<${leaveUrl(id)}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          'Auto-Submitted': 'auto-generated',
        },
      });
  });
  api.addRoute('watch', async ({ request, address }) => {
    const form = request.method === 'POST' ? await request.formData() : new FormData();
    const read = (name: string, most = 190): string => {
      const value = form.get(name);
      return typeof value === 'string' ? value.trim().slice(0, most) : '';
    };
    const page = await findPost(Number(read('page')) || 0);
    const place = page?.status === 'publish' ? await permalink(page) : '/';
    const back = (query: string): Response =>
      new Response(null, { status: 303, headers: { Location: `${place}?${query}#hd-watch`, 'Cache-Control': 'no-store' } });
    if (!settingsOf().watch || request.method !== 'POST') return back('');
    if (judge('support-watch', read) !== 'human') return back('problem=slow');
    const email = read('email').toLowerCase();
    if (!EMAIL.test(email)) return back('problem=data');
    if (await tooMany(address, 'support-watch', 5, 36e5)) return back('problem=many');
    const code = isLanguage(read('language')) ? read('language') : mainLanguage();
    const known = await get<Watcher>('SELECT * FROM {x_support_watchers} WHERE email = ? ORDER BY id LIMIT 1', email);
    // The answer is the same for everybody, so nobody learns who is on the list.
    if (!known?.confirmed_at) {
      const id = known?.id ?? (await insert('x_support_watchers', { email, language: code, confirmed_at: null, created_at: now() }));
      const link = siteUrl(`/pressa/support/watch-on?p=${markOf(id)}`);
      void withLanguage(code, true, () =>
        sendMail({
          to: email,
          private: true,
          subject: t('Potwierdź powiadomienia o awariach: {site}', { site: option('site_title') }),
          html: `<p>${escapeHtml(t('Ktoś wpisał ten adres na stronie stanu usług. Jeśli to Ty, potwierdź. Jeśli nie, zignoruj tę wiadomość.'))}</p><p><a href="${escapeHtml(link)}">${escapeHtml(t('Potwierdzam'))}</a></p>`,
        }),
      ).catch((error) => console.error('[support]', error.message));
    }
    return back('said=watch');
  });
  const steps = (name: string, button: string, title: string, text: string, work: (person: Watcher) => Promise<unknown>): void =>
    api.addRoute(
      name,
      async ({ request, url }) => {
        const mark =
          url.searchParams.get('p') ??
          (request.method === 'POST' ? String((await request.formData().catch(() => new FormData())).get('p') ?? '') : '');
        const person = await byMark(mark);
        if (!person) return plainPage(t('Ten link nie działa'), t('Sprawdź, czy skopiowano go w całości.'), null, [], 404);
        return withLanguage(person.language || mainLanguage(), true, async () => {
          if (request.method !== 'POST')
            return plainPage(t(button), t('Jeszcze chwila.'), { action: `/pressa/support/${name}`, mark, button: t(button) });
          await work(person);
          return plainPage(t(title), t(text), null);
        });
      },
      { foreign: true },
    );
  steps('watch-on', 'Potwierdzam', 'Gotowe', 'Napiszemy, gdy coś przestanie działać i gdy to naprawimy.', (person) =>
    run('UPDATE {x_support_watchers} SET confirmed_at = COALESCE(confirmed_at, ?) WHERE id = ?', now(), person.id),
  );
  steps('watch-off', 'Nie pisz do mnie o awariach', 'Nie napiszemy więcej o awariach', 'Wypis działa od razu.', (person) =>
    run('DELETE FROM {x_support_watchers} WHERE id = ?', person.id),
  );
}
/** Addresses nobody confirmed for a week were typed by mistake or by somebody else. */
export const tidyWatchers = async (): Promise<number> =>
  (
    await run(
      'DELETE FROM {x_support_watchers} WHERE confirmed_at IS NULL AND created_at < ?',
      new Date(Date.now() - 7 * 864e5).toISOString(),
    )
  ).changes;
