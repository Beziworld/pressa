import { randomBytes } from 'node:crypto';
import { all, get, insert, json, now, run } from '@/core/db';
import { siteUrl } from '@/core/render';
import { digest, type User } from '@/core/users';
import { cookieOf } from '@/core/visit';
import { offerOf, type Offer } from './catalog';

export interface CartLine { item: number; quantity: number }
/** `form` holds the answers of a checkout that did not succeed, so nobody has to type them again. */
export interface CartData { lines: CartLine[]; code?: string; form?: Record<string, string>; problem?: string; /** Products put aside for later, and those to be compared side by side. */ wishes?: number[]; compare?: number[]; /** Asked to be reminded when the order is not finished. */ remind?: { email: string; language: string } }
interface Row { id: number; token: string; user_id: number | null; data: string }
/** Without the prefix of the panel, so people with a basket still get finished pages from memory. */
const COOKIE = 'shop_cart';
const COUNT = 'shop_count';
const DAYS = 60;
export const MOST = 999;
const LINES = 100;

const read = (row: Row | undefined): CartData => ({ ...json<Partial<CartData>>(row?.data, {}), lines: (json<Partial<CartData>>(row?.data, {}).lines ?? []).filter((line) => Number.isInteger(line?.item) && Number.isInteger(line?.quantity) && line.quantity > 0) });
const save = (id: number, data: CartData): Promise<unknown> => run('UPDATE {shop_carts} SET data = ?, updated_at = ? WHERE id = ?', JSON.stringify(data), now(), id);
export function join(first: CartLine[], second: CartLine[]): CartLine[] {
  const list = first.map((line) => ({ ...line }));
  // The same thing in both baskets is most likely the same wish, so it is not doubled.
  for (const line of second) { const same = list.find((other) => other.item === line.item); if (same) same.quantity = Math.max(same.quantity, line.quantity); else list.push({ ...line }); }
  return list.slice(0, LINES);
}

/** The basket of a visitor. One filled before signing in joins the one of the account, so it is there on every device. */
export async function openCart(request: Request, user: User | null): Promise<{ id: number; data: CartData } | null> {
  const token = cookieOf(request, COOKIE);
  const here = /^[\w-]{20,60}$/.test(token) ? await get<Row>('SELECT * FROM {shop_carts} WHERE token = ?', digest(token)) : undefined;
  if (!user) return here && here.user_id === null ? { id: here.id, data: read(here) } : null;
  const own = await get<Row>('SELECT * FROM {shop_carts} WHERE user_id = ? ORDER BY id LIMIT 1', user.id);
  if (!here || here.user_id !== null) return own ? { id: own.id, data: read(own) } : null;
  if (!own) { await run('UPDATE {shop_carts} SET user_id = ? WHERE id = ? AND user_id IS NULL', user.id, here.id); return { id: here.id, data: read(here) }; }
  const [mine, brought] = [read(own), read(here)];
  const data: CartData = { ...mine, lines: join(mine.lines, brought.lines), code: brought.code || mine.code, wishes: [...new Set([...(mine.wishes ?? []), ...(brought.wishes ?? [])])], compare: brought.compare ?? mine.compare };
  await save(own.id, data);
  await run('DELETE FROM {shop_carts} WHERE id = ?', here.id);
  return { id: own.id, data };
}
/** Changes the basket and returns the cookies the answer has to carry. */
export async function changeCart(request: Request, user: User | null, change: (data: CartData) => CartData): Promise<string[]> {
  const cart = await openCart(request, user);
  const data = change(cart?.data ?? { lines: [] });
  const secure = siteUrl().startsWith('https:') ? '; Secure' : '';
  const life = `; Path=/; Max-Age=${DAYS * 86400}; SameSite=Lax${secure}`;
  const cookies = [`${COUNT}=${data.lines.reduce((sum, line) => sum + line.quantity, 0)}${life}`];
  if (cart) { await save(cart.id, data); return cookies; }
  const token = randomBytes(24).toString('base64url');
  await insert('shop_carts', { token: digest(token), user_id: user?.id ?? null, data: JSON.stringify(data), updated_at: now() });
  return [...cookies, `${COOKIE}=${token}; HttpOnly${life}`];
}
export const putInto = (data: CartData, item: number, quantity: number): CartData => {
  const lines = data.lines.map((line) => ({ ...line }));
  const line = lines.find((other) => other.item === item);
  if (line) line.quantity = Math.min(MOST, line.quantity + quantity); else if (lines.length < LINES) lines.push({ item, quantity: Math.min(MOST, quantity) });
  return { ...data, lines };
};
export interface FullLine extends Offer { quantity: number; total: number; /** Why it cannot be bought in this number. */ problem: '' | 'short' | 'gone'; /** Taken off `total` by promotions. */ discount?: number }
/** Lines with present prices. What is no longer sold is left out and counted. */
export async function fullLines(data: CartData): Promise<{ lines: FullLine[]; lost: number }> {
  const lines: FullLine[] = [];
  for (const { item, quantity } of data.lines) {
    const offer = await offerOf(item);
    if (!offer) continue;
    const { stock } = offer.item;
    lines.push({ ...offer, quantity, total: offer.price.now * quantity, problem: stock === null || stock >= quantity ? '' : stock > 0 ? 'short' : 'gone' });
  }
  return { lines, lost: data.lines.length - lines.length };
}
/** Forgets old baskets, and names and addresses from an unfinished checkout already after a day. */
export async function pruneCarts(): Promise<number> {
  for (const row of await all<Row>("SELECT * FROM {shop_carts} WHERE data LIKE '%\"form\"%' AND updated_at < ?", new Date(Date.now() - 864e5).toISOString())) await run('UPDATE {shop_carts} SET data = ? WHERE id = ?', JSON.stringify({ ...read(row), form: undefined, problem: undefined }), row.id);
  return (await run('DELETE FROM {shop_carts} WHERE updated_at < ?', new Date(Date.now() - DAYS * 864e5).toISOString())).changes;
}
