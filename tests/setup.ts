import mysql from 'mysql2/promise';
import pg from 'pg';
import { closeDb, configure } from '../src/core/db.ts';
import { loadOptions } from '../src/core/options.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';

export const PASSWORD = 'long-enough-password';
/**
 * Each test file starts on an empty database: SQLite in memory, or a new PostgreSQL
 * database when TEST_POSTGRES holds a server address such as postgres://user:pass@host:port,
 * or a new MariaDB or MySQL database when TEST_MYSQL holds mysql://user:pass@host:port.
 */
export async function freshSite(): Promise<void> {
  if (process.env.TEST_MYSQL) return freshMysql(new URL(process.env.TEST_MYSQL));
  const server = process.env.TEST_POSTGRES;
  if (!server) return configure({ driver: 'sqlite', file: ':memory:', prefix: 't_' }).then(loadOptions);
  await closeDb();
  const url = new URL(server);
  const database = `pressa_test_${process.env.VITEST_POOL_ID ?? '0'}`;
  const admin = new pg.Client({ connectionString: server, database: 'postgres' });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await admin.end();
  await configure({
    driver: 'postgres',
    host: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    prefix: 't_',
  });
  await loadOptions();
}
async function freshMysql(url: URL): Promise<void> {
  await closeDb();
  const database = `pressa_test_${process.env.VITEST_POOL_ID ?? '0'}`;
  const access = {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
  const admin = await mysql.createConnection(access);
  // Data of tests need not survive a loss of power, and waiting for the disk takes most of the time.
  await admin.query('SET GLOBAL innodb_flush_log_at_trx_commit = 0').catch(() => undefined);
  await admin.query('SET GLOBAL sync_binlog = 0').catch(() => undefined);
  await admin.query(`DROP DATABASE IF EXISTS ${database}`);
  await admin.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4`);
  await admin.end();
  await configure({ driver: 'mysql', ...access, database, prefix: 't_' });
  await loadOptions();
}
export async function account(login: string, role: string): Promise<User> {
  return (await findUser(await saveUser({ login, email: `${login}@example.com`, name: login, role, password: PASSWORD })))!;
}

/**
 * Lets work started in the background, such as letters sent after an answer, come to its end.
 * A shared machine with a database on a server needs much longer for it than a computer on a desk.
 */
export const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, process.env.CI ? 1000 : 80);
  });
