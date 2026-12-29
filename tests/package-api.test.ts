import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pack } from '../src/box/pack.ts';
import { makeKeys } from '../src/box/package.ts';
import { startPlugin } from '../src/box/testing.ts';
import { addComment } from '../src/core/comments.ts';
import { all, count } from '../src/core/db.ts';
import { tell } from '../src/core/happenings.ts';
import { applyFilters } from '../src/core/hooks.ts';
import { liveParts } from '../src/core/live-parts.ts';
import { toolsFor } from '../src/core/mcp.ts';
import { noticesFor } from '../src/core/notices.ts';
import { setOption } from '../src/core/options.ts';
import { listOutbox, runOutbox } from '../src/core/outbox.ts';
import { installed, installPackage, propose, stopBox } from '../src/core/packages.ts';
import { dashboardTiles, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { findPost, savePost, saveTerm } from '../src/core/posts.ts';
import { doShortcodes } from '../src/core/shortcodes.ts';
import { widgetType } from '../src/core/widgets.ts';
import { account, freshSite } from './setup.ts';

const WORK = path.join(tmpdir(), `pressa-package-api-${process.pid}`);
const keys = makeKeys();
function source(slug: string, body: string, needs = '{}'): string {
  const folder = path.join(WORK, `${slug}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, 'plugin.ts'),
    `export default { slug: '${slug}', name: '${slug}', version: '1.0.0', author: 'a', description: 'd', pressa: '>=1.0 <2', needs: ${needs}, register(api) { ${body} } };`,
  );
  return folder;
}
async function install(slug: string, body: string, needs?: string): Promise<void> {
  await installPackage((await pack(source(slug, body, needs), keys.privateKey, WORK)).data, { agreedNeeds: true });
  await togglePlugin(slug, true);
}
beforeEach(async () => {
  await freshSite();
  await setOption('active_plugins', []);
});
afterEach(async () => {
  for (const slug of Object.keys(installed())) stopBox(slug);
  await setOption('active_plugins', []);
  await setOption('packages', {});
  syncPlugins();
});
afterAll(() => rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
/** A shortcode whose text is the outcome of some code, or the message of its error. */
const attempt = (name: string, code: string): string =>
  `api.addShortcode('${name}', async () => { try { return JSON.stringify(await (async () => { ${code} })() ?? null).replace(/[<>\\[\\]]/g, ''); } catch (error) { return error.message; } });`;

it('adds widgets, tiles, live parts, tools and notices', async () => {
  await install(
    'okna',
    `api.addWidget({ type: 'okna', label: 'Okna', fields: [], render: (settings, path) => '<p onclick="x()">' + settings.title + path + '</p>' });
     api.addTile({ name: 'dzis', label: 'Dziś', capability: 'edit_posts', render: ({ user }) => '<b>' + user.name + '</b><script>1</script>' });
     api.addLivePart('kto', ({ user, path }, argument) => (user ? user.name : 'gość') + path + argument);
     api.addShortcode('kto', () => api.livePart('kto', 'chwila', '7') + '<span data-use="live" data-part="shop/cart">x</span>');
     api.addTool({ name: 'licz', title: 'Licz', description: 'Adds', input: { properties: { a: { type: 'integer' } } }, run: ({ a }, { user }) => ({ sum: a + 1, who: user.name }) });
     api.addShortcode('uwaga', async () => { await api.notice({ type: 'warning', text: 'Uwaga na klucz.', link: { screen: 'settings', label: 'Ustaw' } }); return 'ok'; });`,
    '{ tools: true }',
  );
  const user = await account('boss', 'administrator');
  expect(await widgetType('okna')!.render({ title: 'T' }, '/a/')).toBe('<p>T/a/</p>');
  const [tile] = dashboardTiles();
  expect([tile.plugin, tile.capability, await tile.render({ user })]).toEqual(['okna', 'edit_posts', `<b>${user.name}</b>`]);
  expect(await doShortcodes('[kto]')).toBe('<span data-use="live" data-part="okna/kto" data-argument="7">chwila</span><span>x</span>');
  const request = new Request('http://x.pl/pressa/live');
  expect(await liveParts([{ name: 'okna/kto', argument: '7' }], { request, user: null, path: '/b/' })).toEqual(['gość/b/7']);
  const access = { user, writes: false, via: 'test', address: '' };
  const tool = toolsFor(access).find((item) => item.name === 'okna_licz')!;
  expect(await tool.run({ a: 2 }, access)).toEqual({ sum: 3, who: user.name });
  const reader = await account('czytelnik', 'subscriber');
  expect(toolsFor({ ...access, user: reader }).some((item) => item.name === 'okna_licz')).toBe(false);
  expect(await doShortcodes('[uwaga]')).toBe('ok');
  expect(JSON.stringify(noticesFor(user))).toContain('Uwaga');
});
it('reads categories, files and comments, and changes them only with consent', async () => {
  const category = await saveTerm({ taxonomy: 'category', name: 'Nowości' });
  const post = await savePost({
    type: 'post',
    status: 'publish',
    title: 'Wpis',
    comments_open: true,
    terms: { category: [category] },
  } as any);
  await setOption('comments_moderation', true);
  await addComment(post, { author: 'Ola', email: 'ola@example.com', url: '', content: 'Czekam', parent_id: null }, null);
  const code = [
    attempt('kategorie', `return (await api.terms.list('category')).map((item) => item.name)`),
    attempt('wpisu', `return (await api.terms.of(${post.id})).map((item) => item.name)`),
    attempt('nowa', `return (await api.terms.save({ taxonomy: 'category', name: 'Z wtyczki' })).slug`),
    attempt('plik', `return (await api.media.add('notatka.txt', 'treść', { title: 'Notatka' })).title`),
    attempt('zly', `return (await api.media.add('zly.html', '<p>x</p>')).title`),
    attempt('widoczne', `return (await api.comments.list()).total`),
    attempt(
      'czeka',
      `const { items } = await api.comments.list({ status: 'pending' }); await api.comments.setStatus(items[0].id, 'approved'); return [items[0].author, items[0].email ?? 'bez adresu']`,
    ),
  ].join('\n');
  const all_ = '[kategorie]|[wpisu]|[nowa]|[plik]|[zly]|[widoczne]|[czeka]';
  await install('bez', code);
  const refused = (await doShortcodes(all_)).split('|');
  expect([refused[0], refused[1], refused[5]]).toEqual(['"Nowości"', '"Nowości"', '0']);
  for (const at of [2, 3, 6]) expect(refused[at]).toContain('nie zadeklarowała');
  await togglePlugin('bez', false);
  await install('zgoda', code, '{ content: true, media: true, comments: true }');
  const allowed = (await doShortcodes(all_)).split('|');
  expect([allowed[2], allowed[3], allowed[6]]).toEqual(['"z-wtyczki"', '"Notatka"', '"Ola","bez adresu"']);
  expect(allowed[4]).toContain('niedozwolone');
  expect(await count("SELECT COUNT(*) FROM {comments} WHERE status = 'approved'")).toBe(1);
});
it('hears only of events it has named, and sends messages that survive an error', async () => {
  await install(
    'most',
    `api.addChannel('crm', async (data) => { if (data.id === 2) return { refused: 'zły klucz' }; await api.records.add('wyslane', data); });
     api.onEvent(async (event, data) => { await api.send('crm', event, { event, id: data.id }); });`,
    "{ events: ['order.created'] }",
  );
  await tell('order.created', { id: 1 });
  await tell('form.sent', { id: 9 });
  const waiting = (): Promise<void> => vi.waitFor(async () => expect((await listOutbox()).length).toBe(1), 5000);
  await waiting();
  await runOutbox();
  const [record] = await all("SELECT data FROM {plugin_records} WHERE plugin = 'most'");
  expect(JSON.parse(record.data)).toEqual({ event: 'order.created', id: 1 });
  await tell('order.created', { id: 2 });
  await waiting();
  await runOutbox();
  expect((await listOutbox())[0]).toMatchObject({ status: 'failed', note: 'zły klucz' });
  const { needs } = propose((await pack(source('most', '', "{ events: ['order.created'], tools: true }"), keys.privateKey, WORK)).data);
  expect(needs.join(' | ')).toContain('zdarzeniach: Nowe zamówienie');
});
it('takes part in menus, saving and structured data within limits', async () => {
  const body = `api.addFilter('menu.items', (items) => [...items, { label: 'X', url: 'javascript:alert(1)', children: [], image: '<img src="/a.png" onerror="x()" alt="">' }]);
    api.addFilter('cache.page', () => true);
    api.addFilter('seo.graph', (graph) => [...graph, { '@type': 'Thing' }]);
    api.addFilter('post.data', (data) => ({ ...data, title: data.title + '!', content: data.content + '<script>1</script><p>koniec</p>', status: 'publish' }));`;
  await install('filtry', body, '{ content: true }');
  const [node] = await applyFilters('menu.items', [], 'primary');
  expect([node.url, node.image]).toEqual(['#', '<img src="/a.png" alt="" />']);
  expect(await applyFilters('cache.page', false, new URL('http://x.pl/'))).toBe(false);
  expect(await applyFilters('seo.graph', [], undefined, '')).toEqual([{ '@type': 'Thing' }]);
  const saved = (await findPost((await savePost({ type: 'post', status: 'draft', title: 'A', content: '<p>b</p>' })).id))!;
  expect([saved.title, saved.status, saved.content]).toEqual(['A!', 'draft', '<p>b</p><p>koniec</p>']);
});
it('lets an author test all of it without a site', async () => {
  const folder = source(
    'proba',
    `api.addWidget({ type: 'w', label: 'W', fields: [{ name: 'a', label: 'A', type: 'text', default: 'x' }], render: ({ a }) => a });
     api.addLivePart('l', ({ user }, argument) => (user?.name ?? '-') + argument);
     api.addTool({ name: 't', title: 'T', description: 'd', run: ({ n }) => n * 2 });
     api.addChannel('c', () => ({ refused: 'nie' }));
     api.onEvent(async (event, data) => { await api.send('c', event, data); await api.comments.setStatus(1, 'spam'); });`,
    "{ events: ['form.sent'], tools: true, comments: true }",
  );
  const comment = { id: 1, post_id: 1, parent_id: null, author: 'a', content: 'b', status: 'pending' as const, created_at: '' };
  const plugin = await startPlugin(folder, { comments: [comment] });
  try {
    expect([await plugin.widget('w'), await plugin.live('l', '1', { signedIn: true }), await plugin.tool('t', { n: 4 })]).toEqual([
      'x',
      'Ola1',
      8,
    ]);
    await plugin.event('form.sent', { id: 3 });
    expect([plugin.site.sent, plugin.site.comments[0].status]).toEqual([[{ channel: 'c', label: 'form.sent', data: { id: 3 } }], 'spam']);
    expect(await plugin.channel('c', {})).toEqual({ refused: 'nie' });
    await expect(plugin.event('order.created')).rejects.toThrow('order.created');
  } finally {
    await plugin.stop();
  }
});
