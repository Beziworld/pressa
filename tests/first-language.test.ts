import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { all } from '../src/core/db.ts';
import { baseSlug, languageOfBrowser, mainLanguage } from '../src/core/i18n.ts';
import { install } from '../src/core/install.ts';
import { option, setOption } from '../src/core/options.ts';
import { syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { resolve } from '../src/core/query.ts';
import { run } from '../src/core/db.ts';
import { freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  await run('DELETE FROM {posts}');
  await run('DELETE FROM {users}');
});
afterEach(async () => {
  await setOption('active_plugins', []);
  await setOption('native_slugs', false);
  await setOption('language', 'pl');
  syncPlugins();
});
const start = (language: string): Promise<number> =>
  install({ site_title: 'X', login: 'boss', email: 'boss@example.com', password: 'long-enough-1', language });

describe('a new site', () => {
  it('begins in a language without addresses of its own with the English ones', async () => {
    await start('cs');
    expect(mainLanguage()).toBe('cs');
    expect(option('category_base')).toBe('kategorie');
    expect(baseSlug('produkt')).toBe('product');
    expect(baseSlug('produkt', 'de')).toBe('produkt');
  });
  it('begins in the language chosen in the installer', async () => {
    await start('en');
    expect(mainLanguage()).toBe('en');
    expect(option('category_base')).toBe('category');
    expect((await all<{ language: string }>('SELECT language FROM {users}'))[0].language).toBe('en');
    const posts = await all<{ title: string; slug: string; content: string }>('SELECT title, slug, content FROM {posts}');
    expect(posts.map((post) => post.slug)).toEqual(expect.arrayContaining(['contact', 'about-us', 'texts-people-read-to-the-end']));
    expect(posts.map((post) => post.title + post.content).join(' ')).not.toMatch(/[ąćęłńśźż]/i);
    const about = posts.find((post) => post.slug === 'about-us')!;
    for (const [, path] of about.content.matchAll(/href="([^"]+)"/g))
      expect(((await resolve(new URL(path, 'http://x.test'))) as any)?.kind, path).not.toBe('404');
  });
  it('gives content of plugins addresses in that language', async () => {
    await start('de');
    await togglePlugin('shop', true);
    expect(baseSlug('produkt')).toBe('produkt');
    expect(baseSlug('wydarzenia')).toBe('veranstaltungen');
    await setOption('language', 'en');
    expect(baseSlug('produkt')).toBe('product');
  });
  it('keeps addresses of sites that were there before', async () => {
    await setOption('language', 'en');
    expect(baseSlug('produkt')).toBe('produkt');
  });
});
it('reads the language a browser asks for', () => {
  expect(languageOfBrowser('de-AT,de;q=0.9,en;q=0.8')).toBe('de');
  expect(languageOfBrowser('pt-PT,pt;q=0.9,en;q=0.4,pl;q=0.7')).toBe('pl');
  expect(languageOfBrowser('pt')).toBeUndefined();
  expect(languageOfBrowser(null)).toBeUndefined();
});
