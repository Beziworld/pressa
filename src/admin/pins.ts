import { t } from '@/core/i18n';
import { option, setOption } from '@/core/options';
import type { NavGroup } from './nav';

/** Screens a person keeps at the top of the menu. An address may carry the filters of a list, so a view can be kept too. */
export interface Pin {
  label: string;
  url: string;
}
export const MOST_PINS = 12;
const name = (user: number): string => `prefs_pins_${user}`;
const INNER = /^\/admin(?:\/[\w./-]*)?(?:\?[^\s#]*)?$/;
/** Where a person is, without what changes from visit to visit: the page of a list and the month of a calendar. */
export function pinUrl(address: URL): string {
  const params = new URLSearchParams(address.search);
  for (const key of ['page', 'm', 'week', 'draft', 'plan', 'window']) params.delete(key);
  const query = params.toString();
  return `${address.pathname.replace(/\/$/, '')}${query ? `?${query}` : ''}`;
}
export const pinsOf = (user: number): Pin[] =>
  option<Pin[]>(name(user), []).filter((pin) => typeof pin?.label === 'string' && INNER.test(pin?.url ?? ''));
/** Pins a screen or takes it off. Returns whether it is pinned now. */
export async function togglePin(user: number, pin: Pin): Promise<boolean> {
  const url = pin.url.trim();
  const label = pin.label.trim().slice(0, 80);
  if (!INNER.test(url) || url.length > 500 || !label) throw new Error('Tego ekranu nie da się przypiąć.');
  const pins = pinsOf(user);
  const others = pins.filter((item) => item.url !== url);
  if (others.length === pins.length) {
    if (pins.length >= MOST_PINS) throw new Error('Przypiętych ekranów jest już 12. Odepnij któryś.');
    await setOption(name(user), [...pins, { label, url }]);
    return true;
  }
  await setOption(name(user), others);
  return false;
}
/** The group of the menu with pinned screens, each with the sign of the screen it leads to. */
export function pinnedGroup(user: number, groups: NavGroup[]): NavGroup[] {
  const items = groups.flatMap((group) => group.items);
  const list = pinsOf(user).map((pin) => {
    const path = pin.url.split('?')[0];
    const screen = items
      .filter((item) => item.url !== '/admin' && (path === item.url || path.startsWith(`${item.url}/`)))
      .sort((a, b) => b.url.length - a.url.length)[0];
    return { ...pin, icon: screen?.icon ?? 'star' };
  });
  return list.length ? [{ name: 'pinned', label: t('Przypięte'), items: list }] : [];
}
