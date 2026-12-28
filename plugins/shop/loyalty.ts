import { get, insert, now, run, transaction } from '@/core/db';
import { option } from '@/core/options';
import type { Order } from './orders';

type Settings = Record<string, any>;
export const loyaltyOn = (settings: Settings): boolean => !!settings.loyalty && worth(settings) > 0;
/** Value of a point in hundredths of the smallest unit, so a point may be worth less than a grosz. */
const worth = (settings: Settings): number =>
  Math.round((Number(String(settings.loyalty_value ?? '0,01').replace(',', '.')) || 0) * 10_000);
export const valueOf = (points: number, settings: Settings): number => Math.floor((points * worth(settings)) / 100);
/** The fewest points that give this amount. */
export const pointsFor = (cents: number, settings: Settings): number => Math.ceil((cents * 100) / worth(settings));
export const pointsOf = async (userId: number | null): Promise<number> =>
  userId ? Number((await get<{ points: number }>('SELECT points FROM {shop_loyalty} WHERE user_id = ?', userId))?.points ?? 0) : 0;
/** Changes the points of an account once for each `key`. False when there are too few of them. */
export async function movePoints(userId: number, change: number, key: string, orderId: number | null): Promise<boolean> {
  if (!change) return true;
  if (await get('SELECT 1 AS found FROM {shop_loyalty_moves} WHERE make_key = ?', key)) return true;
  await insert('shop_loyalty_moves', { user_id: userId, order_id: orderId, change_by: change, make_key: key, created_at: now() });
  if ((await run('UPDATE {shop_loyalty} SET points = points + ? WHERE user_id = ? AND points + ? >= 0', change, userId, change)).changes)
    return true;
  if (change < 0 || (await get('SELECT 1 AS found FROM {shop_loyalty} WHERE user_id = ?', userId))) return false;
  await insert('shop_loyalty', { user_id: userId, points: change });
  return true;
}
/** Gives points for a finished order, and takes them back when the money goes back. */
export async function settlePoints(order: Order): Promise<void> {
  const settings = option<Settings>('plugin_shop', {});
  if (!order.user_id) return;
  const earned = Math.floor((order.items_total / 100) * (Number(String(settings.loyalty_earn ?? 1).replace(',', '.')) || 0));
  if (order.status === 'done' && loyaltyOn(settings) && earned > 0)
    await transaction(() => movePoints(order.user_id!, earned, `earned:${order.id}`, order.id));
  if (order.status !== 'refunded') return;
  const given = await get<{ change_by: number }>('SELECT change_by FROM {shop_loyalty_moves} WHERE make_key = ?', `earned:${order.id}`);
  // Points already spent cannot go below zero, so only what is left is taken.
  if (given) {
    const take = Math.min(Number(given.change_by), await pointsOf(order.user_id));
    if (take) await transaction(() => movePoints(order.user_id!, -take, `untaken:${order.id}`, order.id));
  }
}
