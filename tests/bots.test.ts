import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isReady, listUsage, outline, rewrite, summarise } from '../src/core/ai.ts';
import { AI_USED, sourceType, usedNote } from '../src/core/ai-used.ts';
import { botOf, botReport, flushBots, forgetBots, guard, isGenuine, noteCost, pruneBots, robotsRules } from '../src/core/bots.ts';
import { all, insert } from '../src/core/db.ts';
import { answer } from '../src/core/mcp.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, meta, savePost } from '../src/core/posts.ts';
import type { Access } from '../src/core/service.ts';
import { listAssistant, undoAssistant } from '../src/core/undo.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36';
const request = (agent: string, more: Record<string, string> = {}): Request =>
  new Request('https://x.pl/a', { headers: { 'user-agent': agent, 'accept-language': 'pl', ...more } });
const GPT = 'Mozilla/5.0 (compatible; GPTBot/1.3; +https://openai.com/gptbot)';
const GOOGLE = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
let boss: User;
beforeEach(async () => {
  forgetBots();
  await freshSite();
  boss = await account('boss', 'administrator');
});
afterEach(() => {
  vi.useRealTimers();
});

describe('bots', () => {
  it('are told apart by what they come for', () => {
    const kind = (agent: string): string => botOf(new Headers({ 'user-agent': agent, 'accept-language': 'en' }))?.kind ?? 'person';
    expect(
      [
        GPT,
        'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
        'Mozilla/5.0 (compatible; Claude-SearchBot/1.0)',
        'Mozilla/5.0 (compatible; Claude-User/1.0)',
        'Mozilla/5.0 AppleWebKit/537.36 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)',
        'Mozilla/5.0 (compatible; OAI-SearchBot/1.0)',
        GOOGLE,
        'Mozilla/5.0 (compatible; bingbot/2.0)',
        'CCBot/2.0',
        'facebookexternalhit/1.1',
        'curl/8.4',
        CHROME,
      ].map(kind),
    ).toEqual([
      'training',
      'training',
      'search',
      'assistant',
      'assistant',
      'search',
      'engine',
      'engine',
      'training',
      'social',
      'other',
      'person',
    ]);
  });
  it('get rules by kind, in robots.txt and at the door', async () => {
    expect(robotsRules()).toBe('');
    expect((await guard(request(GPT), '/a', '8.8.8.8')).refuse).toBeUndefined();
    await setOption('bots_training', false);
    expect(robotsRules()).toMatch(/^User-agent: GPTBot\n(User-agent: [\w.-]+\n)+Disallow: \/\n\n$/);
    expect(robotsRules()).toContain('User-agent: Google-Extended\n');
    expect(robotsRules()).not.toMatch(/OAI-SearchBot|ChatGPT-User|Googlebot/);
    expect((await guard(request(GPT), '/a', '8.8.8.8')).refuse).toBe('rules');
    // A turned away program must still be able to read why.
    expect((await guard(request(GPT), '/robots.txt', '8.8.8.8')).refuse).toBeUndefined();
    expect((await guard(request('Mozilla/5.0 (compatible; OAI-SearchBot/1.0)'), '/a', '8.8.8.8')).refuse).toBeUndefined();
  });
  it('are limited, and people are not', async () => {
    await setOption('bots_limit', 3);
    const ask = async (agent: string, address: string) => (await guard(request(agent), '/a', address)).refuse;
    for (let turn = 0; turn < 3; turn++) expect(await ask(GPT, `9.9.9.${turn}`)).toBeUndefined();
    expect(await ask(GPT, '9.9.9.99')).toBe('limit');
    for (let turn = 0; turn < 20; turn++) expect(await ask(CHROME, '1.1.1.1')).toBeUndefined();
    // A script is counted by its address, so one of them does not close the door to others.
    for (let turn = 0; turn < 4; turn++) await ask('curl/8.4', '7.7.7.7');
    expect([await ask('curl/8.4', '7.7.7.7'), await ask('curl/8.4', '7.7.7.8')]).toEqual(['limit', undefined]);
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ['Date'] });
    expect(await ask(GPT, '9.9.9.99')).toBeUndefined();
    await setOption('bots_limit', 0);
    for (let turn = 0; turn < 9; turn++) expect(await ask(GPT, '9.9.9.9')).toBeUndefined();
  });
  it('get only ready pages once they have used up their share of the time', async () => {
    const bot = { bot: { name: 'GPTBot (OpenAI)', kind: 'training' as const } };
    noteCost(bot, 7000);
    expect(await guard(request(GPT), '/a', '9.9.9.9')).toMatchObject({ onlyKept: true });
    expect(await guard(request(CHROME), '/a', '9.9.9.9')).toEqual({ bot: null });
    vi.useFakeTimers({ now: Date.now() + 30_000, toFake: ['Date'] });
    expect((await guard(request(GPT), '/a', '9.9.9.9')).onlyKept).toBeUndefined();
  });
  it('that only claim to be a search engine are recognised by their address', async () => {
    const dns = (host: string, back: string) =>
      ({ reverse: async () => [host], resolve: async () => [back] }) as unknown as Parameters<typeof isGenuine>[2];
    expect(await isGenuine('Google', '66.249.66.1', dns('crawl-66-249-66-1.googlebot.com', '66.249.66.1'))).toBe(true);
    expect(await isGenuine('Google', '66.249.66.2', dns('crawl.googlebot.com', '1.2.3.4'))).toBe(false);
    expect(await isGenuine('Google', '66.249.66.3', dns('googlebot.com.evil.example', '66.249.66.3'))).toBe(false);
    const broken = (code: string) =>
      ({
        reverse: async () => {
          throw Object.assign(new Error(code), { code });
        },
        resolve: async () => [],
      }) as unknown as Parameters<typeof isGenuine>[2];
    expect([
      await isGenuine('Google', '66.249.66.4', broken('ENOTFOUND')),
      await isGenuine('Google', '66.249.66.5', broken('ESERVFAIL')),
      await isGenuine('Google', '10.0.0.1'),
      await isGenuine('DuckDuckGo', '8.8.8.8'),
    ]).toEqual([false, null, null, null]);
    await setOption('bots_limit', 1);
    const ask = async (address: string, more = {}) => (await guard(request(GOOGLE, more), '/a', address)).refuse;
    await ask('66.249.66.1');
    // The first two answers above are remembered.
    expect([await ask('66.249.66.1'), await ask('66.249.66.2'), await ask('66.249.66.2', { 'x-forwarded-for': '1.1.1.1' })]).toEqual([
      undefined,
      'limit',
      undefined,
    ]);
  });
  it('are counted by day together with what they cost', async () => {
    const [gpt, google] = [
      { bot: { name: 'GPTBot (OpenAI)', kind: 'training' as const } },
      { bot: { name: 'Google', kind: 'engine' as const } },
    ];
    noteCost(gpt, 100);
    noteCost({ ...gpt, refuse: 'limit' }, 2);
    noteCost(google, 40);
    noteCost({ bot: null }, 60);
    await flushBots();
    noteCost(gpt, 100);
    const report = await botReport(7);
    expect(report.rows).toEqual([
      { name: 'GPTBot (OpenAI)', kind: 'training', requests: 3, refused: 1, ms: 202 },
      { name: 'Google', kind: 'engine', requests: 1, refused: 0, ms: 40 },
    ]);
    expect([report.people, report.bots]).toEqual([
      { requests: 1, ms: 60 },
      { requests: 4, refused: 1, ms: 242 },
    ]);
    for (let turn = 0; turn < 300; turn++) noteCost({ bot: { name: `made-up-${turn}`, kind: 'other' } }, 1);
    await flushBots();
    expect((await all('SELECT name FROM {bot_visits}')).length).toBeLessThanOrEqual(204);
    await insert('bot_visits', { day: '2020-01-01', name: 'x', kind: 'other', requests: 1, refused: 0, ms: 1 });
    expect(await pruneBots()).toBe(1);
  });
});

describe('assistants', () => {
  const call = async (name: string, args: object, via = 'MCP'): Promise<any> => {
    const access: Access = { user: boss, writes: true, via, address: '' };
    const result = ((await answer({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, access)) as any)
      .result;
    expect(result.isError, result.content[0].text).toBe(false);
    return JSON.parse(result.content[0].text);
  };
  it('leave a trail that can be taken back', async () => {
    const post = await savePost(
      { type: 'post', title: 'Stary', content: '<p>Stara treść</p>', status: 'publish', author_id: boss.id, meta: { cena: 5 } },
      undefined,
      boss.id,
    );
    await call('update_entry', {
      type: 'post',
      id: post.id,
      version: post.version,
      title: 'Nowy',
      content: '<p>Nowa</p>',
      status: 'draft',
      fields: { cena: 9, inne: 'x' },
    });
    const made = await call('create_entry', { type: 'post', title: 'Dodany' });
    expect((await meta(made.id))[AI_USED]).toBe('made');
    const { items } = await listAssistant();
    expect(items.map((item) => [item.tool, item.name, item.back])).toEqual([
      ['create_entry', boss.name, true],
      ['update_entry', boss.name, true],
    ]);
    expect(await undoAssistant(items[1].id, boss)).toBe('Cofnięto.');
    const back = (await findPost(post.id))!;
    expect([back.title, back.content, back.status, back.published_at]).toEqual([
      'Stary',
      '<p>Stara treść</p>',
      'publish',
      post.published_at,
    ]);
    const values = await meta(post.id);
    expect([values.cena, values.inne ?? null]).toEqual([5, null]);
    await undoAssistant(items[0].id, boss);
    expect((await findPost(made.id))!.status).toBe('trash');
    expect((await listAssistant()).items.map((item) => item.undone)).toEqual([boss.name, boss.name]);
    await expect(undoAssistant(items[0].id, boss)).rejects.toThrow('nie da się już cofnąć');
  });
  it('do not have newer work of a person destroyed by the way back', async () => {
    const post = await savePost({ type: 'post', title: 'A', status: 'draft', author_id: boss.id }, undefined, boss.id);
    await call('update_entry', { type: 'post', id: post.id, version: post.version, title: 'B' });
    await savePost({ title: 'C' }, post.id, boss.id);
    const [act] = (await listAssistant()).items;
    await expect(undoAssistant(act.id, boss)).rejects.toThrow('ktoś zmienił to później');
    expect([(await findPost(post.id))!.title, (await listAssistant()).items[0].back]).toEqual(['C', true]);
    await call('trash_entry', { type: 'post', id: post.id });
    await undoAssistant((await listAssistant()).items[0].id, boss);
    expect((await findPost(post.id))!.status).toBe('draft');
  });
});

it('tells readers and search engines about texts made with a model', async () => {
  const post = await savePost(
    { type: 'post', title: 'A', content: '<p>x</p>', status: 'publish', author_id: boss.id, meta: { [AI_USED]: 'helped' } },
    undefined,
    boss.id,
  );
  expect(await usedNote(post)).toContain('z pomocą sztucznej inteligencji');
  await setOption('ai_label', false);
  expect(await usedNote(post)).toBe('');
  expect([sourceType('made'), sourceType('x'), sourceType(undefined)]).toEqual([
    'https://schema.org/TrainedAlgorithmicMediaDigitalSource',
    undefined,
    undefined,
  ]);
});

describe('writing with a model of ones own', () => {
  let server: Server;
  let reply: unknown = {};
  let bare = false;
  const calls: { url: string; key?: string; body: any }[] = [];
  beforeAll(async () => {
    server = createServer(async (incoming, response) => {
      let text = '';
      for await (const part of incoming) text += part;
      calls.push({ url: incoming.url!, key: incoming.headers.authorization, body: JSON.parse(text) });
      const content = JSON.stringify(reply);
      response.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          choices: [{ message: { content: bare ? content : `Oto wynik:\n\`\`\`json\n${content}\n\`\`\`` } }],
          usage: { prompt_tokens: 5, completion_tokens: 6 },
        }),
      );
    });
    await new Promise<void>((done) => {
      server.listen(0, '127.0.0.1', done);
    });
  });
  afterAll(() => {
    server.close();
  });
  beforeEach(async () => {
    calls.length = 0;
    bare = false;
    await setOption('ai_provider', 'own');
    await setOption('ai_model', 'mistral');
    expect(isReady()).toBe(false);
    await setOption('ai_url', `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`);
  });
  const entry = { title: 'Ogród', language: 'pl' };
  it('needs no key, and everything goes quiet with one switch', async () => {
    expect(isReady()).toBe(true);
    await setOption('ai_off', true);
    expect(isReady()).toBe(false);
    await expect(rewrite('<p>Tekst do zmiany</p>', 'fix', entry, boss)).rejects.toThrow('nie jest skonfigurowana');
    expect(calls).toEqual([]);
  });
  it('writes a fragment again without losing its formatting', async () => {
    reply = { texts: ['Zobacz <g0>nasz ogród</g0>.', 'Drugi akapit.'] };
    expect(await rewrite('<p>Proszę obejrzeć <a href="/ogrod/">ogród</a>.</p><p>Akapit drugi.</p>', 'simple', entry, boss)).toBe(
      '<p>Zobacz <a href="/ogrod/">nasz ogród</a>.</p><p>Drugi akapit.</p>',
    );
    expect([calls[0].url, calls[0].key, calls[0].body.model]).toEqual(['/v1/chat/completions', undefined, 'mistral']);
    expect((await listUsage())[0]).toMatchObject({ subject: 'simple: Ogród', input_tokens: 5, output_tokens: 6 });
    reply = { texts: ['Bez odnośnika.', 'Drugi.'] };
    await expect(rewrite('<p>Zobacz <a href="/x/">to</a>.</p><p>Dwa akapity.</p>', 'simple', entry, boss)).rejects.toThrow(
      'nic sensownego',
    );
    reply = { texts: ['<img src=x onerror=alert(1)> tekst'] };
    expect(await rewrite('<p>Zwykły tekst</p>', 'fix', entry, boss)).toBe('<p>&lt;img src=x onerror=alert(1)&gt; tekst</p>');
  });
  it('summarises and plans, within the limit', async () => {
    bare = true;
    reply = { summary: '  Krótko\n o ogrodzie. ' };
    expect(await summarise({ ...entry, html: `<p>${'Ogród wymaga pracy. '.repeat(20)}</p>` }, boss)).toBe('Krótko o ogrodzie.');
    reply = {
      parts: [
        { heading: 'Wiosna', points: ['Co siać?', 5] },
        { heading: '', points: [] },
      ],
    };
    expect(await outline({ ...entry, about: 'praca w ogrodzie' }, boss)).toEqual([{ heading: 'Wiosna', points: ['Co siać?'] }]);
    await expect(summarise({ ...entry, html: '<p>mało</p>' }, boss)).rejects.toThrow('trochę tekstu');
    await setOption('ai_limit', 10);
    await expect(outline({ ...entry, about: 'praca w ogrodzie' }, boss)).rejects.toThrow('limit');
  });
});
