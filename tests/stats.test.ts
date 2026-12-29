import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chart } from '../plugins/stats/admin.ts';
import { askedFor, bringSearch, finishJoin, isJoined, joinUrl } from '../plugins/stats/google.ts';
import { importHistory, readDay } from '../plugins/stats/history.ts';
import { monthly } from '../plugins/stats/letters.ts';
import { certainty, funnel, nextDay, pathsAround, report, testResult, versionFor } from '../plugins/stats/report.ts';
import { closeDays, dayOf, flush, goal, liveCount, note, whoIs } from '../plugins/stats/store.ts';
import { botName, campaignOf, deviceOf, sourceOf } from '../plugins/stats/visit.ts';
import { all, count, run } from '../src/core/db.ts';
import { addFilter, applyFilters, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { renderBlocks } from '../src/core/blocks.ts';
import { savePost } from '../src/core/posts.ts';
import { createToken } from '../src/core/tokens.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { freshSite } from './setup.ts';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const PHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
const sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  await flush();
  sent.length = 0;
  stopPlugin('stats');
  await setOption('active_plugins', []);
  await setOption('plugin_stats', { google_id: 'g', google_secret: encrypt('s') });
  await setOption('stats_google', '');
  await setOption('timezone', 'Europe/Warsaw');
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        sent.push(message);
      },
    }),
    10,
    'test',
  );
  await togglePlugin('stats', true);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const visit = (
  path: string,
  more: {
    address?: string;
    agent?: string;
    headers?: Record<string, string>;
    user?: User | null;
    status?: number;
    type?: string;
    method?: string;
  } = {},
) => {
  const url = new URL(`http://x.pl${path}`);
  return {
    request: new Request(url, {
      method: more.method ?? 'GET',
      headers: { 'user-agent': more.agent ?? CHROME, 'accept-language': 'pl', ...more.headers },
    }),
    url,
    user: more.user ?? null,
    address: more.address ?? '1.1.1.1',
    status: more.status ?? 200,
    type: more.type ?? 'text/html; charset=utf-8',
  };
};
const today = dayOf();

it('counts every page read by a person once, and nothing else', async () => {
  for (let index = 0; index < 400; index++) await note(visit('/a/', { address: `10.0.0.${index % 40}` }));
  for (const other of [
    visit('/a/', { method: 'HEAD' }),
    visit('/a/', { status: 404 }),
    visit('/a/', { headers: { 'sec-purpose': 'prefetch' } }),
    visit('/feed.xml', { type: 'application/xml' }),
    visit('/pressa/x/y'),
    visit('/a/?preview=1'),
    visit('/uploads/a.jpg', { type: 'image/jpeg' }),
    visit('/uploads/a.pdf', { type: 'application/pdf', status: 206, headers: { range: 'bytes=500-' } }),
  ])
    await note(other);
  await note(visit('/uploads/cennik.pdf', { type: 'application/pdf' }));
  await note(visit('/a/', { agent: 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)' }));
  await note(visit('/a/', { agent: 'curl/8.0' }));
  const data = await report(today, today);
  expect([
    data.views,
    data.people,
    data.parts.file.map((row) => row.name),
    data.parts.bot.map((row) => `${row.name} ${row.views}`).sort(),
  ]).toEqual([400, 40, ['/uploads/cennik.pdf'], ['GPTBot (OpenAI) 1', 'Skrypty 1']]);
});
it('leaves out people who write in the panel, unless the owner wants them', async () => {
  const boss = (await findUser(
    await saveUser({ login: 'boss', email: 'b@example.com', name: 'b', role: 'administrator', password: 'something-long-55' }),
  ))!;
  const reader = (await findUser(
    await saveUser({ login: 'reader', email: 'r@example.com', name: 'r', role: 'subscriber', password: 'something-long-55' }),
  ))!;
  await note(visit('/a/', { user: boss }));
  await note(visit('/a/', { user: reader }));
  expect((await report(today, today)).views).toBe(1);
  await setOption('plugin_stats', { staff: true });
  await note(visit('/a/', { user: boss }));
  expect((await report(today, today)).views).toBe(2);
});
it('keeps nothing that leads to a person and cannot follow anybody to the next day', async () => {
  await note(
    visit('/a/?utm_source=list&email=ola@example.com', {
      address: '83.12.44.5',
      headers: { referer: 'https://www.google.com/search?q=secret' },
    }),
  );
  await flush();
  const text = JSON.stringify(await all('SELECT * FROM {st_events}'));
  expect(text).not.toMatch(/83\.12|Mozilla|ola@|secret/);
  const [one, same, other] = [
    await whoIs('1.1.1.1', CHROME, today),
    await whoIs('1.1.1.1', CHROME, today),
    await whoIs('1.1.1.2', CHROME, today),
  ];
  const salt = JSON.stringify(option('stats_salt', null));
  const later = await whoIs('1.1.1.1', CHROME, nextDay(today));
  expect([one === same, one === other, one === later, JSON.stringify(option('stats_salt', null)) === salt]).toEqual([
    true,
    false,
    false,
    false,
  ]);
});
it('gives the same numbers before and after a day is closed', async () => {
  const post = await savePost({ type: 'post', status: 'publish', title: 'Wpis', slug: 'wpis' });
  for (const [path, address, referer] of [
    ['/wpis/', '1.1.1.1', 'https://www.google.pl/'],
    ['/kontakt/', '1.1.1.1', ''],
    ['/wpis/', '2.2.2.2', 'https://t.co/x'],
    ['/wpis/', '3.3.3.3', ''],
  ] as const)
    await note(visit(path, { address, headers: { ...(referer ? { referer } : {}), 'cf-ipcountry': 'PL' } }));
  await goal('Zakup', visit('/pressa/shop/order', { headers: { referer: 'http://x.pl/zamowienie/' } }), 12_300);
  await flush();
  const yesterday = nextDay(today, -1);
  await run('UPDATE {st_events} SET day = ?', yesterday);
  const before = await report(yesterday, yesterday);
  expect([await closeDays(), await closeDays()]).toEqual([1, 0]);
  await run('DELETE FROM {st_events}');
  const after = await report(yesterday, yesterday);
  expect(after).toEqual(before);
  expect([
    after.people,
    after.views,
    after.single,
    after.parts.source.map((row) => `${row.name}:${row.people}`),
    after.parts.exit.map((row) => `${row.name}:${row.people}`),
    after.parts.goal,
    after.parts.post.map((row) => `${row.name}:${row.people}`),
    after.parts.country[0].name,
  ]).toEqual([
    3,
    4,
    2,
    [':1', 'Google:1', 'X:1'],
    ['/wpis/:2', '/kontakt/:1'],
    [{ name: 'Zakup', views: 1, people: 1, value: 12300 }],
    [`${post.id}:3`],
    'PL',
  ]);
});
it('shows where people go and on which step they give up', async () => {
  const walk = async (address: string, ...paths: string[]): Promise<void> => {
    for (const path of paths) await note(visit(path, { address }));
  };
  await walk('1.1.1.1', '/', '/produkt/kubek/', '/koszyk/', '/zamowienie/');
  await goal('Zakup', visit('/pressa/shop/order', { address: '1.1.1.1' }));
  await walk('2.2.2.2', '/', '/produkt/talerz/', '/koszyk/');
  await walk('3.3.3.3', '/koszyk/', '/produkt/kubek/');
  await walk('4.4.4.4', '/', '/');
  expect((await funnel(['/produkt/*', '/koszyk', '/zamowienie/', 'cel: zakup'], today, today)).map((step) => step.people)).toEqual([
    3, 2, 1, 1,
  ]);
  const around = await pathsAround('/koszyk/', today, today);
  expect([around.people, around.left, around.before.map((row) => row.name).sort(), around.after.map((row) => row.name).sort()]).toEqual([
    3,
    1,
    ['/produkt/kubek/', '/produkt/talerz/'],
    ['/produkt/kubek/', '/zamowienie/'],
  ]);
  expect(await liveCount()).toMatchObject({ people: 4 });
});
it('shows one version to a person all day and says which works better only when it is sure', async () => {
  const versions = await Promise.all(Array.from({ length: 400 }, (_, index) => versionFor('hero', `10.1.${index % 20}.${index}`, CHROME)));
  const second = versions.filter((one) => one.version === 1).length;
  expect([second > 150 && second < 250, (await versionFor('hero', '10.1.0.0', CHROME)).version]).toEqual([true, versions[0].version]);
  expect([
    certainty({ people: 20, done: 10 }, { people: 20, done: 1 }),
    certainty({ people: 1000, done: 100 }, { people: 1000, done: 100 }) < 0.1,
    certainty({ people: 1000, done: 100 }, { people: 1000, done: 150 }) > 0.99,
  ]).toEqual([0, true, true]);
  // The usual table of the normal distribution: 1.96 stands for 95%.
  expect(certainty({ people: 10_000, done: 5000 }, { people: 10_000, done: 5139 })).toBeCloseTo(0.9507, 3);
  const { add } = await import('../plugins/stats/store.ts');
  for (const [who, value] of [
    ['a', 0],
    ['b', 1],
    ['b', 1],
    ['c', 1],
  ] as const)
    add({
      day: today,
      at: new Date().toISOString(),
      who,
      kind: 'test',
      path: '/',
      post_id: null,
      source: '',
      campaign: '',
      device: '',
      country: '',
      name: 'hero',
      value,
    });
  add({
    day: today,
    at: new Date().toISOString(),
    who: 'b',
    kind: 'view',
    path: '/kontakt/',
    post_id: null,
    source: '',
    campaign: '',
    device: '',
    country: '',
    name: '',
    value: 0,
  });
  expect((await testResult('hero', '/kontakt')).versions).toEqual([
    { people: 1, done: 0, rate: 0 },
    { people: 2, done: 1, rate: 0.5 },
  ]);
});
it('knows browsers, programs, places and campaigns', () => {
  const agent = (text: string, more = {}): string => botName(new Headers({ 'user-agent': text, 'accept-language': 'pl', ...more }));
  expect([
    agent(CHROME),
    agent(PHONE),
    agent('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'),
    agent('python-requests/2.32'),
    agent(''),
    botName(new Headers({ 'user-agent': CHROME })),
    agent('Mozilla/5.0 (compatible; SuperCrawler/1.0)'),
  ]).toEqual(['', '', 'Google', 'Skrypty', 'Bez nazwy', 'Bez nazwy', 'SuperCrawler']);
  expect([
    deviceOf(CHROME),
    deviceOf(PHONE),
    deviceOf('Mozilla/5.0 (iPad; CPU OS 18) Mobile'),
    deviceOf('Mozilla/5.0 (Linux; Android 15; SM-X910) Safari'),
  ]).toEqual(['computer', 'phone', 'tablet', 'tablet']);
  expect(
    [
      'https://www.google.co.uk/',
      'https://l.facebook.com/x',
      'https://mail.google.com/',
      'https://gemini.google.com/app',
      'https://www.blog.pl/a?b=1',
      'https://www.x.pl/b',
      'nonsense',
      'android-app://com.google.android.gm',
    ].map((one) => sourceOf(one, 'x.pl')),
  ).toEqual(['Google', 'Facebook', 'E-mail', 'Gemini', 'blog.pl', '', '', 'E-mail']);
  expect(campaignOf(new URLSearchParams('utm_source=list&utm_medium=email&utm_campaign=zima'))).toEqual({
    source: 'list',
    campaign: 'list / email / zima',
  });
});
it('takes the history over from Google Analytics and Matomo up to the first own day', async () => {
  expect(['20240131', '2024-01-31', '31.01.2024', '1/31/24', '2024-02-31', 'x'].map(readDay)).toEqual([
    '2024-01-31',
    '2024-01-31',
    '2024-01-31',
    '2024-01-31',
    '',
    '',
  ]);
  const google =
    '# ----\n# Pages\n# ----\nDate,Page path and screen class,Views,Total users\n20240131,/a/,"1,200",300\n20240131,/b/,10,5\n20240201,/a/,20,10\n20250101,/a/,9,9\n';
  expect(await importHistory(google, 'google', '2025-01-01')).toEqual({ days: 2, views: 1230 });
  await importHistory(google, 'google', '2025-01-01');
  await importHistory('date;nb_uniq_visitors;nb_visits;nb_pageviews\n2024-03-01;7;8;30', 'matomo', '2025-01-01');
  const data = await report('2024-01-01', '2024-12-31');
  expect([data.views, data.people, data.parts.page.map((row) => `${row.name} ${row.views}`)]).toEqual([1260, 322, ['/a/ 1220', '/b/ 10']]);
  await expect(importHistory('a,b\n1,2', 'google', '2025-01-01')).rejects.toThrow('nie ma dni');
});
it('brings questions from Google and shows them next to the page', async () => {
  const state = new URL(joinUrl()).searchParams.get('state')!;
  await expect(finishJoin('c', `${Date.now() + 1e5}.x`)).rejects.toThrow('nie działa');
  const bodies: any[] = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    if (input.includes('/token')) return Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
    if (input.endsWith('/sites')) return Response.json({ siteEntry: [{ siteUrl: 'sc-domain:localhost', permissionLevel: 'siteOwner' }] });
    bodies.push([decodeURIComponent(input), JSON.parse(String(init.body))]);
    return Response.json({
      rows: [
        { keys: ['http://localhost/a/', 'kubek'], clicks: 5, impressions: 100, position: 3.4 },
        { keys: ['http://localhost/b/', 'kubek'], clicks: 1, impressions: 300, position: 9 },
      ],
    });
  });
  await finishJoin('c', state);
  expect([
    isJoined(),
    option<string>('stats_google', '').includes('refresh'),
    await bringSearch('2026-02'),
    await bringSearch('2026-02'),
  ]).toEqual([true, false, 2, 2]);
  expect([bodies[0][0].includes('sc-domain:localhost'), bodies[0][1].endDate]).toEqual([true, '2026-02-28']);
  expect([await askedFor('2026-02-01', '2026-02-28', '/a/'), (await askedFor('2026-01-01', '2026-03-01'))[0]]).toEqual([
    [{ query: 'kubek', path: '/a/', clicks: 5, shown: 100, place: 3.4 }],
    { query: 'kubek', path: '', clicks: 6, shown: 400, place: 7.6 },
  ]);
});
it('gives data to those who may look, also with a key, and writes once a month', async () => {
  const boss = (await findUser(
    await saveUser({ login: 'boss', email: 'b@example.com', name: 'b', role: 'administrator', password: 'something-long-55' }),
  ))!;
  await note(visit('/=zło/'));
  const open = async (query: string, headers = {}, user: User | null = null): Promise<Response> => {
    const url = new URL(`http://x.pl/pressa/stats/data${query}`);
    return pluginRoute('stats/data')!({ request: new Request(url, { headers }), url, user, address: '', sure: false });
  };
  expect((await open('')).status).toBe(404);
  const key = await createToken(boss, 'x', false, 1);
  expect(await (await open('', { authorization: `Bearer ${key}` })).json()).toMatchObject({
    people: 1,
    page: [{ name: '/=zło/', views: 1 }],
  });
  expect(await (await open('?as=csv', {}, boss)).text()).toContain('"page","/=zło/","1","1"');
  await flush();
  await run('UPDATE {st_events} SET day = ?', nextDay(`${today.slice(0, 7)}-01`, -1));
  await monthly('me@example.com');
  expect([sent[0].to, sent[0].html.includes('/=zło/: 1'), (await count('SELECT COUNT(*) FROM {st_sums}')) > 0]).toEqual([
    'me@example.com',
    true,
    true,
  ]);
});
it('gives each person a version in the page and keeps such a page out of the cache', async () => {
  const block = `<div class="block-dynamic" data-block="stats-test" data-attrs="${JSON.stringify({ test: 'hero', kind: 'button', a: 'Kup <b>', b: 'Zamów', link: 'javascript:alert(1)' }).replace(/"/g, '&quot;')}"></div>`;
  await setOption('plugin_stats', { tests: [{ name: 'hero', aim: '/kontakt/' }] });
  await savePost({ type: 'page', status: 'publish', title: 'Test', slug: 'z-testem', content: block });
  await savePost({ type: 'page', status: 'publish', title: 'Zwykła', slug: 'zwykla', content: '<p>x</p>' });
  const seen = new Set<string>();
  for (let index = 0; index < 30; index++) {
    const one = visit('/z-testem/', { address: `10.2.0.${index}` });
    seen.add(await duringVisit(one, () => renderBlocks(block, null)));
  }
  await duringVisit(visit('/z-testem/', { agent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }), () =>
    renderBlocks(block, null),
  );
  const result = await testResult('hero', '/kontakt/');
  expect([
    [...seen].map((html) => /Kup &lt;b&gt;|Zamów/.exec(html)?.[0]).sort(),
    [...seen].join('').includes('javascript'),
    result.versions[0].people + result.versions[1].people,
  ]).toEqual([['Kup &lt;b&gt;', 'Zamów'], false, 30]);
  expect(
    await Promise.all(['z-testem', 'zwykla'].map((slug) => applyFilters('cache.page', true, new URL(`http://x.pl/${slug}/`)))),
  ).toEqual([false, true]);
});
it('draws a chart also for an empty site and for a single day', () => {
  const day = { day: '2026-01-01', views: 0, people: 0 };
  for (const [now, then] of [
    [[day], []],
    [
      [day, { ...day, people: 5 }],
      [day, day],
    ],
    [Array(200).fill(day), Array(200).fill(day)],
  ] as const) {
    const html = chart([...now], [...then], [{ day: '2026-01-01', text: '<b>' }]);
    expect(html).not.toMatch(/NaN|Infinity|undefined|<b>/);
  }
});
