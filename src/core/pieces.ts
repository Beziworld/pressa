import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { copyFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readArchive, storedOf, uploadIn, type Source, type Stored } from './archive.ts';
import { all, bind, dataDir, get, insert, json, now, run, syncIds, update } from './db.ts';
import { mainLanguage, siteLanguages, t } from './i18n.ts';
import { findMedia, MIME, restoreMedia, type Media } from './media.ts';
import { keepNotes } from './merge.ts';
import { deletePost, findPost, meta, restorePost, savePost, translationOf, workingText, type Post, type Term } from './posts.ts';
import { contentType } from './types.ts';
import { findUser } from './users.ts';

/**
 * Takes single entries and files out of a backup of this site and leaves everything else as it is.
 */
export type State = 'gone' | 'trashed' | 'differs' | 'same';
export interface Piece { kind: 'post' | 'media'; id: number; title: string; type: string; at: string; state: State }
type Row = Record<string, any>;

const rows = (data: Stored, table: string): Row[] => (data.tables[table] ?? []) as Row[];
/** Rows meet by their identity. Copies of older versions do not have it, so there the number and the moment of creation decide. */
const same = (here: Row, there: Row): boolean => (there.uuid ? here.uuid === there.uuid : Number(here.id) === Number(there.id) && here.created_at === there.created_at);
async function present<T>(table: 'posts' | 'media' | 'terms', row: Row): Promise<T | undefined> {
  if (row.uuid) return get<any>(`SELECT * FROM {${table}} WHERE uuid = ?`, row.uuid);
  const found = await get<any>(`SELECT * FROM {${table}} WHERE id = ?`, bind(row.id) as number);
  return found && same(found, row) ? found : undefined;
}
/** What is kept about an entry for work, not as a part of it. */
const INNER = ['_checklist', '_synced', '_old_slugs'];
const fieldsOf = (data: Stored, id: unknown): Record<string, unknown> =>
  Object.fromEntries(rows(data, 'post_meta').filter((row) => Number(row.post_id) === Number(id) && !INNER.includes(row.name)).map((row) => [row.name, json(row.value, null)]));
/** The order of names inside a value means nothing. */
const plain = (value: unknown): string => JSON.stringify(value ?? null, (_, item) => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item));

/** Entries and files of a copy and how they compare with the site: first what is missing, then what changed. */
export async function piecesOf(archive: Source): Promise<{ created: string; pieces: Piece[] }> {
  const data = await storedOf(archive);
  const pieces: Piece[] = [];
  const posts = await all<Post>('SELECT * FROM {posts}');
  const byKey = new Map<string, Row>(posts.flatMap((post) => [[post.uuid, post], [`#${post.id}`, post]]));
  const fields = new Map<number, Record<string, unknown>>();
  for (const row of await all('SELECT post_id, name, value FROM {post_meta}')) { const id = Number(row.post_id); if (!fields.has(id)) fields.set(id, {}); fields.get(id)![row.name] = json(row.value, null); }
  const theirs = new Map<number, Row[]>();
  for (const row of rows(data, 'post_meta')) if (!INNER.includes(row.name)) theirs.set(Number(row.post_id), [...(theirs.get(Number(row.post_id)) ?? []), row]);
  for (const row of rows(data, 'posts')) {
    if (row.status === 'trash' || !contentType(row.type)) continue;
    const found = byKey.get(row.uuid || `#${row.id}`);
    const here = found && same(found, row) ? (found as Post) : undefined;
    const equal = here && ['title', 'content', 'excerpt'].every((name) => here[name as 'title'] === row[name]) && (theirs.get(Number(row.id)) ?? []).every((item) => plain(fields.get(here.id)?.[item.name]) === plain(json(item.value, null)));
    pieces.push({ kind: 'post', id: Number(row.id), title: row.title, type: row.type, at: row.updated_at, state: !here ? 'gone' : here.status === 'trash' ? 'trashed' : equal ? 'same' : 'differs' });
  }
  const files = new Map<string, Row>((await all('SELECT * FROM {media}')).flatMap((item) => [[item.uuid, item], [`#${item.id}`, item]]));
  for (const row of rows(data, 'media')) {
    if (row.trashed_at) continue;
    const found = files.get(row.uuid || `#${row.id}`);
    const here = found && same(found, row) ? found : undefined;
    pieces.push({ kind: 'media', id: Number(row.id), title: row.title || row.name, type: row.mime, at: row.created_at, state: !here || !existsSync(path.join(dataDir('uploads'), here.file)) ? 'gone' : here.trashed_at ? 'trashed' : 'same' });
  }
  const order: State[] = ['gone', 'trashed', 'differs', 'same'];
  return { created: data.created ?? '', pieces: pieces.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.at.localeCompare(a.at)) };
}

export interface Returned { post?: Post; media?: Media; /** Files that came back with the entry. */ files: number; /** Categories, tags and files that are neither here nor in the copy. */ lost: number }
/**
 * Brings one entry or file back. An entry that is still here gets its text, fields and categories
 * from the copy as a new version and keeps its address and state; a deleted one comes back as a draft.
 * Nothing changes before the whole copy has been read and proved.
 */
export async function restorePiece(archive: Source, kind: Piece['kind'], id: number, actor: number): Promise<Returned> {
  const stage = dataDir(`restore-${randomUUID()}`);
  const staged = new Map<string, string>();
  let wanted: Row[] | null = null;
  try {
    const data = await readArchive(archive, async (entry, stored) => {
      if (!stored) throw new Error('Archiwum jest uszkodzone.');
      wanted ??= await filesFor(stored, kind, id);
      const file = wanted.find((row) => `uploads/${row.file}` === entry.name);
      if (!file || !uploadIn(dataDir('uploads'), entry.name)) return;
      const place = path.join(stage, String(staged.size));
      await pipeline(Readable.from(entry.read()), createWriteStream(place));
      staged.set(file.file, place);
    });
    wanted ??= await filesFor(data, kind, id);
    const returned = new Map<number, Media>();
    let lost = 0;
    for (const row of wanted as Row[]) { const media = await returnFile(row, staged.get(row.file), actor); if (media) returned.set(Number(row.id), media); else lost++; }
    if (kind === 'media') {
      const media = returned.get(id);
      if (!media) throw new Error('W kopii nie ma tego pliku.');
      return { media, files: 1, lost: 0 };
    }
    const post = await returnPost(data, id, actor);
    return { post: post.post, files: returned.size, lost: lost + post.lost };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
/** Files to bring back: the chosen one, or those an entry shows that are no longer here. */
async function filesFor(data: Stored, kind: Piece['kind'], id: number): Promise<Row[]> {
  const media = rows(data, 'media');
  if (kind === 'media') return media.filter((row) => Number(row.id) === id);
  const post = rows(data, 'posts').find((row) => Number(row.id) === id);
  if (!post) return [];
  const text = `${post.content} ${post.excerpt} ${JSON.stringify(fieldsOf(data, id))}`;
  const missing: Row[] = [];
  for (const row of media) {
    if (row.trashed_at || (Number(row.id) !== Number(post.featured_id ?? 0) && !text.includes(`/uploads/${row.file}`))) continue;
    const here = await present<Media>('media', row);
    if (!here || here.trashed_at || !existsSync(path.join(dataDir('uploads'), here.file))) missing.push(row);
  }
  return missing;
}
/** The number of a row is worth keeping, because fields and menus point at it, but only while nobody else has it. */
const freeId = async (table: 'posts' | 'media', id: unknown): Promise<{ id?: number }> => ((await get(`SELECT id FROM {${table}} WHERE id = ?`, Number(id))) ? {} : { id: Number(id) });

async function returnFile(row: Row, place: string | undefined, actor: number): Promise<Media | undefined> {
  const here = await present<Media>('media', row);
  const target = uploadIn(dataDir('uploads'), `uploads/${here?.file ?? row.file}`);
  if (!target || !MIME[path.extname(target).slice(1).toLowerCase()]) return undefined;
  if (!existsSync(target)) {
    if (!place) return undefined;
    mkdirSync(path.dirname(target), { recursive: true });
    await rename(place, target).catch(async (error) => { if (error.code !== 'EXDEV') throw error; await copyFile(place, `${target}.part`); await rename(`${target}.part`, target); });
  }
  if (here) { if (here.trashed_at) await restoreMedia(here.id); return findMedia(here.id); }
  const taken = await get<Media>('SELECT * FROM {media} WHERE file = ?', row.file);
  if (taken) return taken;
  const folder = row.folder_id && (await get('SELECT id FROM {media_folders} WHERE id = ?', row.folder_id)) ? Number(row.folder_id) : null;
  const id = await insert('media', {
    ...(await freeId('media', row.id)), uuid: row.uuid || randomUUID(), file: row.file, name: row.name, mime: row.mime, bytes: row.bytes, width: row.width ?? null, height: row.height ?? null, alt: row.alt, title: row.title, caption: row.caption,
    source_url: row.source_url ?? null, folder_id: folder, user_id: (await findUser(Number(row.user_id) || 0))?.id ?? actor, created_at: row.created_at,
  });
  await syncIds(['media']);
  // Smaller sizes made for another file that had this number.
  for (const name of readdirSync(dataDir('cache'))) if (name.startsWith(`${id}-`)) rmSync(path.join(dataDir('cache'), name), { force: true });
  return findMedia(id);
}

async function returnPost(data: Stored, id: number, actor: number): Promise<{ post: Post; lost: number }> {
  const row = rows(data, 'posts').find((item) => Number(item.id) === id);
  const type = row && contentType(row.type);
  if (!row || !type) throw new Error('W kopii nie ma tej treści.');
  const terms: Record<string, number[]> = Object.fromEntries(type.taxonomies.map((name) => [name, []]));
  let lost = 0;
  for (const link of rows(data, 'term_links').filter((item) => Number(item.post_id) === id)) {
    const term = rows(data, 'terms').find((item) => Number(item.id) === Number(link.term_id));
    // Terms have no moment of creation, so in old copies the name has to agree as well.
    const here = term && (term.uuid ? await present<Term>('terms', term) : await get<Term>('SELECT * FROM {terms} WHERE id = ? AND name = ? AND taxonomy = ?', term.id, term.name, term.taxonomy));
    if (here && terms[here.taxonomy]) terms[here.taxonomy].push(here.id); else lost++;
  }
  const cover = rows(data, 'media').find((item) => Number(item.id) === Number(row.featured_id));
  const featured = cover ? await present<Media>('media', cover) : undefined;
  let here = await present<Post>('posts', row);
  const values = { title: row.title, excerpt: row.excerpt, featured_id: featured?.id ?? null, template: row.template ?? null, meta: fieldsOf(data, id), terms };
  if (here) {
    if (here.status === 'trash') { await restorePost(here.id); here = (await findPost(here.id))!; }
    // Fields added since then are emptied, so the entry looks as it did.
    const emptied = Object.fromEntries(Object.keys(await meta(here.id)).filter((name) => !name.startsWith('_') && !(name in values.meta)).map((name) => [name, null]));
    return { post: await savePost({ ...values, meta: { ...emptied, ...values.meta }, content: keepNotes(row.content, workingText(here)) }, here.id, actor, here.version), lost };
  }
  const language = siteLanguages().includes(row.language) ? row.language : mainLanguage();
  const parent = row.parent_id ? rows(data, 'posts').find((item) => Number(item.id) === Number(row.parent_id)) : undefined;
  // Rests in the trash until all of it is here, so nobody meets half of an entry.
  const added = await insert('posts', {
    ...(await freeId('posts', row.id)), uuid: row.uuid || randomUUID(), type: row.type, status: 'trash', title: row.title, slug: `${row.slug}-${randomUUID().slice(0, 8)}`, content: '', excerpt: '', language, author_id: (await findUser(Number(row.author_id) || 0))?.id ?? actor,
    position: row.position ?? 0, comments_open: row.comments_open ?? 1, sticky: row.sticky ?? 0, created_at: row.created_at, updated_at: now(),
  });
  await syncIds(['posts']);
  try {
    const post = await savePost({ ...values, content: row.content, slug: row.slug, status: 'draft', published_at: row.published_at ?? null, password: row.password ?? null, parent_id: parent ? (await present<Post>('posts', parent))?.id ?? null : null }, added, actor);
    await run('DELETE FROM {revisions} WHERE post_id = ?', added);
    // Language versions find each other again, unless another one took this place meanwhile.
    const sibling = row.translation ? await get<Post>('SELECT * FROM {posts} WHERE translation = ? AND id <> ? LIMIT 1', row.translation, added) : undefined;
    const wasSibling = sibling && rows(data, 'posts').some((item) => Number(item.translation) === Number(row.translation) && same(sibling, item));
    if (sibling && wasSibling && !(await translationOf(sibling, language)) && sibling.language !== language) await update('posts', added, { translation: row.translation });
    return { post: (await findPost(post.id))!, lost };
  } catch (error) {
    await deletePost(added);
    throw error;
  }
}
/** One sentence about what came back. */
export const toldOf = ({ post, media, files, lost }: Returned): string => [
  media ? t('Plik „{title}” jest znowu w bibliotece.', { title: media.title }) : t('Treść „{title}” jest przywrócona.', { title: post!.title || t('(bez tytułu)') }),
  post?.status === 'draft' ? t('Jest szkicem, więc opublikuj ją, gdy będzie gotowa.') : '', post && files ? t('Wróciły też jej pliki: {count}.', { count: files }) : '', lost ? t('Brakujących kategorii, tagów i plików: {count}.', { count: lost }) : '',
].filter(Boolean).join(' ');
