import { all, count, dialect, run, transaction } from './db.ts';
import { ties } from './keep.ts';
import { labels, t } from './i18n.ts';
import { TABLES } from './schema.ts';

/**
 * Whether the database holds together: rows that point at something that is gone, damaged pages of
 * a file, versions of an entry that do not add up. Most sites never have any of this; it comes from
 * a broken disk, a restore done by hand or a program that writes to the tables on its own.
 */
export interface Finding {
  kind: 'damaged' | 'lost' | 'empty' | 'double';
  table: string;
  column?: string;
  target?: string;
  total: number;
  /** Whether it can be put right without losing anything that is still of use. */ safe: boolean;
  note?: string;
}
const KINDS: Record<Finding['kind'], string> = labels({
  damaged: 'Plik bazy jest uszkodzony',
  lost: 'Wiersze bez tego, do czego należą',
  empty: 'Odwołania do czegoś, czego już nie ma',
  double: 'Dwie treści pod jednym adresem',
});
export const kindName = (kind: Finding['kind']): string => t(KINDS[kind]);
const PART = 500;
/** Links the database itself does not know about. */
const QUIET: [table: string, column: string, target: string][] = [
  ['posts', 'featured_id', 'media'],
  ['users', 'avatar_id', 'media'],
];

export async function checkDatabase(): Promise<Finding[]> {
  const found: Finding[] = [];
  const kind = await dialect();
  if (kind === 'sqlite')
    for (const row of await all('PRAGMA quick_check(20)')) {
      const said = String(Object.values(row)[0]);
      if (said !== 'ok') found.push({ kind: 'damaged', table: '', total: 1, safe: false, note: said.slice(0, 200) });
    }
  const there = new Set(TABLES);
  const known = ties(kind);
  for (const [table, column, target] of QUIET)
    if (!known.get(table)?.some((tie) => tie.column === column))
      known.set(table, [...(known.get(table) ?? []), { column, target, required: false }]);
  for (const [table, list] of known)
    for (const { column, target, required } of list) {
      if (!there.has(target) || !there.has(table)) continue;
      const total = await count(
        `SELECT COUNT(*) FROM {${table}} a WHERE a.${column} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM {${target}} b WHERE b.id = a.${column})`,
      ).catch(() => 0);
      // Orders and invoices are documents, so they are only shown and never removed.
      if (total)
        found.push({
          kind: required ? 'lost' : 'empty',
          table,
          column,
          target,
          total,
          safe: !required || !/^(shop_(orders|invoices|payments|refunds)|gv_gifts|bk_bookings)$/.test(table),
        });
    }
  const double = await count(
    "SELECT COUNT(*) FROM (SELECT slug FROM {posts} WHERE status = 'publish' AND slug <> '' GROUP BY type, slug, language, parent_id HAVING COUNT(*) > 1) d",
  ).catch(() => 0);
  if (double) found.push({ kind: 'double', table: 'posts', total: double, safe: false });
  return found;
}
/** Puts the safe ones right: an empty link is cleared, and a row that belongs to nothing goes. A backup comes first, made by whoever calls. */
export async function repairDatabase(list: Finding[]): Promise<number> {
  let done = 0;
  for (const { kind, table, column, target, safe } of list) {
    if (!safe || !column || !target || !TABLES.includes(table) || !TABLES.includes(target)) continue;
    const gone = `${column} IS NOT NULL AND ${column} NOT IN (SELECT id FROM {${target}})`;
    done += await transaction(
      async () =>
        (await run(kind === 'empty' ? `UPDATE {${table}} SET ${column} = NULL WHERE ${gone}` : `DELETE FROM {${table}} WHERE ${gone}`))
          .changes,
    );
    // Others wait for the database no longer than one step takes.
    if (done > PART) await new Promise((next) => setImmediate(next));
  }
  return done;
}
