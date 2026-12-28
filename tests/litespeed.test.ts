import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, run } from '../src/core/db.ts';
import { clearCopies, flushEdge } from '../src/core/edge.ts';
import { addAction, removeOwner } from '../src/core/hooks.ts';
import {
  answerLiteSpeed,
  closed,
  CONTROL,
  forgetRules,
  hasLiteSpeed,
  isShared,
  LITESPEED_PATH,
  purgeOf,
  rulesText,
  startLiteSpeed,
  stopLiteSpeed,
  tagsOf,
  withoutRules,
} from '../src/core/litespeed.ts';
import { option, setOption } from '../src/core/options.ts';
import { pack } from '../src/core/pack.ts';
import { clearPages, keepPage, keptPage, renewAfterUpdate, startPage, touchContent, touchPages, version } from '../src/core/page-cache.ts';
import { noteSeen, seenScript } from '../src/core/seen.ts';
import { freshSite } from './setup.ts';

const ORIGINAL = 'Options -Indexes\nRewriteEngine On\n';
let rules = '';
beforeEach(async () => {
  await freshSite();
  await setOption('site_url', 'https://x.pl');
  const root = mkdtempSync(path.join(tmpdir(), 'pressa-ls-'));
  mkdirSync(path.join(root, 'pressa-app'));
  rules = path.join(root, '.htaccess');
  writeFileSync(rules, ORIGINAL);
  vi.stubEnv('PRESSA_HOME', path.join(root, 'pressa-app'));
  forgetRules();
  clearPages();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  forgetRules();
});

/** A server that behaves like LiteSpeed: keeps answers by address, skips the cache for the cookies in the rules and obeys orders. */
function server({ keeps = true, minds = true, clears = true, breaks = false } = {}): Map<string, { text: string; tags: string[] }> {
  const kept = new Map<string, { text: string; tags: string[] }>();
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    const url = new URL(address);
    if (url.pathname === '/') return new Response('home', { status: breaks ? 500 : 200 });
    const request = new Request(url, init);
    const on = readFileSync(rules, 'utf8').includes('CacheLookup');
    const signedIn = minds && /pressa_/.test(request.headers.get('cookie') ?? '');
    const copy = kept.get(url.href);
    if (on && keeps && request.method === 'GET' && !signedIn && copy) return new Response(copy.text);
    const answer = await answerLiteSpeed(request, url);
    const text = await answer.text();
    if (on && keeps && isShared(answer)) kept.set(url.href, { text, tags: answer.headers.get('x-litespeed-tag')!.split(',') });
    const gone = (answer.headers.get('x-litespeed-purge') ?? '').split(',').map((item) => item.replace('tag=', ''));
    if (clears) for (const [name, item] of kept) if (item.tags.some((tag) => gone.includes(tag))) kept.delete(name);
    return new Response(text, { status: answer.status });
  });
  return kept;
}
const page = (marks: string[], key = 'x.pl/a/'): Promise<Response> =>
  keepPage(
    key,
    new Response('<html><body>A</body></html>', { headers: { 'Content-Type': 'text/html' } }),
    false,
    { ...startPage(), marks: new Set(marks) },
    key.slice(key.indexOf('/')),
  );

describe('turning it on', () => {
  it('writes the rules before those of the owner, and takes them away again', async () => {
    server();
    await startLiteSpeed(0);
    expect(hasLiteSpeed()).toBe(true);
    const text = readFileSync(rules, 'utf8');
    expect(text.startsWith('# BEGIN Pressa LiteSpeed')).toBe(true);
    expect(text.endsWith(ORIGINAL)).toBe(true);
    await stopLiteSpeed();
    expect([readFileSync(rules, 'utf8'), option('litespeed'), hasLiteSpeed()]).toEqual([ORIGINAL, false, false]);
  });
  it.each([
    [{ keeps: false }, 'nie trzyma kopii'],
    [{ minds: false }, 'zalogowanym'],
    [{ clears: false }, 'nie usuwa kopii'],
    [{ breaks: true }, 'strona główna'],
  ])(
    'gives the file back when the trial fails: %o',
    async (faults, message) => {
      server(faults);
      await expect(startLiteSpeed(0)).rejects.toThrow(message);
      expect([readFileSync(rules, 'utf8'), option('litespeed')]).toEqual([ORIGINAL, false]);
    },
    15_000,
  );
  it('starts without the copies from the last time', async () => {
    const kept = server();
    const old = tagsOf(['post:1']).split(',');
    kept.set('https://x.pl/old/', { text: 'old', tags: old });
    await startLiteSpeed(0);
    expect(kept.has('https://x.pl/old/')).toBe(false);
  });
  it('gives the server time to read the new rules', async () => {
    server();
    const start = Date.now();
    await startLiteSpeed(400);
    expect(Date.now() - start).toBeGreaterThanOrEqual(390);
  });
  it('lets nothing from the settings break out of the rules', () => {
    const text = rulesText('sklep_*\nzle"]\\\nRewriteRule x\nab$1');
    expect(text.split('\n').filter((line) => line.startsWith('RewriteRule'))).toEqual(['RewriteRule .* - [E=Cache-Control:no-cache]']);
    expect(text).toContain('(pressa_|sklep_[^=;]*=|zle...=|RewriteRule.x=|ab.1=)');
    expect(withoutRules(text + ORIGINAL)).toBe(ORIGINAL);
  });
  it('stays off when a moved site has brought the setting without the rules', async () => {
    await setOption('litespeed', true);
    forgetRules();
    expect(hasLiteSpeed()).toBe(false);
    expect((await page(['post:1'])).headers.has(CONTROL)).toBe(false);
  });
});

describe('pages', () => {
  beforeEach(async () => {
    server();
    await startLiteSpeed(0);
    await flushEdge();
    await run('DELETE FROM {jobs}');
  });
  it('leave with what they were made of, for the main address only', async () => {
    const response = await page(['post:1', 'meta:*']);
    expect(isShared(response)).toBe(true);
    const labels = response.headers.get('x-litespeed-tag')!;
    expect(labels.split(',')).toEqual(expect.arrayContaining(tagsOf(['post:1', 'meta:*']).split(',')));
    expect(keptPage('x.pl/a/')!.response.headers.get('x-litespeed-tag')).toBe(labels);
    expect(isShared(await page(['post:1'], 'x.de/a/'))).toBe(false);
  });
  it('that something has changed in the meantime are not for keeping', async () => {
    const start = { ...startPage(), marks: new Set(['post:1']) };
    await touchPages(['post:1']);
    const response = await keepPage('x.pl/a/', new Response('<body></body>', { headers: { 'Content-Type': 'text/html' } }), false, start);
    expect(closed(response).headers.get(CONTROL)).toBe('no-cache');
    expect(response.headers.has('x-litespeed-tag')).toBe(false);
  });
  it('are left whole, because the server compresses them itself', async () => {
    const response = await page(['post:1']);
    response.headers.set('X-Pressa-Cache', 'miss');
    const sent = await pack(new Request('https://x.pl/a/', { headers: { 'accept-encoding': 'br' } }), response);
    expect(sent.headers.has('content-encoding')).toBe(false);
    expect(sent.headers.get('etag')).toBeTruthy();
  });
  it('share tags with the change that concerns them', () => {
    const goes = (page: string[], change: string[] | null): boolean =>
      purgeOf(change)
        .split(',')
        .some((item) => tagsOf(page).split(',').includes(item.replace('tag=', '')));
    expect(goes(['post:1'], ['post:1'])).toBe(true);
    expect(goes(['post:12'], ['post:1'])).toBe(false);
    expect(goes(['post:*'], ['post:1'])).toBe(true);
    expect(goes(['*'], ['comment:9'])).toBe(true);
    expect(goes(['meta:1'], ['post:1'])).toBe(false);
    expect(goes(['post:12'], null)).toBe(true);
    const many = Array.from({ length: 900 }, (_, index) => `post:${index}`);
    expect(tagsOf(many).length).toBeLessThan(2000);
    expect(goes(many, ['post:5000'])).toBe(true);
  });
  it('are cleared by the marks of a change, also when this process has no copy of them', async () => {
    await touchPages(['post:7']);
    await flushEdge();
    const [job] = await all("SELECT data FROM {jobs} WHERE kind = 'edge'");
    expect(JSON.parse(job.data)).toEqual({ paths: [], marks: ['post:7'] });
    expect(await clearCopies([], ['post:7'])).toBe(1);
    await run('DELETE FROM {jobs}');
    await touchPages(['post:7']);
    await touchContent();
    await flushEdge();
    expect(JSON.parse((await all("SELECT data FROM {jobs} WHERE kind = 'edge'"))[0].data)).toEqual({ paths: null, marks: null });
  });
  it('are all made again after an update', async () => {
    const before = version();
    await renewAfterUpdate('9.9.9');
    const after = version();
    expect(after).not.toBe(before);
    await renewAfterUpdate('9.9.9');
    expect(version()).toBe(after);
  });
});

it('takes orders only with the seal of this site', async () => {
  const url = new URL(`https://x.pl${LITESPEED_PATH}?word=a&seal=b`);
  expect((await answerLiteSpeed(new Request(url), url)).status).toBe(404);
  const forged = await answerLiteSpeed(
    new Request(url, { method: 'POST', body: '{"purge":"*","at":0}', headers: { 'X-Pressa-Seal': 'x' } }),
    url,
  );
  expect([forged.status, forged.headers.has('x-litespeed-purge')]).toEqual([404, false]);
});

it('counts a page the server has handed out, when a browser reports it', async () => {
  const seen: any[] = [];
  addAction('page.served', (visit) => void seen.push(visit), 10, 'test-seen');
  const data = JSON.parse(/const d=(\{.*?\});/.exec(seenScript('/a/'))![1]);
  const report = (agent: string): Request =>
    new Request('https://x.pl/pressa/seen', { method: 'POST', body: '{}', headers: { 'user-agent': agent, 'accept-language': 'pl' } });
  const browser = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
  expect(await noteSeen({ ...data, query: '?utm_source=list', from: 'https://www.google.com/' }, report(browser), '1.2.3.4')).toBe(true);
  expect([
    seen[0].url.pathname,
    seen[0].url.search,
    seen[0].request.method,
    seen[0].request.headers.get('referer'),
    seen[0].address,
  ]).toEqual(['/a/', '?utm_source=list', 'GET', 'https://www.google.com/', '1.2.3.4']);
  expect(await noteSeen({ ...data, path: '/b/' }, report(browser), '1.2.3.4')).toBe(false);
  expect(await noteSeen(data, report('Mozilla/5.0 (compatible; GPTBot/1.2)'), '1.2.3.4')).toBe(false);
  expect(seen).toHaveLength(1);
  removeOwner('test-seen');
});
