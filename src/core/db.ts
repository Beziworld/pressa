import { measured, ownerNow } from './profile.ts';
import { noteQuery } from './reads.ts';
import { noteSlow } from './slow.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Pool, PoolConnection } from 'mysql2/promise';
import type { Pool as PgPool, PoolClient } from 'pg';
import { PORTABLE, schema } from './schema.ts';

export type Row = Record<string, any>;
/** Above every id a table can hold, for lists read from the newest. */
export const BIGGEST_ID = 2 ** 31 - 1;
export type Param = string | number | bigint | null;
export type Dialect = 'sqlite' | 'mysql' | 'postgres';
export interface DbConfig {
  driver: Dialect;
  file?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  prefix: string;
}
export interface Result {
  id: number;
  changes: number;
}
interface Driver {
  dialect: Dialect;
  query(sql: string, params: Param[]): Promise<Row[]>;
  run(sql: string, params: Param[]): Promise<Result>;
  transaction<T>(work: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface Outage {
  error: unknown;
  until: number;
}
const store = globalThis as unknown as {
  __pressaDb?: Promise<Driver>;
  __pressaConfig?: DbConfig | null;
  __pressaOutage?: Outage;
  __pressaEra?: number;
};

/* Trouble */

const LOST =
  /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|EHOSTUNREACH|ENETUNREACH|PROTOCOL_|ER_(ACCESS_DENIED|DBACCESS|BAD_DB|CON_COUNT|SERVER_SHUTDOWN|NORMAL_SHUTDOWN|NEW_ABORTING)|08\w{3}$|57P0[1-5]$|53[13]00$)/;
/** The PostgreSQL driver gives these errors no code. */
const SAID = /^(Connection terminated|Client has encountered a connection error|Client was closed|timeout exceeded when trying to connect)/;
/** SQLite: busy, locked, only for reading, a fault of the disk, a damaged file, no room, a file that does not open and one that is no database. */
const STUCK = [5, 6, 8, 10, 11, 13, 14, 26];
const isBusy = (error: unknown): boolean => ((error as { errcode?: number }).errcode ?? 0) % 256 === 5;
/** Marks an error that comes from a database out of reach and not from the statement. A mail server that refuses a connection gives the same codes, so the mark is put on where the database is asked. */
function told(error: any): unknown {
  if (
    error &&
    typeof error === 'object' &&
    (error.fatal === true ||
      LOST.test(String(error.code ?? '')) ||
      SAID.test(String(error.message ?? '')) ||
      STUCK.includes((error.errcode ?? 0) % 256))
  )
    error.outage = true;
  return error;
}
/** Whether the database could not be reached or could not write. The same work may succeed once it is back. */
export const isOutage = (error: unknown): boolean => (error as { outage?: boolean } | null)?.outage === true;

/** How long a statement may take: outside of a page large tables get their time. */
const LONG = 10 * 6e4;
const patience = new AsyncLocalStorage<number>();
/** Limits each statement of the work, for example of a page somebody waits for. */
export const withPatience = <T>(ms: number, work: () => T): T => patience.run(ms, work);
/** Work of the background begun by a visit does not inherit the hurry of that visit. */
export const forLongWork = <T>(work: () => T): T => patience.run(LONG, work);
/** A server that accepts a statement and goes silent would hold everybody who waits for it, so after the limit the connection is thrown away. */
function limited<T>(answer: Promise<T>, drop: () => void, limit = patience.getStore() ?? LONG): Promise<T> {
  const era = store.__pressaEra;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(noteOutage(Object.assign(new Error('Serwer bazy nie odpowiedział na czas.'), { code: 'ETIMEDOUT' }), era));
      drop();
    }, limit);
    answer.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(told(error));
      },
    );
  });
}
/** A server that has gone silent never says goodbye, and nobody has to wait for that. */
const ended = (goodbye: Promise<void>): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 5000);
    goodbye.then(resolve, reject).finally(() => clearTimeout(timer));
  });
/** After a failed connection the others are turned away at once for this time, instead of each waiting for its own. */
const REST = 1000;
const CONNECT = 8000;
/** A connection closed in the meantime says nothing about the one in its place. */
function noteOutage(error: unknown, era = store.__pressaEra): unknown {
  told(error);
  if (isOutage(error) && era === store.__pressaEra) store.__pressaOutage = { error, until: performance.now() + REST };
  return error;
}
/** One caller at a time asks whether the database is back, with a question that takes no time; the others hear that it is not. */
async function tryDatabase(): Promise<void> {
  const outage = store.__pressaOutage;
  if (!outage || within.getStore()) return;
  if (performance.now() < outage.until) throw outage.error;
  outage.until = performance.now() + 2 * CONNECT;
  try {
    const connection = await driver();
    await patience.run(CONNECT, () => connection.query('SELECT 1 AS answer', []));
    store.__pressaOutage = undefined;
  } catch (error) {
    outage.until = performance.now() + REST;
    throw noteOutage(error);
  }
}

/**
 * Writes down something that has already happened, such as a letter that has left. Without that
 * note it would happen again, so an outage of the database is waited out.
 */
export async function surely<T>(work: () => Promise<T>, longest = 30 * 6e4): Promise<T> {
  const begun = performance.now();
  for (let turn = 0; ; turn++) {
    try {
      return await work();
    } catch (error) {
      if (!isOutage(error) || isInTransaction() || performance.now() - begun > longest) throw error;
      await new Promise((resolve) => {
        setTimeout(resolve, Math.min(10_000, 500 * 2 ** turn));
      });
    }
  }
}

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
      driver: driverName(env.DB_DRIVER),
      file: env.DB_FILE,
      host: env.DB_HOST || '127.0.0.1',
      port: Number(env.DB_PORT || defaultPort(driverName(env.DB_DRIVER))),
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME,
      prefix: checkPrefix(env.DB_PREFIX ?? 'pr_'),
    };
  } else if (existsSync(configFile())) store.__pressaConfig = JSON.parse(readFileSync(configFile(), 'utf8')).db as DbConfig;
  return store.__pressaConfig ?? null;
}
/** Accepts the names people use for each server: sqlite, mysql, mariadb, postgres, postgresql, pgsql. */
export const driverName = (name = ''): Dialect =>
  name === 'sqlite' ? 'sqlite' : /^(postgres(ql)?|pg(sql)?)$/i.test(name) ? 'postgres' : 'mysql';
export const defaultPort = (driver: Dialect): number => (driver === 'postgres' ? 5432 : 3306);
export const checkPrefix = (prefix: string): string => {
  if (!/^[a-z0-9_]{0,20}$/i.test(prefix)) throw new Error('Prefiks tabel może zawierać tylko litery, cyfry i podkreślenie.');
  return prefix;
};

/** Connects and prepares the tables first, so a wrong password never reaches the config file. */
export async function configure(config: DbConfig): Promise<void> {
  checkPrefix(config.prefix);
  const previous = store.__pressaConfig;
  store.__pressaConfig = config;
  store.__pressaOutage = undefined;
  try {
    const driver = await prepared(config, true);
    await closeDb();
    store.__pressaConfig = config;
    store.__pressaDb = Promise.resolve(driver);
    // Answers of the previous database say nothing about this one.
    (globalThis as { __pressaMemo?: unknown }).__pressaMemo = undefined;
  } catch (error) {
    store.__pressaConfig = previous;
    throw error;
  }
  const draft = `${configFile()}.${Math.random().toString(36).slice(2)}`;
  writeFileSync(draft, JSON.stringify({ db: config }, null, 2), { mode: 0o600 });
  renameSync(draft, configFile());
}

const connect = (config: DbConfig, create = false): Promise<Driver> =>
  config.driver === 'sqlite' ? openSqlite(config) : config.driver === 'postgres' ? openPostgres(config, create) : openMysql(config, create);

/** A connection with its tables ready. One that could not be prepared is closed, or a long break of the database would leave thousands of them behind. */
async function prepared(config: DbConfig, create = false): Promise<Driver> {
  const connection = await connect(config, create);
  try {
    await migrate(connection);
    return connection;
  } catch (error) {
    await connection.close().catch(() => undefined);
    throw error;
  }
}
/** Steps this copy of the code knows; a connection made by an older copy may still lack some of them. */
let checked = false;
function driver(): Promise<Driver> {
  // During development the code changes under a running server, and the connection stays.
  if (!checked && store.__pressaDb) {
    checked = true;
    const open = store.__pressaDb;
    return (store.__pressaDb = open
      .then(async (connection) => {
        await migrate(connection);
        return connection;
      })
      .catch((error) => {
        store.__pressaDb = undefined;
        throw error;
      }));
  }
  checked = true;
  return (store.__pressaDb ??= (async () => {
    const config = dbConfig();
    if (!config) throw new Error('The database is not configured yet.');
    return prepared(config);
  })().catch((error) => {
    store.__pressaDb = undefined;
    throw noteOutage(error);
  }));
}
export async function closeDb(): Promise<void> {
  const current = store.__pressaDb;
  store.__pressaEra = (store.__pressaEra ?? 0) + 1;
  store.__pressaDb = undefined;
  store.__pressaConfig = undefined;
  store.__pressaOutage = undefined;
  if (current) await (await current).close();
}

/**
 * SQLite gives the files beside the database the rights the database had when they were made. When
 * somebody repairs the rights of the database alone, these still refuse every change.
 */
function freeHelpers(file: string): void {
  if (process.platform === 'win32' || !existsSync(file)) return;
  try {
    accessSync(file, constants.W_OK);
  } catch {
    return;
  }
  for (const helper of [`${file}-wal`, `${file}-shm`])
    if (existsSync(helper))
      try {
        accessSync(helper, constants.W_OK);
      } catch {
        try {
          chmodSync(helper, statSync(file).mode & 0o777);
        } catch {
          /* they belong to another account, and the error of the database says the rest */
        }
      }
}
async function openSqlite(config: DbConfig): Promise<Driver> {
  if (config.file !== ':memory:') freeHelpers(path.resolve(dataDir(), config.file || 'pressa.db'));
  const { DatabaseSync: Database } = await import('node:sqlite');
  const connection: DatabaseSync = new Database(
    config.file === ':memory:' ? ':memory:' : path.resolve(dataDir(), config.file || 'pressa.db'),
  );
  try {
    connection.exec(
      'PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 50;',
    );
  } catch (error) {
    connection.close();
    throw error;
  }
  const inside = new AsyncLocalStorage<boolean>();
  // One connection serves the process, so queries from outside wait until a transaction ends.
  let tail: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  let current: Promise<void> | undefined;
  /** Set while a transaction waits for another program to let the database go. Reading goes on then. */
  let held = signal();
  let isHeld = false;
  const turn = async (): Promise<void> => {
    if (inside.getStore()) return;
    if (waiting && !isHeld) await Promise.race([tail, held.promise]);
  };
  /** SQLite waits by stopping the whole process, so it is asked again and again instead and pages are served meanwhile. */
  const free = async <T>(work: () => T, busy?: () => void): Promise<T> => {
    const begun = performance.now();
    for (;;) {
      if (!busy && !inside.getStore()) while (current) await current;
      try {
        return work();
      } catch (error) {
        if (!isBusy(error) || inside.getStore() || performance.now() - begun > BUSY) throw told(error);
        busy?.();
        await new Promise((resolve) => {
          setTimeout(resolve, 20 + Math.random() * 60);
        });
      }
    }
  };
  return {
    dialect: 'sqlite',
    query: async (sql, params) => {
      await turn();
      return free(() => connection.prepare(sql).all(...params) as Row[]);
    },
    run: async (sql, params) => {
      await turn();
      return free(() => {
        const result = connection.prepare(sql).run(...params);
        return { id: Number(result.lastInsertRowid), changes: Number(result.changes) };
      });
    },
    transaction: (work) => {
      if (inside.getStore()) return work();
      waiting++;
      const result = tail
        .then(async () => {
          try {
            await free(
              () => connection.exec('BEGIN IMMEDIATE'),
              () => {
                isHeld = true;
                held.open();
              },
            );
          } finally {
            if (isHeld) {
              isHeld = false;
              held = signal();
            }
          }
          const mine = signal();
          current = mine.promise;
          try {
            const value = await inside.run(true, work);
            try {
              connection.exec('COMMIT');
            } catch (error) {
              throw told(error);
            }
            return value;
          } catch (error) {
            // After a full disk SQLite takes the change back by itself, and a second attempt would hide what has happened.
            if (connection.isTransaction) connection.exec('ROLLBACK');
            throw error;
          } finally {
            current = undefined;
            mine.open();
          }
        })
        .finally(() => {
          waiting--;
        });
      tail = result.catch(() => undefined);
      return result;
    },
    close: async () => connection.close(),
  };
}
/** How long a change waits for another program that writes to the same file. */
const BUSY = 5000;
function signal(): { promise: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** A server that was started anew leaves dead connections behind. Reading may be tried once more on another one; whether a change went through nobody knows. */
async function again<T>(sql: string, alone: boolean, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!alone || !isOutage(error) || store.__pressaOutage?.error === error || !/^\s*SELECT\b/i.test(sql)) throw error;
    return work();
  }
}
async function openMysql(config: DbConfig, create: boolean): Promise<Driver> {
  const mysql = await import('mysql2/promise');
  const access = {
    host: config.host,
    port: config.port ?? 3306,
    user: config.user,
    password: config.password,
    charset: 'utf8mb4',
    connectTimeout: CONNECT,
  };
  if (create) {
    const connection = await mysql.createConnection(access);
    try {
      const [found] = await connection.query('SELECT 1 FROM information_schema.schemata WHERE schema_name = ?', [config.database]);
      if (!(found as Row[]).length)
        await connection.query('CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci', [config.database]);
    } finally {
      await connection.end();
    }
  }
  const pool: Pool = mysql.createPool({ ...access, database: config.database, connectionLimit: 10, supportBigNumbers: true });
  const active = new AsyncLocalStorage<PoolConnection>();
  const connection = async (): Promise<PoolConnection> => {
    let late = false;
    const era = store.__pressaEra;
    const wanted = pool.getConnection().then((found) => {
      if (late) found.release();
      return found;
    });
    try {
      return await limited(
        wanted,
        () => {
          late = true;
        },
        CONNECT,
      );
    } catch (error) {
      throw noteOutage(error, era);
    }
  };
  const ask = async (sql: string, params: Param[]): Promise<any> => {
    const own = active.getStore();
    if (own) return (await limited(own.query(sql, params), () => own.destroy()))[0];
    const taken = await connection();
    try {
      const [answer] = await limited(taken.query(sql, params), () => taken.destroy());
      taken.release();
      return answer;
    } catch (error) {
      if (isOutage(error)) taken.destroy();
      else taken.release();
      throw error;
    }
  };
  return {
    dialect: 'mysql',
    query: (sql, params) => again(sql, !active.getStore(), () => ask(sql, params) as Promise<Row[]>),
    run: async (sql, params) => {
      const result = await ask(sql, params);
      return { id: Number(result.insertId ?? 0), changes: Number(result.affectedRows ?? 0) };
    },
    transaction: async (work) => {
      if (active.getStore()) return work();
      const own = await connection();
      try {
        await limited(own.beginTransaction(), () => own.destroy());
        const value = await active.run(own, work);
        await limited(own.commit(), () => own.destroy());
        own.release();
        return value;
      } catch (error) {
        // A connection that cannot take the change back is thrown away, and the server takes it back by itself.
        await limited(own.rollback(), () => undefined, CONNECT).then(
          () => own.release(),
          () => own.destroy(),
        );
        throw error;
      }
    },
    close: () => ended(pool.end()),
  };
}

/**
 * Rewrites the shared SQL for PostgreSQL: `?` becomes `$1`, `$2`…, and LIKE becomes ILIKE,
 * so searches ignore letter case as on the other databases. Quoted text is left alone.
 */
export function postgresSql(sql: string): string {
  let index = 0;
  return sql.replace(/'(?:[^']|'')*'|\?|\bLIKE\b/g, (part) => (part === '?' ? `$${++index}` : part === 'LIKE' ? 'ILIKE' : part));
}

/**
 * PostgreSQL gives a number the type of the column it stands next to, and refuses one that does not fit,
 * such as an id from an address with too many digits. With a type of its own the number is compared and
 * finds nothing, as on the other databases.
 */
const withOwnTypes = (sql: string, params: Param[]): string =>
  sql.replace(/\$(\d+)/g, (mark, index) => {
    const value = params[Number(index) - 1];
    if (typeof value !== 'number') return mark;
    return !Number.isInteger(value) ? `${mark}::numeric` : Math.abs(value) > 2 ** 31 - 1 ? `${mark}::bigint` : mark;
  });
const isTooLarge = (error: unknown): boolean => {
  const { code, message = '' } = error as { code?: string; message?: string };
  return (code === '22003' || code === '22P02') && message.includes('type integer');
};

async function openPostgres(config: DbConfig, create: boolean): Promise<Driver> {
  const pg = (await import('pg')).default;
  // Counts and sums come back as numbers, as on the other databases.
  pg.types.setTypeParser(20, (value: string) => Number(value));
  pg.types.setTypeParser(1700, (value: string) => Number(value));
  const access = {
    host: config.host,
    port: config.port ?? 5432,
    user: config.user,
    password: config.password,
    connectionTimeoutMillis: CONNECT,
  };
  if (create) {
    if (!/^[\w-]{1,63}$/.test(config.database ?? ''))
      throw new Error('Nazwa bazy może zawierać tylko litery, cyfry, podkreślenie i myślnik.');
    const client = new pg.Client({ ...access, database: 'postgres' });
    try {
      await client.connect();
      const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [config.database]);
      if (!found.rowCount) await client.query(`CREATE DATABASE "${config.database}" ENCODING 'UTF8' TEMPLATE template0`);
    } catch (error: any) {
      // A user without access to the maintenance database may still own the target one.
      if (error?.code !== '3D000' && error?.code !== '42501') throw error;
    } finally {
      await client.end().catch(() => undefined);
    }
  }
  const pool: PgPool = new pg.Pool({ ...access, database: config.database, max: 10 });
  pool.on('error', () => undefined);
  // The pool listens only to clients nobody uses, and an error nobody listens to ends the process.
  pool.on('connect', (client) => client.on('error', () => undefined));
  const active = new AsyncLocalStorage<PoolClient>();
  const connection = (): Promise<PoolClient> => {
    const era = store.__pressaEra;
    return pool.connect().catch((error) => {
      throw noteOutage(error, era);
    });
  };
  const drop = (client: PoolClient) => (): void => {
    (client as unknown as { connection: { stream: { destroy: () => void } } }).connection.stream.destroy();
  };
  const send = async (written: string, params: Param[], typed = false): Promise<{ rows: any[]; rowCount: number | null }> => {
    const sql = typed ? withOwnTypes(postgresSql(written), params) : postgresSql(written);
    const own = active.getStore();
    const client = own ?? (await connection());
    try {
      const answer = await limited(
        client.query(
          sql,
          params.map((value) => (typeof value === 'bigint' ? value.toString() : value)),
        ),
        drop(client),
      );
      if (!own) client.release();
      return answer;
    } catch (error) {
      if (!own) client.release(isOutage(error));
      if (!own && !typed && isTooLarge(error)) return send(written, params, true);
      throw error;
    }
  };
  return {
    dialect: 'postgres',
    query: (sql, params) => again(sql, !active.getStore(), async () => (await send(sql, params)).rows as Row[]),
    run: async (sql, params) => {
      const returning = /^\s*INSERT\b/i.test(sql) && !/\bRETURNING\b/i.test(sql);
      const result = await send(returning ? `${sql} RETURNING *` : sql, params);
      return { id: Number(returning ? (result.rows[0]?.id ?? 0) : 0), changes: Number(result.rowCount ?? 0) };
    },
    transaction: async (work) => {
      if (active.getStore()) return work();
      const client = await connection();
      try {
        await limited(client.query('BEGIN'), drop(client));
        const value = await active.run(client, work);
        await limited(client.query('COMMIT'), drop(client));
        client.release();
        return value;
      } catch (error) {
        await limited(client.query('ROLLBACK'), drop(client), CONNECT).then(
          () => client.release(),
          () => client.release(true),
        );
        throw error;
      }
    },
    close: () => ended(pool.end()),
  };
}

/** After rows were written with their own ids, PostgreSQL has to continue numbering past the highest one. */
export async function syncIds(tables: string[]): Promise<void> {
  if ((await dialect()) !== 'postgres') return;
  for (const table of tables) {
    const name = named(`{${table}}`);
    const has = await get(
      'SELECT 1 AS found FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?',
      name,
      'id',
    );
    if (has)
      await get(`SELECT setval(pg_get_serial_sequence('${name}', 'id'), COALESCE((SELECT MAX(id) FROM ${name}), 0) + 1, false) AS value`);
  }
}

async function migrate(connection: Driver): Promise<void> {
  // A server that has gone silent is known by the first question; a change of a large table gets its time.
  await patience.run(CONNECT, () => connection.query('SELECT 1 AS answer', []));
  await forLongWork(() => upgrade(connection));
}
async function upgrade(connection: Driver): Promise<void> {
  const versions = named('{schema_version}');
  await connection.run(`CREATE TABLE IF NOT EXISTS ${versions} (version INTEGER NOT NULL)`, []);
  const [{ version }] = await connection.query(`SELECT COALESCE(MAX(version), 0) AS version FROM ${versions}`, []);
  const steps = schema(connection.dialect);
  for (let step = Number(version); step < steps.length; step++) {
    const work = async (): Promise<void> => {
      // Processes that start together take turns, and the later one finds the step done.
      if (connection.dialect === 'postgres') await connection.query('SELECT pg_advisory_xact_lock(hashtext(?))', [versions]);
      if ((await connection.query(`SELECT 1 AS found FROM ${versions} WHERE version > ?`, [step])).length) return;
      for (const item of steps[step])
        await (typeof item === 'string'
          ? connection.run(named(item), []).catch((error) => {
              if (!DONE.includes(error?.code)) throw error;
            })
          : CHANGES[item.run](connection));
      await connection.run(`INSERT INTO ${versions} (version) VALUES (?)`, [step + 1]);
    };
    // MySQL commits every change of a table at once, so an interrupted step goes through what is already there.
    await (connection.dialect === 'mysql' ? work() : connection.transaction(work));
  }
}
const DONE = ['ER_CANT_DROP_FIELD_OR_KEY', 'ER_DUP_KEYNAME', 'ER_DUP_FIELDNAME', 'ER_TABLE_EXISTS_ERROR'];
const CHANGES = {
  /** Gives an identity to rows made before they had one. An interrupted change continues where it stopped. */
  identify: async (connection: Driver): Promise<void> => {
    for (const table of PORTABLE)
      for (const row of await connection.query(named(`SELECT id FROM {${table}} WHERE uuid = ''`), []))
        await connection.run(named(`UPDATE {${table}} SET uuid = ? WHERE id = ? AND uuid = ''`), [randomUUID(), row.id]);
  },
  /** Takes over the log and its length from the SMTP plugin, which used to keep them. */
  mailLog: async (connection: Driver): Promise<void> => {
    for (const row of await connection.query(
      named("SELECT id, data, created_at FROM {plugin_records} WHERE plugin = 'smtp' AND kind = 'mail' ORDER BY id"),
      [],
    )) {
      const entry = json<{ to?: string; subject?: string; ok?: boolean; error?: string }>(row.data, {});
      await connection.run(
        named(
          "INSERT INTO {mail_log} (recipient, subject, status, error, body, attempts, created_at, updated_at) VALUES (?, ?, ?, ?, '', 1, ?, ?)",
        ),
        [
          String(entry.to ?? '').slice(0, 190),
          String(entry.subject ?? '').slice(0, 480),
          entry.ok ? 'sent' : 'failed',
          entry.error ?? '',
          row.created_at,
          row.created_at,
        ],
      );
      await connection.run(named('DELETE FROM {plugin_records} WHERE id = ?'), [row.id]);
    }
    const [settings] = await connection.query(named("SELECT value FROM {options} WHERE name = 'plugin_smtp'"), []);
    const days = json<{ keep_days?: number }>(settings?.value, {}).keep_days;
    if (Number.isInteger(days))
      await connection.run(named("INSERT INTO {options} (name, value) VALUES ('mail_log_days', ?)"), [JSON.stringify(days)]);
  },
  /** Search settings and redirects used to belong to plugins; what an owner had switched off stays off. */
  seo: (connection: Driver): Promise<void> =>
    connection.transaction(async () => {
      const lock = connection.dialect === 'sqlite' ? '' : ' FOR UPDATE';
      const read = async (name: string, suffix = ''): Promise<any> =>
        json(
          ((await connection.query(named(`SELECT value FROM {options} WHERE name = ?${suffix}`), [name]))[0] as Row | undefined)?.value,
          undefined,
        );
      // The first read takes the lock, so of two processes that start together the second one sees finished work.
      const active: string[] | undefined = await read('active_plugins', lock);
      if (!active) return;
      const [redirects, seo] = [await read('plugin_redirects'), await read('plugin_seo')];
      if (!active.some((slug) => slug === 'seo' || slug === 'redirects') && !seo && !redirects) {
        if (!(await read('seo')))
          await connection.run(named("INSERT INTO {options} (name, value) VALUES ('seo', ?)"), [
            JSON.stringify({ enabled: false, log_missing: false }),
          ]);
        return;
      }
      const { rules = [], log } = redirects ?? {};
      const clean = (address: unknown): string =>
        `/${String(address ?? '')
          .trim()
          .replace(/^https?:\/\/[^/]+/i, '')
          .replace(/[?#].*$/, '')
          .replace(/^\/+|\/+$/g, '')}`;
      const list = (rules as { from?: string; to?: string; code?: string }[]).map((rule) => ({
        source: clean(rule.from),
        to: rule.to ?? '',
        code: rule.code === '302' ? 302 : 301,
      }));
      if (active.includes('redirects'))
        for (const [index, { source, to, code }] of list.entries()) {
          const wild = source.endsWith('*');
          const base = clean(source.replace(/\*$/, ''));
          // The first matching rule used to win, unless it led back to the same address, so a rule behind a wider one had no effect there.
          const hidden = (path: string): boolean =>
            list.slice(0, index).some((other) => {
              const from = clean(other.source.replace(/\*$/, ''));
              const covers = path === from || (other.source.endsWith('*') && (from === '/' || path.startsWith(`${from}/`)));
              return covers && !!other.to && clean(other.to.replace('*', path.slice(from.length).replace(/^\//, ''))) !== path;
            });
          // A star that worked only for its own address becomes a rule for that address.
          const narrow = wild && hidden(`${base}/x`);
          const stored = (narrow ? base : source).slice(0, 190);
          if (hidden(base) && (!wild || narrow)) continue;
          if (!to || (await connection.query(named('SELECT 1 AS found FROM {redirects} WHERE source = ?'), [stored])).length) continue;
          await connection.run(named('INSERT INTO {redirects} (source, target, code, created_at) VALUES (?, ?, ?, ?)'), [
            stored,
            (narrow ? to.replace('*', '') : to).slice(0, 480),
            code,
            now(),
          ]);
        }
      const settings = { ...seo, enabled: active.includes('seo'), log_missing: active.includes('redirects') && log !== false };
      await connection.run(named("DELETE FROM {options} WHERE name IN ('seo', 'plugin_seo', 'plugin_redirects')"), []);
      await connection.run(named("INSERT INTO {options} (name, value) VALUES ('seo', ?)"), [JSON.stringify(settings)]);
      await connection.run(named("UPDATE {options} SET value = ? WHERE name = 'active_plugins'"), [
        JSON.stringify(active.filter((slug) => slug !== 'seo' && slug !== 'redirects')),
      ]);
      await connection.run(named("DELETE FROM {plugin_records} WHERE plugin = 'redirects'"), []);
    }),
};

/** `{posts}` in a statement becomes the prefixed table name. */
const named = (sql: string): string => sql.replace(/\{(\w+)\}/g, (_, table: string) => `${store.__pressaConfig?.prefix ?? ''}${table}`);

export const dialect = async (): Promise<Dialect> => (await driver()).dialect;
/** Every statement goes through here: it is measured for the developer bar and for the list of slow ones. */
async function timed<T>(sql: string, work: (connection: Driver) => Promise<T>): Promise<T> {
  if (store.__pressaOutage) await tryDatabase();
  const connection = await driver();
  const started = performance.now();
  try {
    return await (measured('query', sql, ownerNow(), () => work(connection)) as Promise<T>);
  } finally {
    noteSlow(sql, performance.now() - started, ownerNow());
  }
}
/**
 * Numbers from an address can be larger than a database takes, and SQLite stores numbers that
 * it cannot give back. They stop at the largest safe one, which finds nothing. A list starts at
 * a whole row, also when somebody asks for page one and a half.
 */
const fitting = (sql: string, params: Param[]): Param[] =>
  params.map((value, index) =>
    typeof value !== 'number' || Number.isNaN(value)
      ? value
      : Math.abs(value) > Number.MAX_SAFE_INTEGER
        ? Math.sign(value) * Number.MAX_SAFE_INTEGER
        : index === params.length - 1 && sql.endsWith('OFFSET ?')
          ? Math.trunc(value)
          : value,
  );
/**
 * Tables as they would look after a change nobody has made yet. Each one is a query that stands in
 * for the table in everything read by `asIf`; writing always goes to the real tables.
 */
export type Shades = Record<string, { sql: string; params: Param[] }>;
const shades = new AsyncLocalStorage<Shades>();
export const asIf = <T>(tables: Shades, work: () => T): T => shades.run(tables, work);
export const isAsIf = (): boolean => !!shades.getStore();
function shaded(sql: string, params: Param[]): [string, Param[]] {
  const tables = shades.getStore();
  const used = tables && /^\s*(SELECT|WITH)\b/i.test(sql) ? Object.keys(tables).filter((name) => sql.includes(`{${name}}`)) : [];
  if (!used.length) return [sql, params];
  let rest = sql.trimStart();
  for (const name of used) rest = rest.replaceAll(`{${name}}`, `as_if_${name}`);
  const own = /^WITH\s+(RECURSIVE\s+)?/i.exec(rest);
  return [
    `WITH ${own?.[1] ? 'RECURSIVE ' : ''}${used.map((name) => `as_if_${name} AS (${tables![name].sql})`).join(', ')}${own ? `, ${rest.slice(own[0].length)}` : ` ${rest}`}`,
    [...used.flatMap((name) => tables![name].params), ...params],
  ];
}
export const all = async <T = Row>(statement: string, ...values: Param[]): Promise<T[]> => {
  const [sql, params] = shaded(statement, values);
  const rows = await timed(sql, (connection) => connection.query(named(sql), fitting(sql, params)));
  noteQuery(sql, params, rows);
  return rows as T[];
};
export const get = async <T = Row>(sql: string, ...params: Param[]): Promise<T | undefined> => (await all<T>(sql, ...params))[0];
let refusing: ((sql: string) => void) | undefined;
/** Registers what may refuse a statement that writes, by throwing before it reaches the database. */
export const onWrite = (check: (sql: string) => void): void => void (refusing = check);
export const run = async (sql: string, ...params: Param[]): Promise<Result> => {
  refusing?.(sql);
  return timed(sql, (connection) => connection.run(named(sql), fitting(sql, params)));
};
export const count = async (sql: string, ...params: Param[]): Promise<number> =>
  Number(Object.values((await get(sql, ...params)) ?? { n: 0 })[0]);
/** How many steps of its structure the database has been through. */
export const schemaVersion = (): Promise<number> => count('SELECT COALESCE(MAX(version), 0) AS version FROM {schema_version}');
/** Runs the work atomically; nested calls join the outer transaction. */
const within = new AsyncLocalStorage<boolean>();
export const transaction = async <T>(work: () => Promise<T>): Promise<T> => {
  if (store.__pressaOutage) await tryDatabase();
  return (await driver()).transaction(() => within.run(true, work));
};
/** Whether a transaction is open here. After a crossed change the database has already given it up, so only its beginning may try again. */
export const isInTransaction = (): boolean => !!within.getStore();

export const bind = (value: unknown): Param =>
  value === undefined
    ? null
    : typeof value === 'boolean'
      ? Number(value)
      : value !== null && typeof value === 'object'
        ? JSON.stringify(value)
        : (value as Param);
const marks = (list: unknown[]): string => list.map(() => '?').join(', ');

/** Table and column names come from code, never from a request. */
export async function insert(table: string, values: Row): Promise<number> {
  const row: Row = (PORTABLE as readonly string[]).includes(table) && !values.uuid ? { ...values, uuid: randomUUID() } : values;
  const keys = Object.keys(row);
  return (await run(`INSERT INTO {${table}} (${keys.join(', ')}) VALUES (${marks(keys)})`, ...keys.map((key) => bind(row[key])))).id;
}
/** Many rows in few requests: with a server elsewhere, every request costs a journey there and back. */
export async function insertMany(table: string, rows: Row[]): Promise<void> {
  let [group, keys, size]: [Row[], string[], number] = [[], [], 0];
  const put = async (): Promise<void> => {
    if (group.length)
      await run(
        `INSERT INTO {${table}} (${keys.join(', ')}) VALUES ${group.map(() => `(${marks(keys)})`).join(', ')}`,
        ...group.flatMap((row) => keys.map((key) => bind(row[key]))),
      );
    [group, size] = [[], 0];
  };
  for (const values of rows) {
    const row: Row = (PORTABLE as readonly string[]).includes(table) && !values.uuid ? { ...values, uuid: randomUUID() } : values;
    const own = Object.keys(row);
    // Servers limit the length of one request, and MariaDB of a cheap hosting takes no more than 1 MB; a longer row goes alone.
    const length = Object.values(row).reduce<number>((sum, value) => sum + (typeof value === 'string' ? value.length * 3 : 20), 0);
    if (group.length >= 100 || size + length > 500_000 || own.join() !== keys.join()) {
      await put();
      keys = own;
    }
    group.push(row);
    size += length;
  }
  await put();
}
export async function update(table: string, id: number, values: Row): Promise<void> {
  const keys = Object.keys(values);
  if (keys.length)
    await run(
      `UPDATE {${table}} SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`,
      ...keys.map((key) => bind(values[key])),
      id,
    );
}
export async function upsert(table: string, unique: string[], values: Row): Promise<void> {
  const keys = Object.keys(values);
  const rest = keys.filter((key) => !unique.includes(key));
  const mysql = (await dialect()) === 'mysql';
  const conflict = mysql
    ? `ON DUPLICATE KEY UPDATE ${rest.map((key) => `${key} = VALUES(${key})`).join(', ')}`
    : `ON CONFLICT (${unique.join(', ')}) DO UPDATE SET ${rest.map((key) => `${key} = excluded.${key}`).join(', ')}`;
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
const CROSSED = ['ER_LOCK_DEADLOCK', 'ER_CHECKREAD', 'ER_LOCK_WAIT_TIMEOUT', '40P01', '40001', 'SQLITE_BUSY'];
/** Two changes crossed in the database and one of them was turned away. Nothing is wrong with it, so another attempt may succeed. */
export const isCrossed = (error: unknown): boolean => CROSSED.includes((error as { code?: string } | null)?.code ?? '');
export const now = (): string => new Date().toISOString();
/** Keeps a row for the current transaction, so that others wait before they read and change it. SQLite runs transactions one by one anyway. */
export const lockRow = async (table: string, id: number): Promise<void> => {
  if ((await dialect()) !== 'sqlite') await get(`SELECT id FROM {${table}} WHERE id = ? FOR UPDATE`, id);
};
/**
 * Lets one transaction at a time do something that concerns more than one row, such as looking for
 * a free address and taking it. Has to be the first thing a transaction does, because later reads
 * then see what the one before it has written.
 */
export const holdName = async (name: string): Promise<void> => {
  if ((await dialect()) !== 'sqlite') await upsert('options', ['name'], { name: `lock_${name}`, value: 'null' });
};
/** Moves data the way updates of the database do, for rows that came from an older version later. */
export const moveOldData = async (names: ('mailLog' | 'seo')[]): Promise<void> => {
  const connection = await driver();
  for (const name of names) await CHANGES[name](connection);
};
