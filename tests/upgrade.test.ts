import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import mysql from 'mysql2/promise';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { SEALS, sealOf, type Seal } from '../scripts/seal.ts';
import { all, closeDb, configure, get, type Dialect } from '../src/core/db.ts';
import { loadOptions, option } from '../src/core/options.ts';
import { findPost, permalink, queryPosts, savePost } from '../src/core/posts.ts';
import { schema } from '../src/core/schema.ts';
import { authenticate, hashPassword } from '../src/core/users.ts';
import { PASSWORD } from './setup.ts';

/** Every published version has to reach the present one, on every kind of database, with nothing lost on the way. */
const seals = JSON.parse(readFileSync(SEALS, 'utf8')) as Record<string, Seal>;
const folder = mkdtempSync(path.join(tmpdir(), 'pressa-upgrade-'));
afterAll(async () => {
  await closeDb();
  rmSync(folder, { recursive: true, force: true });
});

type Send = (sql: string, params?: (string | number | null)[]) => Promise<unknown>;
interface Old {
  dialect: Dialect;
  send: Send;
  close: () => Promise<void>;
  config: Parameters<typeof configure>[0];
}
/** An empty database, reached without the core, which would bring it up to date at once. */
async function empty(version: string): Promise<Old> {
  const database = `pressa_test_old_${process.env.VITEST_POOL_ID ?? '0'}`;
  const server = process.env.TEST_MYSQL || process.env.TEST_POSTGRES;
  if (!server) {
    const file = path.join(folder, `${version}.db`);
    const db = new DatabaseSync(file);
    return {
      dialect: 'sqlite',
      send: async (sql, params = []) => db.prepare(sql).run(...params),
      close: async () => db.close(),
      config: { driver: 'sqlite', file, prefix: 'o_' },
    };
  }
  const url = new URL(server);
  const access = {
    host: url.hostname,
    port: Number(url.port),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
  await closeDb();
  if (process.env.TEST_MYSQL) {
    const db = await mysql.createConnection(access);
    await db.query(`DROP DATABASE IF EXISTS ${database}`);
    await db.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4`);
    await db.query(`USE ${database}`);
    return {
      dialect: 'mysql',
      send: (sql, params = []) => db.query(sql, params),
      close: () => db.end(),
      config: { driver: 'mysql', ...access, database, prefix: 'o_' },
    };
  }
  const admin = new pg.Client({ connectionString: server, database: 'postgres' });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${database}`);
  await admin.end();
  const db = new pg.Client({ ...access, database });
  await db.connect();
  return {
    dialect: 'postgres',
    send: (sql, params = []) => {
      let index = 0;
      return db.query(
        sql.replace(/\?/g, () => `$${++index}`),
        params,
      );
    },
    close: () => db.end(),
    config: { driver: 'postgres', ...access, database, prefix: 'o_' },
  };
}

/** A small site as the given version kept it. */
async function build(version: string, steps: number): Promise<Old> {
  const old = await empty(version);
  const named = (sql: string): string => sql.replace(/\{(\w+)\}/g, 'o_$1');
  const add = (table: string, row: Record<string, string | number | null>) =>
    old.send(
      `INSERT INTO o_${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row)
        .map(() => '?')
        .join(', ')})`,
      Object.values(row),
    );
  await old.send('CREATE TABLE o_schema_version (version INTEGER NOT NULL)');
  for (const [index, step] of schema(old.dialect).slice(0, steps).entries()) {
    // Steps that need more than SQL only rework rows, and there are none yet.
    for (const item of step) if (typeof item === 'string') await old.send(named(item));
    await old.send(`INSERT INTO o_schema_version (version) VALUES (${index + 1})`);
  }
  const date = '2026-01-02T10:00:00.000Z';
  let last = 0;
  // Rows got an identity of their own in the fourth step.
  const identity = (): Record<string, string> =>
    steps >= 4 ? { uuid: `00000000-0000-4000-8000-${String(++last).padStart(12, '0')}` } : {};
  for (const [name, value] of Object.entries({
    site_title: 'Zażółć gęślą jaźń',
    posts_per_page: 7,
    permalink: '/%category%/%slug%/',
    active_plugins: ['fields', 'forms'],
    plugin_forms: { keep: 30 },
  }))
    await add('options', { name, value: JSON.stringify(value) });
  await add('users', {
    login: 'boss',
    email: 'boss@example.com',
    name: 'Boss',
    slug: 'boss',
    password: await hashPassword(PASSWORD),
    role: 'administrator',
    bio: '',
    created_at: date,
  });
  const entry = { status: 'publish', excerpt: '', author_id: 1, created_at: date, updated_at: date, published_at: date };
  await add('posts', {
    ...entry,
    ...identity(),
    type: 'post',
    title: 'Pierwszy „wpis” 🌿',
    slug: 'pierwszy',
    content: '<p>Treść ze <strong>znakami</strong> 🌿</p>',
  });
  await add('posts', { ...entry, ...identity(), type: 'page', title: 'O nas', slug: 'o-nas', content: '<h2>O nas</h2>' });
  await add('posts', {
    ...entry,
    ...identity(),
    type: 'post',
    status: 'draft',
    title: 'Szkic',
    slug: 'szkic',
    content: '',
    published_at: null,
  });
  await add('post_meta', { post_id: 1, name: 'price', value: JSON.stringify({ net: 12.5 }) });
  await add('revisions', {
    post_id: 1,
    author_id: 1,
    title: 'Dawniej',
    content: '<p>Dawniej</p>',
    excerpt: '',
    meta: '{}',
    created_at: date,
  });
  await add('terms', { ...identity(), taxonomy: 'category', name: 'Ogród', slug: 'ogrod', description: '', parent_id: null });
  await add('term_links', { post_id: 1, term_id: 1 });
  await add('media', {
    ...identity(),
    file: '2026/01/a.jpg',
    name: 'a.jpg',
    mime: 'image/jpeg',
    bytes: 10,
    alt: 'Opis',
    title: '',
    caption: '',
    user_id: 1,
    created_at: date,
  });
  await add('comments', {
    post_id: 1,
    author: 'Ola',
    email: 'ola@example.com',
    url: '',
    content: 'Świetne',
    status: 'approved',
    created_at: date,
  });
  await add('comments', {
    post_id: 1,
    parent_id: 1,
    author: 'Jan',
    email: 'jan@example.com',
    url: '',
    content: 'Kosz',
    status: 'trash',
    created_at: date,
  });
  await add('menus', { ...identity(), name: 'Główne', items: '[]' });
  await add('plugin_records', { plugin: 'forms', kind: 'entry', data: JSON.stringify({ email: 'ola@example.com' }), created_at: date });
  return old;
}

// Every version replays the whole history of the database, which takes long on a busy machine.
describe('an update from', () => {
  for (const [version, { steps }] of Object.entries(seals))
    it(
      version,
      async () => {
        const old = await build(version, steps);
        await old.close();
        await configure(old.config);
        await loadOptions();
        expect((await get('SELECT MAX(version) AS version FROM {schema_version}'))!.version).toBe(schema(old.dialect).length);
        expect(await authenticate('BOSS', PASSWORD)).toMatchObject({ login: 'boss', role: 'administrator' });
        expect([option('site_title'), option('posts_per_page'), option('plugin_forms', {})]).toEqual([
          'Zażółć gęślą jaźń',
          7,
          { keep: 30 },
        ]);
        const post = (await findPost(1))!;
        expect(post).toMatchObject({
          title: 'Pierwszy „wpis” 🌿',
          content: '<p>Treść ze <strong>znakami</strong> 🌿</p>',
          status: 'publish',
        });
        expect(await permalink(post)).toContain('/ogrod/pierwszy/');
        expect((await queryPosts({ type: 'post' })).posts.map((item) => item.id)).toEqual([1]);
        const counts = Object.fromEntries(
          await Promise.all(
            ['posts', 'post_meta', 'revisions', 'terms', 'term_links', 'media', 'comments', 'menus', 'plugin_records'].map(
              async (table) => [table, (await all(`SELECT 1 AS one FROM {${table}}`)).length],
            ),
          ),
        );
        expect(counts).toEqual({
          posts: 3,
          post_meta: 1,
          revisions: 1,
          terms: 1,
          term_links: 1,
          media: 1,
          comments: 2,
          menus: 1,
          plugin_records: 1,
        });
        // The old entry can still be changed, and a new one gets a number of its own.
        const changed = await savePost({ title: 'Zmieniony' }, 1, 1);
        expect(changed).toMatchObject({ id: 1, title: 'Zmieniony', slug: 'pierwszy' });
        expect((await savePost({ type: 'post', title: 'Nowy', status: 'publish' }, undefined, 1)).id).toBe(4);
        await closeDb();
      },
      120_000,
    );
});
it('has the steps of published versions untouched', () => {
  for (const [version, { steps, seal }] of Object.entries(seals))
    expect(sealOf(steps), `A step of the database that ${version} already made was changed. Add a new step instead.`).toBe(seal);
});
it('knows every published version', () => {
  const published = [
    ...readFileSync(path.join(import.meta.dirname, '../CHANGELOG.md'), 'utf8').matchAll(/^## (\d+\.\d+\.\d+) \(\d{4}-/gm),
  ].map((match) => match[1]);
  expect(
    published.filter((version) => !seals[version]),
    'Run `node scripts/seal.ts <version>`.',
  ).toEqual([]);
});
