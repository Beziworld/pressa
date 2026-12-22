import { beforeEach, expect, it } from 'vitest';
import { count } from '../src/core/db.ts';
import { withLanguage } from '../src/core/i18n.ts';
import { setOption } from '../src/core/options.ts';
import { savePost, type PostInput } from '../src/core/posts.ts';
import { isSlip, listSearches, recordSearch, searchPosts, updateIndex } from '../src/core/search.ts';
import { account, freshSite } from './setup.ts';

let author = 0;
const write = (title: string, content = '', more: Partial<PostInput> = {}) => savePost({ type: 'post', status: 'publish', title, content: `<p>${content}</p>`, ...more }, undefined, author);
const titles = async (question: string): Promise<string[]> => (await searchPosts(question)).posts.map((post) => post.title);
beforeEach(async () => { await freshSite(); author = (await account('boss', 'administrator')).id; });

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
  for (const question of ['ogrodu', 'ogrody', 'w ogrodzie', 'ogrod', 'ogordu', 'orgód', 'róża zima']) expect(await titles(question), question).toEqual(['Ogród zimą']);
  for (const question of ['rower', 'rowery', 'łancuch', 'naprawy rowerow', 'rwoer']) expect(await titles(question), question).toEqual(['Naprawa rowerów']);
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
  expect(pages.map((page) => [page.posts.length, page.total, page.pages])).toEqual([[10, 25, 3], [10, 25, 3], [5, 25, 3]]);
  expect(new Set(pages.flatMap((page) => page.posts.map((post) => post.id))).size).toBe(25);
});
it('answers quickly in a large site', async () => {
  const stock = ['ogród', 'rower', 'kuchnia', 'zima', 'taras', 'drewno', 'farba', 'okno', 'dach', 'lampa', 'kwiat', 'trawnik'];
  for (let index = 0; index < 1500; index++) await write(`${stock[index % 12]} ${index}`, Array.from({ length: 60 }, (_, place) => `${stock[(index * 7 + place) % 12]}${(index * 31 + place * 17) % 900}`).join(' '));
  await updateIndex();
  await searchPosts('ogrodu');
  const start = performance.now();
  await searchPosts('ogordu zimą');
  expect(performance.now() - start).toBeLessThan(1000);
}, 60_000);
it('remembers questions, not people', async () => {
  for (const [question, found] of [['Rower', 0], ['rower ', 0], ['ogród', 3], ['jan@example.com', 0], ['600 700 800', 0], ['x', 0]] as const) await recordSearch(question, found);
  expect((await listSearches(true)).items).toMatchObject([{ query: 'rower', hits: 2, found: 0 }]);
  expect((await listSearches(false)).total).toBe(2);
  expect(await count('SELECT COUNT(*) FROM {searches}')).toBe(2);
});
it('tells a slip from another word', () => {
  for (const [a, b] of [['ogrod', 'ogord'], ['rower', 'roower'], ['rower', 'rwer'], ['rower', 'rower'], ['rower', 'rowek'], ['kot', 'kto']]) expect(isSlip(a, b), `${a} ${b}`).toBe(true);
  for (const [a, b] of [['rower', 'wrore'], ['rower', 'ro'], ['abcd', 'badc'], ['okno', 'kino']]) expect(isSlip(a, b), `${a} ${b}`).toBe(false);
});
