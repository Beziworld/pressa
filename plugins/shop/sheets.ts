import { csvLine, withoutGuard } from '@/core/csv';
import { openSheet } from '@/core/csv-import';
import { all, insert, run, transaction } from '@/core/db';
import { t } from '@/core/i18n';
import { touchContent } from '@/core/page-cache';
import { setStock } from './catalog';
import { groupsOf } from './firms';
import { toCents } from './money';
import { saveTier } from './tiers';

/** Names of columns as the sheets of the shop and those of wholesalers have them, in every language of the panel. */
const COLUMNS = {
  id: ['id'],
  sku: [
    ...['kod', 'kod produktu', 'symbol', 'sku', 'code', 'product code', 'artikelnummer', 'code (sku)'],
    ...['код', 'kód', 'référence', 'código', 'referencia', 'codice'],
  ],
  ean: ['ean', 'gtin', 'kod ean', 'barcode'],
  stock: [
    ...['stan', 'stan magazynu', 'ilość', 'ilosc', 'sztuk', 'stock', 'quantity', 'qty', 'bestand', 'menge'],
    ...['залишок', 'залишок на складі', 'кількість', 'stav', 'stav skladu', 'množství', 'quantité'],
    ...['existencias', 'cantidad', 'giacenza', 'quantità'],
  ],
  fresh: [
    ...['nowy stan', 'nowy stan magazynu', 'new stock', 'neuer bestand'],
    ...['новий залишок на складі', 'nový stav skladu', 'nouveau stock', 'nuevas existencias', 'nuova giacenza'],
  ],
  group: ['grupa', 'group', 'gruppe', 'група', 'skupina', 'groupe', 'grupo', 'gruppo'],
  from: [
    ...['od ilu sztuk', 'from how many pieces', 'ab stückzahl', 'od sztuk', 'from pieces', 'from', 'ab stück', 'ab'],
    ...['від скількох штук', 'od kolika kusů', 'à partir de combien de pièces', 'a partir de cuántas unidades', 'da quanti pezzi'],
  ],
  price: [
    ...['cena brutto', 'cena', 'gross price', 'price', 'bruttopreis', 'preis'],
    ...['ціна брутто', 'ціна', 'cena s dph', 'prix ttc', 'prix', 'precio con impuestos', 'precio', 'prezzo lordo', 'prezzo'],
  ],
} as const;
type Column = keyof typeof COLUMNS;
export const columnsOf = (names: string[]): Partial<Record<Column, string>> =>
  Object.fromEntries(
    (Object.keys(COLUMNS) as Column[]).flatMap((key) => {
      const found = names.find((name) => (COLUMNS[key] as readonly string[]).includes(name.normalize('NFC').trim().toLowerCase()));
      return found ? [[key, found]] : [];
    }),
  );

interface Known {
  id: number;
  sku: string;
  ean: string;
  name: string;
  stock: number | null;
  price: number;
  lots: boolean;
}
async function knownItems(): Promise<Known[]> {
  const lots = new Set((await all<{ item_id: number }>('SELECT DISTINCT item_id FROM {shop_lots}')).map((row) => Number(row.item_id)));
  return (
    await all<any>(
      "SELECT i.id, i.sku, i.ean, i.name, i.stock, i.price, p.title FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id WHERE i.active = 1 AND p.status != 'trash' ORDER BY p.title, p.id, i.position, i.id",
    )
  ).map((row) => ({
    id: Number(row.id),
    sku: String(row.sku ?? ''),
    ean: String(row.ean ?? ''),
    name: [row.title, row.name].filter(Boolean).join(', '),
    stock: row.stock === null ? null : Number(row.stock),
    price: Number(row.price),
    lots: lots.has(Number(row.id)),
  }));
}
/** Finds the thing a row is about: by the number from a sheet of this shop, then by its code, then by EAN. */
function finder(items: Known[]): (row: Partial<Record<Column, string>>) => Known {
  const index = (key: 'sku' | 'ean'): Map<string, Known[]> => {
    const map = new Map<string, Known[]>();
    for (const item of items) {
      const code = item[key].toLowerCase();
      if (code) map.set(code, [...(map.get(code) ?? []), item]);
    }
    return map;
  };
  const [byId, bySku, byEan] = [new Map(items.map((item) => [String(item.id), item])), index('sku'), index('ean')];
  return (row) => {
    if (row.id) {
      const item = byId.get(row.id);
      if (!item) throw new Error(t('Nie ma produktu o numerze {id}.', { id: row.id }));
      return item;
    }
    const [sku, ean] = [(row.sku ?? '').toLowerCase(), (row.ean ?? '').replace(/\D/g, '')];
    const found = (sku && bySku.get(sku)) || (ean && byEan.get(ean)) || [];
    if (!sku && !ean) throw new Error(t('Wiersz nie ma kodu ani EAN.'));
    if (!found.length) throw new Error(t('Nie ma produktu z kodem {code}.', { code: row.sku || row.ean || '' }));
    if (found.length > 1) throw new Error(t('Kod {code} ma kilka produktów.', { code: row.sku || row.ean || '' }));
    return found[0];
  };
}
export interface SheetStep {
  line: number;
  name: string;
  /** What is now and what would be, ready to show. */ before: string;
  after: string;
  /** Why the row is left out. */ wrong?: string;
  note?: string;
  run?: (userId: number | null) => Promise<void>;
}
export interface SheetPlan {
  steps: SheetStep[];
  /** Rows that change nothing. */ same: number;
}
function rowsOf(token: string, needed: Column[]): { line: number; row: Partial<Record<Column, string>>; has: Set<Column> }[] {
  const { columns, rows } = openSheet(token);
  const known = columnsOf(columns);
  if (!known.id && !known.sku && !known.ean) throw new Error(t('Plik musi mieć kolumnę Kod albo EAN.'));
  if (needed.length && !needed.some((key) => known[key]))
    throw new Error(t('W pliku brakuje kolumny: {name}.', { name: t(NAME[needed[0]]) }));
  const has = new Set(Object.keys(known) as Column[]);
  return rows.map((row, index) => ({
    line: index + 2,
    has,
    row: Object.fromEntries(Object.entries(known).map(([key, name]) => [key, withoutGuard(row[name] ?? '').trim()])),
  }));
}
const NAME: Record<Column, string> = {
  id: 'ID',
  sku: 'Kod',
  ean: 'EAN',
  stock: 'Stan magazynu',
  fresh: 'Nowy stan magazynu',
  group: 'Grupa',
  from: 'Od ilu sztuk',
  price: 'Cena brutto',
};
const typed = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');

/** The stock as a sheet. The last column is left for new numbers. */
export async function stockSheet(): Promise<string> {
  const head = [t('ID'), t('Kod'), t('EAN'), t('Produkt'), t('Stan magazynu'), t('Nowy stan magazynu')];
  return `\uFEFF${csvLine(head)}${(await knownItems())
    .map((item) => csvLine([String(item.id), item.sku, item.ean, item.name, item.stock === null ? '' : String(item.stock), '']))
    .join('')}`;
}
/**
 * What a sheet would do to the stock. A sheet of this shop says what the number was, so pieces sold
 * after it was downloaded are not brought back; a sheet from a wholesaler has one number that is taken as it is.
 */
export async function planStock(token: string): Promise<SheetPlan> {
  const rows = rowsOf(token, ['fresh', 'stock']);
  const find = finder(await knownItems());
  const plan: SheetPlan = { steps: [], same: 0 };
  const seen = new Set<number>();
  for (const { line, row, has } of rows) {
    const value = has.has('fresh') ? row.fresh! : row.stock!;
    if (!value) {
      plan.same++;
      continue;
    }
    let name = row.sku || row.ean || row.id || '';
    try {
      const item = find(row);
      name = item.name;
      const wanted = value === '-' ? null : Number(value.replace(/\s/g, '').replace(/[.,]0+$/, ''));
      if (wanted !== null && (!Number.isInteger(wanted) || wanted < 0 || wanted > 9_999_999))
        throw new Error(t('„{value}” nie jest liczbą sztuk.', { value }));
      if (seen.has(item.id)) throw new Error(t('Ten produkt jest w pliku drugi raz.'));
      seen.add(item.id);
      if (item.lots) throw new Error(t('Te sztuki są rozłożone na partie. Zmień je w historii produktu albo inwentaryzacją.'));
      const then = has.has('fresh') && /^\d+$/.test(row.stock ?? '') ? Number(row.stock) : null;
      const moved = then !== null && item.stock !== null && wanted !== null ? item.stock - then : 0;
      const after = wanted === null ? null : Math.max(0, wanted + moved);
      if (after === item.stock) {
        plan.same++;
        continue;
      }
      plan.steps.push({
        line,
        name,
        before: item.stock === null ? t('bez liczenia') : String(item.stock),
        after: after === null ? t('bez liczenia') : String(after),
        ...(moved ? { note: t('Od pobrania pliku stan zmienił się o {count}, więc doliczamy tę zmianę.', { count: moved }) } : {}),
        run: async (userId) => {
          await setStock(item.id, after, 'sheet', userId, { seen: item.stock, quiet: true });
        },
      });
    } catch (error) {
      plan.steps.push({ line, name, before: '', after: '', wrong: (error as Error).message });
    }
  }
  return plan;
}

/** Prices of groups and prices for a number of pieces as one sheet; with `all` also things that have none, to be filled in. */
export async function tierSheet(settings: Record<string, any>, group: string, whole: boolean): Promise<string> {
  const names = new Map(groupsOf(settings).map((one) => [one.key, one.name]));
  const items = await knownItems();
  const only = group === '*' ? '' : ' WHERE group_key = ?';
  const values = group === '*' ? [] : [group];
  const rows = [
    ...(await all<any>(`SELECT item_id, group_key, 1 AS pieces, price FROM {shop_group_prices}${only}`, ...values)),
    ...(await all<any>(`SELECT item_id, group_key, pieces, price FROM {x_shop_tiers}${only}`, ...values)),
  ].filter((row) => !row.group_key || names.has(row.group_key));
  const byItem = new Map<number, any[]>();
  for (const row of rows) byItem.set(Number(row.item_id), [...(byItem.get(Number(row.item_id)) ?? []), row]);
  const head = [t('ID'), t('Kod'), t('EAN'), t('Produkt'), t('Zwykła cena'), t('Grupa'), t('Od ilu sztuk'), t('Cena brutto')];
  return `\uFEFF${csvLine(head)}${items
    .flatMap((item) => {
      const start = [String(item.id), item.sku, item.ean, item.name, typed(item.price)];
      const own = (byItem.get(item.id) ?? []).sort(
        (a, b) => String(a.group_key).localeCompare(String(b.group_key)) || Number(a.pieces) - Number(b.pieces),
      );
      if (!own.length) return whole ? [csvLine([...start, group === '*' ? '' : (names.get(group) ?? ''), '', ''])] : [];
      return own.map((row) => csvLine([...start, names.get(row.group_key) ?? '', String(Number(row.pieces)), typed(Number(row.price))]));
    })
    .join('')}`;
}
/** What a price list would change. An empty price takes the price of that row away. */
export async function planTiers(settings: Record<string, any>, token: string, group = '*'): Promise<SheetPlan> {
  const rows = rowsOf(token, ['price']);
  const find = finder(await knownItems());
  const groups = groupsOf(settings);
  const now = new Map<string, number>();
  for (const row of await all<any>('SELECT item_id, group_key, price FROM {shop_group_prices}'))
    now.set(`${row.item_id}|${row.group_key}|1`, Number(row.price));
  for (const row of await all<any>('SELECT item_id, group_key, pieces, price FROM {x_shop_tiers}'))
    now.set(`${row.item_id}|${row.group_key}|${row.pieces}`, Number(row.price));
  const plan: SheetPlan = { steps: [], same: 0 };
  const seen = new Set<string>();
  for (const { line, row, has } of rows) {
    let name = row.sku || row.ean || row.id || '';
    // A sheet with every product has rows nobody has filled in.
    if (!row.price && !row.from) {
      plan.same++;
      continue;
    }
    try {
      const item = find(row);
      name = item.name;
      const said = (row.group ?? '').toLowerCase();
      const chosen = said ? groups.find((one) => one.key === said || one.name.toLowerCase() === said) : undefined;
      if (said && !chosen) throw new Error(t('Nie ma grupy cenowej „{name}”.', { name: row.group! }));
      const key = chosen?.key ?? (has.has('group') || group === '*' ? '' : group);
      const from = row.from ? Number(row.from) : 1;
      if (!Number.isInteger(from) || from < 1 || from > 1_000_000)
        throw new Error(t('„{value}” nie jest liczbą sztuk.', { value: row.from! }));
      if (!key && from === 1) throw new Error(t('Ta cena nie ma grupy ani progu od 2 sztuk. Zwykłe ceny zmienisz na ekranie Zmiana cen.'));
      const price = row.price ? toCents(row.price) : null;
      if (row.price && !price) throw new Error(t('„{value}” nie jest ceną.', { value: row.price }));
      const mark = `${item.id}|${key}|${from}`;
      if (seen.has(mark)) throw new Error(t('Ten produkt jest w pliku drugi raz.'));
      seen.add(mark);
      const before = now.get(mark) ?? null;
      if (before === price) {
        plan.same++;
        continue;
      }
      const about = [
        key ? (groups.find((one) => one.key === key)?.name ?? key) : t('Wszyscy'),
        ...(from > 1 ? [t('od {count} szt.', { count: from })] : []),
      ];
      plan.steps.push({
        line,
        name: `${name} (${about.join(', ')})`,
        before: before === null ? '-' : typed(before),
        after: price === null ? '-' : typed(price),
        ...(price !== null && price >= item.price
          ? { note: t('Nie jest niższa od zwykłej ceny {price}, więc nikt jej nie zobaczy.', { price: typed(item.price) }) }
          : {}),
        run: async () => {
          if (from > 1) return saveTier(item.id, key, from, price);
          await run('DELETE FROM {shop_group_prices} WHERE group_key = ? AND item_id = ?', key, item.id);
          if (price) await insert('shop_group_prices', { group_key: key, item_id: item.id, price });
        },
      });
    } catch (error) {
      plan.steps.push({ line, name, before: '', after: '', wrong: (error as Error).message });
    }
  }
  return plan;
}
/** Does what a plan says. Rows that could not be done are named, and the others stay done. */
export async function applySheet(plan: SheetPlan, userId: number | null): Promise<{ done: number; problems: string[] }> {
  let done = 0;
  const problems: string[] = [];
  const steps = plan.steps.filter((step) => step.run);
  // Small packs, so a long sheet does not hold the database from people who are buying.
  for (let start = 0; start < steps.length; start += 100) {
    const pack = steps.slice(start, start + 100);
    try {
      await transaction(async () => {
        for (const step of pack) await step.run!(userId);
      });
      done += pack.length;
    } catch {
      for (const step of pack)
        try {
          await transaction(() => step.run!(userId));
          done++;
        } catch (error) {
          problems.push(`${step.name}: ${t((error as Error).message)}`);
        }
    }
  }
  if (done) await touchContent();
  return { done, problems };
}
