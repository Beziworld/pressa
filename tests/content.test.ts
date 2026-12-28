import { beforeAll, describe, expect, it } from 'vitest';
import { importFile } from '../plugins/import-wordpress/import.ts';
import { publicAddress } from '../src/core/outside.ts';
import { convert } from '../plugins/import-wordpress/convert.ts';
import { createBackup, readBackup, removeBackup, restoreBackup, tarEntries, tarFile } from '../src/core/archive.ts';
import { count, get, run } from '../src/core/db.ts';
import { localPath, saveStrings, siteLanguages, splitPath, t, withLanguage } from '../src/core/i18n.ts';
import { option, setOption } from '../src/core/options.ts';
import { findPost, queryPosts, savePost } from '../src/core/posts.ts';
import { erasePerson, exportPerson } from '../src/core/privacy.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
beforeAll(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
  await setOption('languages', ['en', 'xx']);
});

describe('languages', () => {
  it('knows languages by address', () => {
    expect(siteLanguages()).toEqual(['pl', 'en']);
    expect(splitPath('/en/about/')).toEqual({ language: 'en', path: '/about/' });
    expect(splitPath('/energia/')).toEqual({ language: 'pl', path: '/energia/' });
    expect(localPath('/a/', 'en')).toBe('/en/a/');
    expect(localPath('/a/', 'pl')).toBe('/a/');
  });
  it('keeps markup out of translations', async () => {
    await saveStrings('en', { 'Szukaj na stronie': '<b onclick="x()">Find</b>' });
    expect(withLanguage('en', true, () => t('Szukaj na stronie'))).not.toMatch(/[<>"]/);
    expect(t('Brak {what} w słowniku', { what: 1 }, 'en')).toBe('Brak 1 w słowniku');
  });
  it('keeps languages of simultaneous requests apart', async () => {
    const read = (code: string) =>
      withLanguage(code, true, async () => {
        await new Promise((done) => setTimeout(done, 5));
        return localPath('/');
      });
    expect(await Promise.all([read('en'), read('pl'), read('en')])).toEqual(['/en/', '/', '/en/']);
  });
});

describe('content', () => {
  it('removes scripts from entries', async () => {
    const post = await savePost(
      {
        type: 'post',
        status: 'publish',
        title: 'T',
        content: '<p onclick="x()">A</p><script>x()</script><a href="javascript:x()">b</a>',
        author_id: admin.id,
      },
      undefined,
      admin.id,
    );
    expect(post.content).not.toMatch(/onclick|<script|javascript:/);
  });
});

describe('lists', () => {
  it('order, count and page entries, with and without a date', async () => {
    const type = 'page';
    const add = (title: string, extra = {}) => savePost({ type, title, status: 'publish', ...extra });
    const old = await add('L old', { published_at: '2020-01-01T00:00:00.000Z' });
    const recent = await add('L recent', { published_at: '2021-01-01T00:00:00.000Z' });
    const pinned = await add('L pinned', { published_at: '2019-01-01T00:00:00.000Z', sticky: true });
    const draft = await savePost({ type, title: 'L draft', status: 'draft' });
    const ids = async (args: object) => (await queryPosts({ type, search: 'L ', language: null, ...args })).posts.map((post) => post.id);
    expect(await ids({})).toEqual([recent.id, old.id, pinned.id]);
    expect(await ids({ direction: 'asc' })).toEqual([pinned.id, old.id, recent.id]);
    expect(await ids({ sticky: true })).toEqual([pinned.id, recent.id, old.id]);
    expect(await ids({ status: ['publish', 'draft'] })).toEqual([draft.id, recent.id, old.id, pinned.id]);
    expect(await ids({ perPage: 1000 })).toEqual([recent.id, old.id, pinned.id]);
    expect(await queryPosts({ type, search: 'L ', language: null, perPage: 2, page: 2 })).toMatchObject({
      total: 3,
      pages: 2,
      posts: [{ id: pinned.id, title: 'L pinned' }],
    });
    expect(await ids({ ids: [pinned.id, recent.id] })).toEqual([pinned.id, recent.id]);
    expect((await ids({ order: 'random' })).sort()).toEqual([old.id, recent.id, pinned.id].sort());
  });
});

describe('import', () => {
  const file = (extra = '') =>
    `<?xml version="1.0"?>${extra}<rss xmlns:wp="w" xmlns:content="c"><channel><link>https://old.example</link><item><title>Old &amp; good</title><guid>https://old.example/?p=7</guid><content:encoded><![CDATA[First\n\nSecond<script>x()</script>]]></content:encoded><category domain="category" nicename="news">News</category><wp:post_id>7</wp:post_id><wp:post_type>post</wp:post_type><wp:status>publish</wp:status><wp:post_name>old</wp:post_name><wp:post_date_gmt>2020-02-03 04:05:06</wp:post_date_gmt></item></channel></rss>`;
  it('brings an entry once', async () => {
    expect(await importFile(file(), admin.id, { files: false, authors: false })).toMatchObject({
      posts: 1,
      terms: 1,
      skipped: 0,
      problems: [],
    });
    expect(await importFile(file(), admin.id, { files: false, authors: false })).toMatchObject({ posts: 0, terms: 0, skipped: 1 });
    const post = await get("SELECT * FROM {posts} WHERE slug = 'old'");
    expect(post).toMatchObject({ title: 'Old & good', published_at: '2020-02-03T04:05:06.000Z' });
    expect(post!.content).toContain('<p>Second');
    expect(post!.content).not.toContain('script');
  });
  it('refuses entities and addresses of the private network', async () => {
    await expect(importFile(file('<!DOCTYPE a [<!ENTITY b "c">]>'), admin.id, { files: false, authors: false })).rejects.toThrow();
    for (const bad of [
      'http://127.0.0.1/',
      'http://10.1.2.3/',
      'http://169.254.169.254/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://8.8.8.8:6379/',
      'file:///etc/passwd',
    ])
      expect(await publicAddress(new URL(bad)), bad).toBeNull();
    expect(await publicAddress(new URL('https://8.8.8.8/'))).not.toBeNull();
  });
  it('makes paragraphs from the classic editor only', () => {
    expect(convert('a\n\nb')).toBe('<p>a</p>\n<p>b</p>');
    expect(convert('<!-- wp:paragraph --><p>a</p><!-- /wp:paragraph -->')).toBe('<p>a</p>');
  });
});

describe('backup', () => {
  it('returns the site to the moment of the copy, without sessions', async () => {
    const { id } = await savePost(
      { type: 'page', status: 'publish', title: 'Before', content: '<p>ż</p>', author_id: admin.id },
      undefined,
      admin.id,
    );
    await setOption('site_title', 'Copy');
    const name = await createBackup();
    const archive = await readBackup(name);
    removeBackup(name);
    const { gunzipSync } = await import('node:zlib');
    expect(
      JSON.parse([...tarEntries(gunzipSync(archive))].find((entry) => entry.name === 'database.json')!.data.toString()).tables,
    ).not.toHaveProperty('sessions');
    await run('DELETE FROM {posts}');
    await setOption('site_title', 'Changed');
    await restoreBackup(archive);
    expect((await findPost(id))!.content).toContain('ż');
    expect(option('site_title')).toBe('Copy');
  });
  it('brings a copy made by the first release up to date', async () => {
    const { id } = await savePost({ type: 'page', status: 'publish', title: 'Aged', author_id: admin.id }, undefined, admin.id);
    const name = await createBackup();
    const { gunzipSync, gzipSync } = await import('node:zlib');
    const data = JSON.parse(
      [...tarEntries(gunzipSync(await readBackup(name)))].find((entry) => entry.name === 'database.json')!.data.toString(),
    );
    removeBackup(name);
    for (const table of ['redirects', 'not_found', 'links', 'mail_log', 'media_folders', 'editorial_notes', 'vitals', 'ai_usage'])
      delete data.tables[table];
    for (const row of data.tables.posts) {
      delete row.uuid;
      row.published_at = null;
    }
    data.tables.options = data.tables.options.filter((row: { name: string }) => row.name !== 'active_plugins' && row.name !== 'seo');
    for (const [key, value] of Object.entries({
      active_plugins: ['seo', 'redirects'],
      plugin_seo: { separator: '|' },
      plugin_redirects: { rules: [{ from: '/a', to: '/b/', code: '301' }] },
    }))
      data.tables.options.push({ name: key, value: JSON.stringify(value) });
    await restoreBackup(gzipSync(tarFile([{ name: 'database.json', data: Buffer.from(JSON.stringify(data)) }])));
    const post = (await findPost(id))!;
    expect(post.published_at).toBe(post.created_at);
    expect(post.uuid).toHaveLength(36);
    expect(option('seo')).toMatchObject({ separator: '|', enabled: true });
    expect(option('active_plugins')).toEqual([]);
    expect(await get('SELECT target FROM {redirects} WHERE source = ?', '/a')).toMatchObject({ target: '/b/' });
  });
  it('refuses damaged files and leaves the site alone', async () => {
    const before = await count('SELECT COUNT(*) FROM {posts}');
    await expect(restoreBackup(Buffer.from('nothing'))).rejects.toThrow();
    expect(await count('SELECT COUNT(*) FROM {posts}')).toBe(before);
  });
});

describe('personal data', () => {
  it('shows and removes what is known about a person', async () => {
    const post = await savePost({ type: 'post', status: 'publish', title: 'Talk', content: '', author_id: admin.id }, undefined, admin.id);
    await run(
      "INSERT INTO {comments} (post_id, author, email, url, content, status, created_at) VALUES (?, 'Ola', 'Ola@example.com', '', 'Hi', 'approved', '2026-01-01T00:00:00.000Z')",
      post.id,
    );
    expect((await exportPerson('ola@example.com')).comments).toHaveLength(1);
    expect(await erasePerson('ola@example.com')).toBe(1);
    expect((await exportPerson('ola@example.com')).comments).toHaveLength(0);
    expect(JSON.stringify(await exportPerson('admin@example.com'))).not.toMatch(/scrypt|password/);
  });
});
