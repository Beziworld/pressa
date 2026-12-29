import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { constants, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readArchive, storedOf, uploadIn, type Source, type Stored } from './archive.ts';
import { all, dataDir, dialect, get, insert, json, now, run, transaction, update } from './db.ts';
import { entryFields } from './entry-fields.ts';
import type { Field } from './fields.ts';
import { holdActions } from './hooks.ts';
import { mainLanguage, siteLanguages, t } from './i18n.ts';
import { findMedia, MIME, restoreMedia, type Media } from './media.ts';
import { keepNotes } from './merge.ts';
import { isSetting, partsOf } from './option-log.ts';
import { DEFAULTS, dropOption, option, optionNames, setOption } from './options.ts';
import { findPost, meta, restorePost, savePost, translationOf, workingText, type Post } from './posts.ts';
import { relink, type Kind } from './references.ts';
import { blocks } from './transfer.ts';
import { contentType } from './types.ts';

/**
 * Takes single entries and files out of a backup of this site and leaves everything else as it is.
 */
export type State = 'gone' | 'trashed' | 'damaged' | 'differs' | 'same';
/** `mark` names the state of the site this comparison was made with. */
export interface Piece {
  kind: 'post' | 'media';
  id: number;
  title: string;
  type: string;
  at: string;
  state: State;
  mark: string;
}
type Row = Record<string, any>;

const rows = (data: Stored, table: string): Row[] => (data.tables[table] ?? []) as Row[];
const TABLES: Record<Kind, string> = { post: 'posts', media: 'media', term: 'terms', menu: 'menus', user: 'users' };
/** Rows meet by their identity. Copies of older versions do not have it, so there the number has to agree and what never changes about a row. */
const same = (kind: Kind, here: Row, there: Row): boolean =>
  kind === 'user'
    ? here.login === there.login
    : there.uuid
      ? here.uuid === there.uuid
      : Number(here.id) === Number(there.id) &&
        (kind === 'term'
          ? here.name === there.name && here.taxonomy === there.taxonomy
          : kind === 'menu'
            ? here.name === there.name
            : here.created_at === there.created_at);
type Links = Record<Kind, Map<number, number>>;
/** For every row of the copy the number it has here. */
async function linksOf(data: Stored): Promise<Links> {
  const links = {} as Links;
  for (const kind of Object.keys(TABLES) as Kind[]) {
    const keys = {
      post: 'id, uuid, created_at',
      media: 'id, uuid, created_at',
      term: 'id, uuid, name, taxonomy',
      menu: 'id, uuid, name',
      user: 'id, login',
    }[kind];
    const here = new Map<string, Row>(
      (await all(`SELECT ${keys} FROM {${TABLES[kind]}}`)).flatMap((row) => [
        [`#${row.id}`, row],
        [kind === 'user' ? `@${row.login}` : row.uuid, row],
      ]),
    );
    links[kind] = new Map();
    for (const row of rows(data, TABLES[kind])) {
      const found = here.get(kind === 'user' ? `@${row.login}` : row.uuid || `#${row.id}`);
      if (found && same(kind, found, row)) links[kind].set(Number(row.id), Number(found.id));
    }
  }
  return links;
}

/** What is kept about an entry for work, not as a part of it. */
const INNER = ['_checklist', '_synced', '_old_slugs'];
/** Fields of all entries of a copy, by the number of the entry. */
function fieldsOf(data: { post_id: unknown; name: string; value: unknown }[]): Map<number, Row> {
  const fields = new Map<number, Row>();
  for (const row of data) {
    const id = Number(row.post_id);
    if (!fields.has(id)) fields.set(id, {});
    if (!INNER.includes(row.name)) fields.get(id)![row.name] = json(row.value, null);
  }
  return fields;
}
const grouped = (list: Row[]): Map<number, number[]> => {
  const found = new Map<number, number[]>();
  for (const row of list) found.set(Number(row.post_id), [...(found.get(Number(row.post_id)) ?? []), Number(row.term_id)]);
  return found;
};
interface Values {
  title: string;
  content: string;
  excerpt: string;
  template: string | null;
  featured_id: number | null;
  meta: Row;
  terms: number[];
}
/** An entry of the copy as it would be here: links lead to the rows of today and files to their addresses of today. `missed` hears of links that lead nowhere. */
async function valuesOf(
  row: Row,
  fields: Row,
  terms: number[],
  declared: Field[],
  links: Links,
  missed: (kind: Kind, id: number) => void,
  moved = new Map<string, string>(),
): Promise<Values> {
  const change = (kind: Kind, id: number): number | null => {
    const found = links[kind].get(id);
    if (!found) missed(kind, id);
    return found ?? null;
  };
  const placed = (text: string): string =>
    [...moved].reduce((all, [from, to]) => all.replaceAll(`/uploads/${from}`, `/uploads/${to}`), text);
  return {
    title: row.title,
    excerpt: placed(row.excerpt),
    template: row.template || null,
    featured_id: row.featured_id ? change('media', Number(row.featured_id)) : null,
    content: placed(await blocks(row.content, (list, values) => relink(list, values, change))),
    meta: JSON.parse(placed(JSON.stringify(await relink(declared, fields, change)))),
    terms: terms
      .map((id) => change('term', id))
      .filter((id) => id !== null)
      .sort((a, b) => a - b),
  };
}
/** The order of names inside a value means nothing, and a field without a value is the same as no field. Names that start with an underscore are worked out from the text. */
const plain = (value: unknown): string =>
  JSON.stringify(value ?? null, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
const filled = (fields: Row): string =>
  plain(Object.fromEntries(Object.entries(fields).filter(([name, value]) => !name.startsWith('_') && value !== null && value !== '')));

const place = (file: string): string => path.join(dataDir('uploads'), file);
function stateOfFile(here: Row | undefined): State {
  if (!here) return 'gone';
  // A file that lies only in the outside storage comes back when it is asked for.
  if (!existsSync(place(here.file))) return here.stored_at ? (here.trashed_at ? 'trashed' : 'same') : 'gone';
  if (statSync(place(here.file)).size !== Number(here.bytes)) return 'damaged';
  return here.trashed_at ? 'trashed' : 'same';
}
const markOf = (here: Row | undefined): string =>
  !here ? 'none' : 'version' in here ? `${here.id}.${here.version}` : `${here.id}.${stateOfFile(here)}`;

/** Entries and files of a copy and how they compare with the site: first what is missing, then what changed. */
export async function piecesOf(archive: Source): Promise<{ created: string; pieces: Piece[] }> {
  const data = await storedOf(archive);
  const links = await linksOf(data);
  const pieces: Piece[] = [];
  const posts = new Map((await all<Post>('SELECT * FROM {posts}')).map((post) => [Number(post.id), post]));
  const [mine, theirs] = [
    fieldsOf(await all<any>('SELECT post_id, name, value FROM {post_meta}')),
    fieldsOf(rows(data, 'post_meta') as any[]),
  ];
  const [myTerms, theirTerms] = [grouped(await all('SELECT post_id, term_id FROM {term_links}')), grouped(rows(data, 'term_links'))];
  const files = new Map(rows(data, 'media').map((row) => [Number(row.id), row]));
  const declared = new Map<string, Field[]>();
  for (const row of rows(data, 'posts')) {
    const id = Number(row.id);
    // What was in the trash then matters only when it has been deleted for good since.
    if (!contentType(row.type) || (row.status === 'trash' && links.post.has(id))) continue;
    const here = posts.get(links.post.get(id) ?? 0);
    let state: State = !here ? 'gone' : here.status === 'trash' ? 'trashed' : 'same';
    if (here && state === 'same') {
      const key = `${row.type}:${row.template ?? ''}`;
      if (!declared.has(key)) declared.set(key, await entryFields(row.type, '', row.template ?? ''));
      // A file that the copy still has can come back together with the entry.
      let more = false;
      const then = await valuesOf(row, theirs.get(id) ?? {}, theirTerms.get(id) ?? [], declared.get(key)!, links, (kind, lost) => {
        more ||= kind === 'media' && files.has(lost) && !files.get(lost)!.trashed_at;
      });
      const equal =
        then.title === here.title &&
        then.content === here.content &&
        then.excerpt === here.excerpt &&
        then.template === (here.template || null) &&
        then.featured_id === (here.featured_id ? Number(here.featured_id) : null) &&
        filled(then.meta) === filled(mine.get(Number(here.id)) ?? {}) &&
        String(then.terms) === String((myTerms.get(Number(here.id)) ?? []).sort((a, b) => a - b));
      if (more || !equal) state = 'differs';
    }
    pieces.push({ kind: 'post', id, title: row.title, type: row.type, at: row.updated_at, state, mark: markOf(here) });
  }
  const library = new Map((await all('SELECT * FROM {media}')).map((row) => [Number(row.id), row]));
  for (const row of files.values()) {
    if (row.trashed_at && links.media.has(Number(row.id))) continue;
    const here = library.get(links.media.get(Number(row.id)) ?? 0);
    pieces.push({
      kind: 'media',
      id: Number(row.id),
      title: row.title || row.name,
      type: row.mime,
      at: row.created_at,
      state: stateOfFile(here),
      mark: markOf(here),
    });
  }
  const order: State[] = ['gone', 'damaged', 'trashed', 'differs', 'same'];
  return {
    created: data.created ?? '',
    pieces: pieces.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.at.localeCompare(a.at)),
  };
}

export interface Returned {
  post?: Post;
  media?: Media;
  /** Files that came back with the entry. */ files: number;
  /** Links of the entry to what is neither here nor in the copy. */ lost: number;
}
/**
 * Brings one entry or file back. An entry that is still here gets its text, fields and categories
 * from the copy as a new version and keeps its address and state; a deleted one comes back as a draft.
 * Nothing changes before the whole copy has been read and proved, and then everything changes or nothing.
 * With `expected` it goes on only while the site is still as it was when somebody looked at it.
 */
export async function restorePiece(archive: Source, kind: Piece['kind'], id: number, actor: number, expected?: string): Promise<Returned> {
  const stage = dataDir(`restore-${randomUUID()}`);
  const staged = new Map<string, string>();
  const [created, replaced] = [[] as string[], [] as [string, string][]];
  let wanted: Row[] | null = null;
  try {
    const data = await readArchive(archive, async (entry, stored) => {
      if (!stored) throw new Error('Archiwum jest uszkodzone.');
      wanted ??= await filesFor(stored, kind, id);
      const file = wanted.find((row) => `uploads/${row.file}` === entry.name);
      if (!file || !uploadIn(dataDir('uploads'), entry.name)) return;
      const target = path.join(stage, randomUUID());
      await pipeline(Readable.from(entry.read()), createWriteStream(target));
      staged.set(file.file, target);
    });
    const files = wanted ?? (await filesFor(data, kind, id));
    return await holdActions(() =>
      transaction(async () => {
        const links = await linksOf(data);
        const present = links[kind].get(id);
        const here = present ? (kind === 'post' ? await findPost(present) : await findMedia(present)) : undefined;
        if (expected !== undefined && markOf(here) !== expected)
          throw new Error('Od otwarcia tej strony coś się tu zmieniło. Sprawdź obecny stan i spróbuj jeszcze raz.');
        const moved = new Map<string, string>();
        let back = 0;
        for (const row of files) {
          const media = await returnFile(row, links.media.get(Number(row.id)), staged.get(row.file), actor, stage, created, replaced);
          if (!media) continue;
          back++;
          links.media.set(Number(row.id), media.id);
          if (media.file !== row.file) moved.set(row.file, media.file);
          if (kind === 'media') return { media, files: 1, lost: 0 };
        }
        if (kind === 'media') throw new Error('W kopii nie ma tego pliku.');
        return { ...(await returnPost(data, id, here as Post | undefined, links, moved, actor)), files: back };
      }),
    );
  } catch (error) {
    // The database has gone back, so the files do as well.
    for (const file of created) rmSync(file, { force: true });
    for (const [old, target] of replaced) await copyFile(old, target);
    throw error;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
/** Files to bring back: the chosen one, or those an entry uses that are no longer here. */
async function filesFor(data: Stored, kind: Piece['kind'], id: number): Promise<Row[]> {
  const media = rows(data, 'media');
  if (kind === 'media') return media.filter((row) => Number(row.id) === id);
  const post = rows(data, 'posts').find((row) => Number(row.id) === id);
  if (!post) return [];
  const used = new Set<number>();
  const fields = fieldsOf(rows(data, 'post_meta').filter((row) => Number(row.post_id) === id) as any[]).get(id) ?? {};
  const nobody = Object.fromEntries(Object.keys(TABLES).map((name) => [name, new Map()])) as Links;
  await valuesOf(post, fields, [], await entryFields(post.type, id, post.template ?? ''), nobody, (what, number) => {
    if (what === 'media') used.add(number);
  });
  const text = `${post.content} ${post.excerpt} ${JSON.stringify(fields)}`;
  const links = await linksOf(data);
  const missing: Row[] = [];
  for (const row of media) {
    if (row.trashed_at || (!used.has(Number(row.id)) && !text.includes(`/uploads/${row.file}`))) continue;
    if (stateOfFile(await findMedia(links.media.get(Number(row.id)))) !== 'same') missing.push(row);
  }
  return missing;
}
/** The number of a row is worth keeping, because menus and other entries point at it, but only while nobody else has it. PostgreSQL counts on its own, so there it also has to be a number already given out. */
async function freeId(table: 'posts' | 'media', id: unknown): Promise<{ id?: number }> {
  if (await get(`SELECT id FROM {${table}} WHERE id = ?`, Number(id))) return {};
  if ((await dialect()) === 'postgres') {
    const row = await get(`SELECT pg_sequence_last_value(pg_get_serial_sequence('{${table}}', 'id')::regclass) AS last`);
    if (Number(row?.last ?? 0) < Number(id)) return {};
  }
  return { id: Number(id) };
}
const digestOf = async (file: string): Promise<string> => {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part as Buffer);
  return hash.digest('hex');
};

async function returnFile(
  row: Row,
  id: number | undefined,
  source: string | undefined,
  actor: number,
  stage: string,
  created: string[],
  replaced: [string, string][],
): Promise<Media | undefined> {
  const here = await findMedia(id);
  let file: string = here?.file ?? row.file;
  if (!uploadIn(dataDir('uploads'), `uploads/${file}`) || !MIME[path.extname(file).slice(1).toLowerCase()]) return undefined;
  // The address belongs to another file by now, so this one gets an address of its own.
  if (!here && (existsSync(place(file)) || (await get('SELECT id FROM {media} WHERE file = ?', file))))
    file = `${file.slice(0, -path.extname(file).length)}-${randomBytes(3).toString('hex')}${path.extname(file)}`;
  const target = place(file);
  if (!existsSync(target)) {
    if (!source) return undefined;
    mkdirSync(path.dirname(target), { recursive: true });
    await copyFile(source, target, constants.COPYFILE_EXCL);
    created.push(target);
  } else if (source && (await digestOf(source)) !== (await digestOf(target))) {
    const old = path.join(stage, randomUUID());
    await copyFile(target, old);
    replaced.push([old, target]);
    await copyFile(source, target);
  }
  // Smaller sizes made from a damaged file, or from another one that had this number.
  const forget = (number: number): void => {
    for (const name of readdirSync(dataDir('cache')))
      if (name.startsWith(`${number}-`)) rmSync(path.join(dataDir('cache'), name), { force: true });
  };
  if (here) {
    if (here.trashed_at) await restoreMedia(here.id);
    await update('media', here.id, { bytes: statSync(target).size });
    forget(here.id);
    return findMedia(here.id);
  }
  const folder = row.folder_id && (await get('SELECT id FROM {media_folders} WHERE id = ?', row.folder_id)) ? Number(row.folder_id) : null;
  const added = await insert('media', {
    ...(await freeId('media', row.id)),
    uuid: row.uuid || randomUUID(),
    file,
    name: row.name,
    mime: row.mime,
    bytes: statSync(target).size,
    width: row.width ?? null,
    height: row.height ?? null,
    alt: row.alt,
    title: row.title,
    caption: row.caption,
    source_url: row.source_url ?? null,
    folder_id: folder,
    user_id: row.user_id && (await get('SELECT id FROM {users} WHERE id = ?', row.user_id)) ? Number(row.user_id) : actor,
    created_at: row.created_at,
    dark_id: row.dark_id && (await get('SELECT id FROM {media} WHERE id = ?', row.dark_id)) ? Number(row.dark_id) : null,
  });
  forget(added);
  return findMedia(added);
}

async function returnPost(
  data: Stored,
  id: number,
  found: Post | undefined,
  links: Links,
  moved: Map<string, string>,
  actor: number,
): Promise<{ post: Post; lost: number }> {
  const row = rows(data, 'posts').find((item) => Number(item.id) === id);
  const type = row && contentType(row.type);
  if (!row || !type) throw new Error('W kopii nie ma tej treści.');
  const language = siteLanguages().includes(row.language) ? row.language : mainLanguage();
  // It exists in the trash before it is filled in, because its fields may point at itself.
  const added = found
    ? 0
    : await insert('posts', {
        ...(await freeId('posts', row.id)),
        uuid: row.uuid || randomUUID(),
        type: row.type,
        status: 'trash',
        title: row.title,
        slug: `${row.slug}-${randomUUID().slice(0, 8)}`,
        content: '',
        excerpt: '',
        language,
        author_id: links.user.get(Number(row.author_id)) ?? actor,
        position: row.position ?? 0,
        comments_open: row.comments_open ?? 1,
        sticky: row.sticky ?? 0,
        created_at: row.created_at,
        updated_at: now(),
      });
  if (added) links.post.set(id, added);
  const lost = new Set<string>();
  const fields = fieldsOf(rows(data, 'post_meta').filter((item) => Number(item.post_id) === id) as any[]).get(id) ?? {};
  const { terms, ...values } = await valuesOf(
    row,
    fields,
    grouped(rows(data, 'term_links')).get(id) ?? [],
    await entryFields(row.type, found?.id ?? added, row.template ?? ''),
    links,
    (kind, number) => lost.add(`${kind}:${number}`),
    moved,
  );
  const kinds = new Map((await all('SELECT id, taxonomy FROM {terms}')).map((term) => [Number(term.id), String(term.taxonomy)]));
  const byName = Object.fromEntries(type.taxonomies.map((name) => [name, terms.filter((term) => kinds.get(term) === name)]));
  if (found) {
    if (found.status === 'trash') await restorePost(found.id);
    const here = (await findPost(found.id))!;
    // Fields added since then are emptied, so the entry looks as it did.
    const emptied = Object.fromEntries(
      Object.keys(await meta(here.id))
        .filter((name) => !name.startsWith('_') && !(name in values.meta))
        .map((name) => [name, null]),
    );
    return {
      post: await savePost(
        { ...values, terms: byName, meta: { ...emptied, ...values.meta }, content: keepNotes(values.content, workingText(here)) },
        here.id,
        actor,
        here.version,
      ),
      lost: lost.size,
    };
  }
  await savePost(
    {
      ...values,
      terms: byName,
      slug: row.slug,
      status: 'draft',
      published_at: row.published_at ?? null,
      password: row.password ?? null,
      closed: row.closed ?? '',
      parent_id: links.post.get(Number(row.parent_id)) ?? null,
    },
    added,
    actor,
  );
  await run('DELETE FROM {revisions} WHERE post_id = ?', added);
  // Language versions find each other again, unless another one took this place meanwhile.
  for (const item of row.translation
    ? rows(data, 'posts').filter((other) => Number(other.translation) === Number(row.translation) && Number(other.id) !== id)
    : []) {
    const sibling = await findPost(links.post.get(Number(item.id)));
    if (!sibling?.translation || sibling.language === language || (await translationOf(sibling, language))) continue;
    await update('posts', added, { translation: sibling.translation });
    break;
  }
  return { post: (await findPost(added))!, lost: lost.size };
}
/** One sentence about what came back. */
export const toldOf = ({ post, media, files, lost }: Returned): string =>
  [
    media
      ? t('Plik „{title}” jest znowu w bibliotece.', { title: media.title })
      : t('Treść „{title}” jest przywrócona.', { title: post!.title || t('(bez tytułu)') }),
    post?.status === 'draft' ? t('Jest szkicem, więc opublikuj ją, gdy będzie gotowa.') : '',
    post && files ? t('Wróciły też jej pliki: {count}.', { count: files }) : '',
    lost ? t('Odnośników do rzeczy, których już nie ma: {count}.', { count: lost }) : '',
  ]
    .filter(Boolean)
    .join(' ');

/** Settings of a copy that differ from those of the site, so one of them can come back without the rest. */
export interface OldOption {
  name: string;
  parts: ReturnType<typeof partsOf>;
  mark: string;
}
const markOfOption = (value: unknown): string =>
  createHash('sha256')
    .update(JSON.stringify(value ?? null))
    .digest('hex')
    .slice(0, 16);
const optionsOf = (data: Stored): Map<string, unknown> =>
  new Map(rows(data, 'options').map((row) => [String(row.name), json<unknown>(row.value, null)]));
export async function optionsIn(archive: Source): Promise<{ created: string; options: OldOption[] }> {
  const data = await storedOf(archive);
  const there = optionsOf(data);
  const names = [...new Set([...there.keys(), ...optionNames()])].filter(isSetting).sort();
  return {
    created: data.created ?? '',
    options: names.flatMap((name) => {
      const now_ = option<unknown>(name, undefined);
      const parts = partsOf(now_, there.has(name) ? there.get(name) : (DEFAULTS as Record<string, unknown>)[name]);
      return parts.length ? [{ name, parts, mark: markOfOption(now_) }] : [];
    }),
  };
}
/** Takes one setting from the copy. `mark` tells which value the person saw as the present one. */
export async function restoreOption(archive: Source, name: string, mark: string): Promise<void> {
  const there = optionsOf(await storedOf(archive));
  if (!isSetting(name)) throw new Error('Nie ma już tego wpisu.');
  if (markOfOption(option<unknown>(name, undefined)) !== mark)
    throw new Error('To ustawienie zmieniło się w międzyczasie. Obejrzyj je jeszcze raz.');
  if (there.has(name)) await setOption(name, there.get(name));
  else await dropOption(name);
}
