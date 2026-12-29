import { all, insert, run } from '@/core/db';
import type { Item, Price } from './catalog';
import type { Client } from './firms';
import { percentOf, toCents } from './money';

/** A price that counts from a number of pieces up. */
export interface Tier {
  from: number;
  price: number;
}
/** Prices of the fields of a product. They hold for each of its variants, and a percent is taken off the regular price. */
export const tiersIn = (item: Item, fields: Record<string, any>): Tier[] =>
  (Array.isArray(fields.shop_tiers) ? fields.shop_tiers : []).flatMap((row: any): Tier[] => {
    const from = Math.trunc(Number(row?.from) || 0);
    const percent = Number(String(row?.percent ?? '').replace(',', '.')) || 0;
    const price = toCents(row?.price) ?? (percent > 0 && percent < 100 ? item.price - percentOf(item.price, percent) : null);
    return from > 1 && price !== null && price > 0 ? [{ from, price }] : [];
  });
/** Prices loaded from a sheet, for everybody and for the group of the client. */
export async function loadedTiers(ids: number[], client: Client | null): Promise<Map<number, Tier[]>> {
  const found = new Map<number, Tier[]>();
  const wanted = [...new Set(ids)].filter(Number.isInteger);
  if (!wanted.length) return found;
  for (const row of await all<{ item_id: number; pieces: number; price: number }>(
    `SELECT item_id, pieces, price FROM {x_shop_tiers} WHERE item_id IN (${wanted.map(() => '?').join(', ')}) AND group_key IN ('', ?)`,
    ...wanted,
    client?.group?.key ?? '',
  )) {
    const id = Number(row.item_id);
    found.set(id, [...(found.get(id) ?? []), { from: Number(row.pieces), price: Number(row.price) }]);
  }
  return found;
}
/** Steps worth showing: each one cheaper than the price of a single piece and than the step before it. */
export function stepsBelow(price: number, tiers: Tier[]): Tier[] {
  const steps: Tier[] = [];
  for (const tier of [...tiers].sort((a, b) => a.from - b.from || a.price - b.price))
    if (tier.price < (steps.at(-1)?.price ?? price)) {
      if (steps.at(-1)?.from === tier.from) steps.pop();
      steps.push(tier);
    }
  return steps;
}
/** The price of one piece when that many are bought. A promotion that is cheaper still stays. */
export function priceFor(price: Price, tiers: Tier[], quantity: number): Price {
  const step = stepsBelow(price.now, tiers).findLast((tier) => tier.from <= quantity);
  return step ? { now: step.price, regular: price.regular, onSale: false } : price;
}
/** Writes one price down; null takes it away. */
export async function saveTier(item: number, group: string, pieces: number, price: number | null): Promise<void> {
  await run('DELETE FROM {x_shop_tiers} WHERE item_id = ? AND group_key = ? AND pieces = ?', item, group, pieces);
  if (price) await insert('x_shop_tiers', { item_id: item, group_key: group, pieces, price });
}
/** Forgets prices of things that exist no more. */
export const pruneTiers = async (): Promise<number> =>
  (await run('DELETE FROM {x_shop_tiers} WHERE NOT EXISTS (SELECT 1 FROM {shop_items} i WHERE i.id = {x_shop_tiers}.item_id)')).changes;
