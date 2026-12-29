import { csvLine } from '@/core/csv';
import { all, get, insert, now, run, transaction } from '@/core/db';
import { t } from '@/core/i18n';
import { touchContent } from '@/core/page-cache';
import { setStock } from './catalog';
import { changeLot } from './lots';

/** One place to count: pieces of a thing that lie in no lot, or one lot of it. */
export interface Shelf {
  item: number;
  lot: number;
  name: string;
  sku: string;
  ean: string;
  about: string;
  /** Pieces for sale and pieces of orders that have not left yet: both lie on the shelf. */ stock: number | null;
  waiting: number;
  cost: number | null;
}
export interface Counted extends Shelf {
  counted: number | null;
  /** What should have been there when it was counted. */ expected: number;
}
const markOf = (item: number, lot: number): string => `${item}|${lot}`;
/** Pieces of orders that are still here, taken off the stock already when the orders were made. */
async function waitingPieces(only?: number): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (const row of await all<any>(
    `SELECT m.item_id, COALESCE(m.lot_id, 0) AS lot, -SUM(m.change_by) AS pieces FROM {shop_moves} m JOIN {shop_orders} o ON o.id = m.order_id WHERE o.status IN ('held', 'new', 'paid', 'packing')${only ? ' AND m.item_id = ?' : ''} GROUP BY m.item_id, COALESCE(m.lot_id, 0)`,
    ...(only ? [only] : []),
  ))
    map.set(markOf(Number(row.item_id), Number(row.lot)), Math.max(0, Number(row.pieces)));
  return map;
}
/** Everything there is to count. Sets are left out, because their parts are counted. */
export async function shelves(only?: number): Promise<Shelf[]> {
  const items = await all<any>(
    `SELECT i.*, p.title FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id LEFT JOIN {post_meta} m ON m.post_id = p.id AND m.name = 'shop_kind' WHERE i.active = 1 AND p.status != 'trash' AND COALESCE(m.value, '') NOT IN ('"bundle"', '"digital"', '"service"', '"voucher"')${only ? ' AND i.id = ?' : ''} ORDER BY p.title, p.id, i.position, i.id`,
    ...(only ? [only] : []),
  );
  const lots = new Map<number, any[]>();
  for (const lot of await all<any>(
    `SELECT * FROM {shop_lots} WHERE quantity > 0${only ? ' AND item_id = ?' : ''} ORDER BY place, expires_on, id`,
    ...(only ? [only] : []),
  ))
    lots.set(Number(lot.item_id), [...(lots.get(Number(lot.item_id)) ?? []), lot]);
  const waiting = await waitingPieces(only);
  return items.flatMap((row): Shelf[] => {
    const own = lots.get(Number(row.id)) ?? [];
    const base = {
      item: Number(row.id),
      name: [row.title, row.name].filter(Boolean).join(', '),
      sku: String(row.sku ?? ''),
      ean: String(row.ean ?? ''),
      cost: row.cost === null ? null : Number(row.cost),
    };
    // Expired pieces lie on the shelf, though they are not for sale any more.
    const inside = own.filter((lot) => !Number(lot.expired)).reduce((sum, lot) => sum + Number(lot.quantity), 0);
    const stock = row.stock === null ? null : Math.max(0, Number(row.stock) - inside);
    const loose = { ...base, lot: 0, about: own.length ? t('poza partiami') : '', stock, waiting: waiting.get(markOf(base.item, 0)) ?? 0 };
    return [
      ...own.map((lot) => ({
        ...base,
        lot: Number(lot.id),
        about: [lot.place, lot.batch, lot.expires_on].filter(Boolean).join(', '),
        stock: Number(lot.quantity),
        waiting: waiting.get(markOf(base.item, Number(lot.id))) ?? 0,
      })),
      ...(own.length && !stock && !loose.waiting ? [] : [loose]),
    ];
  });
}
export interface Counting {
  id: number;
  name: string;
  created_at: string;
  closed_at: string | null;
}
const read = (row: any): Counting => ({ ...row, id: Number(row.id) });
export const countings = async (): Promise<(Counting & { rows: number })[]> =>
  (
    await all<any>(
      'SELECT c.*, (SELECT COUNT(*) FROM {x_shop_count_rows} r WHERE r.count_id = c.id) AS pieces FROM {x_shop_counts} c ORDER BY c.id DESC LIMIT 100',
    )
  ).map((row) => ({ ...read(row), rows: Number(row.pieces) }));
export async function findCounting(id: number): Promise<Counting | null> {
  const row = await get('SELECT * FROM {x_shop_counts} WHERE id = ?', id);
  return row ? read(row) : null;
}
export const openCounting = (name: string, userId: number | null): Promise<number> =>
  insert('x_shop_counts', { name: name.trim().slice(0, 200), user_id: userId, created_at: now(), closed_at: null });
async function open(id: number): Promise<Counting> {
  const found = await findCounting(id);
  if (!found || found.closed_at) throw new Error('Ta inwentaryzacja jest już zamknięta.');
  return found;
}
/** Writes down how many pieces lie in one place. Null takes the number back. */
export async function noteCount(id: number, item: number, lot: number, counted: number | null, userId: number | null): Promise<void> {
  if (counted !== null && (!Number.isInteger(counted) || counted < 0 || counted > 9_999_999)) throw new Error('Podaj liczbę sztuk.');
  await open(id);
  const shelf = (await shelves(item)).find((one) => one.lot === lot);
  if (!shelf) throw new Error('Nie ma takiego produktu.');
  await transaction(async () => {
    await run('DELETE FROM {x_shop_count_rows} WHERE count_id = ? AND item_id = ? AND lot_id = ?', id, item, lot);
    if (counted === null) return;
    await insert('x_shop_count_rows', {
      count_id: id,
      item_id: item,
      lot_id: lot,
      counted,
      expected: (shelf.stock ?? 0) + shelf.waiting,
      user_id: userId,
      counted_at: now(),
    });
  });
}
/** One more piece, found by its code. A thing in several lots needs a person to say which of them it is. */
export async function countPiece(id: number, code: string, userId: number | null): Promise<{ name: string; counted: number }> {
  await open(id);
  const clean = code.trim();
  const found = clean
    ? await all<{ id: number }>('SELECT id FROM {shop_items} WHERE active = 1 AND (sku = ? OR ean = ?) LIMIT 2', clean, clean)
    : [];
  if (!found.length) throw new Error(t('Nie ma produktu z kodem {code}.', { code: clean }));
  if (found.length > 1) throw new Error(t('Kod {code} ma kilka produktów.', { code: clean }));
  const places = await shelves(Number(found[0].id));
  if (!places.length) throw new Error('Nie ma takiego produktu.');
  if (places.length > 1) throw new Error(t('{name} leży w kilku miejscach. Wpisz liczbę przy właściwym.', { name: places[0].name }));
  const [place] = places;
  const more = (
    await run(
      'UPDATE {x_shop_count_rows} SET counted = counted + 1, user_id = ?, counted_at = ? WHERE count_id = ? AND item_id = ? AND lot_id = ?',
      userId,
      now(),
      id,
      place.item,
      place.lot,
    )
  ).changes;
  if (!more) await noteCount(id, place.item, place.lot, 1, userId);
  const row = await get<{ counted: number }>(
    'SELECT counted FROM {x_shop_count_rows} WHERE count_id = ? AND item_id = ? AND lot_id = ?',
    id,
    place.item,
    place.lot,
  );
  return { name: place.name, counted: Number(row!.counted) };
}
/** All shelves with what was counted there. A closed counting shows only what it has counted. */
export async function countedShelves(id: number): Promise<Counted[]> {
  const rows = new Map(
    (await all<any>('SELECT * FROM {x_shop_count_rows} WHERE count_id = ?', id)).map((row) => [
      markOf(Number(row.item_id), Number(row.lot_id)),
      { counted: Number(row.counted), expected: Number(row.expected) },
    ]),
  );
  return (await shelves()).map((shelf) => {
    const row = rows.get(markOf(shelf.item, shelf.lot));
    return { ...shelf, counted: row?.counted ?? null, expected: row?.expected ?? (shelf.stock ?? 0) + shelf.waiting };
  });
}
export interface Difference {
  item: number;
  lot: number;
  name: string;
  about: string;
  expected: number;
  counted: number;
  value: number | null;
}
/** What is missing and what is too many. Things nobody has counted count as gone only when the owner says so. */
export async function differences(id: number, rest: 'leave' | 'zero' = 'leave'): Promise<Difference[]> {
  return (await countedShelves(id)).flatMap((one) => {
    const counted = one.counted ?? (rest === 'zero' && one.stock !== null ? 0 : null);
    if (counted === null || (counted === one.expected && one.stock !== null)) return [];
    return [
      {
        item: one.item,
        lot: one.lot,
        name: one.name,
        about: one.about,
        expected: one.expected,
        counted,
        value: one.cost === null ? null : one.cost * (counted - one.expected),
      },
    ];
  });
}
/**
 * Brings the stock in line with what was counted. Only the difference is applied, so pieces sold or
 * sent between the counting and this moment are not counted twice.
 */
export async function closeCounting(
  id: number,
  rest: 'leave' | 'zero',
  userId: number | null,
): Promise<{ changed: number; problems: string[] }> {
  await open(id);
  const list = await differences(id, rest);
  if (!(await run('UPDATE {x_shop_counts} SET closed_at = ? WHERE id = ? AND closed_at IS NULL', now(), id)).changes)
    throw new Error('Ta inwentaryzacja jest już zamknięta.');
  let changed = 0;
  const problems: string[] = [];
  for (const one of list)
    try {
      await transaction(async () => {
        const by = one.counted - one.expected;
        const item = await get<{ stock: number | null }>('SELECT stock FROM {shop_items} WHERE id = ?', one.item);
        if (!item) return;
        if (one.lot) {
          const lot = await get<any>('SELECT * FROM {shop_lots} WHERE id = ?', one.lot);
          if (!lot) return;
          await changeLot(
            {
              itemId: one.item,
              id: one.lot,
              place: lot.place,
              batch: lot.batch,
              expires: lot.expires_on,
              quantity: Math.max(0, Number(lot.quantity) + by),
              reason: 'count',
            },
            userId,
          );
        } else {
          const seen = item.stock === null ? null : Number(item.stock);
          await setStock(one.item, Math.max(0, (seen ?? 0) + by), 'count', userId, { seen, quiet: true });
        }
        // Kept for the protocol, also when nobody counted this thing and it counts as gone.
        if (
          !(
            await run(
              'UPDATE {x_shop_count_rows} SET counted = ? WHERE count_id = ? AND item_id = ? AND lot_id = ?',
              one.counted,
              id,
              one.item,
              one.lot,
            )
          ).changes
        )
          await insert('x_shop_count_rows', {
            count_id: id,
            item_id: one.item,
            lot_id: one.lot,
            counted: one.counted,
            expected: one.expected,
            user_id: userId,
            counted_at: now(),
          });
      });
      changed++;
    } catch (error) {
      problems.push(`${one.name}: ${t((error as Error).message)}`);
    }
  if (changed) await touchContent();
  return { changed, problems };
}
/** Throws away an unfinished counting. The stock stays as it is. */
export async function dropCounting(id: number): Promise<void> {
  await open(id);
  await run('DELETE FROM {x_shop_count_rows} WHERE count_id = ?', id);
  await run('DELETE FROM {x_shop_counts} WHERE id = ?', id);
}
/** The protocol of a counting as a sheet. */
export async function countingSheet(id: number): Promise<string> {
  const typed = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');
  const rows = await all<any>(
    'SELECT r.*, i.sku, i.ean, i.name AS variant, i.cost, p.title, u.name AS person, l.place, l.batch FROM {x_shop_count_rows} r JOIN {shop_items} i ON i.id = r.item_id JOIN {posts} p ON p.id = i.post_id LEFT JOIN {users} u ON u.id = r.user_id LEFT JOIN {shop_lots} l ON l.id = r.lot_id WHERE r.count_id = ? ORDER BY p.title, i.position, r.lot_id',
    id,
  );
  const head = [
    t('Produkt'),
    t('Kod'),
    t('EAN'),
    t('Miejsce'),
    t('Partia'),
    t('Powinno być'),
    t('Policzone'),
    t('Różnica'),
    t('Wartość różnicy netto'),
    t('Kto'),
    t('Data'),
  ];
  return `\uFEFF${csvLine(head)}${rows
    .map((row) => {
      const by = Number(row.counted) - Number(row.expected);
      return csvLine([
        [row.title, row.variant].filter(Boolean).join(', '),
        row.sku ?? '',
        row.ean ?? '',
        row.place ?? '',
        row.batch ?? '',
        String(Number(row.expected)),
        String(Number(row.counted)),
        String(by),
        row.cost === null ? '' : typed(by * Number(row.cost)),
        row.person ?? '',
        String(row.counted_at).slice(0, 16).replace('T', ' '),
      ]);
    })
    .join('')}`;
}
