import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addSite, ask, dropSite, sites, tell, watch, worries } from '../plugins/sites/model.ts';
import { pace } from '../plugins/sites/work.ts';
import { answerHub, isFromHub, isTied, makeCode, readCode, signHub, siteStatus, untie } from '../src/core/hub.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { addJob, findJob, runJobs } from '../src/core/queue.ts';
import { checkEntry, hostOf, readSites, serveSites, writeSites } from '../scripts/sites-server.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
pace.look = 5;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  stopPlugin('sites');
  await setOption('active_plugins', []);
  await setOption('hub_tie', '');
  await setOption('environment', 'production');
  await setOption('plugin_sites', {
    emails: 'me@example.com',
    slack: encrypt('https://hooks.slack.com/x'),
    teams: encrypt('https://teams.example.com/y'),
  });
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
  await togglePlugin('sites', true);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});

/** A crowd of sites that answer like Pressa; `states` changes what each of them does. */
interface Fake {
  version: string;
  fix: string;
  up: boolean;
  refuses?: boolean;
  breaks?: boolean;
  files?: any;
  calls: string[];
}
function crowd(count: number): Map<string, Fake> {
  const states = new Map(
    Array.from({ length: count }, (_, index): [string, Fake] => [
      `https://s${index}.example.com`,
      { version: '1.0.0', fix: '1.0.1', up: true, calls: [] },
    ]),
  );
  const secret = 'k'.repeat(43);
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const state = states.get(url.origin);
    if (!state) return Response.json({ ok: true });
    if (url.pathname === '/') return new Response('', { status: state.up ? 200 : 500 });
    const headers = new Headers(init.headers);
    if (signHub(secret, headers.get('x-hub-time')!, headers.get('x-hub-once')!, String(init.body)) !== headers.get('x-hub-mark'))
      return new Response('nope', { status: 404 });
    const { action, data } = JSON.parse(String(init.body));
    state.calls.push(action);
    if (action === 'update') {
      if (state.refuses) return Response.json({ message: 'Brak miejsca na dysku.' }, { status: 422 });
      state.version = data.version;
      state.fix = '';
      if (state.breaks) state.up = false;
      return Response.json({ version: data.version });
    }
    if (action === 'config-get')
      return Response.json({ theme: { theme: 'studio', options: {} }, settings: { site_title: 'Wzór', posts_per_page: 7 } });
    if (action === 'config-set') {
      if (state.refuses) return Response.json({ message: 'nie' }, { status: 422 });
      state.files = data.files;
      return Response.json({ remarks: [] });
    }
    return Response.json({
      name: url.hostname,
      version: state.version,
      fix: state.fix,
      next: '',
      flaws: 0,
      installs: true,
      test: false,
      closed: false,
      tampered: false,
      mail: '',
      late: [],
      backup: { created: new Date().toISOString(), size: 1 },
      posts: 1,
      users: 1,
      database: 'sqlite',
      plugins: [],
      theme: 'one',
    });
  });
  return states;
}
const codeFor = (url: string): string => Buffer.from(JSON.stringify({ url, secret: 'k'.repeat(43) })).toString('base64url');
const run = async (kind: string, data: unknown): Promise<{ status: string; note: string }> => {
  const id = await addJob(kind, kind, data, { owner: 'sites' });
  for (let round = 0; round < 40; round++) {
    await runJobs();
    const job = (await findJob(id))!;
    if (['done', 'failed'].includes(job.status)) return job;
  }
  throw new Error('stuck');
};

it('answers only the panel that holds the code, once for each call', async () => {
  expect(isFromHub(new Headers(), '{}')).toBe(false);
  const { url, secret } = readCode(await makeCode());
  expect([url.startsWith('http'), isTied(), option<string>('hub_tie', '').includes(secret)]).toEqual([true, true, false]);
  const call = (body: string, stamp = String(Date.now()), once = 'a'.repeat(20), key = secret): Headers =>
    new Headers({ 'x-hub-time': stamp, 'x-hub-once': once, 'x-hub-mark': signHub(key, stamp, once, body) });
  const good = call('{"action":"status"}');
  expect([isFromHub(good, '{"action":"update"}'), isFromHub(good, '{"action":"status"}'), isFromHub(good, '{"action":"status"}')]).toEqual([
    false,
    true,
    false,
  ]);
  expect([
    isFromHub(call('x', String(Date.now() - 120_000), 'b'.repeat(20)), 'x'),
    isFromHub(call('x', undefined, 'c'.repeat(20), 'z'.repeat(43)), 'x'),
  ]).toEqual([false, false]);
  expect(await siteStatus()).toMatchObject({ database: expect.any(String), theme: 'one', plugins: ['sites'] });
  await expect(answerHub('delete-everything', {})).rejects.toThrow('Nieznana');
  await untie();
  expect(isFromHub(call('y', undefined, 'd'.repeat(20)), 'y')).toBe(false);
  expect(() => readCode('byle co')).toThrow('To nie jest kod');
});
it('updates fifty sites with one round', async () => {
  const states = crowd(50);
  for (const url of states.keys()) await addSite(codeFor(url), 'klienci');
  states.get('https://s7.example.com')!.fix = '';
  const list = await sites('klienci');
  expect(list.length).toBe(50);
  await expect(addSite(codeFor('https://s1.example.com'), '')).rejects.toThrow('już tu jest');
  const job = await run('update', { sites: list.map((site) => site.id) });
  expect([job.status, job.note]).toEqual(['done', 'Zaktualizowane: 49, już aktualne: 1.']);
  expect([...states.values()].filter((state) => state.version === '1.0.1').length).toBe(49);
  expect([...states.values()].every((state) => state.calls.filter((call) => call === 'update').length <= 1)).toBe(true);
}, 60_000);
it('stops at the first failure, says where, and leaves the rest as they were', async () => {
  for (const fault of ['refuses', 'breaks'] as const) {
    sent.length = 0;
    const states = crowd(6);
    states.get('https://s2.example.com')![fault] = true;
    for (const site of await sites()) await dropSite(site);
    for (const url of states.keys()) await addSite(codeFor(url), '');
    const ids = (await sites()).map((site) => site.id);
    const job = await run('update', { sites: ids });
    expect([fault, job.status]).toEqual([fault, 'failed']);
    expect(job.note).toContain('s2.example.com');
    expect([...states.values()].map((state) => state.version)).toEqual([
      '1.0.1',
      '1.0.1',
      fault === 'breaks' ? '1.0.1' : '1.0.0',
      '1.0.0',
      '1.0.0',
      '1.0.0',
    ]);
    expect(sent[0].html).toContain('Zaktualizowane wcześniej: 2');
  }
}, 60_000);
it('gives settings of one site to others without its name', async () => {
  const states = crowd(3);
  for (const url of states.keys()) await addSite(codeFor(url), '');
  const ids = (await sites()).map((site) => site.id);
  states.get('https://s2.example.com')!.refuses = true;
  const job = await run('share', { sites: ids, from: ids[0], parts: ['theme', 'settings', 'accounts'] });
  expect([job.status, job.note.includes('s2.example.com: ')]).toEqual(['done', true]);
  expect([states.get('https://s1.example.com')!.files, states.get('https://s0.example.com')!.files]).toEqual([
    { theme: { theme: 'studio', options: {} }, settings: { posts_per_page: 7 } },
    undefined,
  ]);
});
it('writes after two failures in a row and again when the site is back', async () => {
  const states = crowd(2);
  for (const url of states.keys()) await addSite(codeFor(url), '');
  states.get('https://s1.example.com')!.up = false;
  expect(await watch()).toBe('1/2');
  expect(sent.length).toBe(0);
  await watch();
  await watch();
  expect(sent.map((message) => message.subject)).toEqual(['Nie działa: s1.example.com']);
  states.get('https://s1.example.com')!.up = true;
  await watch();
  expect(sent.map((message) => message.subject)).toEqual(['Nie działa: s1.example.com', 'Działa znowu: s1.example.com']);
  const site = (await sites())[1];
  expect([
    site.down_since,
    site.fails,
    worries(site),
    worries({ ...site, status: { ...site.status!, flaws: 1, backup: null, mail: 'x' } }).length,
  ]).toEqual([null, 0, [], 3]);
  expect((await ask(site, 'status')).name).toBe('s1.example.com');
});
it('writes to Slack and Teams in the form each of them takes, also when one fails', async () => {
  const posts: [string, any][] = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    posts.push([new URL(input).hostname, JSON.parse(String(init.body))]);
    return input.includes('slack') ? new Response('no', { status: 500 }) : new Response(null, { status: 202 });
  });
  await tell('Nie działa: <A>', 'Witryna nie odpowiada.', 'https://a.example.com');
  const teams = posts.find(([host]) => host === 'teams.example.com')![1];
  expect([
    posts.find(([host]) => host === 'hooks.slack.com')![1].text.startsWith('*Nie działa: &lt;A&gt;*'),
    teams.attachments[0].content.body[0].text,
    teams.attachments[0].content.actions[0].url,
    sent.length,
  ]).toEqual([true, 'Nie działa: <A>', 'https://a.example.com', 1]);
});
it('keeps a list of sites that share the application', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'pressa-sites-'));
  try {
    const entry = { name: 'a', domains: ['a.pl', 'www.a.pl'], url: 'https://a.pl' };
    writeSites(root, { sites: [entry] });
    expect([readSites(root).sites, readSites('nie-ma').sites, hostOf('WWW.A.pl:8080')]).toEqual([[entry], [], 'www.a.pl']);
    for (const [bad, text] of [
      [{ ...entry, name: 'A b' }, 'małe litery'],
      [entry, 'już jest'],
      [{ ...entry, name: 'b' }, 'ma już witryna'],
      [{ name: 'b', domains: [], url: '' }, 'Podaj domenę'],
    ] as const)
      expect(() => checkEntry(readSites(root), { ...bad, domains: [...bad.domains] })).toThrow(text);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it('passes each host to a process of its own and survives the fall of one', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'pressa-sites-'));
  const entry = path.resolve(root, 'app.mjs');
  writeFileSync(
    entry,
    `import { createServer } from 'node:http';
createServer((q, s) => { if (q.url === '/die') process.exit(3); s.setHeader('set-cookie', ['a=1', 'b=2']); s.end(JSON.stringify({ data: process.env.DATA_DIR.split(/[\\\\/]/).at(-1), pid: process.pid, host: q.headers.host, from: q.headers['x-forwarded-for'], proto: q.headers['x-forwarded-proto'], extra: process.env.EXTRA ?? '' })); }).listen(Number(process.env.PORT), '127.0.0.1');`,
  );
  writeSites(root, {
    sites: [
      { name: 'a', domains: ['a.test'], url: 'https://a.test', env: { EXTRA: '1' } },
      { name: 'b', domains: ['b.test'], url: 'http://b.test' },
    ],
    sleep: 30,
  });
  const all = await serveSites({ root, port: 0, host: '127.0.0.1', entry, inside: 43_100, quiet: true });
  try {
    const { port } = all.server.address() as { port: number };
    const { request } = await import('node:http');
    const visit = (host: string, url = '/', headers = {}): Promise<{ status: number; text: string; cookies?: string[] }> =>
      new Promise((resolve, reject) =>
        request({ host: '127.0.0.1', port, path: url, headers: { host, ...headers } }, (answer) => {
          let text = '';
          answer
            .on('data', (part) => {
              text += part;
            })
            .on('end', () => resolve({ status: answer.statusCode!, text, cookies: answer.headers['set-cookie'] }));
        })
          .on('error', reject)
          .end(),
      );
    expect(all.running.size).toBe(0);
    const [one, two, again] = await Promise.all([
      visit('a.test', '/', { 'x-forwarded-for': '6.6.6.6' }),
      visit('b.test:8080'),
      visit('A.test'),
    ]);
    const [a, b] = [JSON.parse(one.text), JSON.parse(two.text)];
    expect([
      a.data,
      a.proto,
      a.extra,
      a.from.includes('6.6.6.6'),
      b.data,
      b.proto,
      b.host,
      JSON.parse(again.text).pid === a.pid,
      one.cookies,
    ]).toEqual(['a', 'https', '1', false, 'b', 'http', 'b.test:8080', true, ['a=1', 'b=2']]);
    expect((await visit('c.test')).status).toBe(404);
    expect((await visit('a.test', '/die')).status).toBe(503);
    expect(JSON.parse((await visit('b.test')).text).pid).toBe(b.pid);
    const back = await visit('a.test');
    expect([back.status, JSON.parse(back.text).pid === a.pid]).toEqual([200, false]);
    writeSites(root, { sites: [...readSites(root).sites, { name: 'c', domains: ['c.test'], url: 'https://c.test' }] });
    expect((await visit('c.test')).status).toBe(200);
  } finally {
    await all.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}, 60_000);

it('starts a site although its port is held by a connection or its process ends at the first attempt', async () => {
  const { connect, createServer } = await import('node:net');
  const { get } = await import('node:http');
  const root = mkdtempSync(path.join(tmpdir(), 'pressa-sites-'));
  const entry = path.join(root, 'app.mjs');
  writeFileSync(
    entry,
    `import { existsSync, writeFileSync } from 'node:fs'; import { createServer } from 'node:http';
const mark = process.env.MARK; if (mark && !existsSync(mark)) { writeFileSync(mark, ''); process.exit(1); }
createServer((q, s) => s.end(process.env.PORT)).listen(Number(process.env.PORT), '127.0.0.1');`,
  );
  writeSites(root, {
    sites: [
      { name: 'a', domains: ['a.test'], url: 'https://a.test' },
      { name: 'b', domains: ['b.test'], url: 'https://b.test', env: { MARK: path.join(root, 'tried') } },
    ],
    sleep: 30,
  });
  const other = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => other.once('listening', resolve));
  // Linux keeps others off a port it has given to a connection by itself, and Windows off one the connection has asked for.
  const held = connect({
    port: (other.address() as { port: number }).port,
    host: '127.0.0.1',
    ...(process.platform === 'win32' ? { localAddress: '127.0.0.1', localPort: 27_300 } : {}),
  });
  await new Promise((resolve, reject) => held.once('connect', resolve).once('error', reject));
  const inside = held.localPort!;
  const all = await serveSites({ root, port: 0, host: '127.0.0.1', entry, inside, quiet: true });
  try {
    const { port } = all.server.address() as { port: number };
    const visit = (host: string): Promise<[number, string]> =>
      new Promise((resolve, reject) => {
        get({ host: '127.0.0.1', port, headers: { host } }, (answer) => {
          let text = '';
          answer
            .on('data', (part) => {
              text += part;
            })
            .on('end', () => resolve([answer.statusCode!, text]));
        }).on('error', reject);
      });
    const [status, where] = await visit('a.test');
    expect([status, Number(where) > inside]).toEqual([200, true]);
    expect((await visit('b.test'))[0]).toBe(200);
  } finally {
    held.destroy();
    other.close();
    await all.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}, 60_000);
