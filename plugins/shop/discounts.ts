import { all, count, get, insert, run } from '@/core/db';
import { t } from '@/core/i18n';
import { fullLines, type CartData, type FullLine } from './cart';
import { today } from './catalog';
import { findQuotation } from './firms';
import { loyaltyOn, pointsFor, pointsOf, valueOf } from './loyalty';
import { findVoucher, isVoucherCode, usable, type Voucher } from './vouchers';
import { percentOf, spread, toCents } from './money';

type Settings = Record<string, any>;
/** A promotion of the owner. Without a code it works by itself. */
export interface Promo {
  code: string;
  name: string;
  kind: 'percent' | 'amount' | 'shipping' | 'cheapest';
  /** Percent, an amount in the smallest unit, or the number of pieces of which one is free. */ value: number;
  min: number;
  from: string;
  to: string;
  limit: number;
  /** How many times one customer may use the code. */ each: number;
  category: number;
  /** Products it covers; an empty list covers all of them. */ products: number[];
}
export interface Thing {
  total: number;
  price: number;
  quantity: number;
  categories: number[];
  product?: number;
}
const day = (value: unknown): string => (/^\d{4}-\d\d-\d\d$/.test(String(value ?? '')) ? String(value) : '');
export const cleanCode = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toUpperCase()
    .slice(0, 40);
export function promosOf(settings: Settings): Promo[] {
  return (Array.isArray(settings.promos) ? settings.promos : []).flatMap((row: any): Promo[] => {
    const kind = ['percent', 'amount', 'shipping', 'cheapest'].includes(row?.kind) ? row.kind : 'percent';
    const value = kind === 'amount' ? (toCents(row.value) ?? 0) : Math.max(0, Number(String(row.value ?? '').replace(',', '.')) || 0);
    if (
      (kind === 'percent' && !(value > 0 && value <= 100)) ||
      (kind === 'amount' && value < 1) ||
      (kind === 'cheapest' && !(Number.isInteger(value) && value >= 2))
    )
      return [];
    return [
      {
        kind,
        value,
        code: cleanCode(row.code),
        name: String(row.name || row.code || '').trim(),
        min: toCents(row.min) ?? 0,
        from: day(row.from),
        to: day(row.to),
        limit: Math.max(0, Math.trunc(Number(row.limit) || 0)),
        each: Math.max(0, Math.trunc(Number(row.limit_each) || 0)),
        category: Number(row.category) || 0,
        products: [row.products ?? []].flat().map(Number).filter(Boolean),
      },
    ];
  });
}
const isOn = (promo: Promo, date: string): boolean => (!promo.from || promo.from <= date) && (!promo.to || promo.to >= date);
/** What a promotion takes off each line. The parts add up to the whole, and no line goes below zero. */
export function takeOff(promo: Promo, things: Thing[]): number[] {
  const inside = things.map(
    (thing) =>
      (!promo.category || thing.categories.includes(promo.category)) &&
      (!promo.products?.length || promo.products.includes(thing.product ?? 0)),
  );
  const amounts = things.map((thing, index) => (inside[index] ? thing.total : 0));
  const sum = amounts.reduce((all, amount) => all + amount, 0);
  if (sum <= 0 || things.reduce((all, thing) => all + thing.total, 0) < promo.min) return things.map(() => 0);
  if (promo.kind === 'percent') return spread(percentOf(sum, promo.value), amounts);
  if (promo.kind === 'amount') return spread(Math.min(sum, promo.value), amounts);
  if (promo.kind === 'shipping') return things.map(() => 0);
  // Every full set makes one piece free, and the cheapest pieces are the free ones.
  const pieces = things
    .flatMap((thing, index) =>
      inside[index] ? Array.from({ length: thing.quantity }, () => ({ index, price: Math.round(thing.total / thing.quantity) })) : [],
    )
    .sort((a, b) => a.price - b.price);
  const off = things.map(() => 0);
  for (const piece of pieces.slice(0, Math.floor(pieces.length / promo.value))) off[piece.index] += piece.price;
  return off.map((value, index) => Math.min(value, things[index].total));
}
export interface Discounts {
  off: number[];
  names: string[];
  freeShipping: boolean;
  /** Code that counts, to be used up with the order. */ code: string;
  limit: number;
  each: number;
  problem: string;
}
/** The best promotion that works by itself, and then the code on what is left. */
export function discountsFor(promos: Promo[], things: Thing[], code: string, date: string, used: (code: string) => number): Discounts {
  const result: Discounts = { off: things.map(() => 0), names: [], freeShipping: false, code: '', limit: 0, each: 0, problem: '' };
  const total = things.reduce((all, thing) => all + thing.total, 0);
  const own = promos.filter((promo) => !promo.code && isOn(promo, date) && total >= promo.min);
  const best = own
    .filter((promo) => promo.kind !== 'shipping')
    .map((promo) => ({ promo, off: takeOff(promo, things) }))
    .map((item) => ({ ...item, sum: item.off.reduce((all, value) => all + value, 0) }))
    .sort((a, b) => b.sum - a.sum)[0];
  if (best?.sum) {
    result.off = best.off;
    result.names.push(best.promo.name);
  }
  if (own.some((promo) => promo.kind === 'shipping')) result.freeShipping = true;
  if (!code) return result;
  const promo = promos.find((item) => item.code === code);
  if (!promo) return { ...result, problem: t('Nie ma takiego kodu.') };
  if (!isOn(promo, date)) return { ...result, problem: t('Ten kod teraz nie działa.') };
  if (promo.limit && used(code) >= promo.limit) return { ...result, problem: t('Ten kod został już wykorzystany.') };
  const left = things.map((thing, index) => ({ ...thing, total: thing.total - result.off[index] }));
  if (left.reduce((all, thing) => all + thing.total, 0) < promo.min) return { ...result, problem: t('Ten kod działa od wyższej kwoty.') };
  const off = takeOff(promo, left);
  if (promo.kind !== 'shipping' && !off.some(Boolean)) return { ...result, problem: t('Ten kod nie dotyczy produktów w koszyku.') };
  return {
    ...result,
    off: result.off.map((value, index) => value + off[index]),
    names: [...result.names, promo.name],
    freeShipping: result.freeShipping || promo.kind === 'shipping',
    code,
    limit: promo.limit,
    each: promo.each ?? 0,
  };
}

export interface Quote {
  /** Gift card that can pay for this basket, points on the account and those used now. */ voucher: Voucher | null;
  voucherProblem: string;
  points: number;
  pointsUsed: number;
  pointsOff: number;
  /** Number of the offer whose prices count. */ offer: number;
  lines: FullLine[];
  lost: number;
  /** Sum before and after discounts. */ full: number;
  total: number;
  discount: number;
  names: string[];
  freeShipping: boolean;
  code: string;
  limit: number;
  each: number;
  problem: string;
}
/** Everything a basket costs now, without the delivery. */
export async function quoteCart(data: CartData, settings: Settings, userId: number | null = null): Promise<Quote> {
  const taken = data.offer ? await findQuotation(data.offer) : null;
  // An offer holds only for the things and pieces it was made for, until its last day.
  const agreed =
    taken?.status === 'sent' &&
    taken.valid_to >= today() &&
    data.lines.length === taken.data.lines.length &&
    taken.data.lines.every((line) =>
      data.lines.some((one) => one.item === line.item && one.quantity === line.quantity && !one.custom?.length),
    )
      ? taken
      : null;
  const { lines, lost } = await fullLines(data, agreed ? new Map(agreed.data.lines.map((line) => [line.item, line.price])) : undefined);
  const promos = agreed ? [] : promosOf(settings);
  const links =
    lines.length && promos.some((promo) => promo.category)
      ? await all<{ post_id: number; term_id: number }>(
          `SELECT post_id, term_id FROM {term_links} WHERE post_id IN (${lines.map(() => '?').join(', ')})`,
          ...lines.map((line) => line.post.id),
        )
      : [];
  const code = cleanCode(data.code);
  const uses = new Map(
    (code ? await all<{ code: string; used: number }>('SELECT code, used FROM {shop_codes} WHERE code = ?', code) : []).map((row) => [
      row.code,
      Number(row.used),
    ]),
  );
  // A card cannot be bought cheaper than what it is worth.
  const isCard = (line: FullLine): boolean => line.fields.shop_kind === 'voucher';
  const things = lines.map((line) => ({
    total: isCard(line) ? 0 : line.total,
    price: line.price.now,
    quantity: line.quantity,
    product: line.post.id,
    categories: links.filter((link) => Number(link.post_id) === line.post.id).map((link) => Number(link.term_id)),
  }));
  const { off, ...rest } = discountsFor(promos, things, code, today(), (name) => uses.get(name) ?? 0);
  const full = lines.reduce((sum, line) => sum + line.total, 0);
  const points = loyaltyOn(settings) ? await pointsOf(userId) : 0;
  const left = lines.map((line, index) => (isCard(line) ? 0 : line.total - off[index]));
  const pointsOff =
    data.points && points
      ? Math.min(
          valueOf(points, settings),
          left.reduce((sum, value) => sum + value, 0),
        )
      : 0;
  spread(pointsOff, left).forEach((value, index) => {
    off[index] += value;
  });
  const discount = off.reduce((sum, value) => sum + value, 0);
  const wanted = data.voucher && isVoucherCode(data.voucher) ? await findVoucher(data.voucher) : null;
  const voucherProblem = !data.voucher
    ? ''
    : lines.some(isCard)
      ? t('Kartą podarunkową nie zapłacisz za inną kartę.')
      : usable(wanted)
        ? ''
        : t('Ta karta nie działa albo nie ma już na niej pieniędzy.');
  return {
    lines: lines.map((line, index) => ({ ...line, discount: off[index] })),
    lost,
    full,
    total: full - discount,
    discount,
    ...rest,
    voucher: voucherProblem ? null : wanted,
    voucherProblem,
    points,
    pointsUsed: pointsOff ? pointsFor(pointsOff, settings) : 0,
    pointsOff,
    offer: agreed?.id ?? 0,
  };
}
/** Uses a code up inside of the transaction of an order. False when somebody has taken the last one. */
export async function takeCode(code: string, limit: number): Promise<boolean> {
  const more = limit ? ' AND used < ?' : '';
  return (await run(`UPDATE {shop_codes} SET used = used + 1 WHERE code = ?${more}`, code, ...(limit ? [limit] : []))).changes > 0;
}
/** Tells whether a customer has used a code up. An order that was cancelled gives its use back. */
export async function usedUp(code: string, each: number, email: string, userId: number | null): Promise<boolean> {
  if (!each) return false;
  const uses = await count(
    `SELECT COUNT(*) FROM {shop_orders} WHERE code = ? AND status != 'cancelled' AND (email = ?${userId ? ' OR user_id = ?' : ''})`,
    code,
    email,
    ...(userId ? [userId] : []),
  );
  return uses >= each;
}
/** A row has to be there before the order, so that taking the code is one step for every database. */
export async function prepareCode(code: string): Promise<void> {
  if (!(await get('SELECT 1 AS found FROM {shop_codes} WHERE code = ?', code)))
    await insert('shop_codes', { code, used: 0 }).catch(() => undefined);
}
export const giveCodeBack = async (code: string): Promise<void> => {
  await run('UPDATE {shop_codes} SET used = used - 1 WHERE code = ? AND used > 0', code);
};
