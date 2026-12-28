import { existsSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, dataDir, insert, now, run, transaction } from '../src/core/db.ts';
import { clearEdge, flushEdge, foreignLayers, purgeEdge } from '../src/core/edge.ts';
import { laterFrames, posterUrl } from '../src/core/frames.ts';
import { livePart, liveParts } from '../src/core/live-parts.ts';
import { findMedia, finishPictures, freshAddresses, imageTag, mediaUrl, storeFile, type Media } from '../src/core/media.ts';
import { encrypt, loadOptions, setOption } from '../src/core/options.ts';
import { pack } from '../src/core/pack.ts';
import {
  cachedPage,
  clearPages,
  fits,
  keepPage,
  keptPage,
  listPages,
  pageKey,
  pagePlace,
  startPage,
  sweepPages,
  watchContent,
} from '../src/core/page-cache.ts';
import {
  bestQuality,
  bringOriginal,
  examine,
  expectedSavings,
  hasOriginal,
  likeness,
  markedOriginal,
  pictureFor,
  picturesReady,
  prepareAll,
  slimAll,
  sweepPictures,
} from '../src/core/pictures.ts';
import { apiFor, stopPlugin } from '../src/core/plugins.ts';
import { findPost, queryPosts, savePost, saveTerm, terms, type Post } from '../src/core/posts.ts';
import { findQuiet, nextQuiet, quietHour } from '../src/core/quiet.ts';
import { marksOf, notingReads } from '../src/core/reads.ts';
import { askSelf } from '../src/core/self.ts';
import { isResting, noteVisit } from '../src/core/rest.ts';
import { addTask, removeTasks, runDue } from '../src/core/schedule.ts';
import { PART, sitemap, sitemapPart } from '../src/core/sitemap.ts';
import { clearSlow, noteSlow, slowQueries } from '../src/core/slow.ts';
import type { User } from '../src/core/users.ts';
import { carbonOf, fontsOf, pickSource, tips, type Weight } from '../src/core/weight.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
beforeEach(async () => {
  await freshSite();
  clearPages();
  boss = await account('boss', 'administrator');
});
const html = (text: string): Response => new Response(text, { headers: { 'Content-Type': 'text/html' } });

describe('kept pages', () => {
  let [one, two]: Post[] = [];
  const page = async (key: string, work: () => Promise<unknown>): Promise<void> => {
    const start = startPage();
    await notingReads(start.marks, work);
    await keepPage(key, html(key), false, start);
  };
  beforeEach(async () => {
    vi.stubEnv('DEV', false);
    watchContent();
    one = await savePost({ status: 'publish', title: 'One', content: '<p>1</p>' }, undefined, boss.id);
    two = await savePost({ status: 'publish', title: 'Two', content: '<p>2</p>' }, undefined, boss.id);
    await page('h/one/', () => findPost(one.id));
    await page('h/two/', () => findPost(two.id));
    await page('h/', () => queryPosts({}));
    await page('h/map', () => all("SELECT p.slug, p.updated_at FROM {posts} p WHERE p.status = 'publish'"));
    await page('h/plugin', () => all('SELECT * FROM {plugin_records}'));
  });
  afterEach(() => vi.unstubAllEnvs());
  const left = (): string[] => ['h/one/', 'h/two/', 'h/', 'h/map', 'h/plugin'].filter((key) => cachedPage(key));
  it('survive a change of a text they do not show', async () => {
    expect(left()).toHaveLength(5);
    await savePost({ content: '<p>new</p>' }, one.id, boss.id);
    expect(left()).toEqual(['h/two/']);
  });
  it('all go when an address, a title or a category changes', async () => {
    await savePost({ title: 'Other' }, one.id, boss.id);
    expect(left()).toEqual([]);
    await page('h/two/', () => findPost(two.id));
    await saveTerm({ taxonomy: 'category', name: 'C' });
    expect(left()).toEqual([]);
  });
  it('follow fields of an entry when they were read', async () => {
    await page('h/two/', () => all('SELECT name, value FROM {post_meta} WHERE post_id = ?', one.id));
    await savePost({ meta: { price: 5 } }, one.id, boss.id);
    expect(left()).toEqual([]);
  });
  it('know about a change made while they were being built, and about changes of other processes', async () => {
    const start = startPage();
    await notingReads(start.marks, () => findPost(two.id));
    await savePost({ content: '<p>late</p>' }, two.id, boss.id);
    await keepPage('h/two/', html('old'), false, start);
    expect(cachedPage('h/two/')).toBeNull();
    await page('h/two/', () => findPost(two.id));
    await insert('options', { name: 'content_change_x1', value: JSON.stringify([`post:${two.id}`]) });
    expect(cachedPage('h/two/')).not.toBeNull();
    await loadOptions();
    expect(cachedPage('h/two/')).toBeNull();
  });
  it('come back from the disk after a restart, and an old copy is shown while a new one is made', async () => {
    (globalThis as any).__pressaPages = undefined;
    const kept = keptPage('h/two/')!;
    expect([await kept.response.text(), kept.response.headers.get('x-pressa-cache'), kept.old]).toEqual(['h/two/', 'hit, disk', false]);
    vi.useFakeTimers({ now: Date.now() + 15 * 6e4, toFake: ['Date'] });
    expect(keptPage('h/two/')!.old).toBe(true);
    vi.setSystemTime(Date.now() + 60 * 6e4);
    expect(keptPage('h/two/')).toBeNull();
    vi.useRealTimers();
    expect(listPages().map((item) => item.key)).not.toContain('h/two/');
  });
  it('become one change after many small ones', async () => {
    for (let index = 0; index < 45; index++) await savePost({ content: `<p>${index}</p>` }, one.id, boss.id);
    expect((await all("SELECT name FROM {options} WHERE name LIKE 'content!_change!_%' ESCAPE '!'")).length).toBeLessThan(10);
    expect(cachedPage('h/one/')).toBeNull();
  });
  it('are swept from the disk when nobody will see them', () => {
    const folder = dataDir('pages');
    expect(sweepPages()).toBe(0);
    for (const item of listPages()) expect(item.current).toBe(true);
    const name = path.join(folder, 'old.page');
    writeFileSync(name, 'x');
    utimesSync(name, new Date(0), new Date(0));
    expect(sweepPages()).toBe(1);
  });
  it('treat parameters, addresses and cookies as the owner wants', async () => {
    const ask = (address: string, headers = {}) => {
      const url = new URL(address, 'https://a.example');
      return pagePlace(new Request(url, { headers: { host: 'a.example', ...headers } }), url);
    };
    expect(await ask('/a/?utm_source=x&fbclid=2')).toEqual({ key: 'a.example/a/', reason: '', keep: false });
    expect((await ask('/a/?city=x')).reason).toBe('params');
    await setOption('cache_params', 'city, sort');
    expect((await ask('/a/?sort=1&city=x')).key).toBe((await ask('/a/?city=x&sort=1')).key);
    await setOption('cache_skip_paths', '/calc/*\n/x');
    expect([(await ask('/calc/big/')).reason, (await ask('/x/')).reason, (await ask('/xy/')).reason]).toEqual(['path', 'path', '']);
    await setOption('cache_skip_cookies', 'mine_*');
    expect([
      (await ask('/a/', { cookie: 'b=1; mine_2=1' })).reason,
      (await ask('/a/', { cookie: 'pressa_session=1' })).reason,
      (await ask('/a/', { cookie: 'other=1' })).reason,
    ]).toEqual(['cookie', 'cookie', '']);
    expect(await pageKey(new Request('https://a.example/a/', { headers: { host: 'a.example' } }), new URL('https://a.example/a/'))).toBe(
      'a.example/a/',
    );
    expect([fits('/a*', '/abc/'), fits('/a.c', '/abc')]).toEqual([true, false]);
  });
});
it('reads from a query what a page depends on', () => {
  const rows = [{ id: 3 }, { id: 5 }];
  expect(marksOf('SELECT p.* FROM {posts} p WHERE p.id IN (?, ?)', [], rows)).toEqual(['post:3', 'post:5']);
  expect(marksOf('SELECT * FROM {posts} WHERE a = ? ORDER BY updated_at', [], rows)).toEqual(['post:*']);
  expect(marksOf('SELECT p.id FROM {posts} p WHERE p.status = ?', [], rows)).toEqual([]);
  expect(marksOf('SELECT COUNT(*) FROM {comments} WHERE post_id = ? AND status = 1', [7], [])).toEqual(['comment:7']);
  expect(marksOf('SELECT 1 FROM {unknown}', [], [])).toEqual(['*']);
  expect(
    marksOf(
      'SELECT id, name, (SELECT COUNT(*) FROM {identities} WHERE user_id = {users}.id) AS external, (SELECT COUNT(*) FROM {two_factor} WHERE user_id = {users}.id) AS two_factor FROM {users} WHERE id = ?',
      [1],
      [{ id: 1 }],
    ),
  ).toEqual([]);
});
it('sends pages compressed and spares those a browser has', async () => {
  const answer = (): Response =>
    new Response('<p>żółw</p>'.repeat(300), { headers: { 'Content-Type': 'text/html', 'X-Pressa-Cache': 'hit, memory' } });
  const ask = (headers = {}): Request => new Request('https://a.example/', { headers });
  const packed = await pack(ask({ 'accept-encoding': 'gzip' }), answer());
  expect(gunzipSync(Buffer.from(await packed.clone().arrayBuffer())).toString()).toBe(await answer().text());
  expect((await pack(ask({ 'accept-encoding': 'gzip, br' }), answer())).headers.get('content-encoding')).toBe('br');
  expect((await pack(ask({ 'accept-encoding': 'br;q=0, gzip' }), answer())).headers.get('content-encoding')).toBe('gzip');
  const again = await pack(ask({ 'if-none-match': packed.headers.get('etag')! }), answer());
  expect([again.status, await again.text()]).toEqual([304, '']);
  const personal = new Response('<p>secret</p>'.repeat(300), { headers: { 'Content-Type': 'text/html' } });
  expect(await pack(ask({ 'accept-encoding': 'gzip' }), personal)).toBe(personal);
});

describe('networks in front of the site', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('hear about changes in one request, and about everything when there is too much', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return Response.json({ success: true });
    });
    await setOption('edge', 'cloudflare');
    await setOption('edge_zone', 'a'.repeat(32));
    await setOption('edge_token', encrypt('key'));
    // A new network starts empty.
    await flushEdge();
    await run('DELETE FROM {jobs}');
    purgeEdge(['/a/']);
    purgeEdge(['/b/', '/a/']);
    await flushEdge();
    const [job] = await all("SELECT data FROM {jobs} WHERE kind = 'edge'");
    expect(JSON.parse(job.data)).toEqual({ paths: ['/a/', '/b/'] });
    expect(await clearEdge(['/a/', '/b/'])).toBe(1);
    expect(JSON.parse(calls[0].init.body as string).files).toHaveLength(2);
    expect((calls[0].init.headers as any).Authorization).toBe('Bearer key');
    await clearEdge(null);
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ purge_everything: true });
    await setOption('edge', 'url');
    await setOption('edge_url', 'https://hook.example/');
    await clearEdge(['/a/']);
    expect([calls[2].url, (calls[2].init.headers as any)['X-Pressa-Signature']]).toEqual([
      'https://hook.example/',
      expect.stringMatching(/^sha256=[a-f0-9]{64}$/),
    ]);
    vi.stubGlobal('fetch', async () => new Response('{"errors":[{"message":"bad token"}]}', { status: 403 }));
    await expect(clearEdge(null)).rejects.toThrow('bad token');
  });
  it('are recognised by their headers', () => {
    expect(foreignLayers(new Headers({ 'cf-cache-status': 'HIT', server: 'cloudflare' }))).toEqual([
      { name: 'Cloudflare', clue: 'cf-cache-status: HIT', keeps: true },
    ]);
    expect(foreignLayers(new Headers({ server: 'cloudflare' }))[0].keeps).toBe(false);
    expect(foreignLayers(new Headers({ 'x-varnish': '123 456' }))[0]).toMatchObject({ name: 'Varnish', keeps: true });
    expect(foreignLayers(new Headers({ server: 'nginx' }))).toEqual([]);
  });
});

describe('pictures', () => {
  const noise = (width: number, height: number): Promise<Buffer> =>
    sharp({ create: { width, height, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 40 } } })
      .jpeg({ quality: 97 })
      .toBuffer();
  const sky = (width: number, height: number): Promise<Buffer> =>
    sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><linearGradient id="g" y2="1" x2="0"><stop stop-color="#5af"/><stop offset="1" stop-color="#fff"/></linearGradient><rect width="100%" height="100%" fill="url(#g)"/></svg>`,
      ),
    )
      .jpeg({ quality: 97 })
      .toBuffer();
  const add = (bytes: Buffer, name = 'a.jpg'): Promise<Media> => storeFile(name, bytes, boss.id);
  const AVIF = 'image/avif,image/webp,*/*';
  it('get the quality they need, a drawing for the start and a lighter format when it is ready', async () => {
    const calm = await examine(await add(await sky(1600, 900)));
    expect(calm.quality).toBeLessThan(await bestQuality(await noise(800, 600)));
    expect(calm.outline).toMatch(/^data:image\/webp;base64,/);
    expect(calm.outline!.length).toBeLessThan(700);
    const first = (await pictureFor(calm, 'medium', AVIF))!;
    expect([first.mime, first.final]).toEqual(['image/webp', false]);
    await picturesReady();
    const second = (await pictureFor(calm, 'medium', AVIF))!;
    expect(second.final).toBe(true);
    expect((await pictureFor(calm, 'medium', 'image/webp'))!.mime).toBe('image/webp');
    expect(statSync(second.file).size).toBeLessThanOrEqual(statSync(first.file).size);
    const tag = await imageTag(calm.id, { sizes: '50vw' });
    expect(tag).toContain('sizes="auto, 50vw"');
    expect(tag).toContain('data-soft');
  });
  it('compare like the eye', () => {
    const one = new Uint8Array(64 * 64).map((_, index) => (index * 7) % 255);
    expect(likeness(one, one, 64, 64)).toBeCloseTo(1);
    expect(
      likeness(
        one,
        one.map((value) => 255 - value),
        64,
        64,
      ),
    ).toBeLessThan(0.2);
  });
  it('in a text learn their sizes', async () => {
    const media = await add(await sky(1600, 900));
    const done = await finishPictures(`<p><img src="${mediaUrl(media)}" alt="" loading="lazy"><img src="/uploads/none.jpg"></p>`);
    expect(done).toMatch(/srcset="[^"]+\?size=thumbnail 320w, [^"]+ 1600w" sizes="auto, /);
    expect(done).toContain('width="1600" height="900"');
    expect(done).toContain('<img src="/uploads/none.jpg">');
  });
  it('carry a watermark for visitors while the file stays clean', async () => {
    const mark = await add(
      await sharp({ create: { width: 200, height: 100, channels: 4, background: '#ff0000' } })
        .png()
        .toBuffer(),
      'mark.png',
    );
    const media = await add(await sky(1600, 900));
    const before = readFileSync(path.join(dataDir('uploads'), media.file));
    await setOption('mark_image', mark.id);
    await setOption('mark_opacity', 100);
    await setOption('image_look', 'v2');
    const file = (await markedOriginal(media))!;
    const corner = await sharp(file).extract({ left: 1500, top: 830, width: 10, height: 10 }).raw().toBuffer();
    expect(corner[0]).toBeGreaterThan(200);
    expect(corner[1]).toBeLessThan(60);
    expect(await markedOriginal(mark)).toBeNull();
    expect(readFileSync(path.join(dataDir('uploads'), media.file)).equals(before)).toBe(true);
    expect(await imageTag(media.id)).not.toContain('1600w');
    expect(freshAddresses(`<img src="${mediaUrl(media, 'large')}">`)).toContain('&amp;v=v2');
  });
  it('lose weight and can get it back', async () => {
    const heavy = await add(await noise(3000, 2000), 'phone.jpg');
    const small = await add(await sky(300, 200), 'small.jpg');
    const plan = await expectedSavings();
    expect([plan.files, plan.sample[0].id]).toEqual([1, heavy.id]);
    expect(plan.saved).toBeGreaterThan(heavy.bytes * 0.15);
    const state: Record<string, any> = {};
    while (!(await slimAll(state, 0, async () => undefined)));
    const slim = (await findMedia(heavy.id))!;
    expect([slim.width, slim.file, hasOriginal(slim), slim.original_bytes]).toEqual([2560, heavy.file, true, heavy.bytes]);
    expect((await findMedia(small.id))!.bytes).toBe(small.bytes);
    expect((await expectedSavings()).files).toBe(0);
    await bringOriginal(slim);
    const back = (await findMedia(heavy.id))!;
    expect([back.width, back.bytes, hasOriginal(back)]).toEqual([3000, heavy.bytes, false]);
    expect((await expectedSavings()).files).toBe(0);
  });
  it('are prepared ahead and keep to their space, the unseen ones going first', async () => {
    const media = await add(await sky(1600, 900));
    const state: Record<string, any> = {};
    while (!(await prepareAll(state, 0, async () => undefined)));
    const seen = (await pictureFor(media, 'thumbnail'))!.file;
    const other = (await pictureFor(media, 'large'))!.file;
    utimesSync(other, new Date(0), new Date(0));
    expect(sweepPictures(statSync(seen).size + 200_000 - 1)).toBeGreaterThanOrEqual(0);
    utimesSync(seen, new Date(Date.now() + 1000), new Date(Date.now() + 1000));
    sweepPictures(statSync(seen).size);
    expect([existsSync(seen), existsSync(other)]).toEqual([true, false]);
  });
});

it('holds films and maps back until somebody wants them', async () => {
  const film =
    '<div class="embed"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Film" loading="lazy"></iframe></div>';
  const done = laterFrames(film + '<iframe src="https://other.example/x"></iframe>');
  expect(done).toContain('data-src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"');
  expect(done).toContain('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"');
  expect(done).toContain(posterUrl('youtube', 'dQw4w9WgXcQ').replace('&', '&amp;'));
  expect(done).toContain('<iframe src="https://other.example/x"></iframe>');
  await setOption('frames_later', false);
  expect(laterFrames(film)).toBe(film);
});
it('fills the places of a page that differ from person to person', async () => {
  const api = apiFor('demo');
  api.addLivePart('basket', ({ user }, argument) => `<b>${user?.name ?? 'nobody'} ${argument}</b>`);
  api.addLivePart('broken', () => {
    throw new Error('x');
  });
  expect(livePart('demo/basket', '0', 'a"b')).toBe('<span data-use="live" data-part="demo/basket" data-argument="a&quot;b">0</span>');
  const silent = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const visit = { request: new Request('https://a.example/'), user: null, path: '/' };
  expect(
    await liveParts(
      [
        { name: 'demo/basket', argument: '1' },
        { name: 'demo/broken', argument: '' },
        { name: 'nope/x', argument: '' },
      ],
      visit,
    ),
  ).toEqual(['<b>nobody 1</b>', null, null]);
  silent.mockRestore();
  stopPlugin('demo');
  expect(await liveParts([{ name: 'demo/basket', argument: '' }], visit)).toEqual([null]);
});

describe('weight', () => {
  it('counts what a phone takes', () => {
    expect(pickSource('<img src="/a.jpg" srcset="/a.jpg?size=s 320w, /a.jpg?size=m 800w, /a.jpg 3000w">')).toBe('/a.jpg?size=m');
    expect(pickSource('<img src="/a.jpg?x=1&amp;y=2">')).toBe('/a.jpg?x=1&y=2');
    expect(
      fontsOf(
        '@font-face{src:url(a.woff2);unicode-range:U+0400-04FF}@font-face{src:url("b.woff2") format("woff2");unicode-range:U+0000-00FF,U+0131}@font-face{src:url(c.woff2)}',
      ),
    ).toEqual(['b.woff2', 'c.woff2']);
    expect(Math.round(carbonOf(1e9))).toBe(149);
  });
  it('says what to change first', () => {
    const weight: Weight = {
      path: '/',
      made: now(),
      total: 9e6,
      first: 1e6,
      parts: [
        { kind: 'picture', url: '/uploads/big.jpg', bytes: 3e6, owner: '', later: true },
        { kind: 'script', url: 'https://ads.example/a.js', bytes: 9e4, owner: 'ads.example', later: false },
        { kind: 'script', url: '/_astro/a.js', bytes: 9e4, owner: '', later: false },
      ],
    };
    expect(tips([weight, { ...weight, path: '/b/' }]).map((tip) => [tip.what, tip.name, tip.pages])).toEqual([
      ['picture', '/uploads/big.jpg', 2],
      ['script', 'ads.example', 2],
    ]);
  });
});
it('remembers slow queries without the data given to them', () => {
  clearSlow();
  noteSlow('SELECT * FROM {posts} WHERE id IN (?, ?, ?)', 250, 'shop');
  noteSlow('SELECT * FROM {posts} WHERE id IN (?, ?)', 150, 'shop');
  noteSlow('SELECT 1', 5, 'core');
  expect(slowQueries()).toEqual([
    { sql: 'SELECT * FROM {posts} WHERE id IN (?…)', owner: 'shop', times: 2, total: 400, longest: 250, last: expect.any(String) },
  ]);
});
it('finds the quiet time of the site and works then', async () => {
  await setOption('timezone', 'UTC');
  expect(quietHour()).toBe(3);
  for (let hour = 0; hour < 24; hour++)
    for (let index = 0; index < (hour === 13 || hour === 14 ? 1 : 15); index++)
      await insert('vitals', {
        path: '/',
        metric: 'server',
        value: 1,
        created_at: `2026-01-05T${String(hour).padStart(2, '0')}:10:00.000Z`,
      });
  expect(await findQuiet()).toBe(13);
  expect(nextQuiet(new Date('2026-01-05T13:30:00Z'))).toBe('2026-01-06T13:00:00.000Z');
  const task = addTask('late', 'L', () => 'x', 'test').nightly(75);
  expect(task.expression).toBe('15 14 * * *');
  await setOption('quiet_hour', '23');
  expect(task.expression).toBe('15 0 * * *');
  removeTasks('test');
});
it('lets a forgotten copy for tests rest', async () => {
  noteVisit();
  const later = new Date(Date.now() + 3 * 864e5);
  expect(isResting(later)).toBe(false);
  await setOption('environment', 'test');
  expect(isResting(later)).toBe(true);
  expect(await runDue(later)).toEqual([]);
  expect(isResting()).toBe(false);
});
it('does not renew every page because of parts of the site and counted categories', () => {
  expect(
    marksOf(
      'SELECT p.*, m.name AS meta_name, m.value AS meta_value FROM {posts} p JOIN {post_meta} m ON m.post_id = p.id WHERE p.type = ?',
      [],
      [{ id: 9 }],
    ),
  ).toEqual(['post:9', 'meta:9']);
  expect(
    marksOf(
      'SELECT t.*, (SELECT COUNT(*) FROM {term_links} l JOIN {posts} p ON p.id = l.post_id WHERE l.term_id = t.id) AS posts FROM {terms} t',
      [],
      [],
    ),
  ).toEqual([]);
});
describe('large sites', () => {
  it('count entries of a category once until something published changes', async () => {
    watchContent();
    const news = await saveTerm({ taxonomy: 'category', name: 'News' });
    const inner = await saveTerm({ taxonomy: 'category', name: 'Local', parent_id: news });
    const one = await savePost({ status: 'publish', title: 'A', terms: { category: [inner] } }, undefined, boss.id);
    await savePost({ status: 'draft', title: 'B', terms: { category: [inner] } }, undefined, boss.id);
    const counts = async (): Promise<number[]> =>
      (await terms('category', null)).filter((term) => [news, inner].includes(term.id)).map((term) => term.posts!);
    expect((await counts()).sort()).toEqual([0, 1]);
    expect((await queryPosts({ term: news })).total).toBe(1);
    await savePost({ status: 'draft' }, one.id, boss.id);
    expect(await counts()).toEqual([0, 0]);
    expect((await queryPosts({ term: news })).total).toBe(0);
  });
  it('keep the map of the site and renew it after every change, a change of the text alone too', async () => {
    watchContent();
    const one = await savePost({ status: 'publish', title: 'Mapa', content: '<p>a</p>' }, undefined, boss.id);
    const first = await sitemap();
    expect(first).toContain('/mapa/');
    expect(await sitemap()).toBe(first);
    await savePost({ content: '<p><img src="/uploads/nowy.jpg" alt=""></p>' }, one.id, boss.id);
    expect(await sitemap()).toContain('nowy.jpg');
    await savePost({ meta: { seo_noindex: true } }, one.id, boss.id);
    expect(await sitemap()).not.toContain('/mapa/');
  });
  it('get a list of maps, where every entry stands once', async () => {
    const add = async (count: number, from: number): Promise<void> => {
      for (let index = 0; index < count; index++)
        await insert('posts', {
          type: 'post',
          status: 'publish',
          title: `N${from + index}`,
          slug: `n-${from + index}`,
          content: '',
          excerpt: '',
          closed: '',
          language: 'pl',
          published_at: now(),
          created_at: now(),
          updated_at: now(),
        });
    };
    await add(3, 0);
    expect(await sitemap()).toContain('<urlset');
    expect(await sitemapPart(1)).toBeNull();
    await transaction(() => add(PART + 5, 3));
    const list = await sitemap();
    expect(list).toContain('<sitemapindex');
    expect([...list.matchAll(/<loc>/g)]).toHaveLength(3);
    const [first, second] = [(await sitemapPart(1))!, (await sitemapPart(2))!];
    expect([...first.matchAll(/<url>/g)].length + [...second.matchAll(/<url>/g)].length).toBe(PART + 8);
    expect(second).toContain(`/n-${PART + 7}/`);
    expect(await sitemapPart(3)).toBeNull();
  });
});
it('asks itself also where the hosting gives a socket and a secret instead of a port', async () => {
  const place =
    process.platform === 'win32' ? `\\\\.\\pipe\\pressa-test-${process.pid}` : path.join(tmpdir(), `pressa-test-${process.pid}.sock`);
  const seen: Record<string, unknown>[] = [];
  const server = createServer((request, response) => {
    seen.push({ url: request.url, host: request.headers.host, secret: request.headers['x-pressa-secret'] });
    response.writeHead(200, { 'X-One': '1' }).end('page');
  });
  await new Promise<void>((resolve) => {
    server.listen(place, resolve);
  });
  vi.stubEnv('PRESSA_LISTEN', place);
  vi.stubEnv('PRESSA_SECRET', 'quiet');
  try {
    const answer = await askSelf('/a/?b=1', { host: 'a.example' });
    expect([answer.status, answer.body.toString(), answer.headers.get('x-one')]).toEqual([200, 'page', '1']);
    expect(seen).toEqual([{ url: '/a/?b=1', host: 'a.example', secret: 'quiet' }]);
  } finally {
    vi.unstubAllEnvs();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});
