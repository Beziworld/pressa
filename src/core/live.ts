import * as Y from 'yjs';
import { all, count, get, now, run, transaction, type Row } from './db.ts';
import { findPost, workingText, type Post } from './posts.ts';
import type { User } from './users.ts';
import { VERSION } from './updates.ts';

/**
 * Writing together. The text of an entry is a Yjs document kept as a numbered list of changes in
 * the database. Browsers send their changes and ask for those of others, so no process has to
 * remember anything: a restart, several processes or hosting without lasting connections change
 * nothing. Saving stays a separate decision and goes through the same protection as every save.
 */
export interface LiveState { epoch: number; seq: number; version: number; saved: number; outside: boolean; unsaved: { by: string; at: string } | null }
export interface Person { client: string; name: string; state: string }
/** `stored` is the saved text that belongs to `version`, given while the document is still empty. */
export interface Answer extends LiveState { updates: string[]; people: Person[]; stored: { title: string; html: string } | null }

const LARGEST = 2_000_000;
/** Beyond this many separate changes they are packed into one. */
const PACK = 150;
const PRESENT = 30;
/** Editors of different versions may not know the same blocks and would drop those of each other. */
export const BUILD = VERSION;

const bytes = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'base64'));
const text = (value: Uint8Array): string => Buffer.from(value).toString('base64');
const row = (post: Post): Promise<Row | undefined> => get('SELECT * FROM {live_docs} WHERE post_id = ?', post.id);

/** Starts again from the stored text. Browsers notice the new epoch and load it. */
async function restart(post: Post, epoch: number): Promise<void> {
  await run('DELETE FROM {live_updates} WHERE post_id = ?', post.id);
  await run('UPDATE {live_docs} SET epoch = ?, seq = 0, saved_seq = 0, version = ?, build = ? WHERE post_id = ?', epoch, post.version, BUILD, post.id);
}
/** A document nobody has had open for this long starts again from the saved text, so its history does not grow for ever. */
const IDLE = 600;
/** Brings the document in line with the entry; unsaved words written together are never thrown away here. */
async function open(id: number, joining: boolean): Promise<{ post: Post; doc: Row }> {
  // Added before the transaction: two of them looking for a row that is not there yet would wait for each other for ever.
  if (!(await get('SELECT 1 AS found FROM {live_docs} WHERE post_id = ?', id))) {
    const post = await findPost(id);
    if (!post) throw new Error('Nie ma takiej treści.');
    await run('INSERT INTO {live_docs} (post_id, epoch, version, build) VALUES (?, ?, ?, ?)', id, Math.floor(Date.now() / 1000), post.version, BUILD).catch(async (error) => { if (!(await get('SELECT 1 AS found FROM {live_docs} WHERE post_id = ?', id))) throw error; });
  }
  return transaction(async () => {
    // The change of nothing keeps the row, so others wait until this is settled.
    await run('UPDATE {live_docs} SET seq = seq WHERE post_id = ?', id);
    const post = await findPost(id);
    if (!post) throw new Error('Nie ma takiej treści.');
    const doc = await row(post);
    if (!doc) throw new Error('Nie ma takiej treści.');
    if (doc.seq <= doc.saved_seq && (doc.version !== post.version || doc.build !== BUILD || (joining && doc.seq > 1 && !(await get('SELECT 1 AS found FROM {live_people} WHERE post_id = ? AND seen_at > ?', id, new Date(Date.now() - IDLE * 1000).toISOString()))))) await restart(post, doc.epoch + 1);
    // A newer editor knows everything an older one could write; browsers with the older one are told to load the page again.
    else if (doc.build !== BUILD) await run('UPDATE {live_docs} SET build = ? WHERE post_id = ?', BUILD, post.id);
    return { post, doc: (await row(post))! };
  });
}
async function describe(post: Post, doc: Row): Promise<LiveState> {
  const last = doc.seq > doc.saved_seq ? await get('SELECT l.created_at, u.name FROM {live_updates} l LEFT JOIN {users} u ON u.id = l.user_id WHERE l.post_id = ? ORDER BY l.seq DESC LIMIT 1', post.id) : null;
  return { epoch: doc.epoch, seq: doc.seq, version: doc.version, saved: doc.saved_seq, outside: doc.version !== post.version, unsaved: last ? { by: last.name ?? '', at: last.created_at } : null };
}

export interface Message { epoch?: number; after?: number; client?: string; update?: string; seed?: boolean; from?: number; state?: string; leave?: boolean; build?: string }
/**
 * Takes the changes of one browser and gives back what it does not have yet. A seed is the stored
 * text turned into a document; only the first one counts, so the text never appears twice.
 */
export async function exchange(user: User, id: number, message: Message): Promise<Answer> {
  if (message.build !== undefined && message.build !== BUILD) throw new Error('Pressa ma nowszą wersję. Odśwież stronę, zanim zaczniesz pisać dalej.');
  const { post, doc } = await open(id, message.epoch === undefined);
  const client = /^\d{1,12}$/.test(String(message.client ?? '')) ? String(message.client) : '';
  const same = message.epoch === doc.epoch;
  if (message.update && same) {
    if (message.update.length > LARGEST) throw new Error('Zmiana jest za duża.');
    let changes: Uint8Array;
    try { changes = bytes(message.update); const { structs, ds } = Y.decodeUpdate(changes); if (!structs.length && !ds.clients.size) changes = new Uint8Array(); } catch { throw new Error('Nieprawidłowe dane.'); }
    if (changes.length) await append(user, post.id, doc.epoch, changes, message.seed ? Number(message.from) || 0 : null);
  }
  if (client && message.leave) await run('DELETE FROM {live_people} WHERE post_id = ? AND client = ? AND user_id = ?', post.id, client, user.id);
  else if (client && same) await remember(user, post.id, client, message.state);
  const fresh = (await row(post))!;
  const known = fresh.epoch === message.epoch ? Number(message.after) || 0 : 0;
  const updates = (await all('SELECT data FROM {live_updates} WHERE post_id = ? AND seq > ? AND seq <= ? ORDER BY seq', post.id, known, fresh.seq)).map((item) => item.data as string);
  const people = (await all('SELECT p.client, p.state, u.name FROM {live_people} p JOIN {users} u ON u.id = p.user_id WHERE p.post_id = ? AND p.client != ? AND p.seen_at > ?', post.id, client, new Date(Date.now() - PRESENT * 1000).toISOString())) as Person[];
  const stored = fresh.seq === 0 && fresh.version === post.version ? { title: post.title, html: workingText(post) } : null;
  return { ...(await describe(post, fresh)), updates, people, stored };
}
async function append(user: User, id: number, epoch: number, changes: Uint8Array, seed: number | null): Promise<void> {
  await transaction(async () => {
    const { changes: taken } = await run(`UPDATE {live_docs} SET seq = seq + 1${seed === null ? '' : ', saved_seq = 1'} WHERE post_id = ? AND epoch = ?${seed === null ? ' AND seq > 0' : ' AND seq = 0 AND version = ?'}`, id, epoch, ...(seed === null ? [] : [seed]));
    if (!taken) return;
    const { seq } = (await get('SELECT seq FROM {live_docs} WHERE post_id = ?', id))!;
    await run('INSERT INTO {live_updates} (post_id, seq, data, user_id, created_at) VALUES (?, ?, ?, ?, ?)', id, seq, text(changes), user.id, now());
    if ((await count('SELECT COUNT(*) FROM {live_updates} WHERE post_id = ?', id)) <= PACK) return;
    const list = await all('SELECT data FROM {live_updates} WHERE post_id = ? ORDER BY seq', id);
    // The packed change takes the newest number: whoever has seen only a part gets all of it, and what is already known does no harm.
    await run('DELETE FROM {live_updates} WHERE post_id = ? AND seq < ?', id, seq);
    await run('UPDATE {live_updates} SET data = ? WHERE post_id = ? AND seq = ?', text(Y.mergeUpdates(list.map((item) => bytes(item.data)))), id, seq);
  });
}
async function remember(user: User, id: number, client: string, state?: string): Promise<void> {
  if (state !== undefined && state.length > 4000) return;
  const { changes } = await run(`UPDATE {live_people} SET seen_at = ?${state === undefined ? '' : ', state = ?'} WHERE post_id = ? AND client = ? AND user_id = ?`, now(), ...(state === undefined ? [] : [state]), id, client, user.id);
  if (!changes) await run('INSERT INTO {live_people} (post_id, client, user_id, state, seen_at) VALUES (?, ?, ?, ?, ?)', id, client, user.id, state ?? '', now()).catch(() => undefined);
}

/** What a browser says about the document its text comes from. */
export interface Source { epoch: number; seq: number; version: number }
export const sourceOf = (value: unknown): Source | null => { const [epoch, seq, version] = String(value ?? '').split(':').map(Number); return epoch > 0 && seq > 0 && version > 0 ? { epoch, seq, version } : null; };
/**
 * Version from which the text of a save started. Text written together already holds everything
 * others have saved from the same document, so it counts as started from the present version.
 */
export async function textVersion(post: Post, source: Source): Promise<number> {
  const doc = await row(post);
  return doc && doc.epoch === source.epoch && doc.version === post.version && source.seq >= doc.saved_seq ? post.version : source.version;
}
/**
 * Notes a save. When the entry was also changed in another way, the document starts again from the
 * joined text, unless somebody has written more in the meantime: then it stays as it is, and the
 * next save joins it again.
 */
export async function savedLive(post: Post, source: Source, joined: boolean): Promise<void> {
  await transaction(async () => {
    await run('UPDATE {live_docs} SET seq = seq WHERE post_id = ?', post.id);
    const doc = await row(post);
    if (!doc || doc.epoch !== source.epoch) return;
    if (joined) { if (doc.seq <= source.seq) await restart(post, doc.epoch + 1); }
    else await run('UPDATE {live_docs} SET version = ?, saved_seq = ? WHERE post_id = ?', post.version, Math.min(source.seq, doc.seq), post.id);
  });
}
/** Starts again from the saved text after the text of a browser was put aside. When others have written more since, the document stays. */
export async function putAside(post: Post, source: Source): Promise<void> {
  await transaction(async () => {
    await run('UPDATE {live_docs} SET seq = seq WHERE post_id = ?', post.id);
    const doc = await row(post);
    if (doc && doc.epoch === source.epoch && doc.seq <= source.seq) await restart(post, doc.epoch + 1);
  });
}
/** Gives up what was written together and not saved. */
export async function dropLive(post: Post): Promise<void> {
  const doc = await row(post);
  if (doc) await transaction(() => restart(post, doc.epoch + 1));
}
