import { beforeAll, expect, test } from 'vitest';
import { commandsFor, findCommands } from '../src/admin/commands.ts';
import { entryCommands, ownCommands } from '../src/admin/entry-commands.ts';
import { spanOf, spanTitle } from '../src/admin/months.ts';
import { pinnedGroup, pinsOf, pinUrl, togglePin } from '../src/admin/pins.ts';
import { rowsOf, saveRows } from '../src/admin/rows.ts';
import { changeMany, type Change } from '../src/core/bulk.ts';
import { copyPost } from '../src/core/copies.ts';
import { addFilter } from '../src/core/hooks.ts';
import { markCurrent, pairOf, saveVersions, sourceOf } from '../src/core/language-versions.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, meta, postTerms, savePost, saveTerm, setMeta, translations } from '../src/core/posts.ts';
import { listUndo, offerUndo, undo } from '../src/core/undo.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
let author: User;
beforeAll(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
  author = await account('ola', 'author');
  await setOption('languages', ['pl', 'en', 'de']);
});
const DAY = 864e5;
const change = (ids: number[], what: Change['what'], value?: unknown, user = admin) => changeMany(user, ids, { type: 'post', what, value });

test('a copy is a draft with everything that belongs to the text and nothing that belongs to the entry', async () => {
  const term = Number(await saveTerm({ taxonomy: 'category', name: 'Porady' }));
  const post = await savePost({
    type: 'post',
    status: 'publish',
    title: 'Jesień w ogrodzie',
    content: '<p>Tekst</p>',
    excerpt: 'Krótko',
    author_id: author.id,
    closed: 'user',
    meta: { colour: 'red', sku: 'A-1', seo_canonical: 'https://example.com/x' },
    terms: { category: [term] },
  });
  await setMeta(post.id, '_checklist', ['x']);
  addFilter('post.copy', (values) => {
    const { sku: _, ...rest } = values;
    return rest;
  });
  const [copy] = await copyPost(post, admin);
  expect(copy).toMatchObject({ status: 'draft', published_at: null, excerpt: 'Krótko', closed: 'user', author_id: admin.id });
  expect(copy.title).toContain('Jesień w ogrodzie');
  expect(copy.slug).not.toBe(post.slug);
  expect(copy.translation).toBeNull();
  expect(await meta(copy.id)).toEqual({ colour: 'red' });
  expect((await postTerms(copy.id, 'category')).map((item) => item.id)).toEqual([term]);
  await expect(copyPost(post, await account('gosc', 'subscriber'))).rejects.toThrow();
});

test('all language versions are copied once, joined, and still know their original', async () => {
  const pl = await savePost({ type: 'post', status: 'publish', title: 'Oferta', language: 'pl', author_id: admin.id });
  const en = await savePost({ type: 'post', status: 'publish', title: 'Offer', language: 'en', translates: pl.id, author_id: admin.id });
  await markCurrent(en, (await findPost(pl.id))!);
  const ids = [pl.id, en.id];
  const done = await change(ids, 'copy-languages');
  expect(done.wrong).toEqual([]);
  expect(done.count).toBe(1);
  expect(done.steps).toHaveLength(2);
  const made = await Promise.all(done.steps.map((step) => findPost((step as { id: number }).id)));
  expect(made.map((post) => post!.language).sort()).toEqual(['en', 'pl']);
  expect((await translations(made[0]!)).map((post) => post.id).sort()).toEqual(made.map((post) => post!.id).sort());
  const english = made.find((post) => post!.language === 'en')!;
  expect((await sourceOf(english))!.source.id).toBe(made.find((post) => post!.language === 'pl')!.id);
  // A copy somebody has worked on stays when the operation is taken back.
  await savePost({ title: 'Mine' }, english.id, admin.id);
  await offerUndo(admin.id, 'x', done.steps);
  await undo((await listUndo(admin.id))[0].id, admin.id);
  expect((await findPost(english.id))!.status).toBe('draft');
  expect((await findPost(made.find((post) => post!.language === 'pl')!.id))!.status).toBe('trash');
});

test('language, date, access and template change together and come back', async () => {
  const draft = await savePost({ type: 'post', status: 'draft', title: 'A', author_id: author.id });
  const live = await savePost({ type: 'post', status: 'publish', title: 'B', author_id: author.id });
  const language = await change([draft.id, live.id], 'language', 'de');
  expect(language.count).toBe(2);
  expect((await findPost(live.id))!.language).toBe('de');
  await undo((await offerUndo(admin.id, 'x', language.steps))!, admin.id);
  expect((await findPost(live.id))!.language).toBe('pl');
  expect((await change([draft.id], 'language', 'xx')).wrong).toHaveLength(1);

  const tomorrow = new Date(Date.now() + DAY).toISOString();
  const dated = await change([draft.id, live.id], 'date', tomorrow);
  expect(dated.count).toBe(1);
  expect(dated.wrong[0]).toContain('przyszłości');
  expect(await findPost(draft.id)).toMatchObject({ status: 'draft', published_at: tomorrow });

  const access = await change([draft.id, live.id], 'access', 'user,role:editor');
  expect(access.count).toBe(2);
  expect((await findPost(live.id))!.closed).toBe('user,role:editor');
  await change([live.id], 'access', '');
  expect((await findPost(live.id))!.closed).toBe('');

  expect((await change([draft.id], 'template', 'no-such')).wrong).toHaveLength(1);
  // The rights are those of the person.
  const other = await savePost({ type: 'post', status: 'draft', title: 'C', author_id: admin.id });
  expect((await change([other.id], 'copy', undefined, author)).count).toBe(0);
});

test('the search offers what can be done with the open entry', async () => {
  const post = await savePost({ type: 'post', status: 'draft', title: 'Otwarta', language: 'pl', author_id: author.id });
  const list = await entryCommands(admin, post);
  const ids = list.map((item) => item.id);
  expect(ids).toEqual(expect.arrayContaining(['entry-publish', 'entry-copy', 'entry-in-en', 'entry-history', 'entry-trash', 'entry-pin']));
  expect(ids).not.toContain('entry-copy-languages');
  expect(findCommands('powiel', [...list, ...commandsFor(admin)])[0].id).toBe('entry-copy');
  const outcome = await list.find((item) => item.id === 'entry-copy')!.run!();
  expect(outcome.to).toMatch(/^\/admin\/content\/post\/\d+$/);
  await list.find((item) => item.id === 'entry-publish')!.run!();
  expect((await findPost(post.id))!.status).toBe('publish');
  expect(await entryCommands(await account('gosc2', 'subscriber'), post)).toEqual([]);
  expect(ownCommands(author)).toEqual([]);
});

test('screens can be pinned and lists have the length a person wants', async () => {
  expect(pinUrl(new URL('https://a.pl/admin/content/post/?status=draft&page=3'))).toBe('/admin/content/post?status=draft');
  expect(await togglePin(admin.id, { label: 'Szkice', url: '/admin/content/post?status=draft' })).toBe(true);
  expect(pinnedGroup(admin.id, [{ label: '', items: [{ label: 'Wpisy', url: '/admin/content/post', icon: 'post' }] }])[0].items).toEqual([
    { label: 'Szkice', url: '/admin/content/post?status=draft', icon: 'post' },
  ]);
  expect(pinsOf(author.id)).toEqual([]);
  expect(await togglePin(admin.id, { label: 'Szkice', url: '/admin/content/post?status=draft' })).toBe(false);
  expect(pinnedGroup(admin.id, [])).toEqual([]);
  for (const url of ['https://zly.pl', '//zly.pl', '/kontakt', 'javascript:alert(1)'])
    await expect(togglePin(admin.id, { label: 'x', url })).rejects.toThrow();
  expect(rowsOf(admin.id)).toBe(25);
  await saveRows(admin.id, 100);
  expect(rowsOf(admin.id, 50)).toBe(100);
  await expect(saveRows(admin.id, 7)).rejects.toThrow();
});

test('a calendar shows a month or a week', () => {
  const week = spanOf(new URLSearchParams('week=2026-12-31'), '2026-12-28');
  expect([week.days[0], week.days[6]]).toEqual(['2026-12-28', '2027-01-03']);
  expect([week.before.week, week.after.week, week.other.m]).toEqual(['2026-12-21', '2027-01-04', '2026-12']);
  expect(spanTitle(week, 'pl')).toBe('28 grudnia 2026 - 3 stycznia 2027');
  const month = spanOf(new URLSearchParams('m=2026-02'), '2026-12-28');
  expect(month.days).toHaveLength(35);
  expect(month.other.week).toBe('2026-02-01');
  expect(spanOf(new URLSearchParams('week=2026-13-40'), '2026-12-28').month).toBe('2026-12');
});

test('several languages are translated on one screen', async () => {
  const pl = await savePost({
    type: 'post',
    status: 'publish',
    title: 'Dzień dobry',
    content: '<p>Jeden</p><p>Dwa</p>',
    language: 'pl',
    author_id: admin.id,
  });
  const lines = (await pairOf(pl, 'en')).segments.map((segment) => segment.source);
  const put = (code: string, against: number | null, by: (text: string) => string) => ({ code, against, texts: lines.map(by) });
  expect(await saveVersions(pl, [put('en', null, (text) => `${text} EN`), put('de', null, () => '')], admin)).toEqual(['en']);
  const [en] = (await translations((await findPost(pl.id))!)).filter((post) => post.language === 'en');
  expect(en).toMatchObject({ title: 'Dzień dobry EN', status: 'draft' });
  // A stale column stops the whole save, also of the languages that would be fine.
  await expect(saveVersions(pl, [put('de', null, (text) => `${text} DE`), put('en', en.version + 5, () => 'x')], admin)).rejects.toThrow();
  expect((await translations((await findPost(pl.id))!)).some((post) => post.language === 'de')).toBe(false);
  expect(await saveVersions(pl, [put('en', en.version, (text) => `${text} EN`)], admin)).toEqual([]);
});
