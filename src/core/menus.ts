import { AsyncLocalStorage } from 'node:async_hooks';
import { all, get, insert, json, run, update } from './db.ts';
import { applyFilters, doAction } from './hooks.ts';
import { imageTag } from './media.ts';
import { option, setOption } from './options.ts';
import { homePath, language, mainLanguage, own } from './i18n.ts';
import { findPost, findTerm, permalink, termLink, translationOf } from './posts.ts';
import { safeUrl } from './util.ts';
import { meantFor, whom, type Whom } from './visit.ts';

/** `depth` describes the nesting: an item belongs to the nearest shallower item above it. */
export interface MenuItem {
  kind: 'post' | 'term' | 'url';
  ref: number | null;
  url: string;
  label: string;
  blank: boolean;
  depth: number;
  /** Only on the first level: what is below opens as a wide panel with columns. */ wide?: boolean;
  image?: number | null;
  text?: string;
  /** Shown only to guests or only to people who have signed in, together with what is below. */ who?: Whom;
}
export interface Menu {
  id: number;
  uuid: string;
  name: string;
  items: MenuItem[];
}
export interface MenuNode {
  label: string;
  url: string;
  blank: boolean;
  current: boolean;
  children: MenuNode[];
  wide?: boolean;
  /** Picture as HTML and a sentence below the name. */ image?: string;
  text?: string;
}

const hydrate = (row: any): Menu => ({ id: row.id, uuid: row.uuid, name: row.name, items: json(row.items, []) });
export const menus = async (): Promise<Menu[]> => (await all('SELECT * FROM {menus} ORDER BY name')).map(hydrate);
export const findMenu = async (id: number | undefined): Promise<Menu | undefined> => {
  const row = id ? await get('SELECT * FROM {menus} WHERE id = ?', id) : undefined;
  return row && hydrate(row);
};

/** Items as they are stored: only what is known, with a nesting that has no gaps. */
export function cleanItems(items: any[]): MenuItem[] {
  let depth = -1;
  return items
    .filter((item) => ['post', 'term', 'url'].includes(item?.kind))
    .map((item) => {
      depth = Math.max(0, Math.min(3, depth + 1, Number(item.depth) || 0));
      return {
        kind: item.kind,
        ref: Number(item.ref) || null,
        url: item.kind === 'url' ? safeUrl(String(item.url ?? '')) : '',
        label: String(item.label ?? '').trim(),
        blank: !!item.blank,
        depth,
        ...(item.wide && !depth ? { wide: true } : {}),
        ...(Number(item.image) ? { image: Number(item.image) } : {}),
        ...(String(item.text ?? '').trim() ? { text: String(item.text).trim().slice(0, 300) } : {}),
        ...(whom(item.who) ? { who: whom(item.who) } : {}),
      };
    });
}
export async function saveMenu(name: string, items: any[], id?: number): Promise<number> {
  const clean = cleanItems(items);
  const values = { name: name.trim() || 'Menu', items: clean };
  const saved = id ?? (await insert('menus', values));
  if (id) await update('menus', id, values);
  await doAction('menu.saved', saved);
  return saved;
}
export async function deleteMenu(id: number): Promise<void> {
  await run('DELETE FROM {menus} WHERE id = ?', id);
  await setOption('menu_locations', Object.fromEntries(Object.entries(option('menu_locations')).filter(([, menu]) => menu !== id)));
}

/** Key under which a menu of a place is stored; additional languages have their own. */
export const placeKey = (location: string, code: string): string => (code === mainLanguage() ? location : `${location}@${code}`);
const otherPlaces = new AsyncLocalStorage<Record<string, number>>();
/** Shows menus in other places than they have now, for a look at changes nobody has made yet. */
export const withPlaces = <T>(places: Record<string, number>, work: () => T): T => otherPlaces.run(places, work);
/**
 * Resolves a menu assigned to a theme location. A language without its own menu gets the main
 * one with entries replaced by their versions; entries that are not published are left out.
 */
export async function menuTree(location: string, path = '/'): Promise<MenuNode[]> {
  const places = otherPlaces.getStore() ?? option('menu_locations');
  const menu = await findMenu((language() !== mainLanguage() && places[`${location}@${language()}`]) || places[location]);
  return applyFilters('menu.items', menu ? await buildTree(menu.items, path) : [], location);
}
export async function buildTree(items: MenuItem[], path: string): Promise<MenuNode[]> {
  const root: MenuNode[] = [];
  const stack: { depth: number; children: MenuNode[] }[] = [{ depth: -1, children: root }];
  let hidden = Infinity;
  for (const item of items) {
    if (item.depth > hidden) continue;
    hidden = Infinity;
    const target = meantFor(item.who) ? await resolveItem(item) : null;
    if (!target) {
      hidden = item.depth;
      continue;
    }
    const node: MenuNode = {
      ...target,
      blank: item.blank,
      current: target.url === path,
      children: [],
      ...(item.wide ? { wide: true } : {}),
      ...(item.image ? { image: await imageTag(item.image, { size: 'medium', sizes: '260px', alt: '' }) } : {}),
      ...(item.text ? { text: own(item.text) } : {}),
    };
    while (stack.at(-1)!.depth >= item.depth) stack.pop();
    stack.at(-1)!.children.push(node);
    stack.push({ depth: item.depth, children: node.children });
  }
  return root;
}
async function resolveItem(item: MenuItem): Promise<{ label: string; url: string } | null> {
  if (item.kind === 'url') return item.label ? { label: own(item.label), url: item.url === '/' ? homePath() : item.url || '#' } : null;
  if (item.kind === 'term') {
    const source = await findTerm(item.ref ?? 0);
    const term = source && (await translationOf(source, language(), 'terms'));
    return term ? { label: own(item.label) || term.name, url: termLink(term) } : null;
  }
  const post = await translationOf(item.ref, language());
  return post?.status === 'publish' ? { label: own(item.label) || post.title, url: await permalink(post) } : null;
}
/** Lines of a menu that visitors do not see because of what they lead to, with the reason. */
export async function silentItems(items: MenuItem[]): Promise<{ label: string; why: 'gone' | 'unpublished' }[]> {
  const found: { label: string; why: 'gone' | 'unpublished' }[] = [];
  for (const [index, item] of items.entries()) {
    if (item.kind === 'url') continue;
    const target = item.kind === 'post' ? await findPost(item.ref) : await findTerm(item.ref ?? 0);
    const name = own(item.label) || (target && ('title' in target ? target.title : target.name)) || String(index + 1);
    if (!target || ('status' in target && target.status === 'trash')) found.push({ label: name, why: 'gone' });
    else if ('status' in target && target.status !== 'publish') found.push({ label: name, why: 'unpublished' });
  }
  return found;
}
