import { beforeEach, expect, it } from 'vitest';
import { renderBlocks } from '../src/core/blocks.ts';
import type { PageContext } from '../src/core/hooks.ts';
import { buildTree, saveMenu, findMenu } from '../src/core/menus.ts';
import { setOption } from '../src/core/options.ts';
import {
  cardHtml,
  partFields,
  partFor,
  parts,
  pieces,
  placeHtml,
  PLACES,
  starter,
  weightOf,
  windowsHtml,
  type Place,
} from '../src/core/parts.ts';
import { savePost, trashPost, type Post } from '../src/core/posts.ts';
import type { SiteQuery } from '../src/core/query.ts';
import { themeOptions } from '../src/core/themes.ts';
import { menuHtml } from '../src/core/widgets.ts';
import { insert, now } from '../src/core/db.ts';
import { freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  await setOption('languages', []);
  await setOption('menu_locations', {});
  await setOption('site_title', 'Zażółć & Co');
});
const part = (place: Place, content: string, meta: Record<string, unknown> = {}, more: Partial<Post> = {}): Promise<Post> =>
  savePost({ type: 'pressa__part', status: 'publish', title: place, content, meta: { part_place: place, ...meta }, ...more } as any);
const page = (query: Partial<SiteQuery>): PageContext => ({
  url: new URL('http://x.pl/a/'),
  query: {
    kind: 'home',
    title: 'Lista',
    path: '/',
    root: false,
    page: 1,
    result: { posts: [], total: 0, pages: 0, page: 1 },
    ...query,
  } as SiteQuery,
});

it('chooses the part that speaks of a page most exactly', async () => {
  const [post, other, sub] = [
    await savePost({ type: 'post', status: 'publish', title: 'A' }),
    await savePost({ type: 'post', status: 'publish', title: 'B' }),
    await savePost({ type: 'page', status: 'publish', title: 'C' }),
  ];
  const term = await insert('terms', {
    taxonomy: 'category',
    name: 'K',
    slug: 'k',
    description: '',
    parent_id: null,
    language: 'pl',
    uuid: 'u-1',
  });
  await insert('term_links', { post_id: other.id, term_id: term });
  await part('header', '<p>wszędzie</p>');
  await part('header', '<p>wpisy</p>', { part_rules: [{ where: 'posts' }] });
  await part('header', '<p>jeden</p>', { part_rules: [{ where: 'chosen', chosen: [post.id] }] });
  await part('header', '<p>kategoria</p>', { part_rules: [{ where: 'term', term }] });
  await part('header', '<p>szkic</p>', {}, { status: 'draft' });
  const seen = async (query: Partial<SiteQuery>): Promise<string> =>
    (await placeHtml('header', page(query), {})).replace(/<[^>]+>/g, '').trim();
  expect([
    await seen({ kind: 'single', post }),
    await seen({ kind: 'single', post: other }),
    await seen({ kind: 'page', post: sub }),
    await seen({ kind: 'home', root: true }),
    await placeHtml('footer', page({}), {}),
  ]).toEqual(['jeden', 'kategoria', 'wszędzie', 'wszędzie', '']);
  expect(await weightOf({ place: 'header', rules: [], except: [{ where: 'pages' }] }, page({ kind: 'page', post: sub }))).toBe(0);
  const chosen = (await partFor('header', page({ kind: 'single', post })))!;
  await trashPost(chosen.post.id);
  expect(await seen({ kind: 'single', post })).toBe('wpisy');
});
it('shows the version of the language of a page and the main one where there is none', async () => {
  await setOption('languages', ['en']);
  const main = await part('footer', '<p>stopka</p>');
  await part('footer', '<p>footer</p>', {}, { language: 'en', translates: main.id } as any);
  const { withLanguage } = await import('../src/core/i18n.ts');
  const read = (code: string): Promise<string> =>
    withLanguage(code, true, async () => (await placeHtml('footer', page({}), {})).replace(/<[^>]+>/g, '').trim());
  expect([await read('pl'), await read('en'), (await parts('footer')).length]).toEqual(['stopka', 'footer', 1]);
});
it('gives every place a start that can be rendered on a page and in the editor', async () => {
  const post = await savePost({ type: 'post', status: 'publish', title: '<Tytuł>', content: '<p>Treść</p>', excerpt: 'Zajawka' });
  for (const place of Object.keys(PLACES) as Place[]) {
    await part(place, starter(place));
    const context = page({
      kind: ['single', 'card'].includes(place) ? 'single' : 'home',
      post: ['single', 'card'].includes(place) ? post : undefined,
    });
    const html = place === 'card' ? await cardHtml(post, context, themeOptions()) : await placeHtml(place, context, themeOptions());
    expect([place, html.length > 20, /undefined|\[object|<Tytuł>|data-block/.test(html)]).toEqual([place, true, false]);
    expect(/undefined|\[object|<!--piece|<Tytuł>/.test(await renderBlocks(starter(place), null))).toBe(false);
  }
  const single = pieces(await placeHtml('single', page({ kind: 'single', post }), themeOptions()));
  expect(single.flatMap((item) => (item.piece ? [item.piece.name] : []))).toEqual(['content', 'comments']);
  expect(await placeHtml('footer', page({}), themeOptions())).toContain(`© ${new Date().getFullYear()} Zażółć &amp; Co`);
  expect(partFields().find((field) => field.name === 'part_place')!.options).toEqual(PLACES);
});
it('prepares windows and bars for those they are meant for', async () => {
  const post = await savePost({ type: 'page', status: 'publish', title: 'A' });
  const popup = await part('popup', '<p>okno</p>', {
    open_on: 'time',
    open_after: 0,
    open_who: 'guests',
    part_except: [{ where: 'chosen', chosen: [post.id] }],
  });
  await part('bar', '<p>pasek</p>', { open_after: 0, bar_side: 'top', open_who: 'all' });
  const guest = await windowsHtml(page({}), {}, false);
  expect([
    guest.includes(`id="okno-${popup.id}"`),
    guest.includes('data-after="5"'),
    guest.includes('site-bar is-top'),
    guest.includes('data-after="0"'),
  ]).toEqual([true, true, true, true]);
  expect([
    (await windowsHtml(page({}), {}, true)).includes('okno</p>'),
    (await windowsHtml(page({ kind: 'page', post }), {}, false)).includes('okno</p>'),
  ]).toEqual([false, false]);
});
it('makes a wide panel out of a menu and leaves plain menus as they were', async () => {
  const id = await saveMenu('M', [
    { kind: 'url', label: 'Oferta', url: '/o/', depth: 0, wide: true },
    { kind: 'url', label: 'Grupa', url: '/g/', depth: 1, text: 'Opis <b>', wide: true },
    { kind: 'url', label: 'Kontakt', url: '/k/', depth: 0 },
  ]);
  const html = menuHtml(await buildTree((await findMenu(id))!.items, '/k/'));
  expect(html).toBe(
    '<ul><li class="has-panel"><a href="/o/">Oferta</a><ul><li><a href="/g/"><span>Grupa</span><small>Opis &lt;b&gt;</small></a></li></ul></li><li><a href="/k/" aria-current="page">Kontakt</a></li></ul>',
  );
});
it('ignores settings of parts that make no sense', async () => {
  await part('header', '<p>x</p>', { part_place: 'nigdzie' });
  await insert('posts', {
    type: 'pressa__part',
    status: 'publish',
    title: 'bez miejsca',
    slug: 'b',
    content: '',
    excerpt: '',
    position: 0,
    comments_open: 0,
    sticky: 0,
    created_at: now(),
    updated_at: now(),
    language: 'pl',
    uuid: 'u-9',
  });
  expect(await parts()).toEqual([]);
});
it('leaves plain pages that work without Pressa', async () => {
  const { plainSite, plainHtml, relative } = await import('../src/core/plain-site.ts');
  const { storeFile } = await import('../src/core/media.ts');
  const sharp = (await import('sharp')).default;
  const image = await storeFile(
    'a.png',
    await sharp({ create: { width: 20, height: 10, channels: 3, background: '#f00' } })
      .png()
      .toBuffer(),
    null,
  );
  const about = await savePost({
    type: 'page',
    status: 'publish',
    title: 'O nas',
    content: `<h2 class="size-xl">Kim</h2><section class="block-group bg-dark"><p class="ink-muted">Tekst</p></section><figure class="block-image"><img src="/uploads/${image.file}" alt="Opis"></figure>`,
  });
  const post = await savePost({
    type: 'post',
    status: 'publish',
    title: 'Wpis & "x"',
    content:
      '<p><a href="/o-nas/#kim">O nas</a> <a href="https://example.com/">Obcy</a></p><div class="block-dynamic" data-block="posts" data-attrs="{&quot;count&quot;:3}"></div>',
  });
  await savePost({ type: 'post', status: 'publish', title: 'Tajne', password: 'x', content: '<p>sekret</p>' });
  await savePost({ type: 'post', status: 'draft', title: 'Szkic', content: '<p>szkic</p>' });
  const files = new Map<string, string>();
  for await (const file of plainSite()) files.set(file.name, file.data.toString());
  expect([...files.keys()].sort()).toEqual(['index.html', 'o-nas/index.html', `${post.slug}/index.html`, `uploads/${image.file}`].sort());
  const all = [...files]
    .filter(([name]) => name.endsWith('.html'))
    .map(([, text]) => text)
    .join('');
  expect(all).not.toMatch(/ class=|data-block|data-attrs|block-|sekret|szkic|<script/);
  expect(files.get('o-nas/index.html')).toContain(
    `<h2>Kim</h2><section><p>Tekst</p></section><figure><img src="../uploads/${image.file}" alt="Opis"`,
  );
  expect(files.get(`${post.slug}/index.html`)).toContain(
    '<a href="../o-nas/index.html#kim">O nas</a> <a href="https://example.com/">Obcy</a>',
  );
  expect(files.get('index.html')).toContain(`<a href="${post.slug}/index.html">Wpis &amp; &quot;x&quot;</a>`);
  expect([
    relative('a/b/index.html', 'c/x.png'),
    relative('index.html', 'index.html'),
    plainHtml('<div class="x"><p></p><p>a</p><form><input></form></div>'),
  ]).toEqual(['../../c/x.png', 'index.html', '<p>a</p>']);
  void about;
});
