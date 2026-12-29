import { randomBytes } from 'node:crypto';
import { AI_USED } from './ai-used.ts';
import { levelOf, reaches } from './doc-access.ts';
import { addNote } from './notes.ts';
import { markWords } from './words-in.ts';
import { authorsOf, linksOf } from './authors.ts';
import { noteAssistant, type Step } from './undo.ts';
import { demandChecklist } from './checklist.ts';
import { allows, canCreate, canDelete, canEdit } from './access.ts';
import { record } from './activity.ts';
import { isShut, mayRead } from './closed.ts';
import { withoutInner } from './fields.ts';
import { postBoxes } from './plugins.ts';
import { all } from './db.ts';
import { Frozen, frozenText } from './freeze.ts';
import { authorPath, isLanguage, isMultilingual, mainLanguage, siteLanguages, t } from './i18n.ts';
import { folderExists, listFolders } from './folders.ts';
import { findMedia, listMedia, mediaUrl, storeFile, type Media } from './media.ts';
import { option } from './options.ts';
import {
  excerpt,
  findPost,
  meta,
  permalink,
  postTerms,
  queryPosts,
  savePost,
  StaleVersion,
  STATUS,
  termLink,
  terms,
  translations,
  trashPost,
  workingText,
  type Post,
  type PostInput,
  type Status,
  type Term,
} from './posts.ts';
import { contentHtml, siteUrl } from './render.ts';
import { byWords } from './search.ts';
import { tokenUser } from './tokens.ts';
import type { Area } from './key-scope.ts';
import { contentTypes, taxonomies, type ContentType } from './types.ts';
import { can, findUser, type KnownCapability, type User } from './users.ts';
import { escapeHtml } from './util.ts';

/**
 * Operations shared by the REST API, GraphQL and the server for AI assistants. Every rule about
 * who may see or change something is here, so the three entrances cannot differ.
 */
export class Refusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export interface Access {
  user: User | null;
  writes: boolean;
  via: string;
  address: string;
  /** The key may change only what visitors do not see yet. */ drafts?: boolean;
  /** Parts of the site the key works in; none given means all of them. */ areas?: Area[];
  /** Name of the key or application, for the log. */ key?: string;
}
const NOT_FOUND = 'Nie znaleziono zasobu.';
const FORBIDDEN = 'Nie masz uprawnień do tej operacji.';

/** Reads the key of a request. Cookies of the panel are never accepted here. */
export async function authenticate(
  request: Request,
  address: string,
  via: string,
  capability: KnownCapability = 'use_api',
): Promise<Access> {
  const header = request.headers.get('authorization');
  const found = await tokenUser(header);
  if (header && !found) throw new Refusal(401, 'Klucz API jest nieprawidłowy albo wygasł.');
  // An application let in by a person was let in as an assistant and nothing else.
  if (found?.client && via !== 'MCP') throw new Refusal(401, 'Klucz API jest nieprawidłowy albo wygasł.');
  if (found && !can(found.user, capability)) throw new Refusal(403, 'Rola tego konta nie pozwala na takie połączenie.');
  if (!found) return { user: null, writes: false, via, address };
  const { user, writes, drafts, areas, name } = found;
  return { user, writes, via, address, drafts, areas, key: name };
}
export const covers = (access: Access, area: Area): boolean => !access.areas?.length || access.areas.includes(area);
/** Refuses a key that was made for other parts of the site. */
export function within(access: Access, area: Area): void {
  if (!covers(access, area)) throw new Refusal(403, 'Ten klucz API nie obejmuje tej części witryny.');
}
export function writer(access: Access, area?: Area): User {
  if (!access.user) throw new Refusal(401, 'Ta operacja wymaga klucza API.');
  if (!access.writes) throw new Refusal(403, 'Ten klucz API pozwala tylko czytać.');
  if (area) within(access, area);
  return access.user;
}
/** For changes that visitors see at once. */
export function publisher(access: Access, area?: Area): User {
  const user = writer(access, area);
  if (access.drafts) throw new Refusal(403, 'Ten klucz API pozwala tylko przygotowywać szkice. Tę zmianę od razu zobaczyliby goście.');
  return user;
}
/** Whether people outside see an entry, or will on a set date. */
const isOut = (post: Post): boolean => post.status === 'publish' || post.status === 'future';
/** Turns an error into what the caller may learn; anything unexpected stays in the log of the server. */
export function explain(error: unknown): { status: number; message: string } {
  if (error instanceof Frozen) return { status: error.status, message: frozenText() };
  if (error instanceof Refusal) return { status: error.status, message: t(error.message) };
  if (error instanceof Error && error.constructor === Error && !('code' in error)) return { status: 422, message: t(error.message) };
  console.error('[api]', error);
  return { status: 500, message: t('Coś poszło nie tak.') };
}
export const note = (access: Access, text: string): Promise<void> =>
  record(access.user!, `${access.via}${access.key ? ` (${access.key})` : ''}: ${text}`, `/api/${access.via.toLowerCase()}`, access.address);

/** Keeps what an assistant has done, with the way back. Other programs work without a person watching and have the ordinary log. */
export const keepAct = async (access: Access, tool: string, label: string, steps: Step[]): Promise<void> => {
  if (access.via === 'MCP' && access.user) await noteAssistant(access.user, tool, label, steps);
};
/** The present values of what an update is about to change. */
async function valuesBefore(post: Post, data: PostInput): Promise<PostInput> {
  const { terms: taxonomies_, meta: fields, translates: _, ...rest } = data;
  const old = fields ? await meta(post.id) : {};
  return {
    ...Object.fromEntries(Object.keys(rest).map((name) => [name, post[name as keyof Post]])),
    ...(data.status === undefined ? {} : { published_at: post.published_at }),
    ...(taxonomies_
      ? {
          terms: Object.fromEntries(
            await Promise.all(
              Object.keys(taxonomies_).map(async (name) => [name, (await postTerms(post.id, name)).map((term) => term.id)]),
            ),
          ),
        }
      : {}),
    ...(fields ? { meta: Object.fromEntries(Object.keys(fields).map((name) => [name, old[name] ?? null])) } : {}),
  };
}

export const mediaJson = (media: Media) => ({
  id: media.id,
  url: siteUrl(mediaUrl(media)),
  title: media.title,
  alt: media.alt,
  type: media.mime,
  width: media.width,
  height: media.height,
  folder: media.folder_id,
  ai: media.ai ?? '',
});
export const termJson = (term: Term) => ({
  id: term.id,
  name: term.name,
  slug: term.slug,
  description: term.description,
  parent: term.parent_id,
  taxonomy: term.taxonomy,
  language: term.language || mainLanguage(),
  url: siteUrl(termLink(term)),
  ...(term.posts === undefined ? {} : { entries: term.posts }),
});
export const authorJson = (user: User) => ({
  id: user.id,
  name: user.name,
  slug: user.slug,
  bio: user.bio,
  job: user.job,
  links: linksOf(user).map((link) => link.url),
  url: siteUrl(authorPath(user.slug)),
});
export const typeOf = (name: string): ContentType => {
  const type = contentTypes().find((item) => item.name === name);
  if (!type) throw new Refusal(404, NOT_FOUND);
  return type;
};

export const about = () => ({
  title: option('site_title'),
  tagline: option('tagline'),
  url: siteUrl('/'),
  languages: siteLanguages(),
  types: contentTypes().map((type) => ({ name: type.name, label: type.label, taxonomies: type.taxonomies })),
  taxonomies: taxonomies().map((item) => ({ name: item.name, label: item.label })),
});

/** Parts of an entry read only when somebody asks for them. */
export const entryParts = (access: Access, post: Post) => {
  // Protected entries are listed without their content and fields; accounts that may edit them see everything.
  const locked = !!post.password && !canEdit(access.user, post);
  const mayAll = async (): Promise<boolean> => !locked && mayRead(post, access.user);
  return {
    url: async () => siteUrl(await permalink(post)),
    excerpt: async () => excerpt(post),
    author: async () => {
      const author = await findUser(post.author_id);
      return author ? { id: author.id, name: author.name } : null;
    },
    authors: async () => (await authorsOf(post)).map((author) => ({ id: author.id, name: author.name })),
    image: async () => {
      const media = await findMedia(post.featured_id);
      return media ? mediaJson(media) : null;
    },
    terms: async () =>
      Object.fromEntries(
        await Promise.all(
          typeOf(post.type).taxonomies.map(async (name) => [name, (await postTerms(post.id, name)).map(termJson)] as const),
        ),
      ),
    translations: async (): Promise<Record<string, number>> =>
      Object.fromEntries(
        (isMultilingual() ? await translations(post) : [])
          .filter((item) => item.id !== post.id && (item.status === 'publish' || canEdit(access.user, item)))
          .map((item) => [item.language || mainLanguage(), item.id]),
      ),
    content: async () => (locked ? null : contentHtml(post, access.user)),
    source: async () => (canEdit(access.user, post) ? workingText(post) : null),
    fields: async () => {
      if (!(await mayAll())) return {};
      const values = Object.fromEntries(Object.entries(await meta(post.id)).filter(([name]) => !name.startsWith('_')));
      return canEdit(access.user, post)
        ? values
        : withoutInner(
            postBoxes(post.type, post.template ?? '').flatMap((box) => box.fields),
            values,
          );
    },
  };
};
export const entryBase = (post: Post) => ({
  id: post.id,
  type: post.type,
  status: post.status,
  title: post.title,
  slug: post.slug,
  language: post.language || mainLanguage(),
  protected: isShut(post),
  published_at: post.published_at,
  expires_at: post.expires_at,
  updated_at: post.updated_at,
  parent: post.parent_id,
  version: post.version,
});
export async function entryJson(access: Access, post: Post, full: boolean): Promise<Record<string, unknown>> {
  const { content, source, fields, ...rest } = entryParts(access, post);
  const parts = { ...rest, ...(full ? { content, fields, ...(canEdit(access.user, post) ? { source } : {}) } : {}) };
  return {
    ...entryBase(post),
    ...Object.fromEntries(await Promise.all(Object.entries(parts).map(async ([name, read]) => [name, await read()]))),
  };
}

export interface ListInput {
  type: string;
  search?: string;
  term?: number | number[];
  author?: number;
  page?: number;
  per_page?: number;
  sort?: string;
  order?: string;
  status?: string;
  language?: string;
}
export async function listEntries(access: Access, input: ListInput) {
  within(access, 'content');
  typeOf(input.type);
  const status = input.status || 'publish';
  if (status !== 'publish' && !(Object.hasOwn(STATUS, status) && canCreate(access.user, input.type))) throw new Refusal(403, FORBIDDEN);
  const own = status !== 'publish' && !allows(access.user, 'others', input.type) ? access.user!.id : undefined;
  const sort = input.sort ?? 'date';
  return queryPosts(
    await byWords({
      type: input.type,
      search: input.search ?? '',
      term: input.term ?? undefined,
      author: own ?? input.author ?? undefined,
      page: Math.max(1, Math.floor(input.page ?? 1)),
      perPage: Math.min(100, Math.max(1, Math.floor(input.per_page ?? 10))),
      ...(status === 'publish' ? {} : { status: status as Status }),
      ...(isLanguage(input.language) ? { language: input.language } : {}),
      order: sort === 'title' || sort === 'position' || sort === 'updated' ? sort : 'date',
      direction: input.order === 'asc' ? 'asc' : 'desc',
    }),
  );
}
/** Finds an entry by its number, or a published one by its slug. */
export async function findEntry(access: Access, type: string, key: string | number): Promise<Post> {
  within(access, 'content');
  typeOf(type);
  const id = /^\d+$/.test(String(key))
    ? Number(key)
    : (await all("SELECT id FROM {posts} WHERE slug = ? AND type = ? AND status = 'publish'", String(key), type))[0]?.id;
  const post = await findPost(id);
  if (!post || post.type !== type || (post.status !== 'publish' && !canEdit(access.user, post))) throw new Refusal(404, NOT_FOUND);
  return post;
}

const TEXTS = ['title', 'slug', 'content', 'excerpt', 'password', 'closed', 'template'] as const;
/** Builds the input of an entry from outside data, within the permissions of the account. */
function entryInput(body: Record<string, unknown>, type: ContentType, { user: who, drafts }: Access, previous?: Post): PostInput {
  const user = who!;
  const data: PostInput = {};
  const wrong = (name: string): Refusal => new Refusal(422, t('Pole „{name}” ma nieprawidłową wartość.', { name }));
  const given = (name: string): boolean => body[name] !== undefined;
  const id = (name: string): number | null => {
    const value = body[name];
    if (value !== null && (!Number.isInteger(value) || Number(value) < 1)) throw wrong(name);
    return value as number | null;
  };
  for (const name of TEXTS) {
    if (!given(name)) continue;
    if (typeof body[name] !== 'string') throw wrong(name);
    data[name] = body[name] as string;
  }
  if (given('image')) data.featured_id = id('image');
  if (given('parent')) data.parent_id = id('parent');
  if (given('comments_open')) data.comments_open = body.comments_open ? 1 : 0;
  if (given('published_at')) {
    if (typeof body.published_at !== 'string' || !Number.isFinite(Date.parse(body.published_at))) throw wrong('published_at');
    data.published_at = new Date(body.published_at).toISOString();
  }
  if (given('expires_at')) {
    if (body.expires_at !== null && (typeof body.expires_at !== 'string' || !Number.isFinite(Date.parse(body.expires_at))))
      throw wrong('expires_at');
    data.expires_at = body.expires_at === null ? null : new Date(body.expires_at as string).toISOString();
  }
  if (given('author') && allows(user, 'others', type.name)) data.author_id = id('author');
  if (given('language') && !previous) {
    if (!isLanguage(body.language) || !siteLanguages().includes(body.language)) throw wrong('language');
    data.language = body.language;
  }
  if (given('translates') && !previous) data.translates = id('translates') ?? undefined;
  if (given('terms')) {
    const lists = body.terms;
    if (!lists || typeof lists !== 'object') throw wrong('terms');
    data.terms = Object.fromEntries(
      Object.entries(lists).map(([name, list]) => {
        if (!type.taxonomies.includes(name) || !Array.isArray(list) || !list.every(Number.isInteger)) throw wrong(`terms.${name}`);
        return [name, list as number[]];
      }),
    );
  }
  if (given('fields')) {
    const fields = body.fields;
    if (
      !fields ||
      typeof fields !== 'object' ||
      Array.isArray(fields) ||
      Object.keys(fields).some((name) => !/^[a-z][a-z0-9_]{0,60}$/.test(name))
    )
      throw wrong('fields');
    data.meta = fields as Record<string, unknown>;
  }
  if (given('status')) {
    const status = body.status as Status;
    if (!Object.hasOwn(STATUS, String(status)) || status === 'trash' || status === 'future') throw wrong('status');
    data.status = (allows(user, 'publish', type.name) && !drafts) || status === 'draft' ? status : 'pending';
  }
  return data;
}
export async function createEntry(access: Access, name: string, body: Record<string, unknown>): Promise<Post> {
  const user = writer(access, 'content');
  const type = typeOf(name);
  if (!canCreate(user, name)) throw new Refusal(403, FORBIDDEN);
  const data = entryInput(body, type, access);
  if (data.translates) {
    const source = await findPost(data.translates);
    if (!source || source.type !== name || !canEdit(user, source)) throw new Refusal(404, NOT_FOUND);
  }
  // The list is for people to tick in the panel, so a program can prepare an entry but not skip it.
  await demandChecklist(name, undefined, data.status);
  if (access.via === 'MCP') data.meta = { [AI_USED]: 'made', ...data.meta };
  const post = await savePost({ author_id: user.id, ...data, type: name }, undefined, user.id);
  await keepAct(access, 'create_entry', t('dodano „{title}”', { title: post.title }), [{ what: 'untrash', id: post.id }]);
  await note(access, t('dodano „{title}”', { title: post.title }));
  return post;
}
export async function updateEntry(access: Access, name: string, id: string | number, body: Record<string, unknown>): Promise<Post> {
  const user = writer(access, 'content');
  const post = await findEntry(access, name, id);
  if (!canEdit(user, post) || post.status === 'trash') throw new Refusal(403, FORBIDDEN);
  if (isOut(post)) publisher(access);
  if (body.version !== undefined && !Number.isInteger(body.version))
    throw new Refusal(422, t('Pole „{name}” ma nieprawidłową wartość.', { name: 'version' }));
  const data = entryInput(body, typeOf(name), access, post);
  await demandChecklist(name, post, data.status);
  const before = await valuesBefore(post, data);
  const saved = await savePost(data, post.id, user.id, body.version as number | undefined).catch((error) => {
    throw error instanceof StaleVersion ? new Refusal(409, error.message) : error;
  });
  await keepAct(access, 'update_entry', t('zmieniono „{title}”', { title: saved.title }), [
    { what: 'post', id: post.id, version: saved.version, before },
  ]);
  await note(access, t('zmieniono „{title}”', { title: saved.title }));
  return saved;
}
/**
 * Puts a change into a text as a suggestion, which a person accepts or rejects in the editor.
 * Visitors see nothing of it. The words have to stand in one place and in one piece.
 */
export async function suggestChange(
  access: Access,
  name: string,
  id: string | number,
  { find, replace = '', why = '' }: { find?: unknown; replace?: unknown; why?: unknown },
): Promise<{ suggestion: string; entry: number }> {
  const user = writer(access, 'content');
  typeOf(name);
  const post = await findPost(Number(id) || null);
  if (!post || post.type !== name) throw new Refusal(404, NOT_FOUND);
  if (post.status === 'trash' || !reaches(await levelOf(user, post), 'suggest')) throw new Refusal(403, FORBIDDEN);
  const [was, now_] = [String(find ?? ''), String(replace ?? '')];
  if (!was.trim()) throw new Refusal(422, t('Podaj fragment, który trzeba zmienić.'));
  const mark = randomBytes(5).toString('hex').slice(0, 8);
  const label = `data-by="${escapeHtml(t('Asystent AI ({name})', { name: user.name }))}" data-at="${new Date().toISOString()}"`;
  const html = markWords(
    workingText(post),
    was,
    (words) =>
      `<del data-suggest="removed:${mark}" ${label}>${words}</del>${now_ ? `<ins data-suggest="added:${mark}" ${label}>${escapeHtml(now_)}</ins>` : ''}`,
  );
  if (html === null)
    throw new Refusal(422, t('Ten fragment musi wystąpić w treści dokładnie raz, w jednym akapicie i bez innych sugestii.'));
  const saved = await savePost({ content: html }, post.id, user.id, post.version).catch((error) => {
    throw error instanceof StaleVersion ? new Refusal(409, error.message) : error;
  });
  if (String(why ?? '').trim()) await addNote(saved, user, String(why), null, { suggestion: mark, quote: now_ || was });
  await note(access, t('zaproponowano zmianę w „{title}”', { title: saved.title }));
  return { suggestion: mark, entry: saved.id };
}
export async function deleteEntry(access: Access, name: string, id: string | number): Promise<void> {
  const user = writer(access, 'content');
  const post = await findEntry(access, name, id);
  if (isOut(post)) publisher(access);
  if (!canDelete(user, post)) throw new Refusal(403, 'Nie masz prawa usuwać tych treści.');
  await trashPost(post.id);
  await keepAct(access, 'trash_entry', t('usunięto „{title}”', { title: post.title }), [{ what: 'trash', id: post.id }]);
  await note(access, t('usunięto „{title}”', { title: post.title }));
}

export async function listTerms(taxonomy: string, access?: Access) {
  if (access) within(access, 'terms');
  if (!taxonomies().some((item) => item.name === taxonomy)) throw new Refusal(404, NOT_FOUND);
  return (await terms(taxonomy)).map(termJson);
}
export async function listAuthors() {
  const rows = await all("SELECT DISTINCT author_id FROM {posts} WHERE status = 'publish' AND author_id IS NOT NULL");
  return (await Promise.all(rows.map((row) => findUser(row.author_id)))).filter((item) => !!item).map(authorJson);
}
export async function searchMedia(access: Access, input: { search?: string; folder?: number; page?: number; per_page?: number }) {
  within(access, 'media');
  if (!access.user) throw new Refusal(401, 'Ta operacja wymaga klucza API.');
  if (!can(access.user, 'upload')) throw new Refusal(403, FORBIDDEN);
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const result = await listMedia({
    search: input.search ?? '',
    ...(input.folder === undefined || input.folder === null ? {} : { folder: input.folder || null }),
    page,
    perPage: Math.min(100, Math.max(1, Math.floor(input.per_page ?? 10))),
  });
  return { items: result.items.map(mediaJson), page, pages: result.pages, total: result.total };
}
export async function mediaFolders(access: Access) {
  within(access, 'media');
  if (!access.user) throw new Refusal(401, 'Ta operacja wymaga klucza API.');
  if (!can(access.user, 'upload')) throw new Refusal(403, FORBIDDEN);
  return (await listFolders()).map((folder) => ({ id: folder.id, name: folder.name, parent: folder.parent_id, files: folder.files }));
}
export async function uploadMedia(
  access: Access,
  name: string,
  bytes: Buffer,
  { folder, ...extra }: { alt?: string; title?: string; folder?: number },
) {
  const user = writer(access, 'media');
  if (!can(user, 'upload')) throw new Refusal(403, FORBIDDEN);
  if (folder && !(await folderExists(folder))) throw new Refusal(422, 'Nie ma takiego folderu.');
  const media = await storeFile(name, bytes, user.id, { ...extra, folder_id: folder || null });
  await note(access, t('dodano plik „{name}”', { name: media.name }));
  return mediaJson(media);
}
