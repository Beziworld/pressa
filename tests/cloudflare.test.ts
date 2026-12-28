import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasCloudflare, refreshCloudflare, startCloudflare, stopCloudflare } from '../src/core/cloudflare.ts';
import { all, run } from '../src/core/db.ts';
import { clearCopies, flushEdge } from '../src/core/edge.ts';
import { answerLiteSpeed, tagsOf } from '../src/core/litespeed.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { clearPages, keepPage, startPage, touchContent, touchPages } from '../src/core/page-cache.ts';
import { freshSite } from './setup.ts';

const ZONE = 'a'.repeat(32);
const OWNER = { id: 'r0', ref: 'owner', expression: 'true', action: 'set_cache_settings' };
beforeEach(async () => {
  await freshSite();
  await setOption('site_url', 'https://blog.x.pl');
  await setOption('edge', 'cloudflare');
  await setOption('edge_token', encrypt('key'));
  clearPages();
});
afterEach(() => vi.unstubAllGlobals());
/** Goes through the trial without waiting between its requests. */
async function start(): Promise<void> {
  const real = globalThis.setTimeout;
  // Only the pause of the trial is cut short; a database that opens a connection keeps its time.
  globalThis.setTimeout = ((work: () => void, time?: number) => real(work, time === 1000 ? 0 : time)) as any;
  try {
    await startCloudflare();
  } finally {
    globalThis.setTimeout = real;
  }
}

/** Cloudflare with one zone, which keeps pages only when a rule lets it. */
function network({ keeps = true, minds = true, clears = true, through = true, rules = [OWNER] as any[] | null, status = 0 } = {}) {
  const net = { rules, calls: [] as string[], purged: [] as any[] };
  const kept = new Map<string, { text: string; tags: string[] }>();
  let last = 0;
  const say = (result: unknown): Response => Response.json({ success: true, result });
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    const url = new URL(address);
    if (url.host === 'api.cloudflare.com') {
      const [method, at] = [init.method ?? 'GET', url.pathname.replace('/client/v4', '')];
      const body = init.body ? JSON.parse(String(init.body)) : null;
      net.calls.push(`${method} ${at}${url.search}`);
      if (status) return Response.json({ success: false, errors: [{ message: 'no' }] }, { status });
      if (at === '/zones') return say(url.searchParams.get('name') === 'x.pl' ? [{ id: ZONE }] : []);
      if (at.endsWith('/purge_cache')) {
        net.purged.push(body);
        if (clears)
          for (const [name, item] of kept) if (body.purge_everything || item.tags.some((tag) => body.tags.includes(tag))) kept.delete(name);
        return say({});
      }
      if (at.endsWith('/entrypoint'))
        return net.rules
          ? say({ id: 'set', rules: net.rules })
          : Response.json({ success: false, errors: [{ message: 'none' }] }, { status: 404 });
      if (method === 'DELETE') {
        net.rules = net.rules!.filter((rule) => rule.id !== at.split('/').at(-1));
        return say({});
      }
      net.rules = [...(net.rules ?? []), ...(body.rules ?? [body]).map((rule: any) => ({ id: `r${++last}`, ...rule }))];
      return say({});
    }
    const headers = through ? { 'cf-ray': '1' } : undefined;
    if (url.pathname === '/') return new Response('home');
    const request = new Request(url, init);
    const own = minds && /pressa_/.test(request.headers.get('cookie') ?? '');
    const on = keeps && net.rules?.some((rule) => rule.action_parameters?.cache);
    if (on && !own && kept.has(url.href)) return new Response(kept.get(url.href)!.text, { headers });
    const answer = await answerLiteSpeed(request, url);
    const text = await answer.text();
    if (on && /s-maxage/.test(answer.headers.get('cache-control') ?? ''))
      kept.set(url.href, { text, tags: answer.headers.get('cache-tag')!.split(',') });
    return new Response(text, { headers });
  });
  return net;
}

describe('turning it on', () => {
  it('finds the zone, adds two rules after those of the owner and takes only them away', async () => {
    const net = network();
    await start();
    expect([hasCloudflare(), option('edge_zone')]).toEqual([true, ZONE]);
    expect(net.rules).toHaveLength(3);
    expect(net.rules![0]).toEqual(OWNER);
    expect(net.rules!.slice(1).map((rule) => rule.action_parameters.cache)).toEqual([false, true]);
    expect(net.rules![2].expression).toBe('http.host in {"blog.x.pl"} and not (http.cookie contains "pressa_")');
    expect(net.calls.some((call) => call.startsWith('PUT'))).toBe(false);
    await stopCloudflare();
    expect([net.rules, hasCloudflare()]).toEqual([[OWNER], false]);
  });
  it('makes the list of rules when the zone has none', async () => {
    const net = network({ rules: null });
    await start();
    expect(net.rules).toHaveLength(2);
  });
  it.each([
    [{ keeps: false }, 'nie trzyma kopii'],
    [{ minds: false }, 'zalogowanym'],
    [{ clears: false }, 'nie usuwa kopii'],
    [{ through: false }, 'nie prowadzi przez Cloudflare'],
    [{ status: 403 }, 'Cache Rules Edit'],
  ])('leaves no rules behind when the trial fails: %o', async (faults, message) => {
    const net = network(faults);
    await expect(start()).rejects.toThrow(message);
    expect([net.rules, hasCloudflare(), option('edge_zone')]).toEqual([[OWNER], false, '']);
  });
  it('follows the cookies from the settings, and lets nothing break out of the rule', async () => {
    const net = network();
    await start();
    await setOption('cache_skip_cookies', 'sklep_*, a") or true or ("bcd');
    await refreshCloudflare();
    expect(net.rules).toHaveLength(3);
    expect(net.rules![2].expression).toBe(
      'http.host in {"blog.x.pl"} and not (http.cookie contains "pressa_" or http.cookie contains "sklep_" or http.cookie contains "true")',
    );
    const before = net.calls.length;
    await refreshCloudflare();
    expect(net.calls).toHaveLength(before);
  });
  it('does not take rules of one zone for those of another', async () => {
    network();
    await start();
    await setOption('edge_zone', 'b'.repeat(32));
    expect(hasCloudflare()).toBe(false);
  });
});

describe('pages', () => {
  const page = (marks: string[]): Promise<Response> =>
    keepPage('blog.x.pl/a/', new Response('<html><body>A</body></html>', { headers: { 'Content-Type': 'text/html' } }), false, {
      ...startPage(),
      marks: new Set(marks),
    });
  it('carry labels only when the rules are in place', async () => {
    network();
    expect((await page(['post:1'])).headers.has('cache-tag')).toBe(false);
    await start();
    const response = await page(['post:1']);
    const labels = response.headers.get('cache-tag')!.split(',');
    expect(labels).toEqual(expect.arrayContaining(tagsOf(['post:1']).split(',')));
    expect(labels.filter((label) => label.includes('_page_'))).toHaveLength(1);
    expect(await response.text()).toContain('/pressa/seen');
  });
  it('are cleared by labels after a change, and all at once after a bigger one', async () => {
    const net = network();
    await start();
    net.purged.length = 0;
    expect(await clearCopies([], ['post:7'])).toBe(1);
    expect(net.purged[0].tags.some((tag: string) => tag.endsWith('_post_7'))).toBe(true);
    await clearCopies(null, null);
    expect(net.purged[1]).toEqual({ purge_everything: true });
  });
  it('wait together when the network has not taken the earlier order yet', async () => {
    network();
    await start();
    await flushEdge();
    await run('DELETE FROM {jobs}');
    const orders = async (): Promise<any[]> =>
      (await all("SELECT data FROM {jobs} WHERE kind = 'edge'")).map((job) => JSON.parse(job.data));
    await touchPages(['post:7']);
    await flushEdge();
    await touchPages(['post:8']);
    await flushEdge();
    expect(await orders()).toEqual([{ paths: [], marks: ['post:8', 'post:7'] }]);
    await touchContent();
    await flushEdge();
    await touchPages(['post:9']);
    await flushEdge();
    expect(await orders()).toEqual([{ paths: null, marks: null }]);
  });
});
