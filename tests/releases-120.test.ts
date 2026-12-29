import { beforeEach, expect, it, vi } from 'vitest';
import { all, count, run } from '../src/core/db.ts';
import { addAction, addFilter, removeOwner } from '../src/core/hooks.ts';
import { findMenu, menuTree, saveMenu } from '../src/core/menus.ts';
import { option, setOption } from '../src/core/options.ts';
import { parts } from '../src/core/parts.ts';
import { findPlan, HELD, movePlan, planChanges } from '../src/core/planned.ts';
import { findPost, meta, postTerms, queryPosts, savePost, saveTerm, trashPost, type Post } from '../src/core/posts.ts';
import {
  addRelease,
  applyReleases,
  duringRelease,
  findRelease,
  itemsOf,
  planRelease,
  publishRelease,
  putEntries,
  putMenu,
  releaseSeen,
  undoRelease,
} from '../src/core/releases.ts';
import { PART } from '../src/core/types.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
let page: Post;
let draft: Post;
let old: Post;
let part: Post;
let menu: number;
let offer: number;
let release: number;
const sent = vi.fn<(message: { to: string; subject: string; html: string }) => Promise<void>>(async () => undefined);
const link = (label: string) => ({ kind: 'url' as const, ref: null, url: '/x', label, blank: false, depth: 0 });
const now = async (post: Post): Promise<Post> => (await findPost(post.id))!;
beforeEach(async () => {
  removeOwner('test');
  await freshSite();
  sent.mockClear();
  addFilter('mail.transport', () => ({ name: 't', send: sent as never }), 10, 'test');
  boss = await account('boss', 'administrator');
  const make = (values: object) => savePost(values, undefined, boss.id);
  page = await make({ type: 'post', status: 'publish', title: 'Prices', content: '<p>100</p>', meta: { seo_title: 'Old' } });
  draft = await make({ type: 'post', status: 'draft', title: 'Spring offer', content: '<p>New</p>' });
  old = await make({ type: 'post', status: 'publish', title: 'Winter offer' });
  part = await make({ type: PART, status: 'draft', title: 'Spring header', content: '<p>H</p>', meta: { part_place: 'header' } });
  menu = await saveMenu('Main', [link('Winter')]);
  await setOption('menu_locations', { main: menu });
  offer = await saveTerm({ taxonomy: 'category', name: 'Offers' });
  release = await addRelease(boss, 'Spring');
  await planChanges(
    boss,
    page,
    {
      input: { title: 'Spring prices', content: '<p>80</p>', meta: { seo_title: 'New' }, terms: { category: [offer] } },
      tags: {},
      release,
    },
    HELD,
  );
  await putEntries(boss, release, [draft.id, part.id], 'publish');
  await putEntries(boss, release, [old.id], 'withdraw');
  await putMenu(release, menu, { name: 'Main', items: [link('Spring')], places: ['main', 'footer'] });
});
const site = async () => ({
  titles: (await queryPosts({ type: 'post', order: 'title', direction: 'asc' })).posts.map((post) => post.title),
  offers: (await queryPosts({ type: 'post', term: offer })).posts.map((post) => post.title),
  seo: (await meta(page.id)).seo_title,
  terms: (await postTerms(page.id, 'category')).map((term) => term.name).filter((name) => name === 'Offers'),
  menu: (await menuTree('main')).map((item) => item.label),
  footer: (await menuTree('footer')).map((item) => item.label),
  parts: (await parts('header')).map((item) => item.post.title),
});
const BEFORE = { offers: [], seo: 'Old', terms: [], menu: ['Winter'], footer: [], parts: [] };
const AFTER = { offers: ['Spring prices'], seo: 'New', terms: ['Offers'], menu: ['Spring'], footer: ['Spring'], parts: ['Spring header'] };

it('shows the whole site as it will be and changes nothing', async () => {
  expect(await site()).toMatchObject({ ...BEFORE, titles: expect.arrayContaining(['Prices', 'Winter offer']) });
  const seen = await duringRelease((await findRelease(release))!, site);
  expect(seen).toMatchObject({ ...AFTER, titles: expect.arrayContaining(['Spring offer', 'Spring prices']) });
  expect(seen.titles).not.toContain('Winter offer');
  expect(await site()).toMatchObject(BEFORE);
  expect(await now(draft)).toMatchObject({ status: 'draft', version: draft.version });
});
it('brings everything at once and takes it back, ready for the next try', async () => {
  const heard: string[] = [];
  addAction('post.published', (post) => void heard.push(post.title), 10, 'test');
  const seen = await duringRelease((await findRelease(release))!, site);
  expect(await publishRelease(boss, release)).toBe(true);
  expect(await site()).toEqual(seen);
  expect(heard.sort()).toEqual(['Spring header', 'Spring offer']);
  expect(await findPlan(page.id)).toBeNull();
  await expect(publishRelease(boss, release)).rejects.toThrow('już na stronie');

  const { done, all: every } = await undoRelease(boss, release);
  expect(done).toBe(every);
  expect(await site()).toMatchObject({ ...BEFORE, titles: expect.arrayContaining(['Prices', 'Winter offer']) });
  expect(await now(page)).toMatchObject({ title: 'Prices', content: '<p>100</p>', slug: page.slug });
  expect((await now(draft)).status).toBe('draft');
  const again = (await findRelease(release))!;
  expect(again.state).toBe('open');
  expect((await itemsOf(boss, again)).map((item) => item.trouble).filter(Boolean)).toEqual([]);
  await publishRelease(boss, release);
  expect(await site()).toMatchObject(AFTER);
});
it('leaves the site as it was when one part cannot go out', async () => {
  await trashPost(draft.id);
  await expect(publishRelease(boss, release)).rejects.toThrow('Spring offer (treść jest w koszu)');
  expect(await site()).toMatchObject(BEFORE);
  expect((await findRelease(release))!.state).toBe('open');
});
it('leaves everything as it was also when a save fails halfway', async () => {
  addFilter('post.data', (data, previous) => (previous?.id === old.id ? { ...data, author_id: 99_999 } : data), 10, 'test');
  await expect(publishRelease(boss, release)).rejects.toThrow('Nie ma takiego konta');
  expect(await now(page)).toMatchObject({ title: 'Prices', version: page.version });
  expect(option('menu_locations')).toEqual({ main: menu });
  expect(await findPlan(page.id)).not.toBeNull();
  expect((await findRelease(release))!.state).toBe('open');
});
it('goes out at its time, once, with the rights of the person who planned it', async () => {
  await planRelease(boss, release, new Date(Date.now() + 36e5).toISOString());
  expect(await applyReleases()).toBe(0);
  const due = async () => {
    const [row] = await all("SELECT id, data FROM {plugin_records} WHERE kind = 'release'");
    await run(
      'UPDATE {plugin_records} SET data = ? WHERE id = ?',
      JSON.stringify({ ...JSON.parse(row.data), due_at: '2020-01-01T00:00:00.000Z' }),
      row.id,
    );
  };
  await due();
  expect((await Promise.all([applyReleases(), applyReleases()])).reduce((sum, one) => sum + one, 0)).toBe(1);
  expect(await site()).toMatchObject(AFTER);
});
it('waits when the account of the person who planned it is off', async () => {
  await planRelease(boss, release, new Date(Date.now() + 100).toISOString());
  await run('UPDATE {users} SET disabled = 1 WHERE id = ?', boss.id);
  await new Promise((resolve) => {
    setTimeout(resolve, 150);
  });
  expect(await applyReleases()).toBe(0);
  expect((await findRelease(release))!.error).toContain('nie ma już');
  expect(await site()).toMatchObject(BEFORE);
});
it('waits and writes to the person when it cannot go out', async () => {
  await planRelease(boss, release, new Date(Date.now() + 200).toISOString());
  await saveMenu('Main', [link('Somebody else')], menu);
  await new Promise((resolve) => {
    setTimeout(resolve, 250);
  });
  expect(await applyReleases()).toBe(0);
  expect((await findRelease(release))!.error).toContain('ktoś zmienił to menu');
  expect(await applyReleases()).toBe(0);
  expect(sent).toHaveBeenCalledTimes(1);
  expect(sent.mock.calls[0][0]).toMatchObject({ to: boss.email, subject: 'Wydanie nie wyszło: Spring' });
  expect((await menuTree('main'))[0].label).toBe('Somebody else');
});
it('keeps what somebody has changed after the release', async () => {
  await publishRelease(boss, release);
  await savePost({ title: 'Corrected later' }, page.id, boss.id);
  const { done, all: every } = await undoRelease(boss, release);
  expect(done).toBe(every - 1);
  expect((await now(page)).title).toBe('Corrected later');
  expect((await findMenu(menu))!.items[0].label).toBe('Winter');
});
it('is only for people who may publish, each within their rights', async () => {
  const writer = await account('writer', 'contributor');
  const author = await account('author', 'author');
  await expect(putEntries(writer, release, [draft.id], 'publish')).rejects.toThrow('nie masz prawa');
  expect(await releaseSeen(writer, String(release))).toBeNull();
  expect(await releaseSeen(boss, String(release))).toMatchObject({ id: release });
  await expect(publishRelease(author, release)).rejects.toThrow('nie masz prawa');
  const other = await addRelease(boss, 'Other');
  await expect(putEntries(boss, other, [draft.id], 'publish')).rejects.toThrow('w innym wydaniu');
  await expect(publishRelease(boss, other)).rejects.toThrow('puste');
});
it('lets changes go when they get a day of their own', async () => {
  const plan = (await findPlan(page.id))!;
  await movePlan(page.id, plan.revision, new Date(Date.now() + 36e5).toISOString());
  expect((await itemsOf(boss, (await findRelease(release))!)).some((item) => item.what === 'change')).toBe(false);
  expect(await count('SELECT COUNT(*) FROM {planned_changes}')).toBe(1);
});
