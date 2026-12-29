import { randomBytes } from 'node:crypto';
import { all, get, insert, json, now, run } from '@/core/db';
import { siteUrl } from '@/core/render';
import { digest, type User } from '@/core/users';
import { cookieOf } from '@/core/visit';
import { offerOf, type Offer } from './catalog';
import { everyOff, extraOf, lineKey, rhythmsOf, type Answer, type Every } from './custom';
import { currentClient, meetClient, priceNow } from './firms';
import { loadedTiers, priceFor, tiersIn } from './tiers';

export interface CartLine {
  item: number;
  quantity: number;
  /** Answers to the questions about the product. */ custom?: Answer[];
}
/** `form` holds the answers of a checkout that did not succeed, so nobody has to type them again. */
export interface CartData {
  lines: CartLine[];
  code?: string;
  /** Gift card to pay with, and the wish to use points. */ voucher?: string;
  points?: boolean;
  /** An offer of the shop, whose prices count instead of the usual ones. */ offer?: number;
  form?: Record<string, string>;
  problem?: string;
  /** Products put aside for later, and those to be compared side by side. */ wishes?: number[];
  compare?: number[];
  /** Asked to be reminded when the order is not finished. */ remind?: { email: string; language: string };
}
interface Row {
  id: number;
  token: string;
  user_id: number | null;
  data: string;
}
/** Without the prefix of the panel, so people with a basket still get finished pages from memory. */
const COOKIE = 'shop_cart';
const COUNT = 'shop_count';
const DAYS = 60;
export const MOST = 999;
const LINES = 100;

const read = (row: Row | undefined): CartData => ({
  ...json<Partial<CartData>>(row?.data, {}),
  lines: (json<Partial<CartData>>(row?.data, {}).lines ?? []).filter(
    (line) => Number.isInteger(line?.item) && Number.isInteger(line?.quantity) && line.quantity > 0,
  ),
});
const save = (id: number, data: CartData): Promise<unknown> =>
  run('UPDATE {shop_carts} SET data = ?, updated_at = ? WHERE id = ?', JSON.stringify(data), now(), id);
export function join(first: CartLine[], second: CartLine[]): CartLine[] {
  const list = first.map((line) => ({ ...line }));
  // The same thing in both baskets is most likely the same wish, so it is not doubled.
  for (const line of second) {
    const same = list.find((other) => lineKey(other) === lineKey(line));
    if (same) same.quantity = Math.max(same.quantity, line.quantity);
    else list.push({ ...line });
  }
  return list.slice(0, LINES);
}

/** The basket of a visitor. One filled before signing in joins the one of the account, so it is there on every device. */
export async function openCart(request: Request, user: User | null): Promise<{ id: number; data: CartData } | null> {
  const token = cookieOf(request, COOKIE);
  const here = /^[\w-]{20,60}$/.test(token) ? await get<Row>('SELECT * FROM {shop_carts} WHERE token = ?', digest(token)) : undefined;
  if (!user) return here && here.user_id === null ? { id: here.id, data: read(here) } : null;
  const own = await get<Row>('SELECT * FROM {shop_carts} WHERE user_id = ? ORDER BY id LIMIT 1', user.id);
  if (!here || here.user_id !== null) return own ? { id: own.id, data: read(own) } : null;
  if (!own) {
    await run('UPDATE {shop_carts} SET user_id = ? WHERE id = ? AND user_id IS NULL', user.id, here.id);
    return { id: here.id, data: read(here) };
  }
  const [mine, brought] = [read(own), read(here)];
  const data: CartData = {
    ...mine,
    lines: join(mine.lines, brought.lines),
    code: brought.code || mine.code,
    voucher: brought.voucher || mine.voucher,
    wishes: [...new Set([...(mine.wishes ?? []), ...(brought.wishes ?? [])])],
    compare: brought.compare ?? mine.compare,
  };
  await save(own.id, data);
  await run('DELETE FROM {shop_carts} WHERE id = ?', here.id);
  return { id: own.id, data };
}
/** Changes the basket and returns the cookies the answer has to carry. */
export async function changeCart(
  request: Request,
  user: User | null,
  change: (data: CartData) => CartData | Promise<CartData>,
): Promise<string[]> {
  const cart = await openCart(request, user);
  const data = await change(cart?.data ?? { lines: [] });
  const secure = siteUrl().startsWith('https:') ? '; Secure' : '';
  const life = `; Path=/; Max-Age=${DAYS * 86400}; SameSite=Lax${secure}`;
  const cookies = [`${COUNT}=${data.lines.reduce((sum, line) => sum + line.quantity, 0)}${life}`];
  if (cart) {
    await save(cart.id, data);
    return cookies;
  }
  const token = randomBytes(24).toString('base64url');
  await insert('shop_carts', { token: digest(token), user_id: user?.id ?? null, data: JSON.stringify(data), updated_at: now() });
  return [...cookies, `${COOKIE}=${token}; HttpOnly${life}`];
}
export const putInto = (data: CartData, item: number, quantity: number, custom: Answer[] = []): CartData => {
  const lines = data.lines.map((line) => ({ ...line }));
  const added: CartLine = { item, quantity: Math.min(MOST, quantity), ...(custom.length ? { custom } : {}) };
  const line = lines.find((other) => lineKey(other) === lineKey(added));
  if (line) line.quantity = Math.min(MOST, line.quantity + quantity);
  else if (lines.length < LINES) lines.push(added);
  return { ...data, lines };
};
export interface FullLine extends Offer {
  quantity: number;
  total: number;
  /** Why it cannot be bought in this number. */ problem: '' | 'short' | 'gone' | 'few';
  /** Taken off `total` by promotions. */ discount?: number;
  custom?: Answer[];
}
/** Lines with present prices. What is no longer sold is left out and counted. */
export async function fullLines(data: CartData, agreed?: Map<number, number>): Promise<{ lines: FullLine[]; lost: number }> {
  await meetClient();
  const lines: FullLine[] = [];
  // Pieces of one thing in several lines, also inside of sets, come from the same shelf.
  const taken = new Map<number, number>();
  const client = currentClient();
  const loaded = await loadedTiers(
    data.lines.map((line) => line.item),
    client,
  );
  // The same thing with different engravings is still bought in that number.
  const pieces = new Map<number, number>();
  for (const line of data.lines) pieces.set(line.item, (pieces.get(line.item) ?? 0) + line.quantity);
  for (const { item, quantity, custom: said } of data.lines) {
    const found = await offerOf(item);
    if (!found) continue;
    // A rhythm the product no longer has makes it an ordinary purchase.
    const custom = said?.filter((one) => one.key !== 'every' || rhythmsOf(found.fields).includes(one.code as Every));
    const off = custom?.some((one) => one.key === 'every') ? everyOff(found.fields) : 0;
    const extra = extraOf(custom);
    const own = agreed?.get(item);
    const tiers = own === undefined ? [...tiersIn(found.item, found.fields), ...(loaded.get(item) ?? [])] : [];
    const price =
      own === undefined
        ? priceFor(priceNow(found.item, client), tiers, pieces.get(item)!)
        : { now: own, regular: found.price.regular, onSale: false };
    const now_ = price.now - Math.round((price.now * off) / 100);
    const offer = {
      ...found,
      price: extra || off ? { ...price, now: now_ + extra, regular: (off ? now_ : price.regular) + extra } : price,
    };
    const needs = offer.parts
      ? offer.parts.map((part, index) => ({ ...part, stock: offer.shelves![index] }))
      : [{ item, quantity: 1, stock: offer.item.stock }];
    const limits = needs.flatMap((one) =>
      one.stock === null ? [] : [Math.floor(Math.max(0, one.stock - (taken.get(one.item) ?? 0)) / one.quantity)],
    );
    const stock = limits.length ? Math.min(...limits) : null;
    for (const one of needs) taken.set(one.item, (taken.get(one.item) ?? 0) + one.quantity * quantity);
    lines.push({
      ...offer,
      ...(custom?.length ? { custom } : {}),
      quantity,
      total: offer.price.now * quantity,
      problem:
        quantity < (Number(offer.fields.shop_min) || 1) || quantity % Math.max(1, Math.trunc(Number(offer.fields.shop_step) || 1))
          ? 'few'
          : stock === null || stock >= quantity
            ? ''
            : stock > 0
              ? 'short'
              : 'gone',
    });
  }
  return { lines, lost: data.lines.length - lines.length };
}
/** Forgets old baskets, and names and addresses from an unfinished checkout already after a day. */
export async function pruneCarts(): Promise<number> {
  for (const row of await all<Row>(
    'SELECT * FROM {shop_carts} WHERE data LIKE \'%"form"%\' AND updated_at < ?',
    new Date(Date.now() - 864e5).toISOString(),
  ))
    await run(
      'UPDATE {shop_carts} SET data = ? WHERE id = ?',
      JSON.stringify({ ...read(row), form: undefined, problem: undefined }),
      row.id,
    );
  return (await run('DELETE FROM {shop_carts} WHERE updated_at < ?', new Date(Date.now() - DAYS * 864e5).toISOString())).changes;
}
