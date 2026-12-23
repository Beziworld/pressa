import type { Dialect } from './db.ts';
import { schema, TABLES } from './schema.ts';

type Row = Record<string, any>;
export type Tables = Record<string, Row[]>;
/** What visitors and customers leave on the live site. A test copy has only an old or an invented version of it. */
const BORN_LIVE = ['users', 'two_factor', 'passkeys', 'comments', 'plugin_records', 'activity', 'vitals', 'searches', 'not_found', 'mail_log', 'spam_words', 'spam_marks', 'spam_log'];
/** The part of a shop that describes goods, which people prepare on a test copy. */
const GOODS = ['shop_items', 'shop_prices', 'shop_features', 'shop_group_prices', 'shop_price_changes'];
export const isKept = (table: string): boolean => BORN_LIVE.includes(table) || (table.startsWith('shop_') && !GOODS.includes(table)) || (table.startsWith('bk_') && table !== 'bk_dates') || table.startsWith('mb_') || table.startsWith('nl_') || table.startsWith('st_') || table.startsWith('hub_');
/** Settings with keys, numbering and states of the live shop, and the address of the site. */
const keepsOption = (name: string): boolean => /^(plugin_shop|shop_)/.test(name) || ['site_url', 'environment', 'cloned_at'].includes(name);

interface Tie { column: string; target: string; required: boolean }
/** Which columns point at other tables, read from the schema itself, so new tables are covered as well. */
export function ties(dialect: Dialect): Map<string, Tie[]> {
  const found = new Map<string, Tie[]>();
  const add = (table: string, tie: Tie): void => { const list = found.get(table) ?? []; if (!list.some((one) => one.column === tie.column)) found.set(table, [...list, tie]); };
  for (const step of schema(dialect).flat()) {
    if (typeof step !== 'string') continue;
    const table = /^CREATE TABLE IF NOT EXISTS \{(\w+)\}/.exec(step)?.[1];
    if (!table) continue;
    for (const [, column, target] of step.matchAll(/FOREIGN KEY \((\w+)\) REFERENCES \{(\w+)\}/g)) add(table, { column, target, required: new RegExp(`[(,] ?${column} [^,]*NOT NULL`).test(step) });
    // Some of these are only noted, without a rule in the database.
    for (const [column, target] of [['post_id', 'posts'], ['item_id', 'shop_items'], ['user_id', 'users']]) if (new RegExp(`[(,] ?${column} `).test(step)) add(table, { column, target, required: new RegExp(`[(,] ?${column} [^,]*NOT NULL`).test(step) });
  }
  return found;
}

/**
 * Puts a test copy together with the live site: content, looks and goods come from the copy, while
 * accounts, orders, payments, invoices, comments and other things born on the live site stay as
 * they are. Things are recognised by their identity and not by numbers, which may have parted.
 */
export function withLive(test: Tables, live: Tables, dialect: Dialect): Tables {
  const same = (table: string, keyOf: (row: Row) => string): Map<number, number> => {
    const there = new Map((test[table] ?? []).map((row) => [keyOf(row), Number(row.id)]));
    return new Map((live[table] ?? []).flatMap((row) => { const id = there.get(keyOf(row)); return id === undefined ? [] : [[Number(row.id), id] as [number, number]]; }));
  };
  // From the live site to the copy.
  const moved: Record<string, Map<number, number>> = {};
  for (const table of ['posts', 'terms', 'media', 'menus']) moved[table] = same(table, (row) => String(row.uuid));
  const [testPosts, livePosts] = [test, live].map((tables) => new Map((tables.posts ?? []).map((row) => [Number(row.id), String(row.uuid)])));
  const itemKey = (posts: Map<number, string>) => (row: Row): string => `${posts.get(Number(row.post_id))}|${row.code}`;
  const items = new Map((test.shop_items ?? []).map((row) => [itemKey(testPosts)(row), Number(row.id)]));
  moved.shop_items = new Map((live.shop_items ?? []).flatMap((row) => { const id = items.get(itemKey(livePosts)(row)); return id === undefined ? [] : [[Number(row.id), id] as [number, number]]; }));

  // From the copy to the live site: an account made only on the copy comes along when nobody has taken its place.
  const people = new Map<number, number | null>();
  const users = [...(live.users ?? [])];
  const boss = users.find((row) => row.role === 'administrator') ?? null;
  for (const row of test.users ?? []) {
    const known = (live.users ?? []).find((one) => String(one.email).toLowerCase() === String(row.email).toLowerCase());
    const taken = users.some((one) => Number(one.id) === Number(row.id) || ['login', 'email', 'slug'].some((name) => String(one[name]).toLowerCase() === String(row[name]).toLowerCase()));
    if (known) people.set(Number(row.id), Number(known.id)); else if (taken) people.set(Number(row.id), boss ? Number(boss.id) : null); else { users.push(row); people.set(Number(row.id), Number(row.id)); }
  }

  const map = ties(dialect);
  const result: Tables = {};
  const ids = new Map<string, Set<number>>();
  for (const table of TABLES) {
    const kept = isKept(table);
    const rows = table === 'users' ? users : ((kept ? live : test)[table] ?? []);
    const gone = new Set<number>();
    result[table] = rows.flatMap((source) => {
      const row = { ...source };
      for (const { column, target, required } of map.get(table) ?? []) {
        const value = row[column];
        if (value === null || value === undefined) continue;
        const next = kept && moved[target] ? moved[target].get(Number(value)) : !kept && target === 'users' ? people.get(Number(value)) : isKept(target) && target !== table && ids.get(target) && !ids.get(target)!.has(Number(value)) ? null : value;
        if ((next === null || next === undefined) && required) { gone.add(Number(row.id)); return []; }
        row[column] = next ?? null;
      }
      return [row];
    }).map((row) => (row.parent_id && gone.has(Number(row.parent_id)) ? { ...row, parent_id: null } : row));
    ids.set(table, new Set(result[table].map((row) => Number(row.id))));
  }
  for (const row of result.users ?? []) if (row.avatar_id && !(test.users ?? []).includes(row)) row.avatar_id = moved.media.get(Number(row.avatar_id)) ?? null;
  // The number of pieces follows what was really sold.
  const stock = new Map((live.shop_items ?? []).map((row) => [moved.shop_items.get(Number(row.id)), row.stock]));
  for (const row of result.shop_items ?? []) if (row.stock !== null && typeof stock.get(Number(row.id)) !== 'undefined' && stock.get(Number(row.id)) !== null) row.stock = stock.get(Number(row.id));
  result.shop_links = (result.shop_links ?? []).flatMap((row) => { if (!['item', 'offer'].includes(row.kind)) return [row]; const ref = moved.shop_items.get(Number(row.ref)); return ref === undefined ? [] : [{ ...row, ref }]; });
  result.options = [...(test.options ?? []).filter((row) => !keepsOption(String(row.name))), ...(live.options ?? []).filter((row) => keepsOption(String(row.name)))];
  return result;
}
/** Whether an archive comes from a test copy. */
export const isFromTest = (tables: Tables): boolean => (tables.options ?? []).some((row) => row.name === 'environment' && row.value === '"test"');
