import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { check, coverJpeg, feedGuid, feedXml, personKey, personOf, showsOf } from '../plugins/podcast/feed.ts';
import { copiesOf, dropCopies, makeCopies, posterFile, sizeOf } from '../plugins/podcast/film.ts';
import { notePlay, playSums } from '../plugins/podcast/plays.ts';
import { tidy, transcribe } from '../plugins/podcast/speech.ts';
import { cut, readCues, secondsFrom, secondsOf, toVtt } from '../plugins/podcast/sound.ts';
import { all } from '../src/core/db.ts';
import { findMedia, storeFile, type Media } from '../src/core/media.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { meta, savePost, type Post } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import type { User } from '../src/core/users.ts';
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
      await play({ query: `?key=${personKey(ola)}` }),
      await play({ query: `?key=${personKey(jan)}` }),
      await play({ query: `?key=${ola.id}.zly` }),
    ]).toEqual([403, 403, 302, 302, 403, 403]);
    expect((await call(`play/${post.id}.mp3`, { user: ola })).headers.get('location')).toContain('key=');
    expect([
      personOf(personKey(ola)),
      personOf(personKey(ola).replace(/^\d+/, '1')),
      (await call('feed/rozmowy.xml', { query: '?key=1.x' })).status,
    ]).toEqual([ola.id, ola.id === 1 ? 1 : 0, 404]);
    expect((await call('feed/rozmowy.xml', { query: `?key=${personKey(ola)}` })).headers.get('cache-control')).toContain('no-store');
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
