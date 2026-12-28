import { all, json, now, run } from './db.ts';
import { applyFilters, doAction } from './hooks.ts';
import { mainLanguage, t } from './i18n.ts';
import { decrypt, encrypt, isSafe, option, setOption } from './options.ts';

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
  // Noted as unfinished first, so that a failure half way, also one kept in a copy, still ends with the erasure.
  const mark: Erased = { who: encrypt(email), at: now(), again: true };
  await setOption(ERASED, [...erased().filter((item) => decrypt(item.who) !== email), mark]);
  const removed = await eraseTraces(email);
  await finished(mark.who);
  return removed;
}
async function eraseTraces(email: string): Promise<number> {
  const { changes } = await run("UPDATE {comments} SET author = ?, email = '', url = '' WHERE LOWER(email) = ?", t('Anonim', undefined, mainLanguage()), email);
  const removed: number[] = [changes, await eraseMail(email)];
  await doAction('personal.erase', email, (count) => removed.push(count));
  return removed.reduce((sum, count) => sum + count, 0);
}
/** People whose data was erased. The addresses are encrypted and serve only to erase the data again after an older copy is restored. */
const ERASED = 'erased_marks';
interface Erased { who: string; at: string; /** The erasure has not finished, or the data came back with a copy. */ again?: boolean }
export const erased = (): Erased[] => option<Erased[]>(ERASED, []);
const finished = (who: string): Promise<void> => setOption(ERASED, erased().map(({ again, ...item }) => (item.who === who || !again ? item : { ...item, again })));
/**
 * Puts the list from before a restore together with the one that came with the copy, made at the
 * moment `created`, and marks people whose data came back. `returned` is false when data of people
 * stayed those of the live site.
 */
export async function keepErased(known: Erased[], created = '', returned = true): Promise<void> {
  const latest = new Map<string, Erased>();
  // What waited in the replaced database says nothing about the copy, so only its date counts.
  const earlier = returned ? known.map(({ who, at }) => ({ who, at })) : known;
  for (const item of [...erased(), ...earlier]) {
    // An address locked with the key of another installation cannot be compared, so it stays as it is.
    const key = decrypt(item.who) || item.who;
    const other = latest.get(key);
    if (!other || other.at < item.at) latest.set(key, item);
  }
  if (latest.size) await setOption(ERASED, [...latest.values()].map((item) => (returned && item.at > created ? { ...item, again: true } : item)));
}
/** Erases what came back with a copy. In the safe mode plugins could not erase their part, so it waits. */
export async function repeatErasures(): Promise<void> {
  if (isSafe()) return;
  for (const { who } of erased().filter((item) => item.again)) {
    const email = decrypt(who);
    if (!email) { console.error('[privacy] An erased address cannot be read with the key of this installation, so its data was not erased again.'); continue; }
    await eraseTraces(email);
    await finished(who);
  }
}
/** Forgets the addresses once a year has passed and no copy on this server, of which the oldest was made at `oldest`, is from before the erasure. */
export async function pruneErased(oldest = now()): Promise<number> {
  const limit = [before(365), oldest].sort()[0];
  const all = erased();
  // An erasure that still waits stays, unless nobody can read the address any more.
  const left = all.filter(({ at, who, again }) => at >= limit || (again && decrypt(who)));
  if (left.length < all.length) await setOption(ERASED, left);
  return all.length - left.length;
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
