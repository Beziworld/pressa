import { all, get, insert, now, run, transaction } from '@/core/db';
import { touchContent } from '@/core/page-cache';
import { today } from './catalog';

/** Pieces of one thing that lie together: in one place, from one batch. */
export interface Lot {
  id: number;
  item_id: number;
  place: string;
  batch: string;
  expires_on: string;
  quantity: number;
}
const read = (row: any): Lot => ({ ...row, id: Number(row.id), item_id: Number(row.item_id), quantity: Number(row.quantity) });
export const placesOf = (settings: Record<string, any>): string[] =>
  [
    ...new Set((Array.isArray(settings.depots) ? settings.depots : []).map((row: any) => String(row?.name ?? '').trim()).filter(Boolean)),
  ] as string[];
/** Lots in the order of selling: what expires first, then the places as the owner has put them. */
export async function lotsOf(itemId: number, places: string[] = []): Promise<Lot[]> {
  const rank = (place: string): number => {
    const at = places.indexOf(place);
    return at < 0 ? places.length : at;
  };
  return (await all('SELECT * FROM {shop_lots} WHERE item_id = ? AND quantity > 0', itemId))
    .map(read)
    .sort((a, b) => (a.expires_on || '9999').localeCompare(b.expires_on || '9999') || rank(a.place) - rank(b.place) || a.id - b.id);
}
export const hasLots = async (itemId: number): Promise<boolean> =>
  !!(await get('SELECT 1 AS found FROM {shop_lots} WHERE item_id = ? LIMIT 1', itemId));
/** Takes pieces from lots inside of the transaction of a sale. Pieces outside of any lot are given with lot 0. */
export async function takeLots(itemId: number, quantity: number, places: string[]): Promise<{ lot: number; quantity: number }[]> {
  const taken: { lot: number; quantity: number }[] = [];
  let left = quantity;
  for (const lot of await lotsOf(itemId, places)) {
    if (!left) break;
    if (lot.expires_on && lot.expires_on < today()) continue;
    const part = Math.min(left, lot.quantity);
    if (!(await run('UPDATE {shop_lots} SET quantity = quantity - ? WHERE id = ? AND quantity >= ?', part, lot.id, part)).changes) continue;
    taken.push({ lot: lot.id, quantity: part });
    left -= part;
  }
  if (left) taken.push({ lot: 0, quantity: left });
  return taken;
}
export const giveToLot = async (lot: number, quantity: number): Promise<void> => {
  if (lot) await run('UPDATE {shop_lots} SET quantity = quantity + ? WHERE id = ?', quantity, lot);
};
/**
 * Gives pieces of an order back, to the lots they were taken from, inside of a transaction. Without
 * `wanted` everything still outside comes back. What has come back before never comes back again, and
 * pieces of a batch past its date return to the batch only, because nobody may sell them.
 */
export async function returnPieces(
  orderId: number,
  reason: 'back' | 'returned',
  userId: number | null,
  at: string,
  wanted?: Map<number, number>,
): Promise<void> {
  const sums = (
    await all<{ item_id: number; lot_id: number | null; pieces: number }>(
      'SELECT item_id, lot_id, -SUM(change_by) AS pieces FROM {shop_moves} WHERE order_id = ? GROUP BY item_id, lot_id ORDER BY item_id, lot_id',
      orderId,
    )
  ).map((row) => ({ item: Number(row.item_id), lot: Number(row.lot_id) || 0, pieces: Number(row.pieces) }));
  const moved = new Set(sums.map(({ item }) => item));
  const steps: { item: number; lot: number; pieces: number }[] = [];
  for (const item of [...moved].sort((a, b) => a - b)) {
    const rows = sums.filter((row) => row.item === item);
    let left = Math.min(
      wanted ? (wanted.get(item) ?? 0) : Infinity,
      Math.max(
        0,
        rows.reduce((sum, row) => sum + row.pieces, 0),
      ),
    );
    for (const row of rows) {
      const pieces = Math.min(left, row.pieces);
      if (pieces <= 0) continue;
      steps.push({ ...row, pieces });
      left -= pieces;
    }
  }
  // Pieces that nobody counted when they were sold are on no list of moves, but they lie on the shelf now.
  for (const [item, pieces] of [...(wanted ?? [])].sort(([a], [b]) => a - b)) if (!moved.has(item)) steps.push({ item, lot: 0, pieces });
  for (const { item, lot, pieces } of steps) {
    // Pieces nobody counts any more have nowhere to come back to.
    if (!(await run('UPDATE {shop_items} SET stock = stock + ? WHERE id = ? AND stock IS NOT NULL', pieces, item)).changes) continue;
    await giveToLot(lot, pieces);
    const note = async (change: number, why: string, order: number | null): Promise<void> => {
      await insert('shop_moves', {
        item_id: item,
        lot_id: lot || null,
        change_by: change,
        after_stock: Number((await get('SELECT stock FROM {shop_items} WHERE id = ?', item))!.stock),
        reason: why,
        order_id: order,
        user_id: userId,
        created_at: at,
      });
    };
    await note(pieces, reason, orderId);
    if (!lot || !(await get('SELECT 1 AS found FROM {shop_lots} WHERE id = ? AND expired = 1', lot))) continue;
    await run('UPDATE {shop_items} SET stock = CASE WHEN stock > ? THEN stock - ? ELSE 0 END WHERE id = ?', pieces, pieces, item);
    await note(-pieces, 'expired', null);
  }
}
/** Pieces for sale that lie in no lot yet. */
export async function looseOf(itemId: number): Promise<number> {
  const row = await get<{ stock: number | null; lots: number }>(
    'SELECT i.stock, (SELECT COALESCE(SUM(l.quantity), 0) FROM {shop_lots} l WHERE l.item_id = i.id AND l.expired = 0) AS lots FROM {shop_items} i WHERE i.id = ?',
    itemId,
  );
  return Math.max(0, Number(row?.stock ?? 0) - Number(row?.lots ?? 0));
}
/** Adds a delivery or corrects a lot; the total number of pieces moves with it. */
export async function changeLot(
  input: {
    itemId: number;
    id?: number;
    place: string;
    batch: string;
    expires: string;
    quantity: number;
    /** New goods, and not a part of those counted already. */ delivery?: boolean;
    /** Why the number changes, for the history. */ reason?: string;
  },
  userId: number | null,
): Promise<void> {
  if (!Number.isInteger(input.quantity) || input.quantity < 0) throw new Error('Podaj liczbę sztuk.');
  if (input.expires && !/^\d{4}-\d\d-\d\d$/.test(input.expires)) throw new Error('Podaj poprawną datę ważności.');
  await transaction(async () => {
    const item = await get<{ stock: number | null }>('SELECT stock FROM {shop_items} WHERE id = ?', input.itemId);
    if (!item) throw new Error('Nie ma takiego produktu.');
    const old = input.id ? await get<any>('SELECT * FROM {shop_lots} WHERE id = ? AND item_id = ?', input.id, input.itemId) : undefined;
    if (input.id && !old) throw new Error('Nie ma takiej partii.');
    const values = {
      place: input.place.trim().slice(0, 100),
      batch: input.batch.trim().slice(0, 60),
      expires_on: input.expires,
      quantity: input.quantity,
    };
    const change = input.quantity - Number(old?.quantity ?? 0);
    const free = await looseOf(input.itemId);
    if (!old && !input.delivery && input.quantity > free) throw new Error('Tylu sztuk nie ma poza partiami. Zaznacz, że to nowa dostawa.');
    const inside = old || input.delivery ? change : 0;
    if (old)
      await run(
        'UPDATE {shop_lots} SET place = ?, batch = ?, expires_on = ?, quantity = ? WHERE id = ? AND quantity = ?',
        values.place,
        values.batch,
        values.expires_on,
        values.quantity,
        old.id,
        Number(old.quantity),
      ).then(({ changes }) => {
        if (!changes) throw new Error('Stan zmienił się w międzyczasie. Otwórz ekran ponownie.');
      });
    const id = old ? Number(old.id) : await insert('shop_lots', { item_id: input.itemId, ...values });
    if (!inside || Number(old?.expired)) return;
    if (
      !(
        await run(
          'UPDATE {shop_items} SET stock = COALESCE(stock, 0) + ? WHERE id = ? AND COALESCE(stock, 0) + ? >= 0',
          inside,
          input.itemId,
          inside,
        )
      ).changes
    )
      throw new Error('Stan nie może spaść poniżej zera.');
    await insert('shop_moves', {
      item_id: input.itemId,
      lot_id: id,
      change_by: inside,
      after_stock: Number((await get('SELECT stock FROM {shop_items} WHERE id = ?', input.itemId))!.stock),
      reason: input.reason ?? (old ? 'hand' : 'delivery'),
      order_id: null,
      user_id: userId,
      created_at: now(),
    });
  });
  await touchContent();
}
/** Takes what is past its date off the number of pieces for sale. The lot stays, to be found on the shelf. */
export async function expireLots(): Promise<number> {
  const old = (
    await all("SELECT * FROM {shop_lots} WHERE expires_on != '' AND expires_on < ? AND quantity > 0 AND expired = 0", today())
  ).map(read);
  for (const lot of old)
    await transaction(async () => {
      if (!(await run('UPDATE {shop_lots} SET expired = 1 WHERE id = ? AND expired = 0 AND quantity = ?', lot.id, lot.quantity)).changes)
        return;
      await run(
        'UPDATE {shop_items} SET stock = CASE WHEN stock > ? THEN stock - ? ELSE 0 END WHERE id = ? AND stock IS NOT NULL',
        lot.quantity,
        lot.quantity,
        lot.item_id,
      );
      await insert('shop_moves', {
        item_id: lot.item_id,
        lot_id: lot.id,
        change_by: -lot.quantity,
        after_stock: Number((await get('SELECT stock FROM {shop_items} WHERE id = ?', lot.item_id))!.stock),
        reason: 'expired',
        order_id: null,
        user_id: null,
        created_at: now(),
      });
    });
  if (old.length) await touchContent();
  return old.length;
}
/** Lots whose date comes soon, for the owner to sell first. */
export const soonExpired = async (days: number): Promise<(Lot & { title: string; name: string })[]> =>
  (
    await all<any>(
      "SELECT l.*, p.title, i.name FROM {shop_lots} l JOIN {shop_items} i ON i.id = l.item_id JOIN {posts} p ON p.id = i.post_id WHERE l.expires_on != '' AND l.expires_on <= ? AND l.quantity > 0 ORDER BY l.expires_on LIMIT 200",
      today(new Date(Date.now() + days * 864e5)),
    )
  ).map((row) => ({ ...read(row), title: row.title, name: row.name }));
/** Where the pieces of an order come from, for whoever packs it. */
export async function shelvesOf(orderId: number): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>();
  for (const row of await all<any>(
    'SELECT m.item_id, l.place, l.batch, l.expires_on, -SUM(m.change_by) AS pieces FROM {shop_moves} m JOIN {shop_lots} l ON l.id = m.lot_id WHERE m.order_id = ? GROUP BY m.item_id, l.place, l.batch, l.expires_on HAVING SUM(m.change_by) < 0',
    orderId,
  ))
    map.set(Number(row.item_id), [
      ...(map.get(Number(row.item_id)) ?? []),
      `${row.pieces} × ${[row.place, row.batch, row.expires_on].filter(Boolean).join(', ')}`,
    ]);
  return map;
}
