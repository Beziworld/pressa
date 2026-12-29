import { option, setOption } from '@/core/options';
import type { NavGroup, NavItem } from './nav';

/** How one person has arranged the menu of the panel. Addresses that no longer exist do no harm and come back with their screens. */
interface OwnMenu {
  order: string[];
  hidden: string[];
}
const name = (user: number): string => `prefs_menu_${user}`;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 300) : [];
const menuOf = (user: number): OwnMenu => {
  const { order, hidden } = option<Partial<OwnMenu>>(name(user), {}) ?? {};
  return { order: strings(order), hidden: strings(hidden) };
};
/** The start screen is where everybody lands, so it never leaves the menu. */
const stays = (item: NavItem): boolean => item.url === '/admin';

/** Items in the order of the person. A screen that is new since then stands after the one it follows by default. */
function sorted(items: NavItem[], order: string[]): NavItem[] {
  let last = -1;
  return items
    .map((item) => {
      const place = order.indexOf(item.url);
      if (place >= 0) last = place;
      return { item, place: place >= 0 ? place : last + 0.5 };
    })
    .sort((a, b) => a.place - b.place)
    .map(({ item }) => item);
}
/** The whole menu in the order of the person, each screen with the word whether it is hidden. */
export function arrangedMenu(user: number, groups: NavGroup[]): (Omit<NavGroup, 'items'> & { items: (NavItem & { hidden: boolean })[] })[] {
  const { order, hidden } = menuOf(user);
  return groups.map((group) => ({
    ...group,
    items: sorted(group.items, order).map((item) => ({ ...item, hidden: !stays(item) && hidden.includes(item.url) })),
  }));
}
/** The menu as the person sees it, and the screens left out of it, which the search of the panel still offers. */
export function ownMenu(user: number, groups: NavGroup[]): { groups: NavGroup[]; hidden: NavItem[] } {
  const all = arrangedMenu(user, groups);
  return {
    groups: all
      .map((group) => ({ ...group, items: group.items.filter((item) => !item.hidden) }))
      .filter((group) => group.items.length) as NavGroup[],
    hidden: all.flatMap((group) => group.items.filter((item) => item.hidden)),
  };
}
const found = (groups: NavGroup[], url: string): NavGroup => {
  const group = groups.find((one) => one.items.some((item) => item.url === url));
  if (!group) throw new Error('Tego ekranu nie ma w menu.');
  return group;
};
/** Moves a screen by one place within its group. */
export async function moveItem(user: number, groups: NavGroup[], url: string, by: 1 | -1): Promise<void> {
  const all = arrangedMenu(user, groups);
  const { items } = found(all, url);
  const from = items.findIndex((item) => item.url === url);
  const to = from + by;
  if (!items[to]) return;
  [items[from], items[to]] = [items[to], items[from]];
  await setOption(name(user), { ...menuOf(user), order: all.flatMap((group) => group.items.map((item) => item.url)) });
}
export async function hideItem(user: number, groups: NavGroup[], url: string, hide: boolean): Promise<void> {
  const item = found(groups, url).items.find((one) => one.url === url)!;
  if (stays(item)) throw new Error('Kokpit zawsze zostaje w menu.');
  const own = menuOf(user);
  const others = own.hidden.filter((one) => one !== url);
  await setOption(name(user), { ...own, hidden: hide ? [...others, url] : others });
}
export const resetMenu = (user: number): Promise<void> => setOption(name(user), {});
export const isOwnMenu = (user: number): boolean => {
  const { order, hidden } = menuOf(user);
  return order.length > 0 || hidden.length > 0;
};
