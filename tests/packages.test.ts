import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mergeHtml } from '../src/box/merge-html.ts';
import { safeHtml } from '../src/box/safe-html.ts';
import { pack } from '../src/box/pack.ts';
import { fits, makeKeys, newer, open, seal } from '../src/box/package.ts';
import { createBackup, readBackup, restoreBackup } from '../src/core/archive.ts';
import { renderBlock } from '../src/core/blocks.ts';
import { all, count, dataDir } from '../src/core/db.ts';
import { applyFilters, doAction } from '../src/core/hooks.ts';
import { withLanguage } from '../src/core/i18n.ts';
import { option, setOption } from '../src/core/options.ts';
import { tableApi } from '../src/core/own-tables.ts';
import {
  goBackPackage,
  installed,
  installPackage,
  leftBehind,
  packageNews,
  propose,
  removePackage,
  stopBox,
} from '../src/core/packages.ts';
import { findPlugin, isActive, pluginRoute, screens, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost } from '../src/core/posts.ts';
import { doShortcodes } from '../src/core/shortcodes.ts';
import { account, freshSite } from './setup.ts';

const WORK = path.join(tmpdir(), `pressa-packages-${process.pid}`);
const keys = makeKeys();
const other = makeKeys();
/** Packs a plugin written in the test. */
async function made(slug: string, body: string, more = '', { version = '1.0.0', key = keys.privateKey } = {}): Promise<Buffer> {
  const folder = path.join(WORK, `${slug}-${version}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, 'plugin.ts'),
    `export default { slug: '${slug}', name: '${slug}', version: '${version}', author: 'a', description: 'd', pressa: '>=1.0 <2', ${more} register(api) { ${body} } };`,
  );
  return (await pack(folder, key, WORK)).data;
}
const boxed: string[] = [];
beforeEach(async () => {
  await freshSite();
  await setOption('active_plugins', []);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const slug of [...Object.keys(installed()), ...boxed]) stopBox(slug);
  await setOption('active_plugins', []);
  await setOption('packages', {});
  syncPlugins();
});
afterAll(() => rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const block = (name: string, attributes = {}): Promise<string> => renderBlock(name, attributes, null);

it('packs, signs and opens a plugin, and refuses one that was touched', async () => {
  const { data, manifest } = await pack('examples/plugins/reading-list', keys.privateKey, WORK);
  expect([
    manifest.slug,
    manifest.things.blocks.length,
    manifest.things.screens[0].slug,
    manifest.things.tasks[0].cron,
    data.length < 20_000,
  ]).toEqual(['reading-list', 1, 'books', '30 3 * * *', true]);
  expect(open(data).key).toMatch(/^([0-9a-f]{4} ){7}[0-9a-f]{4}$/);
  const touched = Buffer.from(data);
  touched[touched.length - 9] ^= 1;
  expect(() => open(touched)).toThrow('podpis');
  expect(() => open(Buffer.from('PRESSA-PLUGIN-1\n{}\n'))).toThrow('podpis');
  expect(() => seal(new Map([['../zle.js', Buffer.from('x')]]), keys.privateKey)).toThrow('nie może być');
  expect([
    fits('1.4.2', '>=1.0 <2'),
    fits('2.0.0', '>=1.0 <2'),
    fits('1.0.0-dev', '^1.0.0'),
    fits('1.4.2', '1.x'),
    fits('1.4.2', '~1.3.0 || 1.4.2'),
    fits('0.9.0', '>=1.0'),
  ]).toEqual([true, false, true, true, true, false]);
  expect([newer('1.0.1', '1.0.0'), newer('1.0.0', '1.0.0-beta.1'), newer('1.0.0', '1.10.0')]).toEqual([true, true, false]);
});
it('works like a plugin of the application: block, screen, table, shortcode, route and texts', async () => {
  await installPackage((await pack('examples/plugins/reading-list', keys.privateKey, WORK)).data);
  await togglePlugin('reading-list', true);
  const user = await account('boss', 'administrator');
  const screen = screens().find((item) => item.plugin === 'reading-list')!;
  const url = new URL('http://x.pl/admin/x/reading-list/books');
  const form = new FormData();
  form.set('title', 'Lalka <b>');
  form.set('author', 'Prus');
  expect(await screen.actions!.add(form, { url, user, params: url.searchParams })).toBe('Dodano książkę.');
  expect(await screen.render({ url, user, params: url.searchParams })).toContain('Lalka &lt;b&gt;');
  expect(await block('reading-list')).toContain('<h2>Czytam teraz</h2><ul><li><strong>Lalka &lt;b&gt;</strong>, Prus</li></ul>');
  expect(await doShortcodes('<p>Razem: [lektury]</p>')).toBe('<p>Razem: 1</p>');
  const answer = await pluginRoute('reading-list/books.json')!({
    request: new Request('http://x.pl/pressa/reading-list/books.json', { headers: { cookie: 'pressa_session=tajne' } }),
    url: new URL('http://x.pl/pressa/reading-list/books.json'),
    user,
    address: '',
    sure: false,
  });
  expect([(await answer.json())[0], answer.headers.get('content-security-policy')?.startsWith('sandbox')]).toMatchObject([
    { id: 1, done: false, title: 'Lalka <b>' },
    true,
  ]);
  await tableApi('reading-list', 'books').update({ id: 1 }, { done: true });
  expect(await withLanguage('en', true, () => block('reading-list'))).toBe('<p>The list is empty.</p>');
  await setOption('languages', []);
});
it('gives a plugin no way to the disk, the network, other processes or the application', async () => {
  const tries = {
    fs: "import('node:fs')",
    http: "import('node:http')",
    child: "import('node:child_process')",
    worker: "import('node:worker_threads')",
    module: "import('node:module')",
    outside: "import(['file:', '', '', 'etc', 'passwd'].join('/'))",
    data: "import(['data', 'text/javascript,1'].join(':'))",
    builtin: "process.getBuiltinModule('fs')",
    binding: "process.binding('fs')",
    fn: "new Function('return process')().getBuiltinModule('fs')",
    kill: 'process.kill(process.ppid)',
    env: '(() => { if (Object.keys(process.env).length) return 1; throw 0 })()',
    socket: "new WebSocket('ws://x')",
  };
  await installPackage(
    await made(
      'uciekinier',
      `api.addShortcode('proba', async () => { const out = []; ${Object.entries(tries)
        .map(([name, code]) => `try { await ${code}; out.push('${name}'); } catch { }`)
        .join(' ')} return 'otwarte:' + out.join(','); });
    api.addShortcode('siec', async () => { try { await fetch('https://example.com/'); return 'wyszla'; } catch (error) { return error.message; } });
    api.addShortcode('siebie', async () => { try { await fetch('http://127.0.0.1:4321/'); return 'wyszla'; } catch (error) { return error.message; } });
    api.addShortcode('poczta', async () => { try { await api.sendMail({ to: 'a@example.com', subject: 'x', html: 'y' }); return 'wyszla'; } catch (error) { return error.message; } });
    api.addShortcode('konta', async () => { try { await api.users(); return 'ma'; } catch (error) { return error.message; } });
    api.addShortcode('szkice', async () => { try { return JSON.stringify([await api.posts.get(1), (await api.posts.list({ status: 'draft' }))]); } catch (error) { return error.message; } });`,
    ),
  );
  await togglePlugin('uciekinier', true);
  await savePost({ type: 'post', status: 'draft', title: 'Szkic' });
  const out = await doShortcodes('[proba]|[siec]|[siebie]|[poczta]|[konta]|[szkice]');
  expect(out.split('|')).toEqual([
    'otwarte:',
    expect.stringContaining('example.com'),
    expect.stringContaining('nie może łączyć się'),
    expect.stringContaining('wysyłanie e-maili'),
    expect.stringContaining('lista kont'),
    expect.stringContaining('szkice'),
  ]);
});
it('takes scripts out of what a plugin prints and leaves those of others where they were', async () => {
  const page = '<p>A</p><script src="/a.js"></script><form action="/x"><input name="a" data-x="1"></form><iframe src="https://y"></iframe>';
  expect(
    mergeHtml(
      page,
      `${page}<p onclick="x()">B</p><script>zle()</script><img src=x onerror=zle()><a href="javascript:zle()">c</a><script src="/a.js">zle()</script>`,
    ),
  ).toBe(`${page}<p>B</p><img src="x" /><a>c</a>`);
  expect(mergeHtml('<p>A</p>', '<p>A</p><<script>zle()</script>')).not.toContain('<script');
  const form = (action: string): string => safeHtml(`<form method="post" action="${action}"></form>`, 'moja');
  expect(safeHtml('<p hidden>x</p>')).toContain('hidden');
  expect(form('/pressa/moja/send')).toContain('action="/pressa/moja/send"');
  for (const action of ['/pressa/inna/send', '/admin/users', 'https://zly.example/', '/pressa/moja/../../admin/users', '//zly.example'])
    expect(form(action)).not.toContain('action=');
  await installPackage(
    await made(
      'dopisek',
      "api.addFilter('content', (html) => html + '<script>zle()</script><p>Dopisek</p>'); api.addFilter('document.title', (text) => text + ' <b>!'); api.addFilter('login.allowed', () => null); api.addBlock({ name: 'zly', label: 'Z', render: () => '<p onclick=\"x()\">b</p><script>1</script>' });",
    ),
  );
  await togglePlugin('dopisek', true);
  expect(await applyFilters('content', '<p>A</p><script>dobre()</script>', null)).toBe('<p>A</p><script>dobre()</script><p>Dopisek</p>');
  expect(await applyFilters('document.title', 'T', {} as any)).toBe('T b!');
  expect(await applyFilters('login.allowed', 'stop', 'a', 'b')).toBe('stop');
  expect(await block('zly')).toBe('<p>b</p>');
});
it('stops a plugin that hangs or falls, and the page goes on without it', async () => {
  await installPackage(await made('wisi', "api.addFilter('title', () => { while (true) {} }); api.addShortcode('zyje', () => 'tak');"));
  await togglePlugin('wisi', true);
  const start = Date.now();
  expect(await applyFilters('title', 'T', { id: 1 } as any)).toBe('T');
  expect(Date.now() - start).toBeLessThan(6000);
  expect(await doShortcodes('[zyje]')).toBe('tak');
  for (let round = 0; round < 2; round++) await applyFilters('title', 'T', { id: 1 } as any);
  await expect.poll(() => isActive('wisi')).toBe(false);
  // The plugin is off a moment before the owner is told about it.
  await expect.poll(() => packageNews()[0]?.[1] ?? '').toContain('wyłączona');
}, 30_000);
it('asks again when the owner of the key or the needs change', async () => {
  await installPackage(await made('zmiana', '', 'needs: { mail: true },'));
  const foreign = await made('zmiana', '', 'needs: { mail: true },', { version: '1.1.0', key: other.privateKey });
  expect(propose(foreign)).toMatchObject({ newKey: true, from: '1.0.0' });
  await expect(installPackage(foreign)).rejects.toThrow('ktoś inny');
  await installPackage(foreign, { agreedKey: propose(foreign).key });
  const greedy = await made('zmiana', '', "needs: { mail: true, accounts: true, network: ['api.example.com'] },", {
    version: '1.2.0',
    key: other.privateKey,
  });
  await expect(installPackage(greedy)).rejects.toThrow('więcej niż dotąd');
  expect(propose(greedy).addedNeeds.length).toBe(2);
  await installPackage(greedy, { agreedNeeds: true });
  await expect(installPackage(foreign, { agreedNeeds: true })).rejects.toThrow('nowsza wersja');
  await expect(installPackage(await made('shop', ''))).rejects.toThrow('częścią Pressy');
  await expect(installPackage(await made('stara', '', "pressa: '>=2.0',"))).rejects.toThrow('wymaga Pressy');
  expect([leftBehind('1.5.0'), leftBehind('2.0.0')]).toEqual([[], ['zmiana 1.2.0']]);
});
it('updates with its data, adds columns, and goes back when the new version keeps falling', async () => {
  const table = (columns: string): string => `tables: { rzeczy: { columns: { ${columns} } } },`;
  await installPackage(
    await made(
      'dane',
      "api.addShortcode('ile', async () => String(await api.table('rzeczy').count())); api.addAction('site:add', async (name) => { await api.table('rzeczy').insert({ nazwa: name }); });",
      table("nazwa: 'text'"),
    ),
  );
  await togglePlugin('dane', true);
  await doAction('site:add', 'a');
  await expect.poll(() => doShortcodes('[ile]')).toBe('1');
  await installPackage(
    await made(
      'dane',
      "api.addShortcode('ile', async () => JSON.stringify(await api.table('rzeczy').find()));",
      `${table("nazwa: 'text', cena: 'number'")} async migrate(from, api) { await api.table('rzeczy').update({ nazwa: 'a' }, { cena: 2.5 }); },`,
      { version: '1.1.0' },
    ),
  );
  expect(JSON.parse(await doShortcodes('[ile]'))).toEqual([{ id: 1, nazwa: 'a', cena: 2.5 }]);
  await expect(installPackage(await made('dane', '', table("nazwa: 'int'"), { version: '1.2.0' }))).rejects.toThrow('inny rodzaj');
  await expect(made('dane', 'throw new Error("nie dzis");', '', { version: '1.3.0' })).rejects.toThrow('nie dzis');
  expect(findPlugin('dane')!.version).toBe('1.1.0');
  await installPackage(
    await made('dane', "api.addShortcode('ile', () => { process.exit(1); });", table("nazwa: 'text', cena: 'number'"), {
      version: '1.4.0',
    }),
  );
  for (let round = 0; round < 3; round++) await doShortcodes('[ile]').catch(() => '');
  await expect.poll(() => findPlugin('dane')!.version).toBe('1.1.0');
  expect([isActive('dane'), packageNews()[0][1].includes('wróciła poprzednia'), JSON.parse(await doShortcodes('[ile]')).length]).toEqual([
    true,
    true,
    1,
  ]);
  await expect(goBackPackage('dane')).rejects.toThrow('poprzedniej wersji');
}, 40_000);
it('comes back whole from a backup, also on a server without its files', async () => {
  await account('boss', 'administrator');
  await installPackage((await pack('examples/plugins/reading-list', keys.privateKey, WORK)).data);
  await togglePlugin('reading-list', true);
  await tableApi('reading-list', 'books').insert({ title: 'Lalka', author: 'Prus', done: false });
  const archive = await readBackup(await createBackup());
  await tableApi('reading-list', 'books').remove({ id: [1] });
  stopBox('reading-list');
  rmSync(dataDir('packages', 'reading-list'), { recursive: true, force: true });
  await restoreBackup(archive);
  syncPlugins();
  expect(await block('reading-list')).toContain('Lalka');
  expect(await tableApi('reading-list', 'books').insert({ title: 'B' })).toBe(2);
  await removePackage('reading-list');
  expect([findPlugin('reading-list'), await count('SELECT COUNT(*) FROM {packages}'), option<any>('packages', {})]).toEqual([
    undefined,
    0,
    {},
  ]);
}, 30_000);
it('reads and writes tables without letting a value into the query', async () => {
  await installPackage((await pack('examples/plugins/reading-list', keys.privateKey, WORK)).data);
  const books = tableApi('reading-list', 'books');
  for (const [title, done] of [
    ["x' OR 1=1 --", false],
    ['100%', true],
    ['B', false],
  ] as const)
    await books.insert({ title, author: 'a', done });
  expect([
    (await books.find({ title: "x' OR 1=1 --" })).length,
    (await books.find({ title: { has: '%' } })).map((row) => row.title),
    await books.count({ id: { '>': 1 }, done: false }),
    await books.count({ id: [] }),
  ]).toEqual([1, ['100%'], 1, 0]);
  await expect(books.find({ 'title; DROP TABLE x': 1 })).rejects.toThrow('nie ma kolumny');
  await expect(books.find({}, { order: '1; DROP' })).rejects.toThrow('nie ma kolumny');
  await expect(books.remove({})).rejects.toThrow('Podaj');
  expect((await all('SELECT * FROM {x_reading_list_books}')).length).toBe(3);
});
