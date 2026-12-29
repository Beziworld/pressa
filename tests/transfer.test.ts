import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createBackup, readBackup, removeBackup, restoreBackup } from '../src/core/archive.ts';
import { cloneSite } from '../src/core/clone.ts';
import { configText } from '../src/core/config-files.ts';
import { compareConfig, exportConfig, importConfig } from '../src/core/config.ts';
import { closeDb, count, dataDir, get, insert, run, update } from '../src/core/db.ts';
import { mediaUrl, storeFile } from '../src/core/media.ts';
import { findMenu, menus, saveMenu } from '../src/core/menus.ts';
import { encrypt, isTest, loadOptions, option, setOption } from '../src/core/options.ts';
import { findPost, meta, savePost, saveTerm, type Post } from '../src/core/posts.ts';
import { exportContent, importContent, planImport } from '../src/core/transfer.ts';
import type { User } from '../src/core/users.ts';
import { dataOf, localLinks } from '../src/core/util.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
const entry = (data: object): Promise<Post> =>
  savePost({ type: 'post', status: 'publish', content: '', author_id: admin.id, ...data }, undefined, admin.id);
beforeEach(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
});

describe('settings as files', () => {
  it('gives the same text for the same site and keeps secrets inside', async () => {
    await setOption('plugin_smtp', { host: 'mail.example.com', password: encrypt('hunter2-secret'), list: [{ key: encrypt('other') }] });
    const text = configText(await exportConfig());
    await loadOptions();
    expect(configText(await exportConfig())).toBe(text);
    expect(text).toContain('mail.example.com');
    expect(text).not.toMatch(/enc:|hunter2/);
  });
  it('shows changes, applies them and stays quiet afterwards', async () => {
    const page = await entry({ type: 'page', title: 'Start' });
    await saveMenu('Main', [{ kind: 'post', ref: page.id, label: '', depth: 0 }]);
    await setOption('menu_locations', { primary: (await menus())[0].id });
    await setOption('front_page', page.id);
    await setOption('plugin_smtp', { host: 'a', password: encrypt('kept') });
    const files = await exportConfig();
    const secret = option<any>('plugin_smtp', {}).password;

    await setOption('site_title', 'Changed');
    await setOption('front_page', null);
    await setOption('plugin_smtp', { host: 'b', password: secret });
    await run('DELETE FROM {menus}');
    await saveMenu('Extra', []);
    const changes = await compareConfig(files);
    expect(changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file: 'settings', path: 'site_title', kind: 'changed' }),
        expect.objectContaining({ file: 'plugins', path: 'settings.smtp.host', kind: 'changed' }),
        expect.objectContaining({ file: 'menus', kind: 'removed' }),
      ]),
    );

    expect(await importConfig(files)).toEqual([]);
    expect(await compareConfig(files)).toEqual([]);
    expect(option('front_page')).toBe(page.id);
    expect(option<any>('plugin_smtp', {})).toEqual({ host: 'a', password: secret });
    expect((await findMenu(option('menu_locations').primary))?.items[0].ref).toBe(page.id);
    expect((await menus()).map((menu) => menu.name)).toEqual(['Main']);
  });
  it('changes nothing when a file is wrong', async () => {
    const files = await exportConfig();
    await setOption('site_title', 'Before');
    for (const bad of [
      { settings: { site_url: 'https://evil.example' } },
      { settings: { posts_per_page: 'many' } },
      { roles: { administrator: { label: 'x', caps: [] } } },
      { unknown: {} },
      {},
    ])
      await expect(importConfig(bad), JSON.stringify(bad)).rejects.toThrow();
    const broken = {
      settings: { ...dataOf(files.settings), site_title: 'After' },
      menus: { menus: [{ uuid: 'a'.repeat(5), name: 'x', items: [null] }], places: {} },
    };
    await expect(importConfig(broken)).rejects.toThrow();
    expect(option('site_title')).toBe('Before');
    expect((await get("SELECT value FROM {options} WHERE name = 'site_title'"))!.value).toBe('"Before"');
  });
  it('leaves a role that accounts still use', async () => {
    const files = await exportConfig();
    await setOption('roles', { helper: { label: 'Helper', caps: ['upload'] }, idle: { label: 'Idle', caps: [] } });
    await account('ola', 'helper');
    expect(await importConfig(files)).toHaveLength(1);
    expect(Object.keys(option('roles'))).toEqual(['helper']);
  });
});

describe('content between sites', () => {
  const image = () =>
    sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
      .png()
      .toBuffer();
  it('brings entries with terms, files and links, and updates them by identity', async () => {
    const media = await storeFile('photo.png', await image(), admin.id, { alt: 'Alt' });
    const term = await saveTerm({ taxonomy: 'category', name: 'News' });
    const parent = await entry({ type: 'page', title: 'Parent' });
    const child = await entry({ type: 'page', title: 'Child', parent_id: parent.id });
    const post = await entry({
      title: 'Story',
      featured_id: media.id,
      terms: { category: [term] },
      content: `<p><img src="${mediaUrl(media)}" /></p><div class="block-dynamic" data-block="posts" data-attrs="{&quot;category&quot;:${term}}"></div>`,
      meta: { note: 'x' },
    });
    const archive = await exportContent([post.id, parent.id, child.id]);

    await freshSite();
    admin = await account('boss', 'administrator');
    await entry({ title: 'Shifts the numbers' });
    await saveTerm({ taxonomy: 'category', name: 'Shift' });
    expect((await planImport(archive)).map((item) => item.fate)).toEqual(['new', 'new', 'new']);
    expect(await importContent(archive, admin.id)).toMatchObject({ added: 3, changed: 0, files: 1, lost: 0 });

    const here = (await get<Post>('SELECT * FROM {posts} WHERE uuid = ?', post.uuid))!;
    const picture = (await get('SELECT * FROM {media} WHERE uuid = ?', media.uuid))!;
    const category = (await get("SELECT id FROM {terms} WHERE slug = 'news'"))!.id;
    expect(here).toMatchObject({ slug: 'story', status: 'publish', featured_id: picture.id, updated_at: post.updated_at });
    expect(here.content).toContain(`/uploads/${picture.file}`);
    expect(here.content).toContain(`&quot;category&quot;:${category}`);
    expect(await count('SELECT COUNT(*) FROM {term_links} WHERE post_id = ? AND term_id = ?', here.id, category)).toBe(1);
    expect((await get('SELECT parent_id FROM {posts} WHERE uuid = ?', child.uuid))!.parent_id).toBe(
      (await get('SELECT id FROM {posts} WHERE uuid = ?', parent.uuid))!.id,
    );
    expect((await meta(here.id)).note).toBe('x');
    expect(await count('SELECT COUNT(*) FROM {revisions}')).toBe(0);
    expect(await importContent(archive, admin.id)).toMatchObject({ added: 0, changed: 0, skipped: 3, files: 0 });
  });
  it('does not touch what was changed here, unless asked to', async () => {
    const post = await entry({ title: 'First' });
    const first = await exportContent([post.id]);
    await run('DELETE FROM {posts}');
    await importContent(first, admin.id);
    const id = (await get('SELECT id FROM {posts}'))!.id;
    const later = async (title: string, time: string) => {
      await savePost({ title }, id, admin.id);
      await update('posts', id, { updated_at: time });
    };

    await later('Edited there', '2090-01-01T00:00:00.000Z');
    const second = await exportContent([id]);
    await later('Edited here', '2089-01-01T00:00:00.000Z');
    expect((await planImport(second))[0].fate).toBe('both');
    await importContent(second, admin.id);
    expect((await findPost(id))!.title).toBe('Edited here');
    await importContent(second, admin.id, true);
    expect((await findPost(id))!.title).toBe('Edited there');
    expect(await count("SELECT COUNT(*) FROM {revisions} WHERE title = 'Edited here'")).toBe(1);
  });
  it('never carries comments, and refuses damaged packages', async () => {
    const post = await entry({ title: 'Talk' });
    await insert('comments', {
      post_id: post.id,
      author: 'Ola',
      email: 'ola@example.com',
      url: '',
      content: 'Hi',
      status: 'approved',
      created_at: 'x',
    });
    const { gunzipSync } = await import('node:zlib');
    expect(gunzipSync(await exportContent([post.id])).toString()).not.toContain('ola@example.com');
    await expect(planImport(Buffer.from('nothing'))).rejects.toThrow();
    await expect(planImport(await readBackup(await createBackup()))).rejects.toThrow();
  });
});

describe('domain and test copies', () => {
  it('stores links to the own site without the domain', async () => {
    await setOption('site_url', 'https://example.com/blog');
    const post = await entry({
      title: 'Links',
      content:
        '<p><a href="https://example.com/blog/about/">a</a><a href="http://example.com/blog">b</a><a href="https://example.com/blogger/">c</a><a href="https://other.example/">d</a></p><img src="https://example.com/blog/uploads/x.jpg" />',
    });
    expect([...post.content.matchAll(/(?:href|src)="([^"]*)"/g)].map((match) => match[1])).toEqual([
      '/about/',
      '/',
      'https://example.com/blogger/',
      'https://other.example/',
      '/uploads/x.jpg',
    ]);
    expect(localLinks('<img srcset="https://a.pl/1.jpg 1x, https://a.pl/2.jpg 2x">, https://a.pl/x', 'https://a.pl')).toBe(
      '<img srcset="/1.jpg 1x, /2.jpg 2x">, https://a.pl/x',
    );
  });
  it('stays a test after a copy of the live site is restored into it', async () => {
    const name = await createBackup();
    const archive = await readBackup(name);
    removeBackup(name);
    await setOption('environment', 'test');
    await setOption('site_url', 'https://test.example.com');
    await restoreBackup(archive);
    expect(isTest()).toBe(true);
    expect(option('site_url')).toBe('https://test.example.com');
  });
  const folder = mkdtempSync(path.join(tmpdir(), 'pressa-clone-'));
  const home = process.env.DATA_DIR;
  afterAll(async () => {
    await closeDb();
    process.env.DATA_DIR = home;
    rmSync(folder, { recursive: true, force: true });
  });
  it('copies the site into another folder and marks it', async () => {
    const post = await entry({ title: 'Original' });
    await insert('mail_log', {
      recipient: 'a@example.com',
      subject: 's',
      status: 'retry',
      error: '',
      body: '{}',
      created_at: 'x',
      updated_at: 'x',
    });
    await expect(cloneSite(dataDir(), { driver: 'sqlite', prefix: 'c_' }, 'http://127.0.0.1:4322')).rejects.toThrow();
    await cloneSite(path.join(folder, 'copy'), { driver: 'sqlite', prefix: 'c_' }, 'http://127.0.0.1:4322');
    expect(dataDir()).toBe(path.join(folder, 'copy'));
    expect(isTest()).toBe(true);
    expect((await findPost(post.id))!.uuid).toBe(post.uuid);
    expect(await count('SELECT COUNT(*) FROM {mail_log}')).toBe(0);
  });
});
