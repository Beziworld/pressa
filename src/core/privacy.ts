import { all, json, run } from './db.ts';
import { applyFilters, doAction } from './hooks.ts';
import { mainLanguage, t } from './i18n.ts';
import { option } from './options.ts';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const checkEmail = (value: unknown): string => {
  const email = String(value ?? '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Error('Podaj poprawny adres e-mail.');
  return email;
};

/** Everything the site keeps about a person, found by the email address. Plugins add their part with the `personal.export` filter. */
export async function exportPerson(email: string): Promise<Record<string, unknown>> {
  const [user] = await all('SELECT id, login, email, name, bio, role, created_at FROM {users} WHERE LOWER(email) = ?', email);
  const data = {
    account: user ?? null,
    content: user ? await all('SELECT id, type, title, status, created_at FROM {posts} WHERE author_id = ?', user.id) : [],
    notes: user ? await all('SELECT content, created_at FROM {editorial_notes} WHERE user_id = ?', user.id) : [],
    comments: await all('SELECT author, email, url, content, created_at FROM {comments} WHERE LOWER(email) = ?', email),
    mail: await all('SELECT subject, status, body, created_at FROM {mail_log} WHERE LOWER(recipient) = ?', email),
    sessions: user ? await all('SELECT agent, address, created_at FROM {sessions} WHERE user_id = ?', user.id) : [],
    activity: user ? await all('SELECT text, path, address, created_at FROM {activity} WHERE user_id = ?', user.id) : [],
  };
  return applyFilters('personal.export', data, email);
}

/** Removes the traces of a visitor. Comments stay in the discussion without a signature; accounts are deleted on the user screen. */
export async function erasePerson(email: string): Promise<number> {
  const { changes } = await run("UPDATE {comments} SET author = ?, email = '', url = '' WHERE LOWER(email) = ?", t('Anonim', undefined, mainLanguage()), email);
  const removed: number[] = [changes, await eraseMail(email)];
  await doAction('personal.erase', email, (count) => removed.push(count));
  return removed.reduce((sum, count) => sum + count, 0);
}
/** Messages to a person, from a person or about a person, such as a notice of a form they sent. */
async function eraseMail(email: string): Promise<number> {
  const whole = new RegExp(`(?<![\\w.+-])${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|\\.\\w)`, 'i');
  let removed = 0;
  for (const row of await all("SELECT id, recipient, body FROM {mail_log} WHERE LOWER(recipient) = ? OR LOWER(body) LIKE ? ESCAPE '!'", email, `%${email.replace(/[%_!]/g, '!$&')}%`)) {
    const { to = '', replyTo = '', subject = '', html = '' } = json<Record<string, string>>(row.body, {});
    // The sender is the site itself, so its address says nothing about the person.
    if (row.recipient.toLowerCase() !== email && !whole.test([to, replyTo, subject, html].join('\n'))) continue;
    removed += (await run('DELETE FROM {mail_log} WHERE id = ?', row.id)).changes;
  }
  return removed;
}

const before = (days: number): string => new Date(Date.now() - days * 864e5).toISOString();
/** Ways to reach people who commented long ago; what they said stays. */
export const pruneContacts = async (): Promise<number> => (option('contact_days') > 0 ? (await run("UPDATE {comments} SET email = '', url = '' WHERE user_id IS NULL AND created_at < ? AND (email != '' OR url != '')", before(option('contact_days')))).changes : 0);
export const pruneRevisions = async (): Promise<number> => (option('revision_days') > 0 ? (await run('DELETE FROM {revisions} WHERE created_at < ?', before(option('revision_days')))).changes : 0);
