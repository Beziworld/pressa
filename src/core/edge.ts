import { createHmac } from 'node:crypto';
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
/** Notes what has changed; null means everything. A network is told addresses, and the web server the marks of the change. Several changes in a row become one request. */
export function purgeEdge(paths: string[] | null, marks: string[] | null = null): void {
  if (!hasCopies() || (paths && !paths.length && !hasLiteSpeed())) return;
  const waiting = (store.__pressaEdge ??= { paths: new Set(), marks: new Set() });
  if (!marks || !waiting.marks) waiting.marks = null; else for (const mark of marks) waiting.marks.add(mark);
  if (!paths || !waiting.paths) waiting.paths = null; else for (const path of paths) waiting.paths.add(path);
  waiting.timer ??= setTimeout(() => void flushEdge().catch((error) => console.error('[edge]', error)), 1000).unref();
}
export async function flushEdge(): Promise<void> {
  const waiting = store.__pressaEdge;
  store.__pressaEdge = undefined;
  clearTimeout(waiting?.timer);
  if (!waiting) return;
  const paths = waiting.paths && waiting.paths.size <= MOST ? [...waiting.paths] : null;
  // A job tries again when the other side does not answer, so no change is lost.
  await addJob('edge', 'Czyszczenie kopii w sieci CDN', { paths, ...(hasLiteSpeed() ? { marks: waiting.marks && [...waiting.marks] } : {}) });
}

const answer = async (address: string, init: RequestInit): Promise<any> => {
  const response = await fetch(address, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  const text = (await response.text()).slice(0, 20_000);
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* some answers are plain */ }
  const reason = data?.errors?.[0]?.message ?? data?.Message ?? text.replace(/<[^>]+>/g, ' ').trim().slice(0, 200);
  if (response.status === 401 || response.status === 403) throw new JobStop(`Sieć CDN odrzuciła klucz. ${reason}`);
  if (!response.ok || data?.success === false) throw new Error(`Sieć CDN odpowiedziała błędem ${response.status}. ${reason}`);
  return data;
};
/** Clears what stands in front of the application, the nearest first, so that the network does not take an old page from the web server again. */
export async function clearCopies(paths: string[] | null, marks: string[] | null): Promise<number> {
  if (hasLiteSpeed()) await clearLiteSpeed(marks);
  return Number(hasLiteSpeed()) + (hasEdge() && (!paths || paths.length) ? await clearEdge(paths) : 0);
}
/** Asks the network to forget pages, or everything when there is no list. Returns how many requests it took. */
export async function clearEdge(paths: string[] | null): Promise<number> {
  const [kind, zone, token] = [option('edge'), option('edge_zone').trim(), decrypt(option('edge_token'))];
  const urls = paths?.map((path) => wholeAddresses(siteAddress() + path)) ?? null;
  if (kind === 'cloudflare') {
    if (!/^[a-f0-9]{32}$/i.test(zone)) throw new JobStop('Podaj identyfikator strefy Cloudflare: 32 znaki z zakładki Overview.');
    const chunks = urls ? Array.from({ length: Math.ceil(urls.length / 30) }, (_, index) => ({ files: urls.slice(index * 30, index * 30 + 30) })) : [{ purge_everything: true }];
    for (const body of chunks) await answer(`https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return chunks.length;
  }
  if (kind === 'bunny') {
    if (!urls || urls.length > 20) {
      if (!/^\d+$/.test(zone)) throw new JobStop('Podaj numer strefy Bunny (Pull Zone ID).');
      await answer(`https://api.bunny.net/pullzone/${zone}/purgeCache`, { method: 'POST', headers: { AccessKey: token } });
      return 1;
    }
    for (const url of urls) await answer(`https://api.bunny.net/purge?url=${encodeURIComponent(url)}&async=true`, { method: 'POST', headers: { AccessKey: token } });
    return urls.length;
  }
  if (kind === 'url') {
    const body = JSON.stringify({ everything: !urls, urls: urls ?? [] });
    await answer(option('edge_url'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Pressa-Signature': `sha256=${createHmac('sha256', token).update(body).digest('hex')}` }, body });
    return 1;
  }
  return 0;
}

export interface Layer { name: string; clue: string; /** What it means for the owner. */ keeps: boolean }
/** Recognises caches of others by the headers they add. */
export function foreignLayers(headers: Headers): Layer[] {
  const found: Layer[] = [];
  const see = (header: string, name: string | ((value: string) => string), hit = /hit|stale|revalidated|updating/i): void => {
    const value = headers.get(header);
    if (value) found.push({ name: typeof name === 'string' ? name : name(value), clue: `${header}: ${value.slice(0, 80)}`, keeps: hit.test(value) });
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
  see('x-cache', (value) => (/cloudfront/i.test(value) ? 'CloudFront' : headers.has('x-served-by') ? 'Fastly' : /varnish/i.test(headers.get('via') ?? '') ? 'Varnish' : 'CDN'));
  if (!found.length && /cloudflare/i.test(headers.get('server') ?? '')) found.push({ name: 'Cloudflare', clue: 'server: cloudflare', keeps: false });
  return found.filter((layer, index) => found.findIndex((other) => other.name === layer.name) === index);
}
