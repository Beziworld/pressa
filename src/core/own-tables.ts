import type { ColumnKind, TableDefinition } from '../box/package.ts';
import { all, bind, count, dialect, insert, insertMany, run, type Param } from './db.ts';
import { option, setOption } from './options.ts';

/**
 * Tables of plugins. A plugin names its columns, and the site makes them on SQLite, MariaDB and
 * PostgreSQL alike. A later version may add columns, tables and indexes; those already there stay
 * with their data, also when the plugin no longer mentions them.
 */
type Known = Record<string, TableDefinition>;
const known = (): Known => option<Known>('own_tables', {});
export const ownTable = (slug: string, name: string): string => `x_${slug.replace(/-/g, '_')}_${name}`;
export const ownTableNames = (): string[] => Object.keys(known()).sort();
async function kinds(): Promise<{ id: string; end: string; of: Record<ColumnKind, string> }> {
  const kind = await dialect();
  const mysql = kind === 'mysql';
  return {
    id: mysql
      ? 'INT NOT NULL AUTO_INCREMENT PRIMARY KEY'
      : kind === 'postgres'
        ? 'SERIAL PRIMARY KEY'
        : 'INTEGER PRIMARY KEY AUTOINCREMENT',
    end: mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci' : '',
    of: {
      text: mysql ? 'VARCHAR(500)' : 'TEXT',
      long: mysql ? 'MEDIUMTEXT' : 'TEXT',
      int: mysql ? 'BIGINT' : kind === 'postgres' ? 'BIGINT' : 'INTEGER',
      number: mysql ? 'DOUBLE' : kind === 'postgres' ? 'DOUBLE PRECISION' : 'REAL',
      bool: mysql ? 'INT' : 'INTEGER',
      date: mysql ? 'VARCHAR(30)' : 'TEXT',
    },
  };
}
/** Makes tables from definitions, as they stand in a backup or in the list of this site. */
export async function makeTables(definitions: Known): Promise<void> {
  const { id, end, of } = await kinds();
  for (const [name, { columns, index = [] }] of Object.entries(definitions)) {
    if (!/^x_[a-z0-9_]{1,60}$/.test(name) || Object.keys(columns).some((column) => !/^[a-z][a-z0-9_]{0,30}$/.test(column)))
      throw new Error('Nieprawidłowa nazwa tabeli.');
    const before = known()[name];
    await run(
      `CREATE TABLE IF NOT EXISTS {${name}} (id ${id}, ${Object.entries(columns)
        .map(([column, kind]) => `${column} ${of[kind]} NULL`)
        .join(', ')})${end}`,
    );
    for (const [column, kind] of Object.entries(columns))
      if (before && !(column in before.columns)) await run(`ALTER TABLE {${name}} ADD COLUMN ${column} ${of[kind]} NULL`);
    // An index of a long text needs a length on MariaDB, and 190 characters fit everywhere.
    for (const column of index)
      if (columns[column] !== 'long' && !(before?.index ?? []).includes(column))
        await run(
          `CREATE INDEX {${name}_${column}} ON {${name}} (${column}${(await dialect()) === 'mysql' && columns[column] === 'text' ? '(190)' : ''})`,
        ).catch((error) => {
          if (!/exist|duplicate/i.test(String(error?.message))) throw error;
        });
  }
}
/** Brings tables of a plugin in line with what its version says. */
export async function syncTables(slug: string, tables: Record<string, TableDefinition> = {}): Promise<void> {
  const wanted: Known = {};
  for (const [name, table] of Object.entries(tables)) {
    const full = ownTable(slug, name);
    const before = known()[full];
    for (const [column, kind] of Object.entries(table.columns))
      if (before && column in before.columns && before.columns[column] !== kind)
        throw new Error(`Kolumna ${column} ma już inny rodzaj. Dodaj nową zamiast zmieniać starą.`);
    wanted[full] = {
      columns: { ...before?.columns, ...table.columns },
      index: [...new Set([...(before?.index ?? []), ...(table.index ?? [])])],
    };
  }
  if (!Object.keys(wanted).length) return;
  await makeTables(wanted);
  await setOption('own_tables', { ...known(), ...wanted });
}
/** Whether a plugin asks for a table, a column or an index that the site has not made yet. */
export const lacksTables = (slug: string, tables: Record<string, TableDefinition>): boolean =>
  Object.entries(tables).some(([name, { columns, index = [] }]) => {
    const have = known()[ownTable(slug, name)];
    return (
      !have || Object.keys(columns).some((column) => !(column in have.columns)) || index.some((column) => !have.index?.includes(column))
    );
  });
export async function dropTables(slug: string): Promise<void> {
  const mine = ownTableNames().filter((name) => name.startsWith(ownTable(slug, '')));
  for (const name of mine) await run(`DROP TABLE IF EXISTS {${name}}`);
  if (mine.length) await setOption('own_tables', Object.fromEntries(Object.entries(known()).filter(([name]) => !mine.includes(name))));
}

type Where = Record<string, unknown>;
export interface FindOptions {
  order?: string;
  down?: boolean;
  limit?: number;
  offset?: number;
}
const SIGNS: Record<string, string> = { '>': '>', '>=': '>=', '<': '<', '<=': '<=', '!=': '<>' };
/** Reads and writes one table of a plugin without SQL, so its values never become a part of a query. */
export function tableApi(slug: string, short: string) {
  const name = ownTable(slug, short);
  const definition = (): TableDefinition => {
    const found = known()[name];
    if (!found) throw new Error(`Wtyczka nie ma tabeli ${short}.`);
    return found;
  };
  const column = (key: string): string => {
    if (key !== 'id' && !(key in definition().columns)) throw new Error(`Tabela ${short} nie ma kolumny ${key}.`);
    return key;
  };
  const value = (key: string, given: unknown): Param => {
    const kind = key === 'id' ? 'int' : definition().columns[key];
    if (given === null || given === undefined) return null;
    return kind === 'bool'
      ? Number(!!given)
      : kind === 'int'
        ? Math.trunc(Number(given)) || 0
        : kind === 'number'
          ? Number(given) || 0
          : typeof given === 'object'
            ? JSON.stringify(given)
            : kind === 'text'
              ? String(given).slice(0, 500)
              : String(given);
  };
  const condition = (where: Where = {}): [string, Param[]] => {
    const parts: string[] = [];
    const params: Param[] = [];
    for (const [key, given] of Object.entries(where ?? {})) {
      column(key);
      if (given === null) parts.push(`${key} IS NULL`);
      else if (Array.isArray(given)) {
        if (!given.length) parts.push('1 = 0');
        else {
          parts.push(`${key} IN (${given.map(() => '?').join(', ')})`);
          params.push(...given.slice(0, 1000).map((one) => value(key, one)));
        }
      } else if (typeof given === 'object')
        for (const [sign, one] of Object.entries(given as object)) {
          if (sign === 'has') {
            parts.push(`${key} LIKE ? ESCAPE '!'`);
            params.push(`%${String(one).replace(/[!%_]/g, '!$&')}%`);
          } else {
            if (!Object.hasOwn(SIGNS, sign)) throw new Error(`Nieznany warunek ${sign}.`);
            parts.push(`${key} ${SIGNS[sign]} ?`);
            params.push(value(key, one));
          }
        }
      else {
        parts.push(`${key} = ?`);
        params.push(value(key, given));
      }
    }
    return [parts.length ? `WHERE ${parts.join(' AND ')}` : '', params];
  };
  const shaped = (row: Record<string, any>): Record<string, any> =>
    Object.fromEntries(
      Object.entries(row).map(([key, given]) => {
        const kind = key === 'id' ? 'int' : definition().columns[key];
        return [
          key,
          given === null ? null : kind === 'bool' ? !!Number(given) : kind === 'int' || kind === 'number' ? Number(given) : given,
        ];
      }),
    );
  const cells = (values: Where): Record<string, Param> =>
    Object.fromEntries(
      Object.entries(values ?? {})
        .filter(([key]) => key !== 'id')
        .map(([key, given]) => [column(key), value(key, given)]),
    );
  return {
    insert: (values: Where): Promise<number> => {
      const row = cells(values);
      if (!Object.keys(row).length) throw new Error('Podaj wartości.');
      return insert(name, row);
    },
    find: async (
      where: Where = {},
      { order = 'id', down = false, limit = 100, offset = 0 }: FindOptions = {},
    ): Promise<Record<string, any>[]> => {
      const [text, params] = condition(where);
      return (
        await all(
          `SELECT * FROM {${name}} ${text} ORDER BY ${column(order)} ${down ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`,
          ...params,
          Math.min(1000, Math.max(1, Math.trunc(limit) || 100)),
          Math.max(0, Math.trunc(offset) || 0),
        )
      ).map(shaped);
    },
    count: (where: Where = {}): Promise<number> => {
      const [text, params] = condition(where);
      return count(`SELECT COUNT(*) FROM {${name}} ${text}`, ...params);
    },
    update: async (where: Where, values: Where): Promise<number> => {
      const [text, params] = condition(where);
      const row = cells(values);
      if (!text) throw new Error('Podaj, które wiersze zmienić.');
      if (!Object.keys(row).length) return 0;
      return (
        await run(
          `UPDATE {${name}} SET ${Object.keys(row)
            .map((key) => `${key} = ?`)
            .join(', ')} ${text}`,
          ...Object.values(row),
          ...params,
        )
      ).changes;
    },
    remove: async (where: Where): Promise<number> => {
      const [text, params] = condition(where);
      if (!text) throw new Error('Podaj, które wiersze usunąć.');
      return (await run(`DELETE FROM {${name}} ${text}`, ...params)).changes;
    },
  };
}
export type TableApi = ReturnType<typeof tableApi>;

/** Rows of all tables of plugins, for a backup. */
export async function dumpTables(): Promise<Record<string, Record<string, unknown>[]>> {
  return Object.fromEntries(await Promise.all(ownTableNames().map(async (name) => [name, await all(`SELECT * FROM {${name}}`)] as const)));
}
/** Definitions written in a backup, before its data is brought back. */
export function tablesIn(options: Record<string, unknown>[] = []): Known {
  const row = options.find((item) => item.name === 'own_tables');
  try {
    return row ? (JSON.parse(String(row.value)) ?? {}) : {};
  } catch {
    return {};
  }
}
export async function fillTables(definitions: Known, data: Record<string, Record<string, unknown>[]>): Promise<void> {
  for (const name of new Set([...ownTableNames(), ...Object.keys(definitions)])) await run(`DELETE FROM {${name}}`);
  for (const [name, { columns }] of Object.entries(definitions))
    await insertMany(
      name,
      (data[name] ?? []).map((row) =>
        Object.fromEntries(
          Object.entries(row)
            .filter(([key]) => key === 'id' || key in columns)
            .map(([key, given]) => [key, bind(given)]),
        ),
      ),
    );
}
