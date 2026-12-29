import { all, get, json, run } from '@/core/db';
import { findOrder, linesOf, moveOrder, workOf, type Order, type OrderLine } from './orders';

export interface PickLine extends OrderLine {
  picked: number;
  ean: string;
  image_id: number | null;
}
export const pickLines = async (orderId: number): Promise<PickLine[]> =>
  (
    await all<any>(
      'SELECT l.*, i.ean, i.image_id FROM {shop_lines} l LEFT JOIN {shop_items} i ON i.id = l.item_id WHERE l.order_id = ? ORDER BY l.id',
      orderId,
    )
  ).map((row) => ({ ...row, id: Number(row.id), quantity: Number(row.quantity), picked: Number(row.picked), ean: row.ean ?? '' }));
/** Orders that wait and have something to pack; a paid booking or a file is no parcel. */
async function parcels(): Promise<number[]> {
  const found: number[] = [];
  for (const row of await all<any>("SELECT id, shipping, data FROM {shop_orders} WHERE status IN ('paid', 'packing') ORDER BY id"))
    if (
      (await workOf({ id: Number(row.id), shipping: row.shipping, data: json<Order['data']>(row.data, {} as Order['data']) })) === 'parcel'
    )
      found.push(Number(row.id));
  return found;
}
/** Everything needed for the orders that wait, added up, so one walk through the shelves is enough. */
export async function pickList(): Promise<{ name: string; sku: string; ean: string; quantity: number; orders: number }[]> {
  const ids = await parcels();
  return (
    await all<any>(
      `SELECT l.name, l.sku, MAX(COALESCE(i.ean, '')) AS ean, SUM(l.quantity - l.picked) AS quantity, COUNT(DISTINCT l.order_id) AS orders FROM {shop_lines} l JOIN {shop_orders} o ON o.id = l.order_id LEFT JOIN {shop_items} i ON i.id = l.item_id WHERE o.id IN (${ids.join(', ') || '0'}) AND l.quantity > l.picked GROUP BY l.name, l.sku ORDER BY l.name`,
    )
  ).map((row) => ({ ...row, quantity: Number(row.quantity), orders: Number(row.orders) }));
}
export async function waitingOrders(): Promise<
  (Pick<Order, 'id' | 'number' | 'status' | 'created_at'> & { pieces: number; picked: number })[]
> {
  const ids = await parcels();
  return (
    await all<any>(
      `SELECT o.id, o.number, o.status, o.created_at, SUM(l.quantity) AS pieces, SUM(l.picked) AS picked FROM {shop_orders} o JOIN {shop_lines} l ON l.order_id = o.id WHERE o.id IN (${ids.join(', ') || '0'}) GROUP BY o.id, o.number, o.status, o.created_at ORDER BY o.id LIMIT 200`,
    )
  ).map((row) => ({ ...row, id: Number(row.id), pieces: Number(row.pieces), picked: Number(row.picked) }));
}
/** Notes one more piece taken off the shelf, found by its code. The first scan moves the order to packing. */
export async function pickPiece(orderId: number, code: string, userId: number | null): Promise<PickLine> {
  const order = await findOrder(orderId);
  if (!order || !['paid', 'packing'].includes(order.status)) throw new Error('Tego zamówienia nie trzeba pakować.');
  const clean = code.trim();
  const lines = await pickLines(orderId);
  const same = lines.filter((line) => clean && (line.ean === clean || line.sku.toLowerCase() === clean.toLowerCase()));
  if (!same.length) throw new Error('Tego kodu nie ma w zamówieniu.');
  for (const line of same)
    if (
      line.picked < line.quantity &&
      (await run('UPDATE {shop_lines} SET picked = picked + 1 WHERE id = ? AND picked < quantity', line.id)).changes
    ) {
      if (order.status === 'paid') await moveOrder(order, 'packing', userId).catch(() => false);
      return { ...line, picked: line.picked + 1 };
    }
  throw new Error('Tych sztuk jest już dosyć.');
}
/** Sets by hand how many pieces of a line are ready, for things without a code. */
export async function setPicked(orderId: number, lineId: number, picked: number, userId: number | null): Promise<void> {
  const order = await findOrder(orderId);
  const line = (await linesOf(orderId)).find((one) => Number(one.id) === lineId);
  if (!order || !line || !['paid', 'packing'].includes(order.status)) throw new Error('Tego zamówienia nie trzeba pakować.');
  await run(
    'UPDATE {shop_lines} SET picked = ? WHERE id = ?',
    Math.min(Number(line.quantity), Math.max(0, Math.trunc(picked) || 0)),
    lineId,
  );
  if (order.status === 'paid' && picked > 0) await moveOrder(order, 'packing', userId).catch(() => false);
}
export const isPicked = async (orderId: number): Promise<boolean> =>
  !(await get('SELECT 1 AS found FROM {shop_lines} WHERE order_id = ? AND picked < quantity LIMIT 1', orderId));
