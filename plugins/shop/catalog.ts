import { isCrossed, all, get, insert, now, run, transaction } from '@/core/db';
import { labels, mainLanguage } from '@/core/i18n';
import { option } from '@/core/options';
import { touchContent } from '@/core/page-cache';
import { findPost, meta, translationOf, type Post } from '@/core/posts';
import { slugify } from '@/core/util';
import { syncFeatures } from './filters';
import { partsOf, setsLeft, type Part } from './bundles';
import { toCents } from './money';

export const TYPE = 'product';
/** Why the number of pieces has changed, by the words kept with the change; anything else was typed by a person. */
export const REASONS: Record<string, string> = labels({
  sale: 'Sprzedaż',
  back: 'Anulowane zamówienie',
  hand: 'Zmiana ręczna',
  returned: 'Zwrot od klienta',
  delivery: 'Dostawa',
  expired: 'Minęła data ważności',
  outside: 'System magazynowy',
  sheet: 'Arkusz CSV',
  count: 'Inwentaryzacja',
  import: 'Stan ze starego sklepu',
});
/** One thing that can be put into a basket: a product, or one of its variants. */
export interface Item {
  id: number;
  post_id: number;
  code: string;
  name: string;
  sku: string;
  ean: string;
  price: number;
  sale_price: number | null;
  sale_from: string;
  sale_to: string;
  rate: string;
  /** Pieces left; null when nobody counts them. */ stock: number | null;
  low_stock: number;
  weight: number;
  image_id: number | null;
  active: number;
  position: number;
  /** What one piece costs the shop, without tax. */ cost: number | null;
}
export interface Price {
  now: number;
  regular: number;
  onSale: boolean;
}

/** Day at the place of the site, which decides when a promotion begins and ends. */
export const today = (date = new Date()): string => date.toLocaleDateString('sv-SE', { timeZone: option('timezone') });
export function priceOf(item: Pick<Item, 'price' | 'sale_price' | 'sale_from' | 'sale_to'>, day = today()): Price {
  const onSale =
    item.sale_price !== null &&
    item.sale_price < item.price &&
    (!item.sale_from || item.sale_from <= day) &&
    (!item.sale_to || item.sale_to >= day);
  return { now: onSale ? item.sale_price! : item.price, regular: item.price, onSale };
}

/** Prices, stock and variants belong to the version in the main language, so every language sells the same pieces. */
export async function originOf(post: Post): Promise<Post> {
  if (!post.translation || (post.language || mainLanguage()) === mainLanguage()) return post;
  return (await translationOf(post, mainLanguage())) ?? post;
}
export const itemsOf = (postId: number, active = true): Promise<Item[]> =>
  all<Item>(`SELECT * FROM {shop_items} WHERE post_id = ? ${active ? 'AND active = 1' : ''} ORDER BY position, id`, postId);
export const findItem = (id: number): Promise<Item | undefined> => get<Item>('SELECT * FROM {shop_items} WHERE id = ?', id);

type Wanted = Pick<
  Item,
  | 'code'
  | 'name'
  | 'sku'
  | 'ean'
  | 'price'
  | 'sale_price'
  | 'sale_from'
  | 'sale_to'
  | 'rate'
  | 'low_stock'
  | 'weight'
  | 'image_id'
  | 'active'
  | 'position'
  | 'cost'
>;
/** What the fields of a product say should be on sale. */
export function wantedItems(fields: Record<string, any>): Wanted[] {
  const day = (value: unknown): string => (/^\d{4}-\d\d-\d\d$/.test(String(value ?? '')) ? String(value) : '');
  // Selling a card is only taking money in advance; the tax comes when it is spent.
  const shared = {
    rate: fields.shop_kind === 'voucher' ? 'np' : String(fields.shop_rate || '23'),
    low_stock: Math.max(0, Math.trunc(Number(fields.shop_low_stock) || 0)),
    sale_from: day(fields.shop_sale_from),
    sale_to: day(fields.shop_sale_to),
  };
  const read = (row: Record<string, any>, prefix: string, name: string, code: string, position: number): Wanted => {
    // A variant without a price of its own costs as much as the product.
    const own = toCents(row[`${prefix}price`]);
    const price = own ?? toCents(fields.shop_price);
    const sale = toCents(row[`${prefix}sale_price`]) ?? (own === null ? toCents(fields.shop_sale_price) : null);
    return {
      ...shared,
      code,
      name,
      position,
      cost: toCents(row[`${prefix}cost`]) ?? toCents(fields.shop_cost),
      price: price ?? 0,
      sale_price: sale,
      active: Number(price !== null),
      sku: String(row[`${prefix}sku`] ?? '')
        .trim()
        .slice(0, 100),
      ean: String(row[`${prefix}ean`] ?? '')
        .replace(/\D/g, '')
        .slice(0, 14),
      weight: Math.max(0, Math.round(Number(row[`${prefix}weight`] ?? fields.shop_weight) || 0)),
      image_id: Number(row[`${prefix}image`]) || null,
    };
  };
  const variants = (Array.isArray(fields.shop_variants) ? fields.shop_variants : [])
    .filter((row: any) => String(row?.name ?? '').trim())
    .slice(0, 100);
  if (fields.shop_kind !== 'variants') return [read(fields, 'shop_', '', '', 0)];
  const seen = new Set<string>();
  return variants.flatMap((row: any, index: number) => {
    const name = String(row.name).trim().slice(0, 200);
    const code = slugify(name).slice(0, 180);
    if (!code || seen.has(code)) return [];
    seen.add(code);
    return [read(row, '', name, code, index)];
  });
}
/**
 * Brings the things on sale in line with the fields of a product. A variant is known by its name,
 * and one that is gone only stops being sold, because earlier orders and its history still need it.
 */
export async function syncProduct(post: Post): Promise<void> {
  if (post.type !== TYPE) return;
  await syncFeatures(post.id, await meta(post.id));
  if ((await originOf(post)).id !== post.id) {
    await run('UPDATE {shop_items} SET active = 0 WHERE post_id = ?', post.id);
    return;
  }
  const wanted = wantedItems(await meta(post.id));
  await transaction(async () => {
    const present = new Map((await itemsOf(post.id, false)).map((item) => [item.code, item]));
    for (const item of wanted) {
      const before = present.get(item.code);
      present.delete(item.code);
      const names = Object.keys(item) as (keyof Wanted)[];
      if (before)
        await run(
          `UPDATE {shop_items} SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE id = ?`,
          ...names.map((name) => item[name]),
          before.id,
        );
      else await insert('shop_items', { ...item, post_id: post.id, stock: null });
    }
    for (const gone of present.values()) await run('UPDATE {shop_items} SET active = 0 WHERE id = ?', gone.id);
  });
  await trackPrices(post.id);
}

/** Notes every change of the price people pay, also one that a date has brought, for the lowest price of 30 days. */
export async function trackPrices(postId?: number): Promise<number> {
  const items = await all<Item & { last: number | null }>(
    `SELECT i.*, (SELECT p.price FROM {shop_prices} p WHERE p.item_id = i.id ORDER BY p.id DESC LIMIT 1) AS last FROM {shop_items} i WHERE i.active = 1 ${postId ? 'AND i.post_id = ?' : ''}`,
    ...(postId ? [postId] : []),
  );
  let noted = 0;
  for (const item of items) {
    const price = priceOf(item).now;
    if (price !== item.last) {
      await insert('shop_prices', { item_id: item.id, price, since: now() });
      noted++;
    }
  }
  // Finished pages show the price as well, and a promotion begins without anybody saving anything.
  if (noted) await touchContent();
  return noted;
}
/** The lowest price in the 30 days before the present reduction, which the law requires next to it. */
export function lowestBefore(history: { price: number; since: string }[], fallback: number): number {
  const start = history.at(-1)?.since;
  if (!start || history.length < 2) return fallback;
  const from = new Date(Date.parse(start) - 30 * 864e5).toISOString();
  // A price counts when it was still in force at some moment of that time.
  const counted = history
    .slice(0, -1)
    .filter((_, index) => history[index + 1].since > from)
    .map((row) => row.price);
  return counted.length ? Math.min(...counted) : fallback;
}
export interface Move {
  id: number;
  item_id: number;
  change_by: number;
  after_stock: number | null;
  reason: string;
  order_id: number | null;
  user_id: number | null;
  created_at: string;
}
/** Sets the number of pieces by hand and notes who did it. */
export async function setStock(
  id: number,
  stock: number | null,
  reason: string,
  userId: number | null,
  /** `seen` is the number the decision was made on; `quiet` leaves finished pages to whoever changes many things at once. */
  { seen, quiet }: { seen?: number | null; quiet?: boolean } = {},
): Promise<void> {
  await transaction(async () => {
    const item = await findItem(id);
    if (!item) return;
    if (seen !== undefined && item.stock !== seen) throw new Error('Stan zmienił się w międzyczasie. Otwórz ekran ponownie.');
    if (item.stock === stock) return;
    // Something may have been sold since the person looked, so the change is refused when the number is no longer the one they saw.
    const same = item.stock === null ? 'stock IS NULL' : 'stock = ?';
    if (
      !(await run(`UPDATE {shop_items} SET stock = ? WHERE id = ? AND ${same}`, stock, id, ...(item.stock === null ? [] : [item.stock])))
        .changes
    )
      throw new Error('Stan zmienił się w międzyczasie. Otwórz ekran ponownie.');
    await insert('shop_moves', {
      item_id: id,
      change_by: (stock ?? 0) - (item.stock ?? 0),
      after_stock: stock,
      reason: reason.slice(0, 300),
      order_id: null,
      user_id: userId,
      created_at: now(),
    });
  }).catch((error) => {
    throw isCrossed(error) ? new Error('Stan zmienił się w międzyczasie. Otwórz ekran ponownie.') : error;
  });
  if (!quiet) await touchContent();
}

/** Everything needed to show or sell an item. */
export interface Offer {
  item: Item;
  post: Post;
  fields: Record<string, any>;
  price: Price;
  /** Things inside of a set, whose stock goes down with it. */ parts?: Part[];
  /** Pieces of each of those things, in the same order. */ shelves?: (number | null)[];
}
/** Where products are read from; a list of many reads them together. */
interface Reads {
  items: typeof itemsOf;
  post: typeof findPost;
  meta: typeof meta;
}
// Called through functions, as these modules may still be loading when this line runs.
const PLAIN: Reads = { items: (postId) => itemsOf(postId), post: (id) => findPost(id), meta: (id) => meta(id) };
const aboutPost =
  (reads: Reads) =>
  async (id: number): Promise<{ title: string; bundle: boolean } | null> => {
    const post = await reads.post(id);
    return post?.type === TYPE && post.status !== 'trash'
      ? { title: post.title, bundle: (await reads.meta(id)).shop_kind === 'bundle' }
      : null;
  };
/** Things on sale as people should see them: a set has as many pieces as can be put together. */
export async function shownItems(postId: number, fields: Record<string, any>, reads = PLAIN): Promise<Item[]> {
  const items = await reads.items(postId);
  if (fields.shop_kind !== 'bundle') return items;
  const { parts, items: inside, whole } = await partsOf(fields, aboutPost(reads), reads.items);
  return whole ? items.map((item) => ({ ...item, stock: setsLeft(parts, inside) })) : [];
}
export async function offerOf(itemId: number): Promise<Offer | null> {
  const item = await findItem(itemId);
  const post = item && (await findPost(item.post_id));
  if (!item?.active || post?.type !== TYPE || post.status !== 'publish' || post.password) return null;
  const fields = await meta(post.id);
  if (fields.shop_kind !== 'bundle') return { item, post, fields, price: priceOf(item) };
  const { parts, items, whole } = await partsOf(fields, aboutPost(PLAIN));
  return whole
    ? {
        item: { ...item, stock: setsLeft(parts, items) },
        post,
        fields,
        price: priceOf(item),
        parts,
        shelves: items.map((one) => one.stock),
      }
    : null;
}
export const needsShipping = (fields: Record<string, any>): boolean => !['digital', 'service', 'voucher'].includes(fields.shop_kind);
export const settingsOf = (): Record<string, any> => option('plugin_shop', {});
