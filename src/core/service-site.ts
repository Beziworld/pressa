import { isPublicType } from './types.ts';
import { can } from './users.ts';
import { canEdit } from './access.ts';
import { aiMark } from './ai-marks.ts';
import { all, count, get } from './db.ts';
import { addComment, COMMENT_STATUS, correctComment, setCommentStatus, type Comment, type CommentStatus } from './comments.ts';
import { mayRead } from './closed.ts';
import { folderExists, moveToFolder } from './folders.ts';
import { isLanguage, isMultilingual, language, mainLanguage, siteLanguages, t, withLanguage } from './i18n.ts';
import { findMedia, trashMedia, updateMedia, type Media } from './media.ts';
import { deleteMenu, findMenu, menus, menuTree, placeKey, saveMenu, type Menu, type MenuItem, type MenuNode } from './menus.ts';
import { option, setOption } from './options.ts';
import { deleteTerm, findPost, findTerm, saveTerm, type Post, type Term } from './posts.ts';
import { siteUrl } from './render.ts';
import { keepAct, mediaJson, note, publisher, Refusal, termJson, within, writer, type Access } from './service.ts';
import { taxonomy as taxonomyOf } from './types.ts';
import { activeTheme } from './themes.ts';
import { termStep } from './undo.ts';
import { safeUrl } from './util.ts';

/**
 * Changes of categories, files, menus and comments for programs and assistants. The rules about
 * who may do what are the same as on the screens of the panel.
 */
type Body = Record<string, unknown>;
const NOT_FOUND = 'Nie znaleziono zasobu.';
const FORBIDDEN = 'Nie masz uprawnień do tej operacji.';
const wrong = (name: string): Refusal => new Refusal(422, t('Pole „{name}” ma nieprawidłową wartość.', { name }));
const text = (body: Body, name: string, limit: number): string | undefined => {
  if (body[name] === undefined) return undefined;
  if (typeof body[name] !== 'string') throw wrong(name);
  return body[name].trim().slice(0, limit);
};
/** Undefined when it is not given, null when it is to be cleared. */
const ref = (body: Body, name: string): number | null | undefined => {
  const value = body[name];
  if (value !== undefined && value !== null && (!Number.isInteger(value) || Number(value) < 1)) throw wrong(name);
  return value as number | null | undefined;
};
const demand = (allowed: boolean): void => {
  if (!allowed) throw new Refusal(403, FORBIDDEN);
};

/* Categories, tags and other terms */
async function termOf(kind: string, id: number): Promise<Term> {
  const term = taxonomyOf(kind) && (await findTerm(id));
  if (term?.taxonomy !== kind) throw new Refusal(404, NOT_FOUND);
  return term;
}
async function termInput(kind: string, body: Body, previous?: Term) {
  const hierarchical = !!taxonomyOf(kind)?.hierarchical;
  const parent = ref(body, 'parent');
  if (parent && !hierarchical) throw wrong('parent');
  for (let above = parent ?? null, hops = 0; above; hops++) {
    const term = await findTerm(above);
    // A branch must not grow out of its own leaf.
    if (term?.taxonomy !== kind || term.id === previous?.id || hops > 50) throw wrong('parent');
    above = term.parent_id;
  }
  const code = body.language;
  if (code !== undefined && !(isLanguage(code) && siteLanguages().includes(code))) throw wrong('language');
  const translates = ref(body, 'translates');
  if (translates && (await findTerm(translates))?.taxonomy !== kind) throw wrong('translates');
  return {
    taxonomy: kind,
    name: text(body, 'name', 190) ?? previous?.name ?? '',
    slug: text(body, 'slug', 190) || previous?.slug || '',
    description: text(body, 'description', 5000) ?? previous?.description ?? '',
    parent_id: parent === undefined ? (previous?.parent_id ?? null) : parent,
    ...(isMultilingual() ? { language: (code as string | undefined) ?? (previous?.language || mainLanguage()), translates } : {}),
  };
}
export async function createTerm(access: Access, kind: string, body: Body) {
  const user = writer(access, 'terms');
  if (!taxonomyOf(kind)) throw new Refusal(404, NOT_FOUND);
  demand(can(user, 'manage_terms'));
  const term = (await findTerm(await saveTerm(await termInput(kind, body))))!;
  await keepAct(access, 'create_term', t('dodano „{title}”', { title: term.name }), []);
  await note(access, t('dodano „{title}”', { title: term.name }));
  return termJson(term);
}
export async function updateTerm(access: Access, kind: string, id: number, body: Body) {
  demand(can(publisher(access, 'terms'), 'manage_terms'));
  const term = await termOf(kind, id);
  await saveTerm(await termInput(kind, body, term), id);
  const saved = (await findTerm(id))!;
  await keepAct(access, 'update_term', t('zmieniono „{title}”', { title: saved.name }), []);
  await note(access, t('zmieniono „{title}”', { title: saved.name }));
  return termJson(saved);
}
export async function removeTerm(access: Access, kind: string, id: number): Promise<void> {
  demand(can(publisher(access, 'terms'), 'manage_terms'));
  const term = await termOf(kind, id);
  const step = await termStep(id);
  await deleteTerm(id);
  await keepAct(access, 'delete_term', t('usunięto „{title}”', { title: term.name }), step ? [step] : []);
  await note(access, t('usunięto „{title}”', { title: term.name }));
}

/* Files */
async function ownFile(access: Access, id: number): Promise<Media> {
  const user = publisher(access, 'media');
  const media = await findMedia(id);
  if (!media || media.trashed_at) throw new Refusal(404, NOT_FOUND);
  demand(can(user, 'upload') && (can(user, 'edit_media') || media.user_id === user.id));
  return media;
}
export async function describeMedia(access: Access, id: number, body: Body) {
  const media = await ownFile(access, id);
  const folder = body.folder === 0 ? null : ref(body, 'folder');
  if (folder && !(await folderExists(folder))) throw new Refusal(422, 'Nie ma takiego folderu.');
  const source = text(body, 'source_url', 1000);
  await updateMedia(id, {
    alt: text(body, 'alt', 500) ?? media.alt,
    title: text(body, 'title', 500) ?? media.title,
    caption: text(body, 'caption', 5000) ?? media.caption,
    ...(body.credit === undefined ? {} : { credit: text(body, 'credit', 200)! }),
    ...(body.license === undefined ? {} : { license: text(body, 'license', 200)! }),
    ...(source === undefined ? {} : { source_url: safeUrl(source) || null }),
    ...(body.ai === undefined ? {} : { ai: aiMark(body.ai) }),
  });
  if (folder !== undefined) await moveToFolder([id], folder);
  const label = t('zmieniono opis pliku „{name}”', { name: media.name });
  await keepAct(access, 'update_media', label, []);
  await note(access, label);
  return mediaJson((await findMedia(id))!);
}
export async function removeMedia(access: Access, id: number): Promise<void> {
  const media = await ownFile(access, id);
  await trashMedia(id);
  const label = t('przeniesiono do kosza plik „{name}”', { name: media.name });
  await keepAct(access, 'trash_media', label, [{ what: 'media', id }]);
  await note(access, label);
}

/* Menus */
const itemJson = (item: MenuItem) => ({
  kind: item.kind,
  ref: item.ref,
  url: item.url,
  label: item.label,
  blank: item.blank,
  depth: item.depth,
  wide: !!item.wide,
  image: item.image ?? null,
  text: item.text ?? '',
  who: item.who ?? '',
});
const menuJson = (menu: Menu) => ({
  id: menu.id,
  name: menu.name,
  places: Object.entries(option('menu_locations'))
    .filter(([, id]) => id === menu.id)
    .map(([place]) => place),
  items: menu.items.map(itemJson),
});
export interface Link {
  label: string;
  url: string;
  blank: boolean;
  text: string;
  children: Link[];
}
const linkJson = (node: MenuNode): Link => ({
  label: node.label,
  url: node.url.startsWith('/') ? siteUrl(node.url) : node.url,
  blank: node.blank,
  text: node.text ?? '',
  children: node.children.map(linkJson),
});
/** Finished links of a place in the theme, as visitors get them. */
export async function navigation(access: Access, place: string, code?: string): Promise<Link[]> {
  within(access, 'menus');
  if (!Object.hasOwn(activeTheme().menus ?? {}, place)) throw new Refusal(404, NOT_FOUND);
  if (code !== undefined && !(isLanguage(code) && siteLanguages().includes(code))) throw wrong('language');
  return withLanguage(code ?? language(), false, async () => (await menuTree(place)).map(linkJson));
}
const menuReader = (access: Access): void => {
  within(access, 'menus');
  if (!access.user) throw new Refusal(401, 'Ta operacja wymaga klucza API.');
  demand(can(access.user, 'edit_menus'));
};
export async function listMenus(access: Access) {
  menuReader(access);
  return (await menus()).map(menuJson);
}
export async function readMenu(access: Access, id: number) {
  menuReader(access);
  const menu = await findMenu(id);
  if (!menu) throw new Refusal(404, NOT_FOUND);
  return menuJson(menu);
}
async function menuItems(value: unknown): Promise<Body[]> {
  if (!Array.isArray(value) || value.length > 500) throw wrong('items');
  for (const [index, item] of value.entries()) {
    const at = `items.${index}`;
    if (!item || typeof item !== 'object' || !['post', 'term', 'url'].includes(item.kind)) throw wrong(`${at}.kind`);
    if (item.kind === 'post' && !(await findPost(Number(item.ref) || null))) throw wrong(`${at}.ref`);
    if (item.kind === 'term' && !(await findTerm(Number(item.ref) || 0))) throw wrong(`${at}.ref`);
    if (item.kind === 'url' && !String(item.label ?? '').trim()) throw wrong(`${at}.label`);
    if (item.depth !== undefined && !(Number.isInteger(item.depth) && item.depth >= 0 && item.depth <= 3)) throw wrong(`${at}.depth`);
    if (item.image && !(await findMedia(Number(item.image) || null))) throw wrong(`${at}.image`);
  }
  return value;
}
/** Every place a menu may stand in, each language apart. */
const allPlaces = (): string[] =>
  Object.keys(activeTheme().menus ?? {}).flatMap((name) => siteLanguages().map((code) => placeKey(name, code)));
async function putMenu(places: unknown, id: number): Promise<void> {
  if (places === undefined) return;
  const known = allPlaces();
  if (!Array.isArray(places) || places.some((place) => !known.includes(place))) throw wrong('places');
  const now_ = Object.entries(option('menu_locations')).filter(([place, menu]) => menu !== id || !known.includes(place));
  await setOption('menu_locations', { ...Object.fromEntries(now_), ...Object.fromEntries(places.map((place) => [place, id])) });
}
const checkPlaces = (places: unknown): void => {
  if (places !== undefined && (!Array.isArray(places) || places.some((place) => !allPlaces().includes(place)))) throw wrong('places');
};
export async function createMenu(access: Access, body: Body) {
  demand(can(publisher(access, 'menus'), 'edit_menus'));
  const name = text(body, 'name', 190);
  if (!name) throw new Refusal(422, 'Podaj nazwę.');
  checkPlaces(body.places);
  const id = await saveMenu(name, await menuItems(body.items ?? []));
  await putMenu(body.places, id);
  await keepAct(access, 'create_menu', `${t('Menu')}: ${name}`, []);
  await note(access, t('dodano „{title}”', { title: `${t('Menu')}: ${name}` }));
  return menuJson((await findMenu(id))!);
}
export async function updateMenu(access: Access, id: number, body: Body) {
  demand(can(publisher(access, 'menus'), 'edit_menus'));
  const before = await findMenu(id);
  if (!before) throw new Refusal(404, NOT_FOUND);
  checkPlaces(body.places);
  const items = body.items === undefined ? before.items : await menuItems(body.items);
  await saveMenu(text(body, 'name', 190) || before.name, items, id);
  await putMenu(body.places, id);
  const after = (await findMenu(id))!;
  await keepAct(
    access,
    'update_menu',
    `${t('Menu')}: ${after.name}`,
    JSON.stringify(before.items) === JSON.stringify(after.items)
      ? []
      : [{ what: 'menu', id, name: before.name, items: before.items, after: after.items }],
  );
  await note(access, t('zmieniono „{title}”', { title: `${t('Menu')}: ${after.name}` }));
  return menuJson(after);
}
export async function removeMenu(access: Access, id: number): Promise<void> {
  demand(can(publisher(access, 'menus'), 'edit_menus'));
  const menu = await findMenu(id);
  if (!menu) throw new Refusal(404, NOT_FOUND);
  await deleteMenu(id);
  await keepAct(access, 'delete_menu', t('usunięto „{title}”', { title: `${t('Menu')}: ${menu.name}` }), []);
  await note(access, t('usunięto „{title}”', { title: `${t('Menu')}: ${menu.name}` }));
}

/* Comments */
const commentJson = (comment: Comment, full: boolean) => ({
  id: comment.id,
  entry: comment.post_id,
  parent: comment.parent_id,
  author: comment.author,
  content: comment.content,
  status: comment.status,
  created_at: comment.created_at,
  edited_at: comment.edited_at,
  // Addresses belong to people, so only those who look after the discussion see them.
  ...(full ? { email: comment.email, url: comment.url } : {}),
});
async function openEntry(access: Access, id: number | null | undefined): Promise<Post> {
  const post = await findPost(id ?? null);
  const open = post && ((post.status === 'publish' && isPublicType(post.type) && !post.password) || canEdit(access.user, post));
  if (!open || !(await mayRead(post, access.user))) throw new Refusal(404, NOT_FOUND);
  return post;
}
export async function listDiscussion(
  access: Access,
  { entry, status = 'approved', page = 1, per_page = 20 }: { entry?: number; status?: string; page?: number; per_page?: number },
) {
  within(access, 'comments');
  const moderator = can(access.user, 'moderate');
  if (!Object.hasOwn(COMMENT_STATUS, status)) throw wrong('status');
  if (status !== 'approved' && !moderator) throw new Refusal(access.user ? 403 : 401, FORBIDDEN);
  if (entry) await openEntry(access, entry);
  // Without a right to the whole discussion comments are read under one entry, whose own rules are known.
  else if (!moderator) throw wrong('entry');
  const size = Math.min(100, Math.max(1, Math.floor(per_page)));
  const at = Math.max(1, Math.floor(page));
  const where = `status = ?${entry ? ' AND post_id = ?' : ''}`;
  const values = [status, ...(entry ? [entry] : [])];
  const total = await count(`SELECT COUNT(*) FROM {comments} WHERE ${where}`, ...values);
  const rows = await all<Comment>(
    `SELECT * FROM {comments} WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    ...values,
    size,
    (at - 1) * size,
  );
  return { items: rows.map((row) => commentJson(row, moderator)), page: at, pages: Math.ceil(total / size), total };
}
export async function writeComment(access: Access, body: Body) {
  const user = publisher(access, 'comments');
  const post = await openEntry(access, ref(body, 'entry'));
  const parent = ref(body, 'parent') ?? null;
  if (parent && !(await get("SELECT id FROM {comments} WHERE id = ? AND post_id = ? AND status = 'approved'", parent, post.id)))
    throw wrong('parent');
  const comment = await addComment(
    post,
    { author: '', email: '', url: '', content: text(body, 'content', 5000) ?? '', parent_id: parent },
    user,
    access.address,
  );
  const label = t('dodano komentarz do „{title}”', { title: post.title });
  await keepAct(access, 'reply_comment', label, [{ what: 'comment', id: comment.id, status: 'trash', after: comment.status }]);
  await note(access, label);
  return commentJson(comment, can(user, 'moderate'));
}
const commentOf = async (id: number): Promise<Comment> => {
  const comment = await get<Comment>('SELECT * FROM {comments} WHERE id = ?', id);
  if (!comment) throw new Refusal(404, NOT_FOUND);
  return comment;
};
export async function changeComment(access: Access, id: number, body: Body) {
  const user = publisher(access, 'comments');
  demand(can(user, 'moderate'));
  const comment = await commentOf(id);
  const status = text(body, 'status', 20);
  if (status !== undefined && !Object.hasOwn(COMMENT_STATUS, status)) throw wrong('status');
  const content = text(body, 'content', 5000);
  if (content !== undefined) await correctComment(comment, content, user, access.address);
  if (status) await setCommentStatus(id, status as CommentStatus);
  const title = `${t('Komentarz')}: ${comment.author}`;
  await keepAct(
    access,
    'moderate_comment',
    t('zmieniono „{title}”', { title }),
    status && status !== comment.status ? [{ what: 'comment', id, status: comment.status, after: status }] : [],
  );
  await note(access, t('zmieniono „{title}”', { title }));
  return commentJson(await commentOf(id), true);
}
export const removeComment = async (access: Access, id: number): Promise<void> =>
  void (await changeComment(access, id, { status: 'trash' }));
