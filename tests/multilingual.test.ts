import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { glossaryFor } from '../src/core/ai.ts';
import { domainOf, hasDomains, inward, languageOfHost, outward, outwardHtml, ownMap } from '../src/core/domains.ts';
import { directionOf, t, withLanguage } from '../src/core/i18n.ts';
import { isStale, markCurrent, pairOf, saveVersion, versionTable } from '../src/core/language-versions.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, queryPosts, savePost, translationOf, type Post } from '../src/core/posts.ts';
import type { User } from '../src/core/users.ts';
import { exportXliff, importXliff, readXliff } from '../src/core/xliff.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
let source: Post;
beforeEach(async () => {
  await freshSite();
  await setOption('languages', ['de', 'en']);
  boss = await account('boss', 'administrator');
  source = await savePost(
    {
      status: 'publish',
      title: 'Nasza firma',
      content: '<h2>Kim jesteśmy</h2><p>Robimy <strong>meble</strong> &amp; schody.</p><img src="/uploads/a.jpg" alt="Warsztat">',
    },
    undefined,
    boss.id,
  );
});
const words = (list: Record<string, string>): Map<string, string> => new Map(Object.entries(list));
const GERMAN = {
  'Nasza firma': 'Unsere Firma',
  'Kim jesteśmy': 'Wer wir sind',
  'Robimy <g0>meble</g0> &amp; schody.': 'Wir machen <g0>Möbel</g0> &amp; Treppen.',
  Warsztat: 'Werkstatt',
};

describe('language versions', () => {
  it('are made from sentences and keep the layout of the original', async () => {
    const { post, kept } = await saveVersion(source, 'de', words(GERMAN), boss);
    expect([post.status, post.language, kept, post.title]).toEqual(['draft', 'de', 0, 'Unsere Firma']);
    expect(post.content).toBe(
      '<h2>Wer wir sind</h2><p>Wir machen <strong>Möbel</strong> &amp; Treppen.</p><img src="/uploads/a.jpg" alt="Werkstatt" />',
    );
    expect((await pairOf(source, 'de')).segments.every((segment) => segment.state === 'done')).toBe(true);
    // A sentence that has lost its mark stays in the original.
    expect((await saveVersion(source, 'en', words({ 'Robimy <g0>meble</g0> &amp; schody.': 'We make furniture.' }), boss)).kept).toBe(4);
  });
  it('say what has changed in the original and ask only for that', async () => {
    const { post } = await saveVersion(source, 'de', words(GERMAN), boss);
    await savePost({ status: 'publish' }, post.id, boss.id);
    expect(await isStale((await findPost(post.id))!)).toBe(false);
    // A change that is not a text does not make a translation old.
    await savePost({ comments_open: 0 }, source.id, boss.id);
    expect(await isStale((await findPost(post.id))!)).toBe(false);
    source = await savePost({ content: `<p>Nowy akapit.</p>${source.content}` }, source.id, boss.id);
    const pair = await pairOf(source, 'de');
    expect([pair.stale, pair.loose]).toEqual([true, false]);
    expect(pair.segments.filter((segment) => segment.state === 'new').map((segment) => segment.source)).toEqual(['Nowy akapit.']);
    expect((await versionTable([source]))[0].marks).toMatchObject({ de: { state: 'stale' }, en: { state: 'missing', id: null } });
    const memory = new Map([
      ...pair.segments.filter((segment) => segment.target).map((segment) => [segment.source, segment.target] as const),
      ['Nowy akapit.', 'Neuer Absatz.'] as const,
    ]);
    const { post: next } = await saveVersion(source, 'de', memory, boss);
    expect(next.content).toMatch(/^<p>Neuer Absatz\.<\/p><h2>Wer wir sind/);
    expect(next.status).toBe('publish');
    expect((await versionTable([source]))[0].marks.de.state).toBe('ready');
  });
  it('rebuilt by hand are not taken apart, and can be marked as current', async () => {
    const { post } = await saveVersion(source, 'de', words(GERMAN), boss);
    await savePost({ content: '<p>Alles anders.</p>' }, post.id, boss.id);
    source = await savePost({ title: 'Inna nazwa' }, source.id, boss.id);
    const pair = await pairOf(source, 'de');
    expect([pair.stale, pair.loose]).toEqual([true, true]);
    await markCurrent(post, source);
    expect(await isStale((await findPost(post.id))!)).toBe(false);
  });
});

describe('files for translators', () => {
  it('go out and come back with the formatting', async () => {
    const { xml, files } = await exportXliff([source.id], 'de');
    expect(files).toBe(1);
    expect(xml).toContain('<source>Robimy <g id="0">meble</g> &amp;amp; schody.</source>');
    expect(xml).toContain('<target state="new"></target>');
    const done = xml
      .replace(/<source>Robimy[\s\S]*?<\/target>/, (unit) =>
        unit.replace(
          /<target[^>]*><\/target>/,
          '<target state="final">Wir machen <mrk mtype="x"><g id="0">Möbel</g></mrk> &amp;amp; Treppen &lt;3.</target>',
        ),
      )
      .replace(/(<source>Nasza firma<\/source>\s*)<target[^>]*><\/target>/, '$1<target><![CDATA[Unsere Firma]]></target>');
    const { saved, skipped } = await importXliff(done, boss, () => true);
    expect([saved[0].kept, saved[0].gone, skipped]).toEqual([2, 0, 0]);
    const post = (await translationOf(source.id, 'de'))!;
    expect(post.title).toBe('Unsere Firma');
    expect(post.content).toContain('<p>Wir machen <strong>Möbel</strong> &amp; Treppen &lt;3.</p>');
    // The second round holds what is ready.
    expect((await exportXliff([source.id], 'de')).xml).toContain('<target state="translated">Unsere Firma</target>');
    expect((await importXliff(done, boss, () => false)).skipped).toBe(1);
  });
  it('of a wrong kind are refused', () => {
    expect(() => readXliff('<!DOCTYPE x [<!ENTITY a "b">]><xliff/>')).toThrow('DOCTYPE');
    expect(() => readXliff('<html></html>')).toThrow('XLIFF');
    expect(() => readXliff('<xliff version="2.0"></xliff>')).toThrow('1.2');
    expect(() => readXliff('<xliff version="1.2"><file original="x" target-language="de"></file></xliff>')).toThrow('nie ma treści');
  });
});

it('keeps to the glossary of the owner', async () => {
  await setOption('ai_glossary', [
    { term: 'Pressa', language: '', translation: '' },
    { term: 'schody', language: 'de', translation: 'Treppe' },
    { term: 'okno', language: '', translation: 'x' },
  ]);
  expect(glossaryFor(['Robimy Schody w Pressa'], 'de')).toEqual([
    { term: 'Pressa', translation: '' },
    { term: 'schody', translation: 'Treppe' },
  ]);
  expect(glossaryFor(['Robimy schody'], 'en')).toEqual([]);
});
it('shows another language where a translation is missing, until it appears', async () => {
  const list = (code: string): Promise<string[]> =>
    withLanguage(code, true, async () => (await queryPosts({ order: 'title' })).posts.map((post) => post.title));
  expect(await list('de')).toEqual([]);
  await setOption('language_fallback', 'pl');
  expect(await list('de')).toEqual(['Nasza firma']);
  expect(await list('pl')).toEqual(['Nasza firma']);
  const { post } = await saveVersion(source, 'de', words(GERMAN), boss);
  expect(await list('de')).toEqual(['Nasza firma']);
  await savePost({ status: 'publish' }, post.id, boss.id);
  expect(await list('de')).toEqual(['Unsere Firma']);
  expect(await list('en')).toEqual(['Nasza firma']);
});
it('writes from right to left where people read that way', () => {
  expect([directionOf('ar'), directionOf('he'), directionOf('pl')]).toEqual(['rtl', 'rtl', 'ltr']);
  expect(t('Szukaj', {}, 'pl')).toBe('Szukaj');
});

describe('domains of languages', () => {
  beforeEach(async () => {
    vi.stubEnv('SITE_URL', 'https://example.com');
    await setOption('language_domains', { de: 'https://example.de/', en: '' });
  });
  afterEach(() => vi.unstubAllEnvs());
  it('are recognised and give addresses without the prefix', async () => {
    expect([hasDomains(), domainOf('de'), domainOf('en'), languageOfHost('example.de'), languageOfHost('example.com')]).toEqual([
      true,
      'https://example.de',
      '',
      'de',
      '',
    ]);
    expect([
      inward('/ueber/', 'de'),
      inward('/', 'de'),
      inward('/uploads/a.jpg', 'de'),
      inward('/pressa/search', 'de'),
      inward('/sitemap.xml', 'de'),
    ]).toEqual(['/de/ueber/', '/de/', '/uploads/a.jpg', '/pressa/search', '/sitemap.xml']);
    expect([
      outward('/de/ueber/?a=1#b', 'de'),
      outward('/de/', 'de'),
      outward('/kontakt/', 'de'),
      outward('/en/a/', 'de'),
      outward('/uploads/a.jpg', 'de'),
    ]).toEqual(['/ueber/?a=1#b', '/', 'https://example.com/kontakt/', 'https://example.com/en/a/', '/uploads/a.jpg']);
    expect([outward('/de/ueber/', ''), outward('/kontakt/', ''), outward('/en/a/', '')]).toEqual([
      'https://example.de/ueber/',
      '/kontakt/',
      '/en/a/',
    ]);
    await setOption('language_domains', { de: 'https://example.com' });
    expect(hasDomains()).toBe(false);
  });
  it('change links, canonical addresses and maps of the site', () => {
    const page =
      '<link rel="canonical" href="https://example.com/de/ueber/"><a href="/de/x/">x</a><a href="/">pl</a><img src="/uploads/a.jpg"><script>{"@id":"https://example.com/de/#x"}</script><a href="https://example.com/demo/">d</a>';
    expect(outwardHtml(page, 'de')).toBe(
      '<link rel="canonical" href="https://example.de/ueber/"><a href="/x/">x</a><a href="https://example.com/">pl</a><img src="/uploads/a.jpg"><script>{"@id":"https://example.de/#x"}</script><a href="https://example.com/demo/">d</a>',
    );
    const map = '<urlset><url><loc>https://example.com/a/</loc></url>\n<url><loc>https://example.com/de/b/</loc></url>\n</urlset>';
    expect(ownMap(map, 'de')).toBe('<urlset><url><loc>https://example.de/b/</loc></url>\n</urlset>');
    expect(ownMap(map, '')).toBe('<urlset><url><loc>https://example.com/a/</loc></url>\n</urlset>');
  });
});
