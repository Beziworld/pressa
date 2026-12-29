import { CO_AUTHORS, isCoAuthor, keepCoAuthors } from './authors.ts';
import { computed, dropFacts, hasRules, writeFacts, wrongFields } from './facts.ts';
import type { Field } from './fields.ts';
import { can, findUser } from './users.ts';
import { demandLayout, LOCK, mayRearrange } from './layout-lock.ts';
import { entryFields } from './entry-fields.ts';
import { isAgreed, needsApproval } from './approvals.ts';
import { cleanRules, openPart } from './closed.ts';
import {
  holdName,
  isCrossed,
  isInTransaction,
  all,
  count,
  dialect,
  get,
  insert,
  json,
  now,
  run,
  transaction,
  update,
  upsert,
  type Param,
  type Row,
} from './db.ts';
import { applyFilters, doAction } from './hooks.ts';
import {
  labels,
  baseSlug,
  fallbackLanguage,
  homePath,
  language,
  localPath,
  mainLanguage,
  RESERVED_PARTS,
  siteLanguage,
  siteLanguages,
  t,
} from './i18n.ts';
import { remembered } from './memo.ts';
import { option, siteAddress } from './options.ts';
import { contentType, contentTypes, taxonomies, taxonomy } from './types.ts';
import { cleanHtml, forVisitors, localLinks, plain, slugify, trimWords } from './util.ts';
import { openText } from './when.ts';
import { noteWriters, writersOf, type Word } from './writers.ts';

export type Status = 'draft' | 'pending' | 'revise' | 'publish' | 'future' | 'private' | 'trash';
export const STATUS: Record<Status, string> = labels({
  publish: 'Opublikowany',
  future: 'Zaplanowany',
  draft: 'Szkic',
  pending: 'Do przeglądu',
  revise: 'Do poprawy',
  private: 'Prywatny',
  trash: 'W koszu',
});
export interface Post {
  id: number;
  type: string;
  status: Status;
  title: string;
  slug: string;
  content: string;
  excerpt: string;
  author_id: number | null;
  parent_id: number | null;
  position: number;
  featured_id: number | null;
  comments_open: number;
  sticky: number;
  password: string | null;
  template: string | null;
  /** Who may read it: rules divided by commas, or nothing for everybody. */ closed: string;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  language: string;
  translation: number | null;
  uuid: string;
  /** Raised by every save. */
  version: number;
  editor_id: number | null;
  /** The text of the editor, with marks of remarks and suggestions; null when it is the same as `content`. */
  working: string | null;
  /** When the entry goes off the site by itself. */
  expires_at: string | null;
}
/** The text people work on. `content` is what visitors get. */
export const workingText = (post: Pick<Post, 'content' | 'working'>): string => post.working ?? post.content;
export interface Term {
  id: number;
  taxonomy: string;
  name: string;
  slug: string;
  description: string;
  parent_id: number | null;
  language: string;
  translation: number | null;
  uuid: string;
  seo: string | null;
  posts?: number;
}

export const findPost = async (id: number | null | undefined): Promise<Post | undefined> =>
  id ? get<Post>('SELECT * FROM {posts} WHERE id = ?', id) : undefined;
export const meta = async (postId: number): Promise<Record<string, any>> =>
  Object.fromEntries(
    (await all('SELECT name, value FROM {post_meta} WHERE post_id = ?', postId)).map((row) => [row.name, json<unknown>(row.value, null)]),
  );
/** Reads one custom field. */
export async function field<T = any>(name: string, post: Post | number | null | undefined, fallback?: T): Promise<T> {
  const row = post
    ? await get('SELECT value FROM {post_meta} WHERE post_id = ? AND name = ?', typeof post === 'number' ? post : post.id, name)
    : undefined;
  return row ? json(row.value, fallback as T) : (fallback as T);
}
export async function setMeta(postId: number, name: string, value: unknown): Promise<void> {
  await upsert('post_meta', ['post_id', 'name'], { post_id: postId, name, value: JSON.stringify(value ?? null) });
  if (name === CO_AUTHORS) await keepCoAuthors(postId, value);
}

/** First path segments the application serves itself, so content may not take them. */
export const RESERVED = [
  'admin',
  'uploads',
  'api',
  'feed',
  'pressa',
  'sitemap-xml',
  'robots-txt',
  'llms-txt',
  'ads-txt',
  'security-txt',
  ...RESERVED_PARTS,
];

/** Condition for the language of a row; rows without one belong to the main language. */
export const inLanguage = (column: string, code: string): [string, string[]] =>
  code === mainLanguage() ? [`${column} IN (?, '')`, [code]] : [`${column} = ?`, [code]];

/** Content without a language belongs to the main one, so it is labelled before that changes. */
export async function labelLanguage(): Promise<void> {
  for (const table of ['posts', 'terms']) await run(`UPDATE {${table}} SET language = ? WHERE language = ''`, mainLanguage());
}

/** All language versions of an entry or term, the given one included. */
export const translations = async <T extends Post | Term>(item: T): Promise<T[]> =>
  item.translation ? all<T>(`SELECT * FROM {${'taxonomy' in item ? 'terms' : 'posts'}} WHERE translation = ?`, item.translation) : [item];
/** Version of an entry or term in a language; the main one stands for entries without a language. */
export async function translationOf(item: number | null, code: string): Promise<Post | undefined>;
export async function translationOf<T extends Post | Term>(item: T, code: string, table?: 'posts' | 'terms'): Promise<T | undefined>;
export async function translationOf(item: any, code: string): Promise<any> {
  const source = typeof item === 'number' ? await findPost(item) : item;
  if (!source) return undefined;
  return (source.language || mainLanguage()) === code
    ? source
    : (await translations<Post | Term>(source)).find((other) => other.id !== source.id && (other.language || mainLanguage()) === code);
}
/** Joins two rows as versions of the same content. Each language has at most one. */
export async function link(table: 'posts' | 'terms', sourceId: number, id: number, code: string): Promise<void> {
  const source = await get(`SELECT id, language, translation FROM {${table}} WHERE id = ?`, sourceId);
  if (!source) return;
  const group = source.translation ?? source.id;
  const taken =
    (await get(`SELECT 1 AS found FROM {${table}} WHERE translation = ? AND language = ? AND id != ?`, group, code, id)) ||
    (source.language || mainLanguage()) === code;
  if (taken) throw new Error('Ta treść ma już wersję w tym języku.');
  await run(`UPDATE {${table}} SET translation = ? WHERE id IN (?, ?)`, group, source.id, id);
}

export async function uniqueSlug(
  wanted: string,
  type: string,
  id = 0,
  parent: number | null = null,
  code = mainLanguage(),
): Promise<string> {
  const base = slugify(wanted) || 'bez-tytulu';
  const shared = type === 'post' || type === 'page';
  const [filter, codes] = inLanguage('language', code);
  for (let suffix = 1; ; suffix++) {
    const slug = suffix === 1 ? base : `${base}-${suffix}`;
    const taken = shared
      ? await get(
          `SELECT 1 AS found FROM {posts} WHERE slug = ? AND type IN ('post', 'page') AND id != ? AND status != 'trash' AND COALESCE(parent_id, 0) = ? AND ${filter}`,
          slug,
          id,
          parent ?? 0,
          ...codes,
        )
      : await get(
          `SELECT 1 AS found FROM {posts} WHERE slug = ? AND type = ? AND id != ? AND status != 'trash' AND ${filter}`,
          slug,
          type,
          id,
          ...codes,
        );
    const reserved =
      shared &&
      !parent &&
      (RESERVED.includes(slug) ||
        (type !== 'page' && contentTypes().some((item) => item.slug && baseSlug(item.slug, code) === slug)) ||
        taxonomies().some((item) => baseSlug(item.slug, code) === slug));
    if (!taken && !reserved) return slug;
  }
}

/** `translates` is the entry whose language version is being created. */
export interface PostInput extends Partial<
  Omit<Post, 'id' | 'uuid' | 'created_at' | 'updated_at' | 'translation' | 'version' | 'editor_id' | 'working'>
> {
  translates?: number;
  meta?: Record<string, unknown>;
  terms?: Record<string, number[]>;
}

/** Somebody saved the entry after the version this change started from. */
export class StaleVersion extends Error {
  constructor() {
    super(t('Ktoś zapisał tę treść w międzyczasie. Wczytaj ją ponownie i powtórz zmianę.'));
  }
}
/** The largest number that a column takes in every database: a larger one is refused by some, and SQLite stores it but cannot give it back. */
const LARGEST = 2 ** 31 - 1;
/**
 * Saves an entry. With `expected` the change goes in only while the entry still has that version.
 * Without it the given values are laid over whatever is stored, also when another save comes first.
 */
/** `together` are the words of a text written by several people, each with its author. */
export async function savePost(data: PostInput, id?: number, actor?: number, expected?: number, together?: Word[]): Promise<Post> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await writePost(data, id, actor, expected, together);
    } catch (error) {
      if (attempt === 5) throw error;
      // Two saves crossed in the database and it turned this one away; nothing of it has been written.
      if (isCrossed(error) && !isInTransaction()) {
        await new Promise((resolve) => {
          setTimeout(resolve, 10 * 2 ** attempt * Math.random() + 5);
        });
        continue;
      }
      if (!(error instanceof StaleVersion) || expected !== undefined) throw error;
    }
  }
}
async function writePost(data: PostInput, id?: number, actor?: number, expected?: number, together?: Word[]): Promise<Post> {
  const previous = id ? ((await findPost(id)) ?? null) : null;
  const voices = previous ? await writersOf(previous) : [];
  const input = await applyFilters('post.data', data, previous);
  if (id && !previous) throw new Error('Nie ma takiej treści.');
  if (previous && expected !== undefined && previous.version !== expected) throw new StaleVersion();
  const type = previous?.type ?? input.type ?? 'post';
  const definition = contentType(type);
  if (!definition) throw new Error('Nieznany typ treści.');
  const parent = definition.hierarchical
    ? await validParent(input.parent_id === undefined ? (previous?.parent_id ?? null) : input.parent_id, id)
    : null;
  let status = input.status ?? previous?.status ?? 'draft';
  let published = input.published_at === undefined ? (previous?.published_at ?? null) : input.published_at;
  if (status === 'publish' || status === 'future') {
    published ??= now();
    status = published > now() ? 'future' : 'publish';
  }
  if (input.expires_at && (status === 'publish' || status === 'future') && input.expires_at <= (published! > now() ? published! : now()))
    throw new Error('Data wycofania musi być w przyszłości i późniejsza niż publikacja.');
  const code = input.language || previous?.language || mainLanguage();
  if (!siteLanguages().includes(code) && code !== previous?.language) throw new Error('Tego języka nie ma w ustawieniach witryny.');
  if (previous?.translation && code !== previous.language && (await translationOf(previous, code)))
    throw new Error('Ta treść ma już wersję w tym języku.');
  if (actor) {
    const user = (await findUser(actor)) ?? null;
    // Somebody who may not publish without consent hands the entry over instead, whichever way the save came.
    if ((status === 'publish' || status === 'future') && !isAgreed() && needsApproval(user, type)) {
      if (previous?.status === 'publish') throw new Error('Zmiany tej treści wymagają zatwierdzenia. Otwórz ją w edytorze i zapisz.');
      status = 'pending';
    }
    if (user && input.meta)
      for (const field of await entryFields(type, id ?? '', input.template ?? previous?.template ?? ''))
        if (field.roles?.length && field.name in input.meta && !can(user, '*') && !field.roles.includes(user.role))
          delete input.meta[field.name];
    if (user && input.meta && LOCK in input.meta && !mayRearrange(user)) delete input.meta[LOCK];
    if (user && previous && input.content !== undefined)
      demandLayout(user, type, await meta(previous.id), forVisitors(workingText(previous)), forVisitors(cleanHtml(input.content)));
  }
  if (input.author_id && input.author_id !== previous?.author_id && !(await findUser(input.author_id)))
    throw new Error('Nie ma takiego konta.');
  const title = (input.title ?? previous?.title ?? '').trim().slice(0, 500);
  const working = localLinks(cleanHtml(input.content ?? (previous ? workingText(previous) : '')), siteAddress());
  const content = forVisitors(working);
  const values: Row = {
    working: working === content ? null : working,
    type,
    status,
    title,
    slug: await uniqueSlug(input.slug !== undefined ? input.slug || title : (previous?.slug ?? title), type, id, parent, code),
    language: code,
    parent_id: parent,
    published_at: published,
    content,
    excerpt: (input.excerpt ?? previous?.excerpt ?? '').trim(),
    author_id: input.author_id ?? previous?.author_id ?? actor ?? null,
    position: Math.max(-LARGEST, Math.min(LARGEST, Math.trunc(input.position ?? previous?.position ?? 0) || 0)),
    featured_id:
      input.featured_id === undefined
        ? (previous?.featured_id ?? null)
        : input.featured_id && input.featured_id <= LARGEST
          ? input.featured_id
          : null,
    comments_open: Number(input.comments_open ?? previous?.comments_open ?? 1),
    sticky: Number(input.sticky ?? previous?.sticky ?? 0),
    expires_at: input.expires_at === undefined ? (previous?.expires_at ?? null) : input.expires_at || null,
    password: input.password === undefined ? (previous?.password ?? null) : input.password || null,
    closed: input.closed === undefined ? (previous?.closed ?? '') : cleanRules(input.closed),
    template: input.template === undefined ? (previous?.template ?? null) : input.template || null,
    updated_at: now(),
    editor_id: actor ?? null,
  };
  // The address may depend on categories, which change below, so it is noted while it is still the old one.
  const address = previous?.status === 'publish' ? await permalink(previous) : undefined;
  const template = input.template ?? previous?.template ?? '';
  const fresh = !previous || !!input.meta || input.template !== undefined || input.status !== undefined;
  const fields = fresh ? await entryFields(type, id ?? '', template) : [];
  const old = id && fresh ? await meta(id) : {};
  let own_ = { ...old, ...input.meta };
  if (input.meta && hasRules(fields)) {
    own_ = computed(fields, own_);
    const given = new Set(Object.keys(input.meta));
    for (const field of fields)
      if (field.type === 'computed' || field.fields)
        if (JSON.stringify(own_[field.name]) !== JSON.stringify(old[field.name])) input.meta[field.name] = own_[field.name];
    // Fields nobody touches may hold values from before the rule, and must not stop a change of something else.
    const wrong = wrongFields(
      fields.filter((field) => given.has(field.name)),
      own_,
    );
    if (wrong.length) throw new Error(wrong.join(' '));
  }
  const changed = previous
    ? ((Object.keys(values) as (keyof Post)[]).filter((name) => (values[name] ?? null) !== (previous[name] ?? null)) as string[])
    : ['*'];
  for (const [name, value] of Object.entries(input.meta ?? {}))
    if (JSON.stringify(value ?? null) !== JSON.stringify(old[name] ?? null)) changed.push(`meta:${name}`);
  if (previous && input.terms)
    for (const [name, list] of Object.entries(input.terms)) {
      const now_ = (await postTerms(previous.id, name))
        .map((term) => Number(term.id))
        .sort((a, b) => a - b)
        .join();
      if (now_ !== [...new Set(list.map(Number))].sort((a, b) => a - b).join()) changed.push(`terms:${name}`);
    }
  const saved = await transaction(async () => {
    // Others may have taken the address since it was chosen, so it is chosen again once nobody else can.
    if (
      !previous ||
      previous.status === 'trash' ||
      previous.slug !== values.slug ||
      previous.parent_id !== parent ||
      previous.language !== code
    ) {
      await holdName('addresses');
      values.slug = await uniqueSlug(String(values.slug), type, id, parent, code);
    }
    // Holds the row until the end, so two saves can never both count as the next version.
    if (
      previous &&
      !(await run('UPDATE {posts} SET version = version + 1 WHERE id = ? AND version = ?', previous.id, previous.version)).changes
    )
      throw new StaleVersion();
    if (previous) await addRevision(previous, definition.supports.includes('revisions') ? KEEP_REVISIONS : KEEP_HIDDEN);
    const postId = id ?? (await insert('posts', { ...values, created_at: now() }));
    if (id) await update('posts', id, values);
    else if (input.translates) await link('posts', input.translates, postId, code);
    // Links given out before an entry was closed to others do not open it any more.
    if (
      previous &&
      ((values.password && values.password !== previous.password) ||
        (values.closed && values.closed !== previous.closed) ||
        (values.status === 'private' && previous.status !== 'private'))
    )
      await run('DELETE FROM {share_links} WHERE post_id = ?', postId);
    for (const [name, value] of Object.entries(input.meta ?? {})) await setMeta(postId, name, value);
    for (const [name, list] of Object.entries(input.terms ?? {}))
      if (definition.taxonomies.includes(name)) await setTerms(postId, name, list);
    if (previous?.status === 'publish' && previous.slug !== values.slug)
      await setMeta(postId, '_old_slugs', [...new Set([...(await field<string[]>('_old_slugs', postId, [])), previous.slug])]);
    const result = (await findPost(postId))!;
    if (fresh) await writeFacts(result, own_, fields, !!input.meta);
    return result;
  });
  if (definition.supports.includes('revisions') && (!previous || workingText(saved) !== workingText(previous) || together))
    await noteWriters(saved, previous ? { html: workingText(previous), runs: voices } : null, actor ?? null, together).catch((error) =>
      console.error('[writers]', error),
    );
  else if (voices.length) await run('UPDATE {doc_writers} SET version = ? WHERE post_id = ?', saved.version, saved.id);
  // The entry is stored by now, so a trouble with the other side is noted and does not look like a failed save.
  if (input.meta) await mirrorLinks(saved.id, fields, old, own_).catch((error) => console.error('[relations]', error));
  await doAction('post.saved', saved, previous, address, changed);
  if (saved.status === 'publish' && previous?.status !== 'publish') await doAction('post.published', saved);
  return saved;
}
async function validParent(parent: number | null, id?: number): Promise<number | null> {
  let node = await findPost(parent);
  if (!node) return null;
  for (let hops = 0; node; hops++) {
    if (node.id === id || hops > 20) return null;
    node = await findPost(node.parent_id);
  }
  return parent;
}

const KEEP_REVISIONS = 30;
/** Types without a history still keep a few versions, because joining two changes needs their common beginning. */
const KEEP_HIDDEN = 5;
export const SETTINGS = [
  'slug',
  'status',
  'published_at',
  'featured_id',
  'template',
  'password',
  'closed',
  'parent_id',
  'position',
  'comments_open',
  'sticky',
  'author_id',
  'language',
  'expires_at',
] as const;
/** Everything about an entry that a save may change, apart from its text and fields. */
export async function settingsOf(post: Post): Promise<Record<string, unknown>> {
  const linked = await all(
    'SELECT l.term_id, t.taxonomy FROM {term_links} l JOIN {terms} t ON t.id = l.term_id WHERE l.post_id = ? ORDER BY l.term_id',
    post.id,
  );
  const terms: Record<string, number[]> = {};
  for (const row of linked) (terms[row.taxonomy] ??= []).push(Number(row.term_id));
  return { ...Object.fromEntries(SETTINGS.map((name) => [name, post[name]])), terms };
}
async function addRevision(post: Post, keep: number): Promise<void> {
  await insert('revisions', {
    post_id: post.id,
    author_id: post.editor_id ?? post.author_id,
    title: post.title,
    content: workingText(post),
    excerpt: post.excerpt,
    meta: await meta(post.id),
    settings: { ...(await settingsOf(post)), saved_at: post.updated_at },
    writers: JSON.stringify(await writersOf(post)),
    version: post.version,
    created_at: now(),
  });
  const [limit] = await all('SELECT id FROM {revisions} WHERE post_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?', post.id, keep);
  if (limit) await run('DELETE FROM {revisions} WHERE post_id = ? AND id <= ?', post.id, limit.id);
}
/** Earlier versions, the newest first, with the person who saved each and the time of that save. */
export const revisions = async (postId: number): Promise<Row[]> =>
  (
    await all(
      'SELECT r.id, r.version, r.settings, r.created_at, u.name AS author FROM {revisions} r LEFT JOIN {users} u ON u.id = r.author_id WHERE r.post_id = ? ORDER BY r.id DESC',
      postId,
    )
  ).map(({ settings, ...row }) => ({ ...row, author: row.author ?? '', saved_at: json<Row>(settings, {}).saved_at ?? row.created_at }));
export const revision = (postId: number, id: number): Promise<Row | undefined> =>
  get('SELECT * FROM {revisions} WHERE id = ? AND post_id = ?', id, postId);
export async function restoreRevision(postId: number, revisionId: number, actor: number): Promise<Post> {
  const row = await get('SELECT * FROM {revisions} WHERE id = ? AND post_id = ?', revisionId, postId);
  if (!row) throw new Error('Nie ma takiej wersji.');
  return savePost({ title: row.title, content: row.content, excerpt: row.excerpt, meta: json(row.meta, {}) }, postId, actor);
}

/** Changes the state of an entry as a new version, so a form opened before cannot bring the old state back unnoticed. */
const move = (post: Post, values: Row): Promise<void> =>
  transaction(async () => {
    await addRevision(post, contentType(post.type)?.supports.includes('revisions') ? KEEP_REVISIONS : KEEP_HIDDEN);
    await run('UPDATE {posts} SET version = version + 1 WHERE id = ?', post.id);
    await run('UPDATE {doc_writers} SET version = version + 1 WHERE post_id = ? AND version = ?', post.id, post.version);
    await update('posts', post.id, { ...values, updated_at: now() });
  });
export async function trashPost(id: number): Promise<void> {
  const post = await findPost(id);
  if (!post || post.status === 'trash') return;
  await move(post, { status: 'trash' });
  await dropFacts(id);
  await doAction('post.trashed', post);
}
/**
 * Takes an entry out of the trash as a draft. With `asBefore` it gets back the state it had when it
 * went there, and whoever listens to publications hears of one that is on the site again.
 */
export async function restorePost(id: number, asBefore = false): Promise<void> {
  const post = await findPost(id);
  if (post?.status !== 'trash') return;
  const status = asBefore ? await statusBefore(post) : 'draft';
  await move(post, { status, slug: await uniqueSlug(post.slug, post.type, id, post.parent_id, post.language || undefined) });
  await writeFacts({ ...post, status }, await meta(id));
  if (status === 'draft') return;
  const saved = (await findPost(id))!;
  await doAction('post.saved', saved, post, undefined, ['status']);
  if (saved.status === 'publish') await doAction('post.published', saved);
}
/** The state written down when an entry went to the trash; a draft when somebody has saved it since then. */
async function statusBefore(post: Post): Promise<Status> {
  const row = await get('SELECT settings FROM {revisions} WHERE post_id = ? AND version = ? ORDER BY id DESC', post.id, post.version - 1);
  const { status } = json<{ status?: Status }>(row?.settings, {});
  return status && status !== 'trash' && Object.hasOwn(STATUS, status) ? status : 'draft';
}
/**
 * Keeps the other side of two-way relations in step: an entry added here gets this one in its own
 * field, and one removed here loses it. A change is saved only where it is missing, so two sides
 * that follow each other come to rest.
 */
export async function mirrorLinks(id: number, fields: Field[], before: Record<string, any>, after: Record<string, any>): Promise<void> {
  for (const field of fields) {
    if (!field.mirror || !['post', 'relationship'].includes(field.type)) continue;
    const list = (values: Record<string, any>): number[] =>
      [values[field.name] ?? []]
        .flat()
        .map(Number)
        .filter((item) => item > 0 && item !== id);
    const [was, is] = [new Set(list(before)), new Set(list(after))];
    for (const other of new Set([...was, ...is]))
      if (was.has(other) !== is.has(other)) await mirror(other, field.mirror, id, is.has(other));
  }
}
async function mirror(id: number, name: string, other: number, linked: boolean): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const post = await findPost(id);
    const target =
      post && post.status !== 'trash'
        ? (await entryFields(post.type, id, post.template ?? '')).find((field) => field.name === name)
        : undefined;
    if (!post || !target || !['post', 'relationship'].includes(target.type)) return;
    const value = (await meta(id))[name];
    const list = [value ?? []]
      .flat()
      .map(Number)
      .filter((item) => item > 0);
    if (list.includes(other) === linked) return;
    const next = target.type === 'post' ? (linked ? other : null) : linked ? [...list, other] : list.filter((item) => item !== other);
    try {
      await savePost({ meta: { [name]: next } }, id, undefined, post.version);
      return;
    } catch (error) {
      if (!(error instanceof StaleVersion)) throw error;
    }
  }
}
/** With `trashedBefore` the entry goes only if it is still in the trash since then, so one restored a moment ago stays. */
export async function deletePost(id: number, trashedBefore?: string): Promise<boolean> {
  const post = await findPost(id);
  if (!post) return false;
  const { changes } = await (trashedBefore
    ? run("DELETE FROM {posts} WHERE id = ? AND status = 'trash' AND updated_at <= ?", id, trashedBefore)
    : run('DELETE FROM {posts} WHERE id = ?', id));
  if (changes) await doAction('post.deleted', post);
  return changes > 0;
}

/** Publishes everything whose planned date has passed. */
export async function publishDue(): Promise<number> {
  const due = await all<Post>("SELECT * FROM {posts} WHERE status = 'future' AND published_at <= ?", now());
  for (const post of due) {
    const { changes } = await run("UPDATE {posts} SET status = 'publish' WHERE id = ? AND status = 'future'", post.id);
    if (changes) await doAction('post.published', (await findPost(post.id))!);
  }
  return due.length;
}

export interface QueryArgs {
  type?: string | string[];
  status?: Status | Status[];
  /** A term with everything below it; of several, an entry needs only one. */ term?: number | number[];
  termSlug?: string;
  taxonomy?: string;
  author?: number;
  search?: string;
  parent?: number | null;
  ids?: number[];
  exclude?: number[];
  perPage?: number;
  page?: number;
  order?: 'date' | 'title' | 'position' | 'random' | 'updated';
  direction?: 'asc' | 'desc';
  sticky?: boolean;
  /** Leaves out entries with a password. */ open?: boolean;
  year?: number;
  month?: number;
  /** Defaults to the current language on the public site and to all of them elsewhere; null means all. */
  language?: string | null;
  /** The list an address is about, as opposed to lists inside a page. */
  main?: boolean;
  /** More conditions in SQL, where `p` is the entry. Values of visitors belong in `params`, never in the text. */
  only?: { sql: string; params: Param[] }[];
  /** False when nobody needs to know how many entries there are, which saves the work of counting them. */
  total?: boolean;
  /** An own order in SQL, used before `order`. */
  by?: { sql: string; params: Param[] };
}
export interface QueryResult {
  posts: Post[];
  total: number;
  pages: number;
  page: number;
}

/** Entries with the given numbers, in the same order. The conditions apply again, because an entry may have been hidden a moment ago. */
async function byIds(ids: number[], filter: string, params: Param[]): Promise<Post[]> {
  if (!ids.length) return [];
  const found = new Map(
    (await all<Post>(`SELECT p.* ${filter} AND p.id IN (${ids.map(() => '?').join(', ')})`, ...params, ...ids)).map((post) => [
      post.id,
      post,
    ]),
  );
  return ids.flatMap((id) => found.get(id) ?? []);
}

export async function queryPosts(wanted: QueryArgs = {}): Promise<QueryResult> {
  const args = await applyFilters('query.args', wanted);
  const where: string[] = [];
  const params: Param[] = [];
  const inList = (column: string, list: (string | number)[], not = ''): void => {
    where.push(list.length ? `${column} ${not} IN (${list.map(() => '?').join(', ')})` : '1 = 0');
    params.push(...list);
  };
  inList('p.type', [args.type ?? 'post'].flat());
  inList('p.status', [args.status ?? 'publish'].flat());
  const term =
    args.termSlug && args.taxonomy
      ? ((await get('SELECT id FROM {terms} WHERE taxonomy = ? AND slug = ?', args.taxonomy, args.termSlug))?.id ?? -1)
      : args.term;
  if (Array.isArray(term) ? term.length : term) {
    const roots = [term!].flat();
    const tree = (
      await all(
        `WITH RECURSIVE tree AS (SELECT id FROM {terms} WHERE id IN (${roots.map(() => '?').join(', ')}) UNION SELECT t.id FROM {terms} t JOIN tree ON t.parent_id = tree.id) SELECT id FROM tree`,
        ...roots,
      )
    ).map((row) => Number(row.id));
    const list = tree.length ? tree : [-1];
    const marks = list.map(() => '?').join(', ');
    // A small group is quicker to list, and a large one is quicker to check while the newest entries are read.
    const counts = tree.length ? await termCounts() : null;
    const large = list.reduce((sum, id) => sum + (counts?.get(id) ?? 0), 0) > 3000;
    // MySQL turns EXISTS into a join that reads the whole group first, and leaves a count as it is written.
    const [before, after] = (await dialect()) === 'mysql' ? ['(SELECT COUNT(*)', ' > 0'] : ['EXISTS (SELECT 1', ''];
    where.push(
      large
        ? `${before} FROM {term_links} l WHERE l.post_id = p.id AND l.term_id IN (${marks}))${after}`
        : `p.id IN (SELECT post_id FROM {term_links} WHERE term_id IN (${marks}))`,
    );
    params.push(...list);
  }
  if (args.open) where.push("COALESCE(p.password, '') = '' AND p.closed = ''");
  if (args.author) {
    // Few people write together, and the plain condition can use its index.
    if (await isCoAuthor(args.author)) {
      where.push('(p.author_id = ? OR p.id IN (SELECT post_id FROM {co_authors} WHERE user_id = ?))');
      params.push(args.author, args.author);
    } else {
      where.push('p.author_id = ?');
      params.push(args.author);
    }
  }
  if (args.parent !== undefined) {
    where.push('COALESCE(p.parent_id, 0) = ?');
    params.push(args.parent ?? 0);
  }
  const code = args.language === undefined ? (args.ids || args.term ? null : siteLanguage()) : args.language;
  if (code) {
    const [filter, codes] = inLanguage('p.language', code);
    const other = args.language === undefined && siteLanguage() ? fallbackLanguage(code) : '';
    if (other) {
      // An entry of the other language stands in until its translation is on the site.
      const [spare, more] = inLanguage('p.language', other);
      where.push(
        `(${filter} OR (${spare} AND NOT EXISTS (SELECT 1 FROM {posts} o WHERE o.translation = p.translation AND o.language = ? AND o.status = 'publish')))`,
      );
      params.push(...codes, ...more, code);
    } else {
      where.push(filter);
      params.push(...codes);
    }
  }
  if (args.ids) inList('p.id', args.ids);
  if (args.exclude?.length) inList('p.id', args.exclude, 'NOT');
  if (args.year) {
    where.push('p.published_at LIKE ?');
    params.push(`${args.year}-${args.month ? `${String(args.month).padStart(2, '0')}-` : ''}%`);
  }
  for (const word of (args.search ?? '').split(/\s+/).filter(Boolean).slice(0, 8)) {
    const like = `%${word.replace(/[%_!]/g, '!$&')}%`;
    // A match in the text of a protected entry would reveal it word by word.
    where.push(
      "(p.title LIKE ? ESCAPE '!' OR (COALESCE(p.password, '') = '' AND p.closed = '' AND ((p.content LIKE ? ESCAPE '!' AND p.content NOT LIKE '%data-when=%') OR p.excerpt LIKE ? ESCAPE '!')))",
    );
    params.push(like, like, like);
  }
  for (const { sql, params: own_ } of args.only ?? []) {
    where.push(`(${sql})`);
    params.push(...own_);
  }
  const filter = `FROM {posts} p WHERE ${where.join(' AND ')}`;
  const published = [args.status ?? 'publish'].flat().every((status) => status === 'publish');
  const perPage = Math.max(1, args.perPage ?? option('posts_per_page'));
  const page = Math.max(1, args.page ?? 1);
  const total =
    args.total === false
      ? 0
      : await (published && !args.search && !args.only?.length
          ? remembered(`count ${filter} ${JSON.stringify(params)}`, () => count(`SELECT COUNT(*) ${filter}`, ...params))
          : count(`SELECT COUNT(*) ${filter}`, ...params));
  const direction = args.direction ? args.direction.toUpperCase() : args.order === 'title' || args.order === 'position' ? 'ASC' : 'DESC';
  // Only entries that wait for publication may have no date.
  const dated = [args.status ?? 'publish'].flat().every((status) => status === 'publish' || status === 'future');
  const order = {
    date: `${dated ? 'p.published_at' : 'COALESCE(p.published_at, p.created_at)'} ${direction}`,
    title: `p.title ${direction}`,
    position: `p.position ${direction}, p.title`,
    random: (await dialect()) === 'mysql' ? 'RAND()' : 'RANDOM()',
    updated: `p.updated_at ${direction}`,
  }[args.order ?? 'date'];
  const list = (columns: string): Promise<Row[]> =>
    all(
      `SELECT ${columns} ${filter} ORDER BY ${args.sticky ? 'p.sticky DESC, ' : ''}${args.by ? `${args.by.sql}, ` : ''}${order}, p.id DESC LIMIT ? OFFSET ?`,
      ...params,
      ...(args.by?.params ?? []),
      perPage,
      (page - 1) * perPage,
    );
  // Sorting numbers alone is much cheaper than sorting entries together with their texts.
  const posts = (
    perPage > 500
      ? await list('p.*')
      : await byIds(
          (await list('p.id')).map((row) => row.id),
          filter,
          params,
        )
  ) as Post[];
  return {
    posts: args.ids && !args.order ? args.ids.flatMap((id) => posts.filter((post) => post.id === id)) : posts,
    total,
    pages: Math.ceil(total / perPage),
    page,
  };
}

export const findTerm = (id: number): Promise<Term | undefined> => get<Term>('SELECT * FROM {terms} WHERE id = ?', id);
/** How many published entries each term has. */
const termCounts = (): Promise<Map<number, number>> =>
  remembered(
    'terms',
    async () =>
      new Map(
        (
          await all(
            "SELECT l.term_id, COUNT(*) AS posts FROM {term_links} l JOIN {posts} p ON p.id = l.post_id AND p.status = 'publish' GROUP BY l.term_id",
          )
        ).map((row) => [Number(row.term_id), Number(row.posts)]),
      ),
  );
export async function terms(name: string, code: string | null = siteLanguage()): Promise<Term[]> {
  const [filter, codes] = code ? inLanguage('t.language', code) : ['1 = 1', []];
  const [list, counts] = [
    await all<Term>(`SELECT t.* FROM {terms} t WHERE t.taxonomy = ? AND ${filter} ORDER BY t.name`, name, ...codes),
    await termCounts(),
  ];
  return list.map((term) => ({ ...term, posts: counts.get(Number(term.id)) ?? 0 }));
}
export const postTerms = (postId: number, name: string): Promise<Term[]> =>
  all<Term>(
    'SELECT t.* FROM {terms} t JOIN {term_links} l ON l.term_id = t.id WHERE l.post_id = ? AND t.taxonomy = ? ORDER BY t.name',
    postId,
    name,
  );
/** The term an entry belongs to first: the one chosen in its search settings, or the first of the list. */
export async function mainTerm(
  post: Post,
  name = taxonomies().find((item) => item.hierarchical && contentType(post.type)?.taxonomies.includes(item.name))?.name,
): Promise<Term | undefined> {
  if (!name) return undefined;
  const list = await postTerms(post.id, name);
  const chosen = list.length > 1 ? await field<number>('seo_primary', post) : null;
  return list.find((term) => term.id === chosen) ?? list[0];
}
export async function setTerms(postId: number, name: string, list: number[]): Promise<void> {
  const allowed = new Set((await all('SELECT id FROM {terms} WHERE taxonomy = ?', name)).map((row) => row.id as number));
  await run('DELETE FROM {term_links} WHERE post_id = ? AND term_id IN (SELECT id FROM {terms} WHERE taxonomy = ?)', postId, name);
  for (const id of new Set(list)) if (allowed.has(id)) await insert('term_links', { post_id: postId, term_id: id });
}
export async function saveTerm(
  data: {
    taxonomy: string;
    name: string;
    slug?: string;
    description?: string;
    parent_id?: number | null;
    language?: string;
    translates?: number | null;
    seo?: object;
  },
  id?: number,
): Promise<number> {
  if (!taxonomy(data.taxonomy)) throw new Error('Nieznana taksonomia.');
  if (!data.name.trim()) throw new Error('Podaj nazwę.');
  const base = slugify(data.slug || data.name) || 'termin';
  let slug = base;
  for (
    let suffix = 2;
    await get('SELECT 1 AS found FROM {terms} WHERE taxonomy = ? AND slug = ? AND id != ?', data.taxonomy, slug, id ?? 0);
    suffix++
  )
    slug = `${base}-${suffix}`;
  const code = data.language || (id ? (await findTerm(id))?.language : '') || mainLanguage();
  const values = {
    taxonomy: data.taxonomy,
    name: data.name.trim(),
    slug,
    language: code,
    description: data.description ?? '',
    parent_id: data.parent_id && data.parent_id !== id ? data.parent_id : null,
    ...(data.seo ? { seo: JSON.stringify(data.seo) } : {}),
  };
  const previous = id ? ((await findTerm(id)) ?? null) : null;
  const result = await transaction(async () => {
    const saved = id ?? (await insert('terms', values));
    if (id) await update('terms', id, values);
    if (data.translates !== undefined) {
      await run('UPDATE {terms} SET translation = NULL WHERE id = ?', saved);
      if (data.translates && data.translates !== saved) await link('terms', data.translates, saved, code);
    }
    return saved;
  });
  await doAction('term.saved', (await findTerm(result))!, previous);
  return result;
}
/** Finds terms by name and creates the missing ones, for comma separated tag fields. */
export async function termIds(name: string, names: string[], code = mainLanguage()): Promise<number[]> {
  const [filter, codes] = inLanguage('language', code);
  const ids: number[] = [];
  for (const item of names.map((value) => value.trim()).filter(Boolean)) {
    const found = await get(
      `SELECT id FROM {terms} WHERE taxonomy = ? AND (name = ? OR slug = ?) AND ${filter}`,
      name,
      item,
      slugify(item),
      ...codes,
    );
    ids.push(found?.id ?? (await saveTerm({ taxonomy: name, name: item, language: code })));
  }
  return ids;
}
export async function deleteTerm(id: number): Promise<void> {
  const term = await findTerm(id);
  if (!term) return;
  await run('DELETE FROM {terms} WHERE id = ?', id);
  await doAction('term.deleted', term);
}

export const permalink = async (post: Post): Promise<string> => applyFilters('permalink', await address(post), post);
async function address(post: Post): Promise<string> {
  const code = post.language || mainLanguage();
  const front = option('front_page');
  if (front && post.type === 'page' && (post.id === front || (post.translation && (await translationOf(front, code))?.id === post.id)))
    return homePath(code);
  if (post.type === 'page') {
    const parts = [post.slug];
    let parent = await findPost(post.parent_id);
    for (let hops = 0; parent && hops < 20; hops++) {
      parts.unshift(parent.slug);
      parent = await findPost(parent.parent_id);
    }
    return localPath(`/${parts.join('/')}/`, code);
  }
  if (post.type !== 'post') return localPath(`/${baseSlug(contentType(post.type)?.slug || post.type, code)}/${post.slug}/`, code);
  const pattern = option('permalink');
  const [year, month, day] = (post.published_at ?? post.created_at).slice(0, 10).split('-');
  const tags: Record<string, string> = { slug: post.slug, year, month, day, id: String(post.id) };
  if (pattern.includes('%category%')) tags.category = (await mainTerm(post, 'category'))?.slug ?? 'bez-kategorii';
  if (pattern.includes('%author%')) tags.author = (await get('SELECT slug FROM {users} WHERE id = ?', post.author_id))?.slug ?? 'autor';
  return localPath(
    pattern.replace(/%(\w+)%/g, (_, tag: string) => tags[tag] ?? ''),
    code,
  );
}
export const termLink = (term: Term): string =>
  localPath(
    `/${baseSlug(taxonomy(term.taxonomy)?.slug ?? term.taxonomy, term.language || undefined)}/${term.slug}/`,
    term.language || undefined,
  );
export const excerpt = (post: Post, words = 34): Promise<string> =>
  applyFilters(
    'excerpt',
    post.password
      ? t('Ta treść jest chroniona hasłem.')
      : post.excerpt
        ? post.excerpt
        : post.closed && !openPart(post.content)
          ? t('Treść dla osób z dostępem.')
          : trimWords(plain(openText(post.closed ? openPart(post.content) : post.content).replace(/\[[^\]]+\]/g, ' ')), words),
    post,
  );
/** Making a formatter costs far more than using it, and a list asks for the same one with every row. */
const dateFormats = new Map<string, Intl.DateTimeFormat>();
export function formatDate(value: string | null, options?: Intl.DateTimeFormatOptions): string {
  if (!value) return '';
  const wanted = { timeZone: option('timezone'), ...(options ?? { dateStyle: option('date_format') as 'long' }) };
  const key = `${language()}|${JSON.stringify(wanted)}`;
  let format = dateFormats.get(key);
  if (!format) {
    if (dateFormats.size >= 200) dateFormats.clear();
    dateFormats.set(key, (format = new Intl.DateTimeFormat(language(), wanted)));
  }
  return format.format(new Date(value));
}
/** Terms with published entries for a list on the site: the busiest ones when there are more than the limit, by name. */
export async function busyTerms(name: string, limit: number): Promise<Term[]> {
  const used = (await terms(name)).filter((term) => term.posts);
  if (used.length <= limit) return used;
  const chosen = new Set([...used].sort((a, b) => b.posts! - a.posts!).slice(0, limit));
  return used.filter((term) => chosen.has(term));
}
