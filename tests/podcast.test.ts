import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { check, coverJpeg, episodesOf, feedGuid, feedXml, personKey, personOf, showsOf } from '../plugins/podcast/feed.ts';
import { copiesOf, dropCopies, makeCopies, posterFile, sizeOf } from '../plugins/podcast/film.ts';
import { notePlay, playSums } from '../plugins/podcast/plays.ts';
import { tidy, transcribe } from '../plugins/podcast/speech.ts';
import { readFeed } from '../plugins/podcast/move.ts';
import { cut, readCues, secondsFrom, secondsOf, toVtt } from '../plugins/podcast/sound.ts';
import { all } from '../src/core/db.ts';
import { findMedia, storeFile, type Media } from '../src/core/media.ts';
import * as outside from '../src/core/outside.ts';
import { runJobs } from '../src/core/queue.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { meta, permalink, savePost, type Post } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
let cover: Media;
/** Silence in frames of 128 kb/s at 44.1 kHz, each of 26 thousandths of a second. */
const frame = (): Buffer => {
  const one = Buffer.alloc(417);
  one.set([0xff, 0xfb, 0x90, 0x00]);
  return one;
};
const sound = (seconds: number): Buffer => Buffer.concat(Array.from({ length: Math.round((seconds * 44100) / 1152) }, frame));
const tool = ((): boolean => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
beforeEach(async () => {
  await freshSite();
  stopPlugin('podcast');
  await setOption('active_plugins', []);
  await setOption('site_url', 'https://example.com');
  boss = await account('boss', 'administrator');
  cover = await storeFile(
    'okladka.png',
    await sharp({ create: { width: 1600, height: 1500, channels: 4, background: '#1f45d8' } })
      .png()
      .toBuffer(),
    boss.id,
  );
  await setOption('plugin_podcast', {
    shows: [
      {
        name: 'Rozmowy & dźwięki',
        slug: 'rozmowy',
        about: 'Rozmowy o dźwiękach i ciszy.',
        author: 'Ola',
        email: 'ola@example.com',
        cover: cover.id,
        category: 'Arts',
        language: 'pl',
      },
      { name: 'Drugi', slug: 'drugi' },
    ],
  });
  await togglePlugin('podcast', true);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await setOption('active_plugins', []);
  syncPlugins();
});
const settled = (): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, 120);
  });
async function episode(title: string, more: { meta?: object; closed?: string; seconds?: number } = {}): Promise<Post> {
  const file = await storeFile(`${title}.mp3`, sound(more.seconds ?? 20), boss.id);
  const post = await savePost({
    type: 'odcinek',
    status: 'publish',
    title,
    content: '<p>Opis <a href="/x/">link</a><script>x()</script></p>',
    author_id: boss.id,
    ...(more.closed ? { closed: more.closed } : {}),
    meta: { pc_file: file.id, ...more.meta },
  });
  await settled();
  return post;
}
const call = async (
  place: string,
  {
    user = null,
    headers = {},
    address = '1.1.1.1',
    query = '',
  }: { user?: User | null; headers?: Record<string, string>; address?: string; query?: string } = {},
): Promise<Response> => {
  const url = new URL(`https://example.com/pressa/podcast/${place}${query}`);
  return pluginRoute(`podcast/${place}`)!({
    request: new Request(url, { headers: { 'user-agent': 'Overcast/3.0', ...headers } }),
    url,
    user,
    address,
    sure: false,
  });
};

describe('recordings', () => {
  it('say how long they play, whatever stands before the sound', () => {
    const tag = Buffer.alloc(10 + 300);
    tag.write('ID3');
    tag[3] = 4;
    tag[8] = 2;
    tag[9] = 44;
    expect([
      secondsOf(sound(20)),
      secondsOf(Buffer.concat([tag, sound(20)])),
      secondsOf(Buffer.from('to nie dźwięk')),
      secondsOf(Buffer.alloc(0)),
    ]).toEqual([20, 20, 0, 0]);
    const xing = frame();
    xing.write('Xing', 36, 'latin1');
    xing[43] = 1;
    xing.writeUInt32BE(Math.round((3600 * 44100) / 1152), 44);
    expect(secondsOf(Buffer.concat([xing, sound(2)]))).toBe(3600);
  });
  it('are cut between frames, and nothing is lost', () => {
    const whole = sound(30);
    const parts = cut(whole, 100_000);
    expect([
      Buffer.concat(parts.map((part) => part.bytes)).equals(whole),
      parts.every((part) => part.bytes.length <= 100_000),
      parts.length,
    ]).toEqual([true, true, 5]);
    expect(parts[1].from).toBeCloseTo((Math.floor(100_000 / 417) * 1152) / 44100, 3);
  });
  it.runIf(tool)('of real programs are measured as those programs measure them', () => {
    const folder = path.resolve('data/.podcast-test');
    mkdirSync(folder, { recursive: true });
    for (const [name, args] of [
      ['vbr.mp3', ['-q:a', '5']],
      ['cbr.mp3', ['-b:a', '64k', '-ac', '1', '-write_xing', '0']],
      ['low.mp3', ['-ar', '22050', '-b:a', '32k', '-write_xing', '0']],
      ['a.m4a', ['-c:a', 'aac']],
      ['a.wav', []],
    ] as [string, string[]][]) {
      execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=47', ...args, path.join(folder, name)], {
        stdio: 'ignore',
      });
      expect([name, Math.abs(secondsOf(readFileSync(path.join(folder, name))) - 47) <= 1]).toEqual([name, true]);
    }
  });
  it('read and write times of words', () => {
    const cues = readCues(
      '1\n00:00:01,500 --> 00:00:03,000\nCześć <i>wam</i>\n\nNOTE x\n\n01:02.000 --> 01:03.000 align:left\nDrugi\nwiersz',
    );
    expect(cues).toEqual([
      { from: 1.5, to: 3, text: 'Cześć wam' },
      { from: 62, to: 63, text: 'Drugi\nwiersz' },
    ]);
    expect(readCues(toVtt(cues))).toEqual(cues);
    expect([secondsFrom('1:02:03'), secondsFrom('12:30'), secondsFrom('90'), secondsFrom('1:99'), secondsFrom('')]).toEqual([
      3723,
      750,
      90,
      null,
      null,
    ]);
    const lines = tidy([{ from: 0, to: 10, text: 'słowo '.repeat(40) }]);
    expect([lines.every((line) => line.text.length <= 84), lines.at(-1)!.to, lines[1].from === lines[0].to]).toEqual([
      true,
      expect.closeTo(10, 5),
      true,
    ]);
  });
});

describe('feed', () => {
  it('has what the catalogues ask for', async () => {
    const post = await episode('Cisza & szum', {
      meta: {
        pc_season: 2,
        pc_number: 5,
        pc_chapters: [
          { at: '0:10', title: 'Środek' },
          { at: '0:00', title: 'Start' },
          { at: 'x', title: 'Zły' },
        ],
        pc_guests: [{ name: 'Jan <x>', role: 'gość' }],
        pc_transcript: '00:01.000 --> 00:02.000\nHej',
      },
    });
    await episode('Obcy', { meta: { pc_show: 'drugi' } });
    const feed = await feedXml(showsOf()[0]);
    for (const part of [
      '<title>Rozmowy &amp; dźwięki</title>',
      '<itunes:email>ola@example.com</itunes:email>',
      '<itunes:category text="Arts"/>',
      `<guid isPermaLink="false">${post.uuid}</guid>`,
      `<enclosure url="https://example.com/pressa/podcast/play/${post.id}.mp3" length="${sound(20).length}" type="audio/mpeg"/>`,
      '<itunes:duration>20</itunes:duration>',
      '<itunes:season>2</itunes:season>',
      '<itunes:episode>5</itunes:episode>',
      'Jan &lt;x&gt;',
      'type="text/vtt"',
      `/pressa/podcast/cover/${cover.id}.jpg`,
      'href="https://example.com/x/"',
    ])
      expect(feed).toContain(part);
    expect([feed.includes('Obcy'), feed.includes('x()')]).toEqual([false, false]);
    expect(await (await call(`chapters/${post.id}.json`)).json()).toEqual({
      version: '1.2.0',
      chapters: [
        { startTime: 0, title: 'Start' },
        { startTime: 10, title: 'Środek' },
      ],
    });
    expect(await (await call(`transcript/${post.id}.vtt`)).text()).toContain('WEBVTT');
    // The example from the specification of Podcasting 2.0.
    expect(feedGuid('https://podnews.net/rss')).toBe('9b024349-ccf0-5f69-a609-6b82873eab3c');
  });
  it('gives a cover the size and colours Apple takes, and warns before anybody is refused', async () => {
    const info = await sharp(await coverJpeg(cover)).metadata();
    expect([info.format, info.width, info.height, info.hasAlpha, info.space]).toEqual(['jpeg', 1500, 1500, false, 'srgb']);
    expect((await call('cover/9999.jpg')).status).toBe(404);
    expect((await check(showsOf()[0])).filter((note) => !note.good).map((note) => note.text)).toEqual([
      'Opublikuj co najmniej jeden odcinek dla wszystkich.',
    ]);
    await episode('A');
    expect((await check(showsOf()[0])).every((note) => note.good)).toBe(true);
    expect((await check(showsOf()[1])).filter((note) => !note.good).length).toBeGreaterThan(3);
  });
  it('keeps episodes for supporters away from everybody else, also in the library', async () => {
    const post = await episode('Dla wspierających', { closed: 'role:editor' });
    const [ola, jan] = [await account('ola', 'editor'), await account('jan', 'subscriber')];
    expect((await findMedia(Number((await meta(post.id)).pc_file)))!.access).toBe('link');
    const show = showsOf()[0];
    expect([
      (await feedXml(show)).includes('Dla wspierających'),
      (await feedXml(show, jan, 'k')).includes('Dla wspierających'),
      (await feedXml(show, ola, 'k')).includes('Dla wspierających'),
    ]).toEqual([false, false, true]);
    const play = async (more: Parameters<typeof call>[1]): Promise<number> => (await call(`play/${post.id}.mp3`, more)).status;
    expect([
      await play({}),
      await play({ user: jan }),
      await play({ user: ola }),
      await play({ query: `?key=${await personKey(ola)}` }),
      await play({ query: `?key=${await personKey(jan)}` }),
      await play({ query: `?key=${ola.id}.zly` }),
    ]).toEqual([403, 403, 302, 302, 403, 403]);
    expect((await call(`play/${post.id}.mp3`, { user: ola })).headers.get('location')).toContain('key=');
    expect([
      await personOf(await personKey(ola)),
      await personOf((await personKey(ola)).replace(/^\d+/, '1')),
      (await call('feed/rozmowy.xml', { query: '?key=1.x' })).status,
    ]).toEqual([ola.id, ola.id === 1 ? 1 : 0, 404]);
    expect((await call('feed/rozmowy.xml', { query: `?key=${await personKey(ola)}` })).headers.get('cache-control')).toContain('no-store');
  });
});

it('counts one play for a person and a day, and none for programs that only look', async () => {
  const post = await episode('A');
  const ask = (more: Record<string, string> = {}, address = '1.1.1.1', day = '2026-05-01'): Promise<boolean> =>
    notePlay(post.id, new Request('https://x/', { headers: { 'user-agent': 'AppleCoreMedia/1.0', ...more } }), address, day);
  expect([
    await ask(),
    await ask(),
    await ask({ range: 'bytes=5000-' }, '2.2.2.2'),
    await ask({ range: 'bytes=0-1' }, '2.2.2.2'),
    await ask({ range: 'bytes=0-' }, '2.2.2.2'),
    await ask({ 'user-agent': 'Googlebot/2.1' }, '3.3.3.3'),
    await ask({}, '1.1.1.1', '2026-05-02'),
  ]).toEqual([true, false, false, false, true, false, true]);
  expect(await all('SELECT day, app, plays FROM {pc_plays} ORDER BY day')).toEqual([
    { day: '2026-05-01', app: 'Apple Podcasts', plays: 2 },
    { day: '2026-05-02', app: 'Apple Podcasts', plays: 1 },
  ]);
  await notePlay(post.id, new Request('https://x/', { headers: { 'user-agent': 'Mozilla/5.0 Chrome' } }), '9.9.9.9');
  expect(await playSums(7)).toMatchObject({ total: 1, apps: [{ name: 'web', plays: 1 }], episodes: [{ title: 'A', plays: 1, week: 1 }] });
  expect(JSON.stringify(await all('SELECT * FROM {pc_plays}'))).not.toContain('9.9.9.9');
});

it('writes down speech in parts, goes on after a break, and says why it cannot', async () => {
  await setOption('plugin_podcast', {
    ...option<object>('plugin_podcast', {}),
    speech_url: 'https://speech.example/v1/',
    speech_key: encrypt('klucz'),
  });
  const asked: { url: string; key: string; model: string; size: number }[] = [];
  let fails = false;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const form = init.body as FormData;
    asked.push({
      url,
      key: (init.headers as Record<string, string>).Authorization,
      model: String(form.get('model')),
      size: (form.get('file') as File).size,
    });
    return fails && asked.length === 2
      ? Response.json({ error: { message: 'busy' } }, { status: 503 })
      : Response.json({ segments: [{ start: 1, end: 2, text: ' Dzień dobry ' }] });
  });
  await setOption('upload_max_mb', 100);
  const large = await storeFile('dlugi.mp3', sound(1700), boss.id);
  fails = true;
  const state: Record<string, any> = {};
  await expect(transcribe(large, 'pl', state, async () => undefined)).rejects.toThrow('busy');
  expect(state.next).toBe(1);
  const cues = readCues(await transcribe(large, 'pl', state, async () => undefined));
  expect([asked.length, asked[0].url, asked[0].key, asked[0].model, asked.every((one) => one.size <= 24 * 1048576)]).toEqual([
    3,
    'https://speech.example/v1/audio/transcriptions',
    'Bearer klucz',
    'whisper-1',
    true,
  ]);
  expect([cues.length, cues[0].from, cues[1].from > 1500]).toEqual([2, 1, true]);
  vi.stubGlobal('fetch', async () => Response.json({ text: 'bez czasu' }));
  await expect(transcribe(await storeFile('a.mp3', sound(2), boss.id), 'pl', {}, async () => undefined)).rejects.toThrow(
    'nie podaje czasu',
  );
});

it.runIf(tool)(
  'makes smaller copies of a film, level or upright, and removes them with it',
  async () => {
    const folder = path.resolve('data/.podcast-test');
    mkdirSync(folder, { recursive: true });
    for (const [size, heights, shown] of [
      ['1280x720', [480], '854x480'],
      ['720x1280', [480], '480x854'],
    ] as const) {
      const file = path.join(folder, `${size}.mp4`);
      execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=15:duration=2`, '-pix_fmt', 'yuv420p', file], {
        stdio: 'ignore',
      });
      const media = await storeFile(`${size}.mp4`, readFileSync(file), boss.id);
      expect(await makeCopies(media, async () => undefined)).toBe(1);
      expect([copiesOf(media.id), !!posterFile(media.id)]).toEqual([heights, true]);
      const out = path.join(folder, 'copy.mp4');
      writeFileSync(out, Buffer.from(await (await call(`film/${media.id}-480.mp4`)).arrayBuffer()));
      const made = (await sizeOf(out))!;
      expect(`${made.width}x${made.height}`).toBe(shown);
      const piece = await call(`film/${media.id}-480.mp4`, { headers: { range: 'bytes=10-19' } });
      expect([piece.status, (await piece.arrayBuffer()).byteLength, (await call(`film/${media.id}-720.mp4`)).status]).toEqual([
        206, 10, 404,
      ]);
      await setOption('plugin_podcast', { ...option<object>('plugin_podcast', {}), films: true });
      const html = await contentHtml(
        await savePost({
          type: 'page',
          status: 'publish',
          title: size,
          content: `<figure class="block-video"><video src="/uploads/${media.file}" controls preload="metadata"></video></figure>`,
        }),
      );
      expect(html).toMatch(
        new RegExp(`preload="none" poster="/pressa/podcast/film/${media.id}.jpg" src="/pressa/podcast/film/${media.id}-480.mp4"`),
      );
      dropCopies(media.id);
      expect(copiesOf(media.id)).toEqual([]);
    }
  },
  60_000,
);

describe('a podcast next to a larger one', () => {
  it('has its own episodes, however many the other one has published since', async () => {
    const old = await episode('Stary odcinek', { meta: { pc_show: 'drugi' } });
    await savePost({ published_at: '2020-01-01T10:00:00.000Z' }, old.id);
    for (let at = 0; at < 4; at++) await episode(`Nowy ${at}`);
    const [first, second] = showsOf();
    expect((await episodesOf(second, 2)).map((one) => one.post.title)).toEqual(['Stary odcinek']);
    expect((await episodesOf(first, 2)).length).toBe(2);
    expect(await feedXml(second)).toContain('Stary odcinek');
  });
});

it('puts the player on the page of an episode also when the site stands in a folder', async () => {
  await setOption('site_url', 'https://example.com/blog');
  const post = await episode('W folderze');
  const url = new URL(`https://example.com${new URL(await permalink(post), 'https://example.com').pathname}`);
  const html = await duringVisit({ request: new Request(url), url, user: null, address: '' }, () => contentHtml(post));
  expect(html).toContain('data-pc=');
});

it('counts a play on the day clocks of the site show', async () => {
  await setOption('timezone', 'Pacific/Auckland');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-10T20:00:00Z') });
  try {
    const post = await episode('Nocny');
    await notePlay(post.id, new Request('https://x/', { headers: { 'user-agent': 'Overcast/3' } }), '5.5.5.5');
    expect((await all('SELECT day FROM {pc_plays}')).map((row) => row.day)).toEqual(['2026-06-11']);
    const sums = await playSums(7);
    expect([sums.total, sums.days.length, sums.days.at(-1)]).toEqual([1, 7, { day: '2026-06-11', plays: 1 }]);
  } finally {
    vi.useRealTimers();
  }
});

/** Another server, made of a list of addresses. */
const elsewhere = (files: Record<string, Buffer | string>): ReturnType<typeof vi.spyOn> =>
  vi.spyOn(outside, 'requestOutside').mockImplementation(async (address: string) => {
    const file = files[address];
    return { status: file === undefined ? 404 : 200, statusText: '', headers: {}, body: Buffer.from(file ?? '') };
  });
const oldFeed = (more = '', items = ''): string =>
  `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Stare &amp; dobre</title><description>O dawnych czasach.</description><language>pl</language><itunes:author>Ewa</itunes:author><itunes:owner><itunes:email>ewa@example.com</itunes:email></itunes:owner><itunes:image href="https://old.example/okladka.png"/><itunes:category text="History"/><itunes:explicit>false</itunes:explicit><itunes:type>serial</itunes:type>${more}<item><title>Pierwszy</title><guid isPermaLink="false">stary-1</guid><pubDate>Mon, 05 Jan 2015 08:00:00 GMT</pubDate><content:encoded><![CDATA[<p onclick="x()">Opis <b>pierwszego</b></p><script>zle()</script>]]></content:encoded><enclosure url="https://old.example/a/1.mp3?x=1" length="9000" type="audio/mpeg"/><itunes:duration>0:20</itunes:duration><itunes:season>1</itunes:season><itunes:episode>1</itunes:episode><itunes:episodeType>trailer</itunes:episodeType><podcast:chapters url="https://old.example/1.json" type="application/json+chapters"/><podcast:transcript url="https://old.example/1.srt" type="application/x-subrip"/><podcast:person role="guest">Jan</podcast:person></item>${items}</channel></rss>`;
const second =
  '<item><title>Drugi</title><guid>stary-2</guid><description>Tekst</description><enclosure url="https://old.example/2.mp3" length="0" type="audio/mpeg"/></item>';
const screenAction = (name: string, values: Record<string, string>): Promise<string> => {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  const screen = screens().find((one) => one.plugin === 'podcast' && one.slug === 'shows')!;
  const url = new URL('https://example.com/admin/podcast/shows');
  return Promise.resolve(screen.actions![name](form, { user: boss, url, params: url.searchParams })) as Promise<string>;
};
const screenHtml = async (): Promise<string> => {
  const url = new URL('https://example.com/admin/podcast/shows');
  return screens()
    .find((one) => one.plugin === 'podcast' && one.slug === 'shows')!
    .render({ user: boss, url, params: url.searchParams });
};
const ADDRESS = 'https://old.example/feed.xml';

describe('a podcast that moves', () => {
  it('comes with its episodes, their marks and dates, and once only', async () => {
    const files = {
      [ADDRESS]: oldFeed('', second),
      'https://old.example/okladka.png': await sharp({ create: { width: 1500, height: 1500, channels: 3, background: '#333' } })
        .png()
        .toBuffer(),
      'https://old.example/a/1.mp3?x=1': sound(20),
      'https://old.example/1.json': JSON.stringify({ version: '1.2.0', chapters: [{ startTime: 5, title: 'Wstęp' }] }),
      'https://old.example/1.srt': '1\n00:00:01,000 --> 00:00:02,000\nDzień dobry\n',
    };
    elsewhere(files);
    expect(await screenAction('move', { address: ADDRESS, slug: '', status: 'publish' })).toContain('2');
    await runJobs();
    const show = showsOf().find((one) => one.slug === 'stare-dobre')!;
    expect(show).toMatchObject({ name: 'Stare & dobre', author: 'Ewa', email: 'ewa@example.com', category: 'History', serial: true });
    expect(show.cover).toBeGreaterThan(0);
    const [one, ...rest] = await episodesOf(show);
    // The second recording is not there, and the screen says so.
    expect(rest).toEqual([]);
    expect(await screenHtml()).toContain('Drugi: serwer odpowiedział 404');
    expect(one.post).toMatchObject({ title: 'Pierwszy', status: 'publish', published_at: '2015-01-05T08:00:00.000Z' });
    expect(one.post.content).toBe('<p>Opis <b>pierwszego</b></p>');
    expect(one.fields).toMatchObject({ pc_season: 1, pc_number: 1, pc_kind: 'trailer', social_to: [] });
    expect([one.chapters[0].title, one.guests[0].name, String(one.fields.pc_transcript)]).toEqual([
      'Wstęp',
      'Jan',
      expect.stringContaining('Dzień dobry'),
    ]);
    const feed = await feedXml(show);
    expect(feed).toContain('<guid isPermaLink="false">stary-1</guid>');
    expect(feed).toContain(`<podcast:guid>${feedGuid(ADDRESS)}</podcast:guid>`);
    expect(feed).toContain('<itunes:new-feed-url>https://example.com/pressa/podcast/feed/stare-dobre.xml</itunes:new-feed-url>');
    // The same address again brings only what was missing.
    vi.restoreAllMocks();
    elsewhere({ ...files, 'https://old.example/2.mp3': sound(5) });
    await screenAction('move', { address: ADDRESS, slug: 'inna' });
    await runJobs();
    expect((await episodesOf(show)).map((each) => each.post.title).sort()).toEqual(['Drugi', 'Pierwszy']);
    expect(showsOf().length).toBe(3);
  });
  it('is refused when it is locked, too large or no podcast', async () => {
    elsewhere({
      [ADDRESS]: oldFeed('<podcast:locked>yes</podcast:locked>'),
      'https://old.example/big.xml': oldFeed('', second.replace('length="0"', `length="${900 * 1048576}"`)),
      'https://old.example/blog.xml': '<rss><channel><title>x</title><item><title>a</title></item></channel></rss>',
      'https://old.example/evil.xml': '<!DOCTYPE x [<!ENTITY a "b">]><rss/>',
    });
    await expect(screenAction('move', { address: ADDRESS })).rejects.toThrow('zablokowany');
    await expect(screenAction('move', { address: 'https://old.example/big.xml' })).rejects.toThrow('900 MB');
    await expect(screenAction('move', { address: 'https://old.example/blog.xml' })).rejects.toThrow('nie ma kanału podcastu');
    await expect(screenAction('move', { address: 'https://old.example/evil.xml' })).rejects.toThrow('niedozwolone');
    await expect(screenAction('move', { address: 'https://old.example/none.xml' })).rejects.toThrow('404');
    await expect(screenAction('move', { address: 'ftp://old.example/' })).rejects.toThrow('pełny adres');
    expect(showsOf().length).toBe(2);
  });
  it('reads marks of a podcast that already has them', () => {
    const guid = '9b024349-ccf0-5f69-a609-6b82873eab3c';
    expect(readFeed(oldFeed(`<podcast:guid>${guid}</podcast:guid>`), ADDRESS).guid).toBe(guid);
  });
  it('goes away only to a feed that has its episodes, and may come back', async () => {
    const post = await episode('Nasz');
    const NEW = 'https://new.example/feed.xml';
    elsewhere({ [NEW]: oldFeed(), 'https://new.example/ours.xml': oldFeed().replace('stary-1', post.uuid) });
    expect(await feedXml(showsOf()[0])).toContain('>yes</podcast:locked>');
    await screenAction('lock', { show: 'rozmowy', open: '1' });
    expect(await feedXml(showsOf()[0])).toContain('>no</podcast:locked>');
    await expect(screenAction('leave', { show: 'rozmowy', to: NEW })).rejects.toThrow('guid');
    await expect(screenAction('leave', { show: 'nie-ma', to: NEW })).rejects.toThrow('Nie ma takiego podcastu');
    await expect(screenAction('leave', { show: 'rozmowy', to: 'https://example.com/pressa/podcast/feed/rozmowy.xml' })).rejects.toThrow(
      'obecny adres',
    );
    expect((await call('feed/rozmowy.xml')).status).toBe(200);
    await screenAction('leave', { show: 'rozmowy', to: 'https://new.example/ours.xml' });
    const gone = await call('feed/rozmowy.xml');
    expect([gone.status, gone.headers.get('location')]).toEqual([301, 'https://new.example/ours.xml']);
    // People with an address of their own have their episodes only here.
    expect((await call('feed/rozmowy.xml', { query: `?key=${await personKey(boss)}` })).status).toBe(200);
    await screenAction('stay', { show: 'rozmowy' });
    expect((await call('feed/rozmowy.xml')).status).toBe(200);
  });
});

it('changes the private address of a person, and the old one opens nothing more', async () => {
  const post = await episode('Zamknięty', { closed: 'role:editor' });
  const ola = await account('ola', 'editor');
  const before = await personKey(ola);
  const play = async (key: string): Promise<number> => (await call(`play/${post.id}.mp3`, { query: `?key=${key}` })).status;
  expect(await play(before)).toBe(302);
  const url = new URL('https://example.com/pressa/podcast/key');
  const ask = (user: User | null, method = 'POST'): Promise<Response> =>
    Promise.resolve(
      pluginRoute('podcast/key')!({
        request: new Request(url, { method, headers: { referer: 'https://example.com/moj-kanal/' } }),
        url,
        user,
        address: '',
        sure: false,
      }),
    );
  await ask(null);
  await ask(ola, 'GET');
  expect(await personKey(ola)).toBe(before);
  expect((await ask(ola)).headers.get('location')).toBe('/moj-kanal/');
  const after = await personKey(ola);
  expect([after === before, await play(before), await play(after)]).toEqual([false, 403, 302]);
  expect((await call('feed/rozmowy.xml', { query: `?key=${before}` })).status).toBe(404);
  await screenAction('revoke', { person: 'OLA' });
  expect([await play(after), await play(await personKey(ola))]).toEqual([403, 302]);
  await expect(screenAction('revoke', { person: 'nikt' })).rejects.toThrow('Nie ma konta');
});

it('writes a feed once until something changes, and never gives the key of one person to another', async () => {
  const closed = await episode('Tajny', { closed: 'role:editor' });
  const ola = await account('ola', 'editor');
  const ewa = await account('ewa', 'editor');
  const [one, two] = [await feedXml(showsOf()[0], ola, await personKey(ola)), await feedXml(showsOf()[0], ewa, await personKey(ewa))];
  expect([one.includes(await personKey(ola)), one.includes(await personKey(ewa)), two.includes(await personKey(ola))]).toEqual([
    true,
    false,
    false,
  ]);
  const first = await call('feed/rozmowy.xml');
  const etag = first.headers.get('etag')!;
  const again = await call('feed/rozmowy.xml', { headers: { 'if-none-match': `W/${etag}` } });
  expect([again.status, await again.text(), (await first.text()).includes('Tajny')]).toEqual([304, '', false]);
  await savePost({ closed: '', title: 'Jawny' }, closed.id);
  const changed = await call('feed/rozmowy.xml', { headers: { 'if-none-match': etag } });
  expect([changed.status, (await changed.text()).includes('Jawny')]).toEqual([200, true]);
});
