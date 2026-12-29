import { CHECKED, openPoints } from './checklist.ts';
import { withPatterns } from './patterns.ts';
import { keepNotes } from './merge.ts';
import { findPost, workingText } from './posts.ts';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { tarEntries, tarFile } from './archive.ts';
import { blockTypes, decode } from './blocks.ts';
import { all, dataDir, get, insert, json, now, run, transaction, update } from './db.ts';
import { entryFields } from './entry-fields.ts';
import type { Field } from './fields.ts';
import { holdActions } from './hooks.ts';
import { mainLanguage, siteLanguages, t } from './i18n.ts';
import { localFile } from './file-store.ts';
import { storeFile, type Media } from './media.ts';
import { option } from './options.ts';
import { field, link, meta, savePost, saveTerm, setMeta, STATUS, translationOf, type Post, type Status, type Term } from './posts.ts';
import { idOf, isUuid, pack, refOf, unpack, type Ref } from './references.ts';
import { siteUrl } from './render.ts';
import { contentType, taxonomy } from './types.ts';
import { escapeHtml } from './util.ts';

/**
 * Moves chosen entries with their terms and files between installations, such as a test copy
 * and the live site. Rows meet by their identity, so numbers may differ. Accounts, comments and
 * entries of forms are never part of a package.
 */
const FORMAT = 1;
const LIMIT = 1024 * 1048576;
interface TermData {
  uuid: string;
  taxonomy: string;
  name: string;
  slug: string;
  description: string;
  language: string;
  parent: string | null;
  versions: string[];
  seo?: object;
}
interface MediaData {
  uuid: string;
  file: string;
  name: string;
  alt: string;
  title: string;
  caption: string;
  /** Identifier of the picture for dark pages. */ dark?: string;
}
interface PostData {
  uuid: string;
  type: string;
  status: Status;
  title: string;
  slug: string;
  content: string;
  excerpt: string;
  author: Ref | null;
  parent: string | null;
  position: number;
  featured: Ref | null;
  comments_open: number;
  sticky: number;
  password: string | null;
  closed?: string;
  template: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  language: string;
  versions: string[];
  meta: Record<string, any>;
  terms: string[];
  /** Terms and files the entry needs, such as `term:uuid`. */
  uses: string[];
}
/** `since` is the moment this copy was made from another site; later changes there count as made in both places. */
export interface Package {
  format: number;
  created: string;
  site: string;
  since: string;
  terms: TermData[];
  media: MediaData[];
  posts: PostData[];
}

async function replaceAll(text: string, pattern: RegExp, work: (match: RegExpMatchArray) => Promise<string>): Promise<string> {
  let output = '';
  let position = 0;
  for (const match of text.matchAll(pattern)) {
    output += text.slice(position, match.index) + (await work(match));
    position = match.index + match[0].length;
  }
  return output + text.slice(position);
}
/** Settings of server-rendered blocks may point at terms and files as well. */
export const blocks = (
  html: string,
  change: (fields: Field[], values: Record<string, any>) => Promise<Record<string, any>>,
): Promise<string> =>
  replaceAll(html, /(data-block="([\w-]+)"[^>]*?\sdata-attrs=")([^"]*)"/g, async ([whole, before, name, data]) => {
    try {
      return `${before}${escapeHtml(JSON.stringify(await change(blockTypes().find((block) => block.name === name)?.fields ?? [], JSON.parse(decode(data)))))}"`;
    } catch {
      return whole;
    }
  });
const versionsOf = async (table: 'posts' | 'terms', row: Post | Term): Promise<string[]> =>
  row.translation
    ? (await all(`SELECT uuid FROM {${table}} WHERE translation = ? AND id != ?`, row.translation, row.id)).map((item) => item.uuid)
    : [];
const UPLOAD = /\/uploads\/(\d{4}\/\d{2}\/[\w.-]+)/g;

/** Makes a package from entries; those in the trash are left out. */
/** Identifier of the picture shown on dark pages in the place of another one. */
const darkOf = async (uuid: string): Promise<string> =>
  (await get('SELECT d.uuid FROM {media} m JOIN {media} d ON d.id = m.dark_id WHERE m.uuid = ?', uuid))?.uuid ?? '';
export async function exportContent(ids: number[]): Promise<Buffer> {
  const posts: PostData[] = [];
  // Shared patterns go along, because without them their places would stay empty.
  for (const id of await withPatterns(ids)) {
    const post = await get<Post>("SELECT * FROM {posts} WHERE id = ? AND status != 'trash'", id);
    if (!post) continue;
    const links = await all<Term>('SELECT t.* FROM {terms} t JOIN {term_links} l ON l.term_id = t.id WHERE l.post_id = ?', id);
    const trail = { seen: new Set(links.map((term) => `term:${term.uuid}`)) };
    const values = Object.fromEntries(Object.entries(await meta(id)).filter(([name]) => !name.startsWith('_')));
    for (const [, file] of `${post.content}${JSON.stringify(values)}`.matchAll(UPLOAD)) {
      const item = await get('SELECT uuid FROM {media} WHERE file = ?', file);
      if (item) trail.seen.add(`media:${item.uuid}`);
    }
    posts.push({
      uuid: post.uuid,
      type: post.type,
      status: post.status,
      title: post.title,
      slug: post.slug,
      content: await blocks(post.content, (fields, data) => pack(fields, data, trail)),
      excerpt: post.excerpt,
      author: await refOf('user', post.author_id),
      parent: ((await refOf('post', post.parent_id))?.$post as string) ?? null,
      position: post.position,
      featured: await refOf('media', post.featured_id, trail),
      comments_open: post.comments_open,
      sticky: post.sticky,
      password: post.password,
      closed: post.closed ?? '',
      template: post.template,
      published_at: post.published_at,
      created_at: post.created_at,
      updated_at: post.updated_at,
      language: post.language || mainLanguage(),
      versions: await versionsOf('posts', post),
      meta: await pack(await entryFields(post.type, id, post.template ?? ''), values, trail),
      terms: links.map((term) => term.uuid),
      uses: [],
    });
    for (const mark of [...trail.seen].filter((item) => item.startsWith('media:'))) {
      const dark = await darkOf(mark.slice(6));
      if (dark) trail.seen.add(`media:${dark}`);
    }
    posts.at(-1)!.uses = [...trail.seen].filter((mark) => /^(term|media):/.test(mark)).sort();
  }
  if (!posts.length) throw new Error('Wybierz co najmniej jedną treść.');
  const uses = (kind: string): string[] =>
    [...new Set(posts.flatMap((post) => post.uses))]
      .filter((mark) => mark.startsWith(`${kind}:`))
      .map((mark) => mark.slice(kind.length + 1));
  const terms: TermData[] = [];
  const addTerm = async (id: number | null): Promise<string | null> => {
    const term = id ? await get<Term>('SELECT * FROM {terms} WHERE id = ?', id) : undefined;
    if (!term) return null;
    if (!terms.some((item) => item.uuid === term.uuid)) {
      const parent = await addTerm(term.parent_id);
      terms.push({
        uuid: term.uuid,
        taxonomy: term.taxonomy,
        name: term.name,
        slug: term.slug,
        description: term.description,
        language: term.language || mainLanguage(),
        parent,
        versions: await versionsOf('terms', term),
        seo: json(term.seo, undefined),
      });
    }
    return term.uuid;
  };
  for (const uuid of uses('term')) await addTerm((await get('SELECT id FROM {terms} WHERE uuid = ?', uuid))?.id ?? null);
  const media: Media[] = [];
  for (const uuid of uses('media')) {
    const item = await get<Media>('SELECT * FROM {media} WHERE uuid = ?', uuid);
    if (item && existsSync(await localFile(item).catch(() => ''))) media.push(item);
  }
  const content: Package = {
    format: FORMAT,
    created: now(),
    site: siteUrl(),
    since: option('cloned_at', ''),
    terms,
    media: await Promise.all(
      media.map(async ({ uuid, file, name, alt, title, caption }) => ({
        uuid,
        file,
        name,
        alt,
        title,
        caption,
        dark: (await darkOf(uuid)) || undefined,
      })),
    ),
    posts,
  };
  return gzipSync(
    tarFile([
      { name: 'content.json', data: Buffer.from(JSON.stringify(content)) },
      ...(await Promise.all(
        media.map(async (item) => ({ name: `media/${item.uuid}`, data: await readFile(path.join(dataDir('uploads'), item.file)) })),
      )),
    ]),
  );
}

const isText = (value: unknown): value is string => typeof value === 'string';
function openPackage(archive: Buffer): { content: Package; files: Map<string, Buffer> } {
  let entries: { name: string; data: Buffer }[];
  try {
    entries = [...tarEntries(gunzipSync(archive, { maxOutputLength: LIMIT }))];
  } catch {
    throw new Error('To nie jest paczka z treściami.');
  }
  const main = entries.find((entry) => entry.name === 'content.json');
  let content: Package | null = null;
  try {
    content = main ? (JSON.parse(main.data.toString()) as Package) : null;
  } catch {
    content = null;
  }
  const whole =
    content?.format === FORMAT &&
    [content.posts, content.terms, content.media].every(
      (list) =>
        Array.isArray(list) &&
        list.every((item) => item && isUuid(item.uuid)) &&
        new Set(list.map((item) => item.uuid)).size === list.length,
    ) &&
    content.posts.every(
      (post) =>
        [post.type, post.title, post.slug, post.content, post.excerpt, post.language, post.updated_at].every(isText) &&
        Object.hasOwn(STATUS, post.status) &&
        post.status !== 'trash' &&
        [post.terms, post.versions, post.uses].every((list) => Array.isArray(list) && list.every(isText)) &&
        !!post.meta &&
        typeof post.meta === 'object' &&
        Object.keys(post.meta).every((name) => /^[^_\s][^\s]{0,189}$/.test(name) && !['constructor', 'prototype'].includes(name)),
    ) &&
    content.terms.every((term) => [term.taxonomy, term.name, term.slug, term.language].every(isText) && Array.isArray(term.versions)) &&
    content.media.every((item) => isText(item.name) && isText(item.file));
  if (!content || !whole) throw new Error('Paczka jest uszkodzona albo pochodzi z innej wersji.');
  return {
    content,
    files: new Map(entries.filter((entry) => entry.name.startsWith('media/')).map((entry) => [entry.name.slice(6), entry.data])),
  };
}

/** `both`: changed here since the copy was made, so taking the package would lose that change. */
export type Fate = 'new' | 'update' | 'same' | 'both' | 'refused';
export interface PlanItem {
  uuid: string;
  title: string;
  type: string;
  fate: Fate;
  reason: string;
}
async function planOf(content: Package): Promise<PlanItem[]> {
  return Promise.all(
    content.posts.map(async (post): Promise<PlanItem> => {
      const item = { uuid: post.uuid, title: post.title, type: contentType(post.type)?.singular ?? post.type, reason: '' };
      if (!contentType(post.type)) return { ...item, fate: 'refused', reason: t('Nie ma tu typu treści {type}.', { type: post.type }) };
      if (!siteLanguages().includes(post.language))
        return { ...item, fate: 'refused', reason: t('Witryna nie ma języka {language}.', { language: post.language }) };
      const here = await get<Post>('SELECT * FROM {posts} WHERE uuid = ?', post.uuid);
      if (!here) return { ...item, fate: 'new' };
      if (here.type !== post.type) return { ...item, fate: 'refused', reason: t('Tutaj ta treść ma inny typ.') };
      if (here.updated_at === post.updated_at) return { ...item, fate: 'same' };
      if ((here.language || mainLanguage()) !== post.language && (await translationOf(here, post.language)))
        return { ...item, fate: 'refused', reason: t('Ta treść ma już wersję w tym języku.') };
      const synced = await field<string>('_synced', here, '');
      if (synced && post.updated_at < synced)
        return { ...item, fate: 'both', reason: t('W paczce jest starsza wersja niż ostatnio przeniesiona.') };
      return { ...item, fate: here.updated_at > (synced || content.since || post.updated_at) ? 'both' : 'update' };
    }),
  );
}
export const planImport = async (archive: Buffer): Promise<PlanItem[]> => planOf(openPackage(archive).content);

export interface ImportReport {
  added: number;
  changed: number;
  skipped: number;
  files: number;
  lost: number;
  /** Entries that wait for points of the list before publishing. */ held: number;
}
/** Takes the package in as a whole or not at all. Entries changed in both places are replaced only on request; the replaced text stays in their history. */
export async function importContent(archive: Buffer, actor: number, replace = false): Promise<ImportReport> {
  const { content, files } = openPackage(archive);
  const trail = { lost: new Set<string>(), known: new Map<string, number>() };
  const report: ImportReport = { added: 0, changed: 0, skipped: 0, files: 0, lost: 0, held: 0 };
  const stored: string[] = [];
  try {
    await holdActions(() =>
      transaction(async () => {
        const plan = new Map((await planOf(content)).map((item) => [item.uuid, item.fate]));
        const posts = content.posts.filter((post) => ['new', 'update', ...(replace ? ['both'] : [])].includes(plan.get(post.uuid)!));
        report.skipped = content.posts.length - posts.length;
        // Entries that stay out do not bring their terms and files either.
        const needed = new Set(posts.flatMap((post) => [...post.uses, ...post.terms.map((uuid) => `term:${uuid}`)]));
        for (const term of content.terms.toReversed())
          if (needed.has(`term:${term.uuid}`) && term.parent) needed.add(`term:${term.parent}`);
        for (const term of content.terms)
          if (needed.has(`term:${term.uuid}`)) {
            const id = await takeTerm(term, trail.known);
            if (id) trail.known.set(`term:${term.uuid}`, id);
          }
        const addresses = new Map<string, string>();
        for (const item of content.media) {
          let here = await get<Media>('SELECT * FROM {media} WHERE uuid = ?', item.uuid);
          const bytes = needed.has(`media:${item.uuid}`) ? files.get(item.uuid) : undefined;
          if (!here && bytes) {
            here = await storeFile(item.name, bytes, actor, { alt: item.alt, title: item.title, caption: item.caption });
            stored.push(here.file);
            await update('media', here.id, { uuid: item.uuid });
            report.files++;
          }
          if (here) addresses.set(item.file, here.file);
        }
        // Only files that have just come get their pair, so a choice made here is never changed.
        for (const item of content.media) {
          if (!item.dark || !stored.includes(addresses.get(item.file) ?? '')) continue;
          const dark = await get('SELECT id FROM {media} WHERE uuid = ?', item.dark);
          if (dark) await run('UPDATE {media} SET dark_id = ? WHERE uuid = ?', dark.id, item.uuid);
        }
        // Every entry exists before any is filled in, because they may point at each other.
        for (const post of posts) {
          if (plan.get(post.uuid) !== 'new') continue;
          const author = (await idOf('user', post.author)) ?? actor;
          await insert('posts', {
            uuid: post.uuid,
            type: post.type,
            status: 'draft',
            title: post.title.slice(0, 500),
            slug: `${post.slug}-${randomUUID().slice(0, 8)}`,
            content: '',
            excerpt: '',
            author_id: author,
            language: post.language,
            created_at: post.created_at || now(),
            updated_at: now(),
          });
        }
        const relocate = (value: string): string =>
          value.replace(UPLOAD, (whole, file: string) => (addresses.has(file) ? `/uploads/${addresses.get(file)}` : whole));
        for (const post of posts) {
          const id = (await idOf('post', { $post: post.uuid }, trail))!;
          const fresh = plan.get(post.uuid) === 'new';
          const names = contentType(post.type)!.taxonomies;
          const links = await Promise.all(
            post.terms
              .map((uuid) => trail.known.get(`term:${uuid}`))
              .filter((term) => term !== undefined)
              .map((term) => get<Term>('SELECT * FROM {terms} WHERE id = ?', term)),
          );
          const incoming = relocate(await blocks(post.content, (fields, values) => unpack(fields, values, {}, trail)));
          const here = (await findPost(id))!;
          // The same text keeps the remarks and suggestions that wait here; a new one keeps remarks on blocks that stay.
          const content = incoming === here.content ? workingText(here) : keepNotes(incoming, workingText(here));
          // Ticks stay on the other site, so whatever would go public here waits for somebody to check it.
          const held =
            here.status !== 'publish' &&
            ['publish', 'future'].includes(post.status) &&
            openPoints(post.type, await field<string[]>(CHECKED, here, [])).length > 0;
          if (held) report.held++;
          await savePost(
            {
              status: held ? 'pending' : post.status,
              language: post.language,
              author_id: (await idOf('user', post.author)) ?? undefined,
              title: post.title,
              slug: post.slug,
              content,
              excerpt: post.excerpt,
              parent_id: post.parent ? await idOf('post', { $post: post.parent }, trail) : null,
              position: post.position,
              featured_id: await idOf('media', post.featured, trail),
              comments_open: post.comments_open,
              sticky: post.sticky,
              password: post.password,
              closed: post.closed ?? '',
              template: post.template,
              published_at: post.published_at,
              meta: JSON.parse(
                relocate(
                  JSON.stringify(await unpack(await entryFields(post.type, id, post.template ?? ''), post.meta, await meta(id), trail)),
                ),
              ),
              terms: Object.fromEntries(
                names.map((name) => [name, links.filter((term) => term?.taxonomy === name).map((term) => term!.id)]),
              ),
            },
            id,
            actor,
          );
          await join('posts', id, post.versions, post.language);
          if (fresh) await run('DELETE FROM {revisions} WHERE post_id = ?', id);
          await setMeta(id, '_synced', post.updated_at);
          await update('posts', id, { updated_at: post.updated_at });
          report[fresh ? 'added' : 'changed']++;
        }
      }),
    );
  } catch (error) {
    // The database has gone back, so nothing points at these files any more.
    for (const file of stored) rmSync(path.join(dataDir('uploads'), file), { force: true });
    throw error;
  }
  report.lost = trail.lost.size;
  return report;
}
async function takeTerm(term: TermData, known: Map<string, number>): Promise<number | null> {
  const here = await get('SELECT id FROM {terms} WHERE uuid = ?', term.uuid);
  if (here) return here.id;
  if (!taxonomy(term.taxonomy) || !siteLanguages().includes(term.language)) return null;
  // A term of the same address is the same term to the reader, even when both sites made it on their own.
  const twin = await get('SELECT id, language FROM {terms} WHERE taxonomy = ? AND slug = ?', term.taxonomy, term.slug);
  if (twin && (twin.language || mainLanguage()) === term.language) return twin.id;
  const id = await saveTerm({
    taxonomy: term.taxonomy,
    name: term.name,
    slug: term.slug,
    description: term.description,
    language: term.language,
    seo: term.seo,
    parent_id: term.parent ? (known.get(`term:${term.parent}`) ?? null) : null,
  });
  await update('terms', id, { uuid: term.uuid });
  await join('terms', id, term.versions, term.language);
  return id;
}
/** Joins a row with its other language versions that exist here. */
async function join(table: 'posts' | 'terms', id: number, versions: string[], language: string): Promise<void> {
  const row = await get(`SELECT translation FROM {${table}} WHERE id = ?`, id);
  if (row?.translation) return;
  for (const uuid of versions) {
    const other = await get(`SELECT id FROM {${table}} WHERE uuid = ? AND id != ?`, uuid, id);
    if (
      other &&
      (await link(table, other.id, id, language).then(
        () => true,
        () => false,
      ))
    )
      return;
  }
}

/** Keeps an uploaded package between the preview and the import. */
export function keepUpload(data: Buffer): string {
  const folder = dataDir('transfer');
  for (const name of readdirSync(folder))
    if (statSync(path.join(folder, name)).mtimeMs < Date.now() - 36e5) rmSync(path.join(folder, name), { force: true });
  const token = randomUUID();
  writeFileSync(path.join(folder, token), data, { mode: 0o600 });
  return token;
}
export function takeUpload(token: string): Buffer {
  const file = path.join(dataDir('transfer'), token);
  if (!/^[0-9a-f-]{36}$/.test(token) || !existsSync(file)) throw new Error('Wgrany plik wygasł. Wybierz go ponownie.');
  return readFileSync(file);
}
