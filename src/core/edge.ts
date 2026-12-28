import { createHmac } from 'node:crypto';
import { askNetwork, clearCloudflare, hasCloudflare, isZone } from './cloudflare.ts';
import { all, run } from './db.ts';
import { wholeAddresses } from './domains.ts';
import { clearLiteSpeed, hasLiteSpeed } from './litespeed.ts';
import { decrypt, option, siteAddress } from './options.ts';
import { addJob, JobStop } from './queue.ts';

/**
 * A network that keeps copies of pages close to visitors, such as Cloudflare or Bunny. It learns
 * about every change, so a page never lives there longer than its content.
 */
export const EDGES: Record<string, string> = { cloudflare: 'Cloudflare', bunny: 'Bunny', url: 'Webhook' };
export const hasEdge = (): boolean => Object.hasOwn(EDGES, option('edge'));
/** Header for pages that a network may keep. Browsers ask again every time, which costs little, because the answer comes from nearby. */
export const EDGE_HEADER = 'public, max-age=0, s-maxage=3600, must-revalidate';
/** More addresses than this are cleared by clearing everything. */
const MOST = 300;

const store = globalThis as unknown as { __pressaEdge?: { paths: Set<string> | null; marks: Set<string> | null; timer?: NodeJS.Timeout } };
/** Whether anything in front of the application keeps pages of this site. */
export const hasCopies = (): boolean => hasEdge() || hasLiteSpeed();
/** Whether anything clears pages by what they were made of instead of by their addresses. */
const usesMarks = (): boolean => hasLiteSpeed() || hasCloudflare();
/** Notes what has changed; null means everything. A network is told addresses, and the web server the marks of the change. Several changes in a row become one request. */
export function purgeEdge(paths: string[] | null, marks: string[] | null = null): void {
  if (!hasCopies() || (paths && !paths.length && !usesMarks())) return;
  const waiting = (store.__pressaEdge ??= { paths: new Set(), marks: new Set() });
  if (!marks || !waiting.marks) waiting.marks = null;
  else for (const mark of marks) waiting.marks.add(mark);
  if (!paths || !waiting.paths) waiting.paths = null;
  else for (const path of paths) waiting.paths.add(path);
  waiting.timer ??= setTimeout(() => void flushEdge().catch((error) => console.error('[edge]', error)), 1000).unref();
}
interface Order {
  paths: string[] | null;
  marks?: string[] | null;
}
const both = (a: string[] | null, b: string[] | null): string[] | null => (a && b ? [...new Set([...a, ...b])] : null);
/** An order without marks was made before anything used them, so it clears everything. */
const joined = (a: Order, b: Order): Order => ({
  paths: both(a.paths, b.paths),
  ...(a.marks === undefined ? {} : { marks: both(a.marks, b.marks ?? null) }),
});
export async function flushEdge(): Promise<void> {
  const waiting = store.__pressaEdge;
  store.__pressaEdge = undefined;
  clearTimeout(waiting?.timer);
  if (!waiting) return;
  const paths = waiting.paths && waiting.paths.size <= MOST ? [...waiting.paths] : null;
  // A job tries again when the other side does not answer, so no change is lost.
  const data: Order = { paths, ...(usesMarks() ? { marks: waiting.marks && [...waiting.marks] } : {}) };
  // Networks take only a few orders a minute, so those that still wait become a part of this one.
  const earlier = await all<{ id: number; data: string }>("SELECT id, data FROM {jobs} WHERE kind = 'edge' AND status = 'waiting'");
  await addJob('edge', 'Czyszczenie kopii w sieci CDN', earlier.map((job) => JSON.parse(job.data) as Order).reduce(joined, data));
  for (const { id } of earlier) await run("DELETE FROM {jobs} WHERE id = ? AND status = 'waiting'", id);
}

/** Clears what stands in front of the application, the nearest first, so that the network does not take an old page from the web server again. */
export async function clearCopies(paths: string[] | null, marks: string[] | null): Promise<number> {
  if (hasLiteSpeed()) await clearLiteSpeed(marks);
  const network =
    hasCloudflare() && marks ? await clearCloudflare(marks) : hasEdge() && (!paths || paths.length) ? await clearEdge(paths) : 0;
  return Number(hasLiteSpeed()) + network;
}
/** Asks the network to forget pages, or everything when there is no list. Returns how many requests it took. */
export async function clearEdge(paths: string[] | null): Promise<number> {
  const [kind, zone, token] = [option('edge'), option('edge_zone').trim(), decrypt(option('edge_token'))];
  const urls = paths?.map((path) => wholeAddresses(siteAddress() + path)) ?? null;
  if (kind === 'cloudflare') {
    if (!isZone(zone)) throw new JobStop('Podaj identyfikator strefy Cloudflare: 32 znaki z zakładki Overview.');
    const chunks = urls
      ? Array.from({ length: Math.ceil(urls.length / 30) }, (_, index) => ({ files: urls.slice(index * 30, index * 30 + 30) }))
      : [{ purge_everything: true }];
    for (const body of chunks)
      await askNetwork(`https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    return chunks.length;
  }
  if (kind === 'bunny') {
    if (!urls || urls.length > 20) {
      if (!/^\d+$/.test(zone)) throw new JobStop('Podaj numer strefy Bunny (Pull Zone ID).');
      await askNetwork(`https://api.bunny.net/pullzone/${zone}/purgeCache`, { method: 'POST', headers: { AccessKey: token } });
      return 1;
    }
    for (const url of urls)
      await askNetwork(`https://api.bunny.net/purge?url=${encodeURIComponent(url)}&async=true`, {
        method: 'POST',
        headers: { AccessKey: token },
      });
    return urls.length;
  }
  if (kind === 'url') {
    const body = JSON.stringify({ everything: !urls, urls: urls ?? [] });
    await askNetwork(option('edge_url'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Pressa-Signature': `sha256=${createHmac('sha256', token).update(body).digest('hex')}`,
      },
      body,
    });
    return 1;
  }
  return 0;
}

export interface Layer {
  name: string;
  clue: string;
  /** What it means for the owner. */ keeps: boolean;
}
/** Recognises caches of others by the headers they add. */
export function foreignLayers(headers: Headers): Layer[] {
  const found: Layer[] = [];
  const see = (header: string, name: string | ((value: string) => string), hit = /hit|stale|revalidated|updating/i): void => {
    const value = headers.get(header);
    if (value)
      found.push({ name: typeof name === 'string' ? name : name(value), clue: `${header}: ${value.slice(0, 80)}`, keeps: hit.test(value) });
  };
  see('cf-cache-status', 'Cloudflare');
  see('cdn-cache', 'Bunny');
  see('x-litespeed-cache', 'LiteSpeed Cache');
  see('x-varnish', 'Varnish', /\d+\s+\d+/);
  see('x-proxy-cache', 'Nginx');
  see('x-nginx-cache', 'Nginx');
  see('x-fastcgi-cache', 'Nginx');
  see('x-sg-cache', 'SiteGround');
  see('x-kinsta-cache', 'Kinsta');
  see('x-sucuri-cache', 'Sucuri');
  see('x-vercel-cache', 'Vercel');
  see('x-nf-request-id', 'Netlify', /^$/);
  see('x-cache', (value) =>
    /cloudfront/i.test(value)
      ? 'CloudFront'
      : headers.has('x-served-by')
        ? 'Fastly'
        : /varnish/i.test(headers.get('via') ?? '')
          ? 'Varnish'
          : 'CDN',
  );
  if (!found.length && /cloudflare/i.test(headers.get('server') ?? ''))
    found.push({ name: 'Cloudflare', clue: 'server: cloudflare', keeps: false });
  return found.filter((layer, index) => found.findIndex((other) => other.name === layer.name) === index);
}
