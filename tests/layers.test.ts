import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, insert, now } from '../src/core/db.ts';
import { flushEdge } from '../src/core/edge.ts';
import { answeredBy, clearEverything, lateOrder, lookAround, steps } from '../src/core/layers.ts';
import { answerLiteSpeed, forgetRules, isShared } from '../src/core/litespeed.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { clearPages, dropPage, keepPage, listPages, startPage } from '../src/core/page-cache.ts';
import { freshSite } from './setup.ts';

let calls: string[] = [];
beforeEach(async () => {
  await freshSite();
  await setOption('site_url', 'https://x.pl');
  const root = mkdtempSync(path.join(tmpdir(), 'pressa-layers-'));
  mkdirSync(path.join(root, 'pressa-app'));
  writeFileSync(path.join(root, '.htaccess'), '# BEGIN Pressa LiteSpeed\n# END Pressa LiteSpeed\n');
  vi.stubEnv('PRESSA_HOME', path.join(root, 'pressa-app'));
  forgetRules();
  clearPages();
  calls = [];
});
afterEach(async () => {
  await flushEdge();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  forgetRules();
});

async function connect(): Promise<void> {
  await setOption('litespeed', true);
  await setOption('edge', 'bunny');
  await setOption('edge_zone', '7');
  await setOption('edge_token', encrypt('key'));
}
/** A site behind LiteSpeed and Bunny; each of them can be made to refuse. */
function world({ server = true, network = true, home = {} as Record<string, string> } = {}): void {
  const kept = new Map<string, { text: string; tag: string }>();
  vi.stubGlobal('fetch', async (address: string | URL, init: RequestInit = {}) => {
    const url = new URL(address);
    if (url.host === 'api.bunny.net') {
      calls.push(`network ${url.pathname}`);
      return network ? new Response('') : new Response('down', { status: 500 });
    }
    if (url.pathname === '/') return new Response('<html></html>', { headers: { 'x-pressa-cache': 'hit, memory', ...home } });
    const request = new Request(url, init);
    if (request.method === 'POST') calls.push('server');
    if (!server) return new Response('no', { status: 500 });
    const own = /pressa_/.test(request.headers.get('cookie') ?? '');
    const copy = kept.get(url.href);
    if (request.method === 'GET' && !own && copy) return new Response(copy.text);
    const answer = await answerLiteSpeed(request, url);
    const text = await answer.text();
    if (isShared(answer)) kept.set(url.href, { text, tag: answer.headers.get('x-litespeed-tag')! });
    const gone = answer.headers.get('x-litespeed-purge') ?? '';
    for (const [name, item] of kept) if (gone.includes(item.tag)) kept.delete(name);
    return new Response(text);
  });
}
const keep = (key: string): Promise<Response> =>
  keepPage(
    key,
    new Response('<html><body>A</body></html>', { headers: { 'Content-Type': 'text/html' } }),
    false,
    { ...startPage(), marks: new Set(['post:1']) },
    key.slice(key.indexOf('/')),
  );
const orders = (): Promise<any[]> => all("SELECT status, data FROM {jobs} WHERE kind = 'edge'");
const failed = (): Promise<number> =>
  insert('jobs', {
    kind: 'edge',
    owner: 'site',
    label: 'x',
    data: '{"paths":["/a/"],"marks":[]}',
    state: '{}',
    status: 'failed',
    done: 0,
    total: 0,
    attempts: 3,
    note: 'Down.',
    user_id: null,
    run_at: now(),
    locked_until: null,
    created_at: now(),
    updated_at: now(),
  });

describe('the way of a page', () => {
  it('goes from the visitor to the application, through what is connected', async () => {
    await setOption('litespeed', false);
    expect(steps().map((step) => [step.kind, step.on])).toEqual([
      ['server', false],
      ['own', option('cache_pages')],
    ]);
    await connect();
    expect(steps().map((step) => [step.name, step.on])).toEqual([
      ['Bunny', true],
      ['LiteSpeed', true],
      ['Pressa', option('cache_pages')],
    ]);
    await setOption('edge', 'cloudflare');
    expect(steps()[0]).toEqual({ kind: 'network', name: 'Cloudflare', on: false });
  });
  it('tells which place has answered', () => {
    const by = (headers: Record<string, string>): string => answeredBy(new Headers(headers));
    expect(by({ 'cf-cache-status': 'HIT', 'x-litespeed-cache': 'hit', 'x-pressa-cache': 'hit, disk' })).toBe('Cloudflare');
    expect(by({ 'cf-cache-status': 'MISS', 'x-pressa-cache': 'hit, disk' })).toBe('Pressa');
    expect(by({ 'cf-cache-status': 'DYNAMIC', 'x-pressa-cache': 'miss' })).toBe('');
  });
});

describe('clearing everything', () => {
  beforeEach(connect);
  it('goes from the application outwards and fulfils the orders given before', async () => {
    world();
    await failed();
    await keep('x.pl/a/');
    expect(await lateOrder()).toEqual({ note: 'Down.', failed: true });
    expect((await clearEverything()).map((result) => [result.kind, result.fault])).toEqual([
      ['network', undefined],
      ['server', undefined],
      ['own', undefined],
    ]);
    expect(calls).toEqual(['server', 'network /pullzone/7/purgeCache']);
    expect(listPages(10)).toEqual([]);
    await flushEdge();
    expect([await orders(), await lateOrder()]).toEqual([[], null]);
  });
  it('clears the rest when one place refuses, and tries again later', async () => {
    world({ server: false });
    await keep('x.pl/a/');
    const results = await clearEverything();
    expect(results.filter((result) => result.fault).map((result) => result.kind)).toEqual(['server']);
    expect(calls).toContain('network /pullzone/7/purgeCache');
    expect(listPages(10)).toEqual([]);
    await flushEdge();
    expect((await orders()).map((job) => JSON.parse(job.data))).toEqual([{ paths: null, marks: null }]);
  });
  it('removes one page from every place as well', async () => {
    world();
    await keep('x.pl/a/');
    await dropPage('x.pl/a/');
    expect(calls).toEqual(['server', 'network /purge']);
  });
});

describe('looking around', () => {
  beforeEach(connect);
  it('tries each place and names the one that has answered', async () => {
    world({ home: { 'cdn-cache': 'HIT', 'x-varnish': '1 2' } });
    const look = await lookAround();
    expect(look.results.map((result) => [result.kind, result.fault])).toEqual([
      ['network', undefined],
      ['server', undefined],
      ...(option('cache_pages') ? [['own', undefined]] : []),
    ]);
    expect([look.by, look.others.map((layer) => layer.name)]).toEqual(['Bunny', ['Varnish']]);
  });
  it('says what is wrong with one place and still tries the others', async () => {
    world({ network: false });
    const { results } = await lookAround();
    expect(results.filter((result) => result.fault).map((result) => result.kind)).toEqual(['network']);
  });
});
