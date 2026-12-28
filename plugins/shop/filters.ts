import { all, insert, run, type Param } from '@/core/db';
import { language, mainLanguage, t } from '@/core/i18n';
import { inLanguage, type QueryArgs } from '@/core/posts';
import type { SiteQuery } from '@/core/query';
import { escapeHtml, slugify } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { today, TYPE } from './catalog';
import { toCents } from './money';

/** What a visitor has chosen on a list of products, read from the address. */
export interface Chosen {
  features: Map<string, string[]>;
  min: number | null;
  max: number | null;
  stock: boolean;
  sale: boolean;
  sort: string;
}
const SORTS = ['', 'price', '-price', 'name', 'rating', 'sold'];
/** A list with more groups or values than this would be a page of checkboxes. */
const GROUPS = 12;
const VALUES = 40;
export function readChosen(params: URLSearchParams): Chosen {
  const features = new Map<string, string[]>();
  for (const [name, value] of params) {
    const key = /^f_([\w-]{1,100})$/.exec(name)?.[1];
    if (key && /^[\w-]{1,100}$/.test(value) && (features.has(key) || features.size < GROUPS))
      features.set(key, [...new Set([...(features.get(key) ?? []), value])].slice(0, VALUES));
  }
  const sort = params.get('sort') ?? '';
  return {
    features,
    min: toCents(params.get('min')),
    max: toCents(params.get('max')),
    stock: params.has('stock'),
    sale: params.has('sale'),
    sort: SORTS.includes(sort) ? sort : '',
  };
}
export const paramsOf = (chosen: Chosen): [string, string][] => [
  ...[...chosen.features].flatMap(([name, values]) => values.map((value): [string, string] => [`f_${name}`, value])),
  ...(chosen.min === null ? [] : [['min', String(chosen.min / 100)] as [string, string]]),
  ...(chosen.max === null ? [] : [['max', String(chosen.max / 100)] as [string, string]]),
  ...(chosen.stock ? [['stock', '1'] as [string, string]] : []),
  ...(chosen.sale ? [['sale', '1'] as [string, string]] : []),
  ...(chosen.sort ? [['sort', chosen.sort] as [string, string]] : []),
];

/** Writes features down where lists can count them. */
export async function syncFeatures(postId: number, fields: Record<string, any>): Promise<void> {
  const rows = new Map<string, { name: string; name_key: string; value: string; value_key: string }>();
  const add = (name: unknown, text: unknown): void => {
    // "Red, blue" in one feature means two values to choose from.
    for (const value of String(text ?? '')
      .split(/[,;]\s+/)
      .map((part) => part.trim())
      .filter(Boolean)) {
      const row = {
        name: String(name).trim().slice(0, 100),
        name_key: slugify(String(name)).slice(0, 100),
        value: value.slice(0, 100),
        value_key: slugify(value).slice(0, 100),
      };
      if (row.name_key && row.value_key) rows.set(`${row.name_key}:${row.value_key}`, row);
    }
  };
  if (fields.shop_brand) add(t('Marka', {}, mainLanguage()), fields.shop_brand);
  for (const row of Array.isArray(fields.shop_features) ? fields.shop_features : []) if (row?.name && row?.value) add(row.name, row.value);
  await run('DELETE FROM {shop_features} WHERE post_id = ?', postId);
  for (const row of [...rows.values()].slice(0, 100)) await insert('shop_features', { post_id: postId, ...row });
}

type Piece = { sql: string; params: Param[] };
/** Number of the version in the main language, which holds prices and stock for every language. */
const ORIGIN =
  "COALESCE((SELECT o.id FROM {posts} o WHERE p.translation IS NOT NULL AND o.translation = p.translation AND o.id != p.id AND COALESCE(o.language, '') IN (?, '') LIMIT 1), p.id)";
const origin = (): Piece => (language() === mainLanguage() ? { sql: 'p.id', params: [] } : { sql: ORIGIN, params: [mainLanguage()] });
const NOW =
  "CASE WHEN i.sale_price IS NOT NULL AND i.sale_price < i.price AND (i.sale_from = '' OR i.sale_from <= ?) AND (i.sale_to = '' OR i.sale_to >= ?) THEN i.sale_price ELSE i.price END";
const sold = (more: string, params: Param[]): Piece => {
  const { sql, params: own } = origin();
  return { sql: `EXISTS (SELECT 1 FROM {shop_items} i WHERE i.post_id = ${sql} AND i.active = 1${more})`, params: [...own, ...params] };
};
/** Conditions of a choice; `except` leaves one feature out, to count its other values. */
export function conditions(chosen: Chosen, except = ''): Piece[] {
  const day = today();
  const list: Piece[] = [...chosen.features]
    .filter(([name]) => name !== except)
    .map(([name, values]) => ({
      sql: `EXISTS (SELECT 1 FROM {shop_features} f WHERE f.post_id = p.id AND f.name_key = ? AND f.value_key IN (${values.map(() => '?').join(', ')}))`,
      params: [name, ...values],
    }));
  // One and the same variant has to be in stock and within the price.
  const parts: string[] = [];
  const params: Param[] = [];
  if (chosen.min !== null) {
    parts.push(` AND (${NOW}) >= ?`);
    params.push(day, day, chosen.min);
  }
  if (chosen.max !== null) {
    parts.push(` AND (${NOW}) <= ?`);
    params.push(day, day, chosen.max);
  }
  if (chosen.stock) parts.push(' AND (i.stock IS NULL OR i.stock > 0)');
  if (chosen.sale) {
    parts.push(
      " AND i.sale_price IS NOT NULL AND i.sale_price < i.price AND (i.sale_from = '' OR i.sale_from <= ?) AND (i.sale_to = '' OR i.sale_to >= ?)",
    );
    params.push(day, day);
  }
  return parts.length ? [...list, sold(parts.join(''), params)] : list;
}
function sorting(sort: string): Piece | null {
  const { sql, params } = origin();
  const day = today();
  if (sort === 'price' || sort === '-price')
    return {
      sql: `(SELECT MIN(${NOW}) FROM {shop_items} i WHERE i.post_id = ${sql} AND i.active = 1) ${sort === 'price' ? 'ASC' : 'DESC'}`,
      params: [day, day, ...params],
    };
  if (sort === 'rating')
    return {
      sql: `COALESCE((SELECT AVG(r.rating * 1.0) FROM {shop_reviews} r WHERE r.post_id = ${sql} AND r.status = 'approved'), 0) DESC`,
      params,
    };
  if (sort === 'sold') return { sql: `COALESCE((SELECT SUM(l.quantity) FROM {shop_lines} l WHERE l.post_id = ${sql}), 0) DESC`, params };
  return sort === 'name' ? { sql: 'p.title ASC', params: [] } : null;
}
const isShop = (args: Pick<QueryArgs, 'type'>): boolean => [args.type ?? 'post'].flat().join() === TYPE;
/** Narrows and sorts the main list of a page. */
export function narrow(args: QueryArgs): QueryArgs {
  const visit = currentVisit();
  if (!args.main || !visit || !isShop(args)) return args;
  const chosen = readChosen(visit.url.searchParams);
  return { ...args, only: [...(args.only ?? []), ...conditions(chosen)], by: sorting(chosen.sort) ?? args.by };
}
/** Leaves products for signed-in people out of what others see, wherever a list of products is made. */
export function withoutSecret(args: QueryArgs): QueryArgs {
  const visit = currentVisit();
  if (!visit || visit.user || ![args.type ?? 'post'].flat().includes(TYPE)) return args;
  const { sql, params } = origin();
  return {
    ...args,
    only: [
      ...(args.only ?? []),
      {
        sql: `NOT EXISTS (SELECT 1 FROM {post_meta} m WHERE m.post_id = ${sql} AND m.name = 'shop_secret' AND m.value IN ('true', '1', '"1"'))`,
        params,
      },
    ],
  };
}
export const isProductList = (query: SiteQuery): boolean =>
  (query.kind === 'archive' && query.type?.name === TYPE) || (query.kind === 'term' && query.taxonomy?.name === 'product_category');

interface Count {
  name: string;
  name_key: string;
  value: string;
  value_key: string;
  n: number;
}
/** Everything there is to choose from on this list, with the number of products behind each value. */
async function choices(query: SiteQuery, chosen: Chosen): Promise<Map<string, { name: string; values: Count[] }>> {
  const [inside, codes] = inLanguage('p.language', language());
  const base: Piece[] = [
    { sql: "p.type = ? AND p.status = 'publish'", params: [TYPE] },
    { sql: inside, params: codes },
    ...(query.term
      ? [
          {
            sql: 'p.id IN (WITH RECURSIVE tree AS (SELECT id FROM {terms} WHERE id = ? UNION SELECT t.id FROM {terms} t JOIN tree ON t.parent_id = tree.id) SELECT post_id FROM {term_links} WHERE term_id IN (SELECT id FROM tree))',
            params: [query.term.id],
          },
        ]
      : []),
  ];
  const count = async (except: string): Promise<Count[]> => {
    const parts = [...base, ...conditions(chosen, except)];
    return all<Count>(
      `SELECT MIN(g.name) AS name, g.name_key, MIN(g.value) AS value, g.value_key, COUNT(*) AS n FROM {shop_features} g JOIN {posts} p ON p.id = g.post_id WHERE ${parts.map(({ sql }) => sql).join(' AND ')}${except ? ' AND g.name_key = ?' : ''} GROUP BY g.name_key, g.value_key`,
      ...parts.flatMap(({ params }) => params),
      ...(except ? [except] : []),
    );
  };
  const groups = new Map<string, { name: string; values: Count[] }>();
  const put = (rows: Count[]): void => {
    for (const row of rows) {
      if (!groups.has(row.name_key)) groups.set(row.name_key, { name: row.name, values: [] });
      groups.get(row.name_key)!.values.push({ ...row, n: Number(row.n) });
    }
  };
  put((await count('')).filter((row) => !chosen.features.has(row.name_key)));
  for (const name of chosen.features.keys()) put(await count(name));
  for (const [key, group] of groups)
    if (group.values.length < 2 && !chosen.features.has(key)) groups.delete(key);
    else group.values.sort((a, b) => a.value.localeCompare(b.value, language(), { numeric: true }));
  return new Map([...groups].sort(([, a], [, b]) => a.name.localeCompare(b.name, language())).slice(0, GROUPS));
}
/** The form above a list of products. It works without scripts; with them it sends itself. */
export async function filtersHtml(query: SiteQuery): Promise<string> {
  const visit = currentVisit();
  if (!visit || !isProductList(query)) return '';
  const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values as Record<string, string>));
  const chosen = readChosen(visit.url.searchParams);
  const groups = await choices(query, chosen);
  const active = paramsOf(chosen).filter(([name]) => name !== 'sort').length;
  if (!groups.size && !active && query.result.total < 2) return '';
  const boxes = [...groups]
    .map(
      ([key, { name, values }]) =>
        `<details${chosen.features.has(key) ? ' open' : ''}><summary>${escapeHtml(t(name))}${chosen.features.has(key) ? ` <b>${chosen.features.get(key)!.length}</b>` : ''}</summary><div>${values
          .slice(0, VALUES)
          .map(
            (value) =>
              `<label><input type="checkbox" name="f_${escapeHtml(key)}" value="${escapeHtml(value.value_key)}"${chosen.features.get(key)?.includes(value.value_key) ? ' checked' : ''}><span>${escapeHtml(t(value.value))} <small>${value.n}</small></span></label>`,
          )
          .join('')}</div></details>`,
    )
    .join('');
  const amount = (value: number | null): string => (value === null ? '' : String(value / 100));
  const sorts: Record<string, string> = {
    '': t('Najnowsze'),
    price: t('Od najtańszych'),
    '-price': t('Od najdroższych'),
    name: t('Alfabetycznie'),
    rating: t('Najlepiej oceniane'),
    sold: t('Najczęściej kupowane'),
  };
  return `<form class="shop-filters" action="${escapeHtml(query.path)}" data-plugin="shop" data-shop-filters aria-label="${say('Filtry produktów')}"><div class="shop-filter-row">${boxes}<details${chosen.min !== null || chosen.max !== null ? ' open' : ''}><summary>${say('Cena')}</summary><div class="shop-range"><label>${say('od')} <input name="min" value="${amount(chosen.min)}" inputmode="decimal" size="6"></label><label>${say('do')} <input name="max" value="${amount(chosen.max)}" inputmode="decimal" size="6"></label></div></details></div>
    <div class="shop-filter-row"><label class="shop-agree"><input type="checkbox" name="stock" value="1"${chosen.stock ? ' checked' : ''}><span>${say('Tylko dostępne')}</span></label><label class="shop-agree"><input type="checkbox" name="sale" value="1"${chosen.sale ? ' checked' : ''}><span>${say('W promocji')}</span></label><label>${say('Kolejność')} <select name="sort">${Object.entries(
      sorts,
    )
      .map(([value, label]) => `<option value="${value}"${value === chosen.sort ? ' selected' : ''}>${escapeHtml(label)}</option>`)
      .join(
        '',
      )}</select></label><button class="ghost">${say('Pokaż')}</button>${active ? `<a href="${escapeHtml(query.path)}">${say('Wyczyść filtry')}</a>` : ''}</div>
    <p class="shop-note" role="status">${say('Produktów: {count}', { count: query.result.total })}</p></form>`;
}
