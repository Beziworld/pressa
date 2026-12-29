import { slugify } from '@/core/util';
import { itemsOf, type Item } from './catalog';

/** One thing inside of a set. */
export interface Part {
  item: number;
  quantity: number;
  name: string;
}
/** Things a set is made of, or nothing for an ordinary product. A set inside a set does not count. */
export async function partsOf(
  fields: Record<string, any>,
  nameOf: (postId: number) => Promise<{ title: string; bundle: boolean } | null>,
  itemsFor: typeof itemsOf = itemsOf,
): Promise<{ parts: Part[]; items: Item[]; whole: boolean }> {
  const parts: Part[] = [];
  const items: Item[] = [];
  let whole = true;
  for (const row of Array.isArray(fields.shop_bundle) ? fields.shop_bundle.slice(0, 30) : []) {
    const post = Number(row?.product) || 0;
    const about = post ? await nameOf(post) : null;
    const list = about && !about.bundle ? await itemsFor(post) : [];
    const code = slugify(String(row?.variant ?? ''));
    const item = code ? list.find((one) => one.code === code) : list.length === 1 ? list[0] : undefined;
    // A set with something missing must not be sold as if it was complete.
    if (!item) {
      if (post) whole = false;
      continue;
    }
    const quantity = Math.max(1, Math.trunc(Number(row.quantity) || 1));
    const same = parts.find((part) => part.item === item.id);
    if (same) same.quantity += quantity;
    else {
      parts.push({ item: item.id, quantity, name: item.name ? `${about!.title}, ${item.name}` : about!.title });
      items.push(item);
    }
  }
  return { parts, items, whole: whole && parts.length > 0 };
}
/** How many full sets can be made from what is in stock; null when nobody counts any of the things. */
export function setsLeft(parts: Part[], items: Item[]): number | null {
  const limits = parts.flatMap((part, index) => (items[index].stock === null ? [] : [Math.floor(items[index].stock! / part.quantity)]));
  return limits.length ? Math.max(0, Math.min(...limits)) : null;
}
