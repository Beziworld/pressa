import { beforeEach, expect, it } from 'vitest';
import { count, run } from '../src/core/db.ts';
import { withLanguage } from '../src/core/i18n.ts';
import { setOption } from '../src/core/options.ts';
import { queryPosts, savePost, saveTerm, type PostInput } from '../src/core/posts.ts';
import {
  byWords,
  filterParams,
  isSlip,
  listSearches,
  readFilters,
  recordSearch,
  searchOwn,
  searchPosts,
  updateIndex,
} from '../src/core/search.ts';
import { findAnything } from '../src/admin/find.ts';
import { account, freshSite } from './setup.ts';

let author = 0;
const write = (title: string, content = '', more: Partial<PostInput> = {}) =>
  savePost({ type: 'post', status: 'publish', title, content: `<p>${content}</p>`, ...more }, undefined, author);
const titles = async (question: string): Promise<string[]> => (await searchPosts(question)).posts.map((post) => post.title);
beforeEach(async () => {
  await freshSite();
  author = (await account('boss', 'administrator')).id;
});

it('puts the entry about the matter before those that mention it', async () => {
  await write('Ogród przydomowy');
  await write('Remont tarasu', 'Taras łączy dom i ogród. Ogród zyska na wygodzie.');
  await write('Przepis na chleb', 'Mąka i woda.');
  await updateIndex();
  expect(await titles('ogród')).toEqual(['Ogród przydomowy', 'Remont tarasu']);
});
it('finds other forms of a word, missing accents and a slip of the finger', async () => {
  await write('Ogród zimą', 'Jak okryć róże.');
  await write('Naprawa rowerów', 'Wymiana łańcucha.');
  await updateIndex();
  for (const question of ['ogrodu', 'ogrody', 'w ogrodzie', 'ogrod', 'ogordu', 'orgód', 'róża zima'])
    expect(await titles(question), question).toEqual(['Ogród zimą']);
  for (const question of ['rower', 'rowery', 'łancuch', 'naprawy rowerow', 'rwoer'])
    expect(await titles(question), question).toEqual(['Naprawa rowerów']);
  expect(await titles('samolot')).toEqual([]);
});
it('wants all the words, and takes the closest entries when none has them all', async () => {
  await write('Czerwony rower');
  await write('Czerwony dywan');
  await updateIndex();
  expect(await titles('czerwony rower')).toEqual(['Czerwony rower']);
  expect((await titles('czerwony samolot')).sort()).toEqual(['Czerwony dywan', 'Czerwony rower']);
});
it('keeps drafts, protected texts and other languages to itself', async () => {
  await setOption('languages', ['en']);
  await write('Szkic', 'tajemnica', { status: 'draft' });
  await write('Chroniony', 'tajemnica', { password: 'x' });
  await write('English entry', 'tajemnica', { language: 'en' });
  const shown = await write('Jawny', 'tajemnica');
  await updateIndex();
  expect(await withLanguage('pl', true, () => titles('tajemnica'))).toEqual(['Jawny']);
  expect(await withLanguage('pl', true, () => titles('chroniony'))).toEqual(['Chroniony']);
  await savePost({ status: 'draft' }, shown.id, author);
  expect(await withLanguage('pl', true, () => titles('jawny'))).toEqual([]);
});
it('follows changes of entries and of the fields to look into', async () => {
  const post = await write('Wiertarka', 'opis', { meta: { sku: 'ZX-4410', note: 'poufne' } });
  await updateIndex();
  expect(await updateIndex()).toBe(0);
  expect(await titles('4410')).toEqual([]);
  await setOption('search_fields', 'sku');
  expect(await updateIndex()).toBe(1);
  expect([await titles('ZX-4410'), await titles('4410'), await titles('poufne')]).toEqual([['Wiertarka'], ['Wiertarka'], []]);
  await savePost({ title: 'Szlifierka' }, post.id, author);
  expect(await updateIndex()).toBe(1);
  expect([await titles('szlifierka'), await titles('wiertarka')]).toEqual([['Szlifierka'], []]);
});
it('works before the index is ready and for parts of words', async () => {
  await write('Wiadomości');
  expect(await titles('wiadomości')).toEqual(['Wiadomości']);
  await updateIndex();
  expect(await titles('domości')).toEqual(['Wiadomości']);
});
it('splits results into pages without losing the order', async () => {
  for (let index = 0; index < 25; index++) await write(`Rower ${index}`);
  await updateIndex();
  const pages = await Promise.all([1, 2, 3].map((page) => searchPosts('rower', { page, perPage: 10 })));
  expect(pages.map((page) => [page.posts.length, page.total, page.pages])).toEqual([
    [10, 25, 3],
    [10, 25, 3],
    [5, 25, 3],
  ]);
  expect(new Set(pages.flatMap((page) => page.posts.map((post) => post.id))).size).toBe(25);
});
it('answers quickly in a large site', async () => {
  const stock = ['ogród', 'rower', 'kuchnia', 'zima', 'taras', 'drewno', 'farba', 'okno', 'dach', 'lampa', 'kwiat', 'trawnik'];
  for (let index = 0; index < 1500; index++)
    await write(
      `${stock[index % 12]} ${index}`,
      Array.from({ length: 60 }, (_, place) => `${stock[(index * 7 + place) % 12]}${(index * 31 + place * 17) % 900}`).join(' '),
    );
  await updateIndex();
  await searchPosts('ogrodu');
  const start = performance.now();
  await searchPosts('ogordu zimą');
  expect(performance.now() - start).toBeLessThan(1000);
}, 60_000);
it('remembers questions, not people', async () => {
  for (const [question, found] of [
    ['Rower', 0],
    ['rower ', 0],
    ['ogród', 3],
    ['jan@example.com', 0],
    ['600 700 800', 0],
    ['x', 0],
  ] as const)
    await recordSearch(question, found);
  expect((await listSearches(true)).items).toMatchObject([{ query: 'rower', hits: 2, found: 0 }]);
  expect((await listSearches(false)).total).toBe(2);
  expect(await count('SELECT COUNT(*) FROM {searches}')).toBe(2);
});
it('tells a slip from another word', () => {
  for (const [a, b] of [
    ['ogrod', 'ogord'],
    ['rower', 'roower'],
    ['rower', 'rwer'],
    ['rower', 'rower'],
    ['rower', 'rowek'],
    ['kot', 'kto'],
  ])
    expect(isSlip(a, b), `${a} ${b}`).toBe(true);
  for (const [a, b] of [
    ['rower', 'wrore'],
    ['rower', 'ro'],
    ['abcd', 'badc'],
    ['okno', 'kino'],
  ])
    expect(isSlip(a, b), `${a} ${b}`).toBe(false);
});

it('narrows results and offers only what they have', async () => {
  const garden = await saveTerm({ taxonomy: 'category', name: 'Narzędzia' });
  const inner = await saveTerm({ taxonomy: 'category', name: 'Ręczne', parent_id: garden });
  await setOption('search_filters', 'kolor');
  const add = (title: string, year: number, color: string, term?: number, more: Partial<PostInput> = {}) =>
    write(title, 'łopata', {
      published_at: `${year}-05-05T10:00:00.000Z`,
      meta: { kolor: color },
      ...(term ? { terms: { category: [term] } } : {}),
      ...more,
    });
  await add('Łopata A', 2024, 'zielona', garden);
  await add('Łopata B', 2025, 'czarna', inner);
  await add('Łopata C', 2025, 'zielona', undefined, { type: 'page' });
  await add('Łopata D', 2025, 'sekretna', undefined, { password: 'x' });
  await updateIndex();
  const all = await searchPosts('łopaty', { facets: true });
  expect(all.total).toBe(4);
  const facet = (name: string) => all.facets.find((item) => item.name === name)?.choices.map((choice) => `${choice.label} ${choice.count}`);
  expect([facet('year'), facet('f_kolor'), facet('term')]).toEqual([
    ['2025 3', '2024 1'],
    ['czarna 1', 'zielona 2'],
    ['Narzędzia 1', 'Ręczne 1'],
  ]);
  const only = async (address: string) =>
    (await searchPosts('łopaty', { filters: readFilters(new URLSearchParams(address)) })).posts
      .map((post) => post.title.slice(-1))
      .sort()
      .join('');
  expect(
    await Promise.all(
      [`term=${garden}`, `term=${inner}`, 'year=2025', 'type=page', 'f_kolor=zielona', 'f_kolor=zielona&year=2024', 'f_kolor=sekretna'].map(
        only,
      ),
    ),
  ).toEqual(['AB', 'B', 'BCD', 'C', 'AC', 'A', '']);
});
it('reads filters from an address and drops what it does not know', async () => {
  await setOption('search_filters', 'kolor');
  expect(readFilters(new URLSearchParams('type=nothing&year=20x&term=-1&f_other=1'))).toEqual({});
  const filters = readFilters(new URLSearchParams('f_kolor=a&year=2024&type=page&term=3'));
  expect(filterParams(filters)).toEqual([
    ['type', 'page'],
    ['term', '3'],
    ['year', '2024'],
    ['f_kolor', 'a'],
  ]);
});
it('puts a pinned entry first for any form of the phrase', async () => {
  const price = await write('Oferta', 'Wszystko w jednym miejscu.');
  await write('Cennik usług', 'cennik');
  const draft = await write('Szkic', '', { status: 'draft' });
  await setOption('search_pins', [
    { query: 'cennik, ile kosztuje', post: price.id },
    { query: 'oferta', post: draft.id },
  ]);
  await updateIndex();
  expect(await titles('cenniki')).toEqual(['Oferta', 'Cennik usług']);
  expect(await titles('ile kosztuje')).toEqual(['Oferta']);
  expect(await titles('cennik usług')).toEqual(['Cennik usług']);
  expect(await titles('oferta')).toEqual(['Oferta']);
});
it('searches the panel within what an account may open', async () => {
  const writer = await account('writer', 'author');
  const boss = await account('chief', 'administrator');
  await write('Tajny szkic', '', { status: 'draft' });
  await savePost({ type: 'post', status: 'draft', title: 'Mój szkic' }, undefined, writer.id);
  for (const ready of [false, true]) {
    if (ready) await updateIndex();
    expect((await searchOwn('szkice', boss)).length, String(ready)).toBe(ready ? 2 : 0);
    expect(
      (await searchOwn('szkic', writer)).map((post) => post.title),
      String(ready),
    ).toEqual(['Mój szkic']);
  }
  expect(await titles('szkic')).toEqual([]);
  expect((await findAnything('strefa czasowa', boss, '')).map((item) => item.url)).toContain('/admin/settings/general#f-timezone');
  expect((await findAnything('writer', boss, '')).map((item) => item.url)).toContain(`/admin/users/${writer.id}`);
  expect((await findAnything('strefa czasowa', writer, '')).concat(await findAnything('chief', writer, ''))).toEqual([]);
});

it('answers lists of the panel from the index and falls back to the texts', async () => {
  await write('Ogród zimą', 'Jak okryć róże.');
  await write('Naprawa rowerów', 'Wymiana łańcucha.');
  await write('Szkic o ogrodzie', '', { status: 'draft' });
  const search = async (question: string, more = {}): Promise<{ quick: boolean; titles: string[]; total: number }> => {
    const args = await byWords({ type: 'post', status: ['publish', 'draft'], search: question, language: null, order: 'title', ...more });
    const { posts, total } = await queryPosts(args);
    return { quick: !args.search, titles: posts.map((post) => post.title), total };
  };
  await updateIndex();
  expect(await search('ogród')).toEqual({ quick: true, titles: ['Ogród zimą', 'Szkic o ogrodzie'], total: 2 });
  expect(await search('og')).toMatchObject({ quick: true, total: 2 });
  expect(await search('ogród róż')).toMatchObject({ quick: true, titles: ['Ogród zimą'] });
  expect(await search('ogród', { status: 'draft' })).toMatchObject({ quick: true, titles: ['Szkic o ogrodzie'] });
  // A part from the middle of a word is not in the index, and neither is nonsense.
  expect(await search('ańcuch')).toEqual({ quick: false, titles: ['Naprawa rowerów'], total: 1 });
  expect(await search('samolot')).toMatchObject({ quick: false, total: 0 });
  expect(await byWords({ type: 'post' })).toEqual({ type: 'post' });
});
it('does not rely on an index that misses an entry', async () => {
  await write('Ogród zimą');
  const late = await write('Ogród latem');
  await run('DELETE FROM {search_words} WHERE post_id = ?', late.id);
  await run('DELETE FROM {search_state} WHERE post_id = ?', late.id);
  (globalThis as { __pressaWords?: unknown }).__pressaWords = undefined;
  const args = await byWords({ type: 'post', search: 'ogród' });
  expect(args.search).toBe('ogród');
  expect((await queryPosts(args)).total).toBe(2);
});
