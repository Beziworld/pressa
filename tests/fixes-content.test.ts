import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { feedXml, showsOf } from '../plugins/podcast/feed.ts';
import { Box } from '../src/box/box.ts';
import { pack } from '../src/box/pack.ts';
import { makeKeys } from '../src/box/package.ts';
import { renderBlock } from '../src/core/blocks.ts';
import { run } from '../src/core/db.ts';
import { addAction, applyFilters, doAction, removeOwner } from '../src/core/hooks.ts';
import { copyPoint, pointsOf } from '../src/core/history.ts';
import { pairOf, saveVersion } from '../src/core/language-versions.ts';
import { storeFile } from '../src/core/media.ts';
import { setOption } from '../src/core/options.ts';
import { installed, installPackage, stopBox } from '../src/core/packages.ts';
import { applyPlans, findPlan, planChanges } from '../src/core/planned.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { findPost, restorePost, savePost, trashPost, type Post } from '../src/core/posts.ts';
import { addTask, removeTasks, tasks } from '../src/core/schedule.ts';
import { updateIndex } from '../src/core/search.ts';
import { doShortcodes } from '../src/core/shortcodes.ts';
import { goBack } from '../src/core/undo.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { exportXliff, importXliff } from '../src/core/xliff.ts';
import { account, freshSite } from './setup.ts';

const KITS = ['podcast', 'newsroom', 'directory', 'jobs', 'people', 'school', 'club'];
mkdirSync(path.join(tmpdir(), `pressa-content-${process.pid}`), { recursive: true });
const WORK = realpathSync(path.join(tmpdir(), `pressa-content-${process.pid}`));
let boss: User;
beforeEach(async () => {
  await freshSite();
  for (const name of KITS) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('site_url', 'https://example.com');
  boss = await account('boss', 'administrator');
});
afterEach(async () => {
  removeOwner('test');
  for (const slug of Object.keys(installed())) stopBox(slug);
  await setOption('active_plugins', []);
  await setOption('packages', {});
  syncPlugins();
});
afterAll(() => rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const visit = <T>(address: string, user: User | null, work: () => T): T => {
  const url = new URL(address, 'https://example.com');
  return duringVisit({ request: new Request(url), url, user, address: '1.2.3.4' }, work);
};
const block = (name: string, attributes: Record<string, unknown> = {}, address = '/', user: User | null = null): Promise<string> =>
  visit(address, user, () => renderBlock(name, attributes, null));
const MEMBERS = '<p>Dla wszystkich</p><p data-when="members">Tajemnica</p>';

describe('a step back after the trash', () => {
  it('brings an entry back in the state it had', async () => {
    const heard: string[] = [];
    addAction('post.saved', (post) => void heard.push(`saved ${post.status}`), 10, 'test');
    addAction('post.published', (post) => void heard.push(`published ${post.status}`), 10, 'test');
    for (const status of ['publish', 'private', 'pending', 'draft'] as const) {
      const post = await savePost({ status, title: `Wpis ${status}` }, undefined, boss.id);
      await trashPost(post.id);
      heard.length = 0;
      expect(await goBack({ what: 'trash', id: post.id }, boss.id)).toBe(true);
      expect(await findPost(post.id)).toMatchObject({ status, slug: post.slug, published_at: post.published_at });
      if (status === 'publish') expect(heard).toEqual(['saved publish', 'published publish']);
    }
    const later = new Date(Date.now() + 864e5).toISOString();
    const planned = await savePost({ status: 'future', title: 'Jutro', published_at: later }, undefined, boss.id);
    await trashPost(planned.id);
    await goBack({ what: 'trash', id: planned.id }, boss.id);
    expect(await findPost(planned.id)).toMatchObject({ status: 'future', published_at: later });
  });
  it('leaves the ordinary way out of the trash as it was', async () => {
    const post = await savePost({ status: 'publish', title: 'Wpis' }, undefined, boss.id);
    await trashPost(post.id);
    await restorePost(post.id);
    expect((await findPost(post.id))!.status).toBe('draft');
  });
});

it('keeps the password and the closing of an entry in a copy of its earlier version', async () => {
  let post = await savePost(
    { status: 'publish', title: 'Umowa', content: '<p>Jeden</p>', closed: 'role:editor', password: 'sekret' },
    undefined,
    boss.id,
  );
  post = await savePost({ content: '<p>Dwa</p>' }, post.id, boss.id);
  const old = (await pointsOf(post)).find((item) => item.id > 0)!;
  const copy = await copyPoint(post, old.id, boss);
  expect([copy.status, copy.content, copy.closed, copy.password]).toEqual(['draft', '<p>Jeden</p>', 'role:editor', post.password]);
});

describe('public feeds', () => {
  it('of podcasts are the same whoever asks first', async () => {
    await setOption('plugin_podcast', { shows: [{ name: 'Rozmowy', slug: 'rozmowy', about: 'x', author: 'x', email: 'x@example.com' }] });
    await togglePlugin('podcast', true);
    const frame = Buffer.alloc(417);
    frame.set([0xff, 0xfb, 0x90, 0x00]);
    const sound = await storeFile('nagranie.mp3', Buffer.concat(Array.from({ length: 100 }, () => frame)), boss.id);
    await savePost(
      { type: 'odcinek', status: 'publish', title: 'Odcinek', content: MEMBERS, meta: { pc_file: sound.id } },
      undefined,
      boss.id,
    );
    const first = await visit('/', boss, () => feedXml(showsOf()[0]));
    expect([first.includes('Dla wszystkich'), first.includes('Tajemnica')]).toEqual([true, false]);
    expect(await visit('/', null, () => feedXml(showsOf()[0]))).not.toContain('Tajemnica');
  });
  it('of the newsroom are the same whoever asks first', async () => {
    await togglePlugin('newsroom', true);
    await savePost({ status: 'publish', title: 'Wpis', content: MEMBERS }, undefined, boss.id);
    const url = new URL('https://example.com/pressa/newsroom/feed');
    const context = { request: new Request(url), url, user: boss, address: '', sure: false };
    const text = await (await visit(url.href, boss, () => pluginRoute('newsroom/feed')!(context))).text();
    expect([text.includes('Dla wszystkich'), text.includes('Tajemnica')]).toEqual([true, false]);
  });
});

it('finds companies, offers and people only by what a guest may read', async () => {
  for (const [plugin, type, list, fields] of [
    ['directory', 'company', 'directory-list', {}],
    ['jobs', 'job', 'jobs-list', { find: true }],
    ['people', 'person', 'people-list', { find: true }],
  ] as const) {
    await togglePlugin(plugin, true);
    await savePost({
      type,
      status: 'publish',
      title: `Wizytówka ${type}`,
      content: '<p>Robimy krzesła</p><p data-when="members">Rabat bananowy</p>',
    });
    await savePost({ type, status: 'publish', title: `Zwykła ${type}`, content: '<p>Robimy stoły</p>' });
    const found = async (word: string): Promise<boolean[]> => {
      const html = await block(list, fields, `/lista/?szukaj=${encodeURIComponent(word)}`);
      return [html.includes('Wizytówka'), html.includes('Zwykła')];
    };
    // An entry the index has not reached yet is found by its open text and never by the hidden one.
    expect(await found('stoły'), plugin).toEqual([false, true]);
    expect(await found('bananowy'), plugin).toEqual([false, false]);
    await updateIndex();
    expect(await found('bananowy'), plugin).toEqual([false, false]);
    expect(await found('krzesła'), plugin).toEqual([true, false]);
    expect(await found('stoły'), plugin).toEqual([false, true]);
    expect(await found('wizytówka krzes'), plugin).toEqual([true, false]);
  }
});

it('shows a plan of a class and a table of a league from a closed entry only to those who may read it', async () => {
  await togglePlugin('school', true);
  await togglePlugin('club', true);
  const editor = await account('ola', 'editor');
  const reader = await account('jan', 'subscriber');
  for (const [type, name, attribute, meta, sign] of [
    ['class_plan', 'school-plan', 'class', {}, 'Klasa tajna'],
    ['league', 'club-table', 'league', { cl_games: [{ home: 'Lech', away: 'Wisła', hs: 1, as: 1 }] }, 'Lech'],
  ] as const) {
    const post = await savePost({ type, status: 'publish', title: 'Klasa tajna', meta });
    const seen = async (user: User | null): Promise<boolean> => (await block(name, { [attribute]: post.id }, '/', user)).includes(sign);
    expect([await seen(null), await seen(reader)], name).toEqual([true, true]);
    await savePost({ closed: 'role:editor' }, post.id);
    expect([await seen(null), await seen(reader), await seen(editor)], name).toEqual([false, false, true]);
    await savePost({ closed: '', password: 'sekret' }, post.id);
    expect(await seen(null), name).toBe(false);
  }
});

it('leaves a translation alone when the person may not change it', async () => {
  await setOption('languages', ['de', 'en']);
  const source = await savePost({ status: 'publish', title: 'Firma', content: '<p>Meble</p>' }, undefined, boss.id);
  const { post } = await saveVersion(
    source,
    'de',
    new Map([
      ['Firma', 'Firma DE'],
      ['Meble', 'Möbel'],
    ]),
    boss,
  );
  const { xml } = await exportXliff([source.id], 'de');
  const file = xml.replace('Möbel', 'Podmiana');
  expect(file).toContain('Podmiana');
  const mine = (item: Post): boolean => item.id !== post.id;
  expect(await importXliff(file, boss, mine)).toEqual({ saved: [], skipped: 1 });
  expect((await pairOf(source, 'de')).target!.content).toContain('Möbel');
  // A language without a version yet is still open to whoever may change the original.
  expect((await importXliff(file.replaceAll('"de"', '"en"'), boss, mine)).saved).toHaveLength(1);
  expect((await importXliff(file, boss, () => true)).saved).toHaveLength(1);
});

it('holds the planned changes of a person whose account is off', async () => {
  const editor = await account('ola', 'editor');
  const page = await savePost({ type: 'page', status: 'publish', title: 'Cennik' }, undefined, editor.id);
  await planChanges(editor, page, { input: { title: 'Nowy cennik' }, tags: {} }, new Date(Date.now() + 36e5).toISOString());
  await run('UPDATE {users} SET disabled = 1 WHERE id = ?', editor.id);
  await run('UPDATE {planned_changes} SET due_at = ?', '2020-01-01T00:00:00.000Z');
  expect(await applyPlans()).toBe(0);
  expect((await findPost(page.id))!.title).toBe('Cennik');
  expect(await findPlan(page.id)).toMatchObject({
    error: expect.stringContaining('nie ma już'),
    data: { input: { title: 'Nowy cennik' } },
  });
});

describe('tasks of the site', () => {
  it('all have names of their own', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await import('../schedule.ts');
      expect(said).not.toHaveBeenCalled();
      const own = tasks().filter((task) => task.owner === 'site');
      expect(own.find((task) => task.name === 'moments')).toMatchObject({
        label: 'Bloki pokazywane w swoim czasie',
        expression: '* * * * *',
      });
      expect(own.map((task) => task.label)).toContain('Porządki w historii treści');
    } finally {
      said.mockRestore();
      removeTasks('site');
    }
  });
  it('do not push one another out when a name repeats, and may be read again', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const labels = (): string[] =>
      tasks()
        .filter((task) => /^twice/.test(task.name))
        .map((task) => task.label);
    try {
      addTask('twice', 'Pierwsze', () => undefined);
      addTask('twice', 'Drugie', () => undefined);
      expect(labels()).toEqual(['Drugie', 'Pierwsze']);
      expect(said).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      addTask('twice', 'Pierwsze po zmianie', () => undefined);
      addTask('twice', 'Drugie', () => undefined);
      expect(labels()).toEqual(['Drugie', 'Pierwsze po zmianie']);
      said.mockClear();
      for (let turn = 0; turn < 2; turn++) addTask('own', 'Wtyczka', () => undefined, 'test');
      expect(said).not.toHaveBeenCalled();
    } finally {
      said.mockRestore();
      removeTasks('site');
      removeTasks('test');
    }
  });
});

describe('packaged plugins', () => {
  const keys = makeKeys();
  const put = async (slug: string, needs: string, body: string): Promise<void> => {
    const folder = path.join(WORK, slug);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, 'plugin.ts'),
      `export default { slug: '${slug}', name: '${slug}', version: '1.0.0', author: 'a', description: 'd', pressa: '*', ${needs} register(api) { ${body} } };`,
    );
    await installPackage((await pack(folder, keys.privateKey, WORK)).data);
    await togglePlugin(slug, true);
  };
  const BODY = `
    let last = '';
    api.addShortcode('own', (a, c, post) => post.content);
    api.addShortcode('get', async (a) => (await api.posts.get(Number(a.id)))?.content ?? 'nothing');
    api.addShortcode('list', async () => { const { items, total } = await api.posts.list({}); return total + ' ' + items.map((one) => one.content).join(' '); });
    api.addShortcode('last', () => last);
    api.addAction('post.saved', (post) => { last = post.content; });
    api.addFilter('title', (text, post) => text + ' ' + post.content.replace(/<[^>]*>/g, ' '));`;
  it('get only what the visitor may read, unless the owner lets them read everything', async () => {
    await put('czytnik', '', BODY);
    const reader = await account('jan', 'subscriber');
    const open = await savePost({ status: 'publish', title: 'Otwarty', content: MEMBERS });
    const shut = await savePost({
      status: 'publish',
      title: 'Zamknięty',
      content: '<p>Wstęp</p><div data-block="closed-line"></div><p>Tylko dla redakcji</p>',
      closed: 'role:editor',
    });
    const says = (text: string, post: Post | null, user: User | null = null): Promise<string> =>
      visit('/', user, () => doShortcodes(text, post));
    expect(await says('[own]', open)).toContain('Dla wszystkich');
    expect(await says('[own]', open)).not.toContain('Tajemnica');
    expect(await says('[own]', open, reader)).toContain('Tajemnica');
    expect(await says('[own]', shut)).toContain('Wstęp');
    expect(await says('[own]', shut, reader)).not.toContain('redakcji');
    expect(await says('[own]', shut, boss)).toContain('redakcji');
    const title = await visit('/', null, () => applyFilters('title', 'T', shut));
    expect([title.includes('Wstęp'), title.includes('redakcji')]).toEqual([true, false]);
    // What a plugin asks for by itself does not depend on who looks at the page.
    expect(await says(`[get id="${open.id}"]`, null, boss)).not.toContain('Tajemnica');
    const list = await says('[list]', null, boss);
    expect([list.startsWith('1 '), list.includes('Dla wszystkich'), list.includes('Tajemnica')]).toEqual([true, true, false]);
    await doAction('post.saved', open, null);
    await expect.poll(() => says('[last]', null)).toContain('Dla wszystkich');
    expect(await says('[last]', null)).not.toContain('Tajemnica');
  }, 30_000);
  it('with the consent to content read it whole', async () => {
    await put('redaktor', 'needs: { content: true },', BODY);
    const open = await savePost({ status: 'publish', title: 'Otwarty', content: MEMBERS });
    expect(await doShortcodes(`[get id="${open.id}"]`, null)).toContain('Tajemnica');
    await doAction('post.saved', open, null);
    await expect.poll(() => doShortcodes('[last]', null)).toContain('Tajemnica');
  }, 30_000);
  it('are not stopped for the slowness of others, but a loop without an end is', async () => {
    const folder = path.join(WORK, 'slow');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, 'plugin.mjs'),
      `export default { slug: 'slow', name: 'slow', version: '1.0.0', author: 'a', description: 'd', pressa: '*', register(api) {
        api.addShortcode('slow', async () => String(await api.records.count('x')));
        api.addShortcode('quick', () => 'here');
        api.addShortcode('loop', () => { while (true) {} });
        api.addShortcode('never', () => new Promise(() => {})); } };`,
    );
    const box = new Box({
      folder,
      runners: path.join(WORK, 'runners'),
      answer: () => new Promise((resolve) => setTimeout(resolve, 2500, 7)),
    });
    const { things } = await box.start();
    const context = { settings: {}, texts: {}, site: { url: 'https://example.com', language: 'pl', name: 'Site' } };
    const call = (name: string, wait: number): Promise<string> =>
      box.call(things.shortcodes.find((item) => item.name === name)!.key, [{}, ''], context, wait);
    try {
      const patient = call('slow', 8000);
      for (let turn = 0; turn < 3; turn++) await expect(call('slow', 300)).rejects.toThrow('na czas');
      expect([box.falls.length, box.running]).toEqual([0, true]);
      expect(await call('quick', 3000)).toBe('here');
      expect(await patient).toBe('7');
      // A plugin that waits for nobody and still gives no answer has hung.
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await expect(call('never', 300)).rejects.toThrow('na czas');
      expect([box.falls.length, box.running]).toEqual([1, false]);
      // Waiting for an answer is no cover for a loop.
      await box.start();
      const waiting = call('slow', 8000).catch((error: Error) => error.message);
      await expect(call('loop', 300)).rejects.toThrow('na czas');
      expect([box.falls.length, box.running]).toEqual([2, false]);
      expect(await waiting).toContain('przerwała');
    } finally {
      await box.stop();
    }
  }, 40_000);
});
