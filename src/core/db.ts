import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { schema } from './schema.ts';

export type Row = Record<string, any>;
export type Param = string | number | bigint | null;
export type Dialect = 'sqlite' | 'mysql';
export interface DbConfig { driver: Dialect; file?: string; host?: string; port?: number; user?: string; password?: string; database?: string; prefix: string }
export interface Result { id: number; changes: number }
interface Driver {
  dialect: Dialect;
  query(sql: string, params: Param[]): Promise<Row[]>;
  run(sql: string, params: Param[]): Promise<Result>;
  transaction<T>(work: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const store = globalThis as unknown as { __pressaDb?: Promise<Driver>; __pressaConfig?: DbConfig | null };

export const dataDir = (...parts: string[]): string => {
  const dir = path.join(path.resolve(process.env.DATA_DIR || './data'), ...parts);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
};
const configFile = (): string => path.join(dataDir(), 'config.json');

/** Environment variables win over the file written by the installer. */
export function dbConfig(): DbConfig | null {
  if (store.__pressaConfig) return store.__pressaConfig;
  const env = process.env;
  if (env.DB_DRIVER) {
    store.__pressaConfig = {
      driver: env.DB_DRIVER === 'sqlite' ? 'sqlite' : 'mysql', file: env.DB_FILE, host: env.DB_HOST || '127.0.0.1', port: Number(env.DB_PORT || 3306),
      user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME, prefix: checkPrefix(env.DB_PREFIX ?? 'pr_'),
    };
  } else if (existsSync(configFile())) store.__pressaConfig = JSON.parse(readFileSync(configFile(), 'utf8')).db as DbConfig;
  return store.__pressaConfig ?? null;
}
export const checkPrefix = (prefix: string): string => {
  if (!/^[a-z0-9_]{0,20}$/i.test(prefix)) throw new Error('Prefiks tabel może zawierać tylko litery, cyfry i podkreślenie.');
  return prefix;
};

/** Connects and prepares the tables first, so a wrong password never reaches the config file. */
export async function configure(config: DbConfig): Promise<void> {
  checkPrefix(config.prefix);
  const previous = store.__pressaConfig;
  store.__pressaConfig = config;
  try {
    const driver = await connect(config, true);
    await migrate(driver);
    await closeDb();
    store.__pressaConfig = config;
    store.__pressaDb = Promise.resolve(driver);
  } catch (error) {
    store.__pressaConfig = previous;
    throw error;
  }
  writeFileSync(`${configFile()}.new`, JSON.stringify({ db: config }, null, 2), { mode: 0o600 });
  renameSync(`${configFile()}.new`, configFile());
}

const connect = (config: DbConfig, create = false): Promise<Driver> => (config.driver === 'sqlite' ? openSqlite(config) : openMysql(config, create));

function driver(): Promise<Driver> {
  return (store.__pressaDb ??= (async () => {
    const config = dbConfig();
    if (!config) throw new Error('The database is not configured yet.');
    const connection = await connect(config);
    await migrate(connection);
    return connection;
  })().catch((error) => { store.__pressaDb = undefined; throw error; }));
}
export async function closeDb(): Promise<void> {
  const current = store.__pressaDb;
  store.__pressaDb = undefined;
  store.__pressaConfig = undefined;
  if (current) await (await current).close();
}

async function openSqlite(config: DbConfig): Promise<Driver> {
  const { DatabaseSync: Database } = await import('node:sqlite');
  const connection: DatabaseSync = new Database(config.file === ':memory:' ? ':memory:' : path.resolve(dataDir(), config.file || 'pressa.db'));
  connection.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const inside = new AsyncLocalStorage<boolean>();
  // One connection serves the process, so queries from outside wait until a transaction ends.
  let tail: Promise<unknown> = Promise.resolve();
  const turn = async (): Promise<void> => { if (!inside.getStore()) await tail; };
  return {
    dialect: 'sqlite',
    query: async (sql, params) => { await turn(); return connection.prepare(sql).all(...params) as Row[]; },
    run: async (sql, params) => { await turn(); const result = connection.prepare(sql).run(...params); return { id: Number(result.lastInsertRowid), changes: Number(result.changes) }; },
    transaction: (work) => {
      if (inside.getStore()) return work();
      const result = tail.then(() => inside.run(true, async () => {
        connection.exec('BEGIN IMMEDIATE');
        try {
          const value = await work();
          connection.exec('COMMIT');
          return value;
        } catch (error) {
          connection.exec('ROLLBACK');
          throw error;
        }
      }));
      tail = result.catch(() => undefined);
      return result;
    },
    close: async () => connection.close(),
  };
}

async function openMysql(config: DbConfig, create: boolean): Promise<Driver> {
  const mysql = await import('mysql2/promise');
  const access = { host: config.host, port: config.port ?? 3306, user: config.user, password: config.password, charset: 'utf8mb4', connectTimeout: 8000 };
  if (create) {
    const connection = await mysql.createConnection(access);
    try {
      const [found] = await connection.query('SELECT 1 FROM information_schema.schemata WHERE schema_name = ?', [config.database]);
      if (!(found as Row[]).length) await connection.query('CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci', [config.database]);
    } finally {
      await connection.end();
    }
  }
  const pool: Pool = mysql.createPool({ ...access, database: config.database, connectionLimit: 10, supportBigNumbers: true });
  const active = new AsyncLocalStorage<PoolConnection>();
  const target = (): Pool | PoolConnection => active.getStore() ?? pool;
  return {
    dialect: 'mysql',
    query: async (sql, params) => (await target().query(sql, params))[0] as Row[],
    run: async (sql, params) => { const [result] = (await target().query(sql, params)) as any; return { id: Number(result.insertId ?? 0), changes: Number(result.affectedRows ?? 0) }; },
    transaction: async (work) => {
      if (active.getStore()) return work();
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const value = await active.run(connection, work);
        await connection.commit();
        return value;
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    },
    close: () => pool.end(),
  };
}

async function migrate(connection: Driver): Promise<void> {
  const versions = named('{schema_version}');
  await connection.run(`CREATE TABLE IF NOT EXISTS ${versions} (version INTEGER NOT NULL)`, []);
  const [{ version }] = await connection.query(`SELECT COALESCE(MAX(version), 0) AS version FROM ${versions}`, []);
  const steps = schema(connection.dialect);
  for (let step = Number(version); step < steps.length; step++) {
    for (const statement of steps[step]) await connection.run(named(statement), []);
    await connection.run(`INSERT INTO ${versions} (version) VALUES (?)`, [step + 1]);
  }
}

/** `{posts}` in a statement becomes the prefixed table name. */
const named = (sql: string): string => sql.replace(/\{(\w+)\}/g, (_, table: string) => `${store.__pressaConfig?.prefix ?? ''}${table}`);

export const dialect = async (): Promise<Dialect> => (await driver()).dialect;
export const all = async <T = Row>(sql: string, ...params: Param[]): Promise<T[]> => { const connection = await driver(); return (await connection.query(named(sql), params)) as T[]; };
export const get = async <T = Row>(sql: string, ...params: Param[]): Promise<T | undefined> => (await all<T>(sql, ...params))[0];
export const run = async (sql: string, ...params: Param[]): Promise<Result> => { const connection = await driver(); return connection.run(named(sql), params); };
export const count = async (sql: string, ...params: Param[]): Promise<number> => Number(Object.values((await get(sql, ...params)) ?? { n: 0 })[0]);
/** Runs the work atomically; nested calls join the outer transaction. */
export const transaction = async <T>(work: () => Promise<T>): Promise<T> => (await driver()).transaction(work);

export const bind = (value: unknown): Param =>
  value === undefined ? null : typeof value === 'boolean' ? Number(value) : value !== null && typeof value === 'object' ? JSON.stringify(value) : (value as Param);
const marks = (list: unknown[]): string => list.map(() => '?').join(', ');

/** Table and column names come from code, never from a request. */
export async function insert(table: string, values: Row): Promise<number> {
  const keys = Object.keys(values);
  return (await run(`INSERT INTO {${table}} (${keys.join(', ')}) VALUES (${marks(keys)})`, ...keys.map((key) => bind(values[key])))).id;
}
export async function update(table: string, id: number, values: Row): Promise<void> {
  const keys = Object.keys(values);
  if (keys.length) await run(`UPDATE {${table}} SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`, ...keys.map((key) => bind(values[key])), id);
}
export async function upsert(table: string, unique: string[], values: Row): Promise<void> {
  const keys = Object.keys(values);
  const rest = keys.filter((key) => !unique.includes(key));
  const mysql = (await dialect()) === 'mysql';
  const conflict = mysql ? `ON DUPLICATE KEY UPDATE ${rest.map((key) => `${key} = VALUES(${key})`).join(', ')}` : `ON CONFLICT (${unique.join(', ')}) DO UPDATE SET ${rest.map((key) => `${key} = excluded.${key}`).join(', ')}`;
  await run(`INSERT INTO {${table}} (${keys.join(', ')}) VALUES (${marks(keys)}) ${conflict}`, ...keys.map((key) => bind(values[key])));
}

export const json = <T>(value: unknown, fallback: T): T => {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};
export const now = (): string => new Date().toISOString();
