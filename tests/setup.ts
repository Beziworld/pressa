import pg from 'pg';
import { closeDb, configure } from '../src/core/db.ts';
import { loadOptions } from '../src/core/options.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';

export const PASSWORD = 'long-enough-password';
/**
 * Each test file starts on an empty database: SQLite in memory, or a new PostgreSQL
 * database when TEST_POSTGRES holds a server address such as postgres://user:pass@host:port.
 */
export async function freshSite(): Promise<void> {
  const server = process.env.TEST_POSTGRES;
  if (!server) return configure({ driver: 'sqlite', file: ':memory:', prefix: 't_' }).then(loadOptions);
  await closeDb();
  const url = new URL(server);
  const database = `pressa_test_${process.env.VITEST_POOL_ID ?? '0'}`;
  const admin = new pg.Client({ connectionString: server, database: 'postgres' });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await admin.end();
  await configure({ driver: 'postgres', host: url.hostname, port: Number(url.port || 5432), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database, prefix: 't_' });
  await loadOptions();
}
export async function account(login: string, role: string): Promise<User> {
  return (await findUser(await saveUser({ login, email: `${login}@example.com`, name: login, role, password: PASSWORD })))!;
}
