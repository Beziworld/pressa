import { beforeEach, describe, expect, it } from 'vitest';
import { isAhead, refusesAhead, rulesAhead } from '../src/core/ahead.ts';
import { all } from '../src/core/db.ts';
import { listFeed, listFeedPath } from '../src/core/feed.ts';
import { setOption } from '../src/core/options.ts';
import { savePost, saveTerm } from '../src/core/posts.ts';
import { resolve } from '../src/core/query.ts';
import { bringRedirects, redirectsCsv } from '../src/core/redirects-csv.ts';
import { findRedirect, saveRedirect, starsOf } from '../src/core/redirects.ts';
import { searchPosts, updateIndex, waysToAsk } from '../src/core/search.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
beforeEach(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
});
const write = (title: string, content = '', terms = {}) =>
  savePost({ type: 'post', status: 'publish', title, content: `<p>${content}</p>`, author_id: admin.id, terms });

describe('words that mean the same', () => {
  const titles = async (question: string): Promise<string[]> => (await searchPosts(question)).posts.map((post) => post.title);
  it('finds entries that use another word, after those with the very word', async () => {
    await write('Samochód na wynajem');
    await write('Auto na lato');
    await write('Rower');
    await updateIndex();
    expect(await titles('auto')).toEqual(['Auto na lato']);
    await setOption('search_synonyms', 'auto, samochód, pojazd\n\nsamotne');
    expect(await titles('auto')).toEqual(['Auto na lato', 'Samochód na wynajem']);
    // Another form of the word belongs to the group as well.
    expect(await titles('samochody')).toEqual(['Samochód na wynajem', 'Auto na lato']);
    expect(await titles('rower')).toEqual(['Rower']);
  });
  it('knows phrases, and asks for all their words', async () => {
    await write('Telefon komórkowy');
    await write('Telefon na kablu');
    await write('Smartfon');
    await updateIndex();
    await setOption('search_synonyms', 'smartfon, telefon komórkowy');
    expect((await titles('smartfon')).sort()).toEqual(['Smartfon', 'Telefon komórkowy']);
    expect((await titles('telefon komórkowy')).sort()).toEqual(['Smartfon', 'Telefon komórkowy']);
    expect(waysToAsk(['nowy', 'telefon', 'komorkowy'], 'pl')).toEqual([[['nowy']], [['telefon', 'komorkowy'], ['smartfon']]]);
  });
});

describe('redirects with a pattern', () => {
  const goes = async (path: string): Promise<string | undefined> => (await findRedirect(path))?.location;
  it('puts parts of the old address into the new one', async () => {
    await saveRedirect({ source: '/sklep/*/produkt-*', target: '/oferta/$2/$1/' });
    await saveRedirect({ source: '/stary-*', target: '/nowy/*/' });
    await saveRedirect({ source: '/blog/*/*', target: '/wpisy/*/' });
    await saveRedirect({ source: '/sale/*', target: '/offer/*' });
    expect(await goes('/sklep/buty/produkt-12/')).toBe('/oferta/12/buty/');
    expect(await goes('/sklep/buty/inne/')).toBeUndefined();
    expect(await goes('/sklep/buty/produkt-/')).toBeUndefined();
    expect(await goes('/STARY-Adres/')).toBe('/nowy/Adres/');
    expect(await goes('/stary-adres/dalej/')).toBeUndefined();
    expect(await goes('/blog/2020/tytul/')).toBe('/wpisy/tytul/');
    expect([await goes('/sale'), await goes('/sale/a/b')]).toEqual(['/offer/', '/offer/a/b']);
  });
  it('refuses patterns that cover the panel, and circles', async () => {
    for (const source of ['/*', '/adm*', '/*/x', '/a/**', '/a/*/*/*/*/*/*'])
      await expect(saveRedirect({ source, target: '/x/' }), source).rejects.toThrow();
    await saveRedirect({ source: '/a-*', target: '/b-$1/' });
    await expect(saveRedirect({ source: '/b-*', target: '/a-$1/' })).rejects.toThrow('koło');
  });
  it('reads long addresses quickly', () => {
    const start = performance.now();
    expect(starsOf('/*a*a*a*a*b', `/${'a'.repeat(50_000)}`)).toBeNull();
    expect(performance.now() - start).toBeLessThan(200);
  });
  it('comes and goes as a sheet', async () => {
    await saveRedirect({ source: '/one', target: '/1/' });
    const report = await bringRedirects(
      Buffer.from('Source URL,Target URL,Type\n/one,/2/,302\n/two,/2/,\n/two,/2/,301\n/gone,,410\n/admin/x,/y/,301\n/bad,/y/,999\n'),
    );
    expect(report).toMatchObject({ made: 2, changed: 1, same: 1 });
    expect(report.refused.map((text) => text.split(':')[0])).toEqual(['/admin/x', '/bad']);
    const sheet = await redirectsCsv();
    expect(sheet).toContain('/one;/2/;302;0;0');
    expect(await bringRedirects(Buffer.from(sheet))).toMatchObject({ made: 0, changed: 0, same: 3, refused: [] });
    expect(await all('SELECT id FROM {redirects}')).toHaveLength(3);
    await expect(bringRedirects(Buffer.from(''))).rejects.toThrow();
  });
});

describe('feeds of lists', () => {
  it('gives the entries of a category, an author and a type', async () => {
    const term = await saveTerm({ taxonomy: 'category', name: 'Sport & gra', description: 'O sporcie' });
    const id = typeof term === 'number' ? term : (term as { id: number }).id;
    await write('Mecz', 'gol', { category: [id] });
    await write('Pogoda');
    const query = await resolve(new URL('https://example.com/kategoria/sport-gra/'));
    expect(query.kind).toBe('term');
    expect(listFeedPath(query)).toBe('/kategoria/sport-gra/feed');
    const text = await (await listFeed(query))!.text();
    expect([text.includes('<title>Mecz</title>'), text.includes('Pogoda'), text.includes('Sport &amp; gra')]).toEqual([true, false, true]);
    expect(text).toContain('O sporcie');
    const author = await resolve(new URL(`https://example.com/autor/${admin.slug}/`));
    expect(await (await listFeed(author))!.text()).toContain('Pogoda');
    expect(await listFeed(await resolve(new URL('https://example.com/')))).toBeNull();
    expect(await listFeed(await resolve(new URL('https://example.com/nic/')))).toBeNull();
  });
});

describe('pages fetched ahead', () => {
  const ask = (headers: Record<string, string>): Request => new Request('https://example.com/koszyk/', { headers });
  const early = { 'sec-purpose': 'prefetch', 'sec-speculation-tags': '"pressa"' };
  it('gives only ready pages', () => {
    expect(isAhead(ask(early))).toBe(true);
    expect(refusesAhead(ask(early), '')?.status).toBe(503);
    expect(refusesAhead(ask(early), 'example.com/')).toBeNull();
    expect(refusesAhead(ask({}), '')).toBeNull();
    expect(refusesAhead(ask({ 'sec-purpose': 'prefetch' }), '')).toBeNull();
  });
  it('can be turned off', async () => {
    expect(JSON.parse(rulesAhead()).prefetch).toHaveLength(1);
    await setOption('links_ahead', false);
    expect(rulesAhead()).toBe('');
    await setOption('links_ahead', true);
    await setOption('cache_pages', false);
    expect(rulesAhead()).toBe('');
  });
});
