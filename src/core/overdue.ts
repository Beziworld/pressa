import { all } from './db.ts';
import { isFrozen, thawedAt } from './freeze.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option, setOption } from './options.ts';
import { siteUrl } from './render.ts';
import { isResting } from './rest.ts';
import { escapeHtml } from './util.ts';

/** An entry, or changes of a published one, whose time has come and which are still not on the site. */
export interface Overdue {
  id: number;
  type: string;
  title: string;
  due: string;
  /** Why the changes could not be brought in, when it is known. */ reason: string;
}
/** Minutes a publication may take before anybody is told. */
const GRACE = 15;
/** Entries that should have gone out by themselves. Nothing is overdue while changes are frozen, or just after. */
export async function overdue(date = new Date(), limit = 50): Promise<Overdue[]> {
  const before = new Date(date.getTime() - GRACE * 6e4).toISOString();
  if (isResting(date) || isFrozen() || thawedAt() > before) return [];
  const rows = [
    ...(await all(
      "SELECT id, type, title, published_at AS due, '' AS reason FROM {posts} WHERE status = 'future' AND published_at <= ? ORDER BY published_at LIMIT ?",
      before,
      limit,
    )),
    ...(await all(
      // The inner list makes the database begin with the few planned changes instead of all entries.
      "SELECT p.id, p.type, p.title, c.due_at AS due, c.error AS reason FROM {planned_changes} c JOIN {posts} p ON p.id = c.post_id WHERE p.id IN (SELECT post_id FROM {planned_changes} WHERE due_at <= ?) AND c.due_at <= ? AND p.status <> 'trash' ORDER BY c.due_at LIMIT ?",
      before,
      before,
      limit,
    )),
  ];
  return rows
    .map((row) => ({ id: Number(row.id), type: row.type, title: row.title, due: row.due, reason: row.reason }))
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, limit);
}
/** Writes to the administrator about entries that are late, once about each date. */
export async function tellOverdue(date = new Date()): Promise<number> {
  const list = await overdue(date);
  const mark = (item: Overdue): string => `${item.id}:${item.due}`;
  const told = option<string[]>('overdue_told', []);
  const fresh = list.filter((item) => !told.includes(mark(item)));
  if (fresh.length || told.length !== list.length) await setOption('overdue_told', list.map(mark));
  if (!fresh.length || !option('admin_email')) return 0;
  const say = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());
  const at = (value: string): string =>
    new Date(value).toLocaleString(mainLanguage(), { timeZone: option('timezone'), dateStyle: 'medium', timeStyle: 'short' });
  await sendMail({
    topic: 'system',
    to: option('admin_email'),
    subject: say('Zaplanowana treść nie ukazała się na czas: {site}', { site: option('site_title') }),
    html: `<ul>${fresh
      .map(
        (item) =>
          `<li><a href="${escapeHtml(siteUrl(`/admin/content/${item.type}/${item.id}`))}">${escapeHtml(item.title || say('(bez tytułu)'))}</a>, ${escapeHtml(at(item.due))}${item.reason ? `: ${escapeHtml(say(item.reason))}` : ''}</li>`,
      )
      .join('')}</ul><p>${say('Otwórz ją i opublikuj ręcznie albo wybierz nową datę. Przyczyny poszukaj na ekranie Zadania.')}</p>`,
  }).catch((error) => console.error('[mail]', error.message));
  return fresh.length;
}
