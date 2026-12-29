import { all, count, forLongWork, get, insert, json, now, run, surely } from './db.ts';
import { asOwner } from './permissions.ts';

/**
 * Messages to other systems. Each is written down before it is sent and leaves the list only when
 * the other side has taken it, so a broken connection neither stops the site nor loses anything.
 * Attempts go on for three days, less and less often.
 */
export interface Sending {
  id: number;
  channel: string;
  owner: string;
  label: string;
  status: 'waiting' | 'sending' | 'failed';
  attempts: number;
  note: string;
  next_at: string;
  created_at: string;
}
export type Send = (data: any) => Promise<void>;
/** Thrown when another attempt cannot help, for example because the key was refused. */
export class Refused extends Error {}
/** Minutes before each next attempt. */
const DELAYS = [1, 5, 30, 120, 360, 720, 1440, 1440];
const LOCK = 3 * 6e4;
const KEPT = 14 * 864e5;
/** No attempt is planned further away than this, unless the clock has been put back since. */
const FAR = Math.max(...DELAYS) * 6e4 + 2 * 36e5;
const store = globalThis as unknown as { __pressaChannels?: Map<string, { owner: string; send: Send }>; __pressaSending?: boolean };
const channels = (): Map<string, { owner: string; send: Send }> => (store.__pressaChannels ??= new Map());
export const addChannel = (name: string, send: Send, owner = 'core'): void =>
  void channels().set(owner === 'core' ? name : `${owner}/${name}`, { owner, send });
export const removeChannels = (owner: string): void => {
  for (const [name, item] of channels()) if (item.owner === owner) channels().delete(name);
};

/** Puts a message on the list and begins to send it. `label` says what it is about, for the panel. */
export async function send(channel: string, label: string, data: unknown, owner = 'core'): Promise<number> {
  const id = await insert('outbox', {
    channel: owner === 'core' ? channel : `${owner}/${channel}`,
    owner,
    label: label.slice(0, 190),
    data: JSON.stringify(data),
    status: 'waiting',
    attempts: 0,
    note: '',
    next_at: now(),
    created_at: now(),
  });
  if (!process.env.VITEST) setTimeout(() => void runOutbox().catch((error) => console.error('[outbox]', error)), 30).unref();
  return id;
}
/** Sends everything whose time has come. A few go at once, because one slow receiver must not hold the others. */
export const runOutbox = (date = Date.now()): Promise<number> => forLongWork(() => sendWaiting(date));
async function sendWaiting(date: number): Promise<number> {
  if (store.__pressaSending) return 0;
  store.__pressaSending = true;
  let sent = 0;
  try {
    for (;;) {
      const known = [...channels().keys()];
      if (!known.length) return sent;
      const time = new Date(date).toISOString();
      const rows = await all(
        `SELECT * FROM {outbox} WHERE channel IN (${known.map(() => '?').join(', ')}) AND status IN ('waiting', 'sending') AND (next_at <= ? OR (status = 'waiting' AND attempts = 0 AND created_at > ?) OR next_at > ?) ORDER BY id LIMIT 8`,
        ...known,
        time,
        time,
        new Date(date + FAR).toISOString(),
      );
      if (!rows.length) return sent;
      sent += (await Promise.all(rows.map((row) => attempt(row, date)))).filter(Boolean).length;
    }
  } finally {
    store.__pressaSending = false;
  }
}
async function attempt(row: any, date: number): Promise<boolean> {
  // The moment of the next attempt serves as a lock: another process sees it in the future and leaves the message alone.
  const lock = new Date(date + LOCK).toISOString();
  if (!(await run("UPDATE {outbox} SET status = 'sending', next_at = ? WHERE id = ? AND next_at = ?", lock, row.id, row.next_at)).changes)
    return false;
  try {
    const { owner, send: work } = channels().get(row.channel)!;
    await asOwner(owner, () => work(json(row.data, null)));
  } catch (error) {
    const delay = error instanceof Refused ? undefined : DELAYS[row.attempts];
    const note = String((error as Error)?.message ?? error).slice(0, 480);
    await surely(() =>
      run(
        'UPDATE {outbox} SET status = ?, attempts = attempts + 1, note = ?, next_at = ? WHERE id = ?',
        delay ? 'waiting' : 'failed',
        note,
        new Date(date + (delay ?? 0) * 6e4).toISOString(),
        row.id,
      ),
    );
    if (!delay) console.error('[outbox]', row.channel, note);
    return false;
  }
  // The other side has it. While the row is here it would go out again.
  await surely(() => run('DELETE FROM {outbox} WHERE id = ?', row.id));
  return true;
}
const COLUMNS = 'id, channel, owner, label, status, attempts, note, next_at, created_at';
export const listOutbox = (limit = 200): Promise<Sending[]> =>
  all<Sending>(`SELECT ${COLUMNS} FROM {outbox} ORDER BY CASE WHEN status = 'failed' THEN 0 ELSE 1 END, id DESC LIMIT ?`, limit);
export const failedSendings = (): Promise<number> => count("SELECT COUNT(*) FROM {outbox} WHERE status = 'failed'");
/** Tries again at once: one message, or all that have been given up. */
export async function repeatSending(id?: number): Promise<void> {
  await run(
    `UPDATE {outbox} SET status = 'waiting', attempts = 0, next_at = ? WHERE ${id ? 'id = ?' : "status = 'failed'"}`,
    now(),
    ...(id ? [id] : []),
  );
  if (!process.env.VITEST) setTimeout(() => void runOutbox().catch((error) => console.error('[outbox]', error)), 30).unref();
}
export const dropSending = async (id: number): Promise<void> => {
  await run('DELETE FROM {outbox} WHERE id = ?', id);
};
/** What nobody has dealt with goes away after two weeks, because it may hold data of people. */
export const pruneOutbox = async (): Promise<number> =>
  (await run("DELETE FROM {outbox} WHERE status = 'failed' AND created_at < ?", new Date(Date.now() - KEPT).toISOString())).changes;
export const findSending = (id: number): Promise<Sending | undefined> => get<Sending>(`SELECT ${COLUMNS} FROM {outbox} WHERE id = ?`, id);

/** Asks another system and turns a bad answer into an error that says whether to try again. */
export async function call(url: string, init: RequestInit = {}, limit = 15_000, seen?: (response: Response) => void): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: 'manual',
      ...init,
      signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(limit)]) : AbortSignal.timeout(limit),
    });
  } catch (error) {
    throw new Error(`${new URL(url).host}: ${(error as { cause?: { code?: string } }).cause?.code ?? (error as Error).message}`);
  }
  seen?.(response);
  const text = await response.text().catch(() => '');
  if (response.ok) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  const message = `${new URL(url).host}: HTTP ${response.status} ${text.replace(/\s+/g, ' ').slice(0, 240)}`;
  // Too many requests and trouble of the server pass; a wrong key or a wrong message do not.
  throw response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500
    ? new Error(message)
    : new Refused(message);
}
