import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';
import { all, closeDb, configure, get } from '../src/core/db.ts';
import { schema, type Step } from '../src/core/schema.ts';

const folder = mkdtempSync(path.join(tmpdir(), 'pressa-migration-'));
const file = path.join(folder, 'old.db');
const named = (sql: string): string => sql.replace(/\{(\w+)\}/g, 'm_$1');
afterEach(async () => {
  await closeDb();
  rmSync(folder, { recursive: true, force: true });
});

/** Builds a database as the first release left it, opens it with the current one and looks at what became of it. */
it('brings a site of the first release up to date', async () => {
  const old = new DatabaseSync(file);
  old.exec('CREATE TABLE m_schema_version (version INTEGER NOT NULL)');
  schema('sqlite')
    .slice(0, 3)
    .forEach((step: Step[], index) => {
      for (const item of step) old.exec(named(item as string));
      old.exec(`INSERT INTO m_schema_version VALUES (${index + 1})`);
    });
  const option = (name: string, value: unknown) => old.prepare('INSERT INTO m_options VALUES (?, ?)').run(name, JSON.stringify(value));
  option('active_plugins', ['fields', 'seo', 'smtp', 'redirects']);
  option('plugin_seo', { separator: '|', home_title: 'Home' });
  option('plugin_smtp', { host: 'mail', keep_days: 45 });
  option('plugin_redirects', {
    rules: [
      { from: '/old/', to: '/new/', code: '301' },
      { from: '/shop/*', to: '/offer/*', code: '302' },
      { from: '/shop/shoes', to: '/never/', code: '301' },
      { from: '/old', to: '/second/', code: '301' },
      { from: 'https://old.example/news/*', to: '/news/', code: '301' },
      { from: '/news', to: '/landing/', code: '301' },
      { from: '/sale/*', to: '/sale/now', code: '301' },
      { from: '/sale/now/*', to: '/special/*', code: '301' },
    ],
    log: false,
  });
  old
    .prepare(
      "INSERT INTO m_posts (type, status, title, slug, content, excerpt, created_at, updated_at) VALUES ('post', 'publish', 'A', 'a', '', '', 'x', 'x'), ('post', 'publish', 'B', 'b', '', '', 'x', 'x')",
    )
    .run();
  const record = old.prepare("INSERT INTO m_plugin_records (plugin, kind, data, created_at) VALUES ('smtp', 'mail', ?, '2026-01-01')");
  record.run(JSON.stringify({ to: 'a@example.com', subject: 'Good', ok: true }));
  record.run(JSON.stringify({ to: 'b@example.com', subject: 'Bad', ok: false, error: 'refused' }));
  old.close();

  await configure({ driver: 'sqlite', file, prefix: 'm_' });
  const value = async (name: string) => {
    const row = await get('SELECT value FROM {options} WHERE name = ?', name);
    return row && JSON.parse(row.value);
  };
  expect(new Set((await all('SELECT uuid FROM {posts}')).map((row) => row.uuid)).size).toBe(2);
  expect(await all('SELECT recipient, status, error FROM {mail_log} ORDER BY id')).toMatchObject([
    { recipient: 'a@example.com', status: 'sent' },
    { status: 'failed', error: 'refused' },
  ]);
  expect(await value('mail_log_days')).toBe(45);
  expect(await value('seo')).toEqual({ separator: '|', home_title: 'Home', enabled: true, log_missing: false });
  expect(await value('active_plugins')).toEqual(['fields', 'smtp']);
  expect(await value('plugin_redirects')).toBeUndefined();
  expect(await all('SELECT source, target, code FROM {redirects} ORDER BY id')).toEqual([
    { source: '/old', target: '/new/', code: 301 },
    { source: '/shop/*', target: '/offer/*', code: 302 },
    { source: '/news/*', target: '/news/', code: 301 },
    { source: '/news', target: '/landing/', code: 301 },
    { source: '/sale/*', target: '/sale/now', code: 301 },
    { source: '/sale/now', target: '/special/', code: 301 },
  ]);
  expect(await all('SELECT published_at FROM {posts}')).toEqual([{ published_at: 'x' }, { published_at: 'x' }]);
  expect((await get('SELECT MAX(version) AS version FROM {schema_version}'))!.version).toBe(schema('sqlite').length);
  await closeDb();
  await configure({ driver: 'sqlite', file, prefix: 'm_' });
  expect(await all('SELECT id FROM {redirects}')).toHaveLength(6);
});
