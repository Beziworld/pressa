import { siteScript } from './site-scripts.ts';
import { botOf } from './bots.ts';
import { doAction } from './hooks.ts';
import { countHit } from './page-cache.ts';
import { sign, signedEquals, siteUrl } from './render.ts';

/**
 * A page handed out by the web server never reaches the application, so the browser says that it
 * has been read. Nothing is kept in the browser, and the address is signed, so nobody can report
 * pages that do not exist.
 */
export function seenScript(path: string): string {
  const data = JSON.stringify({ path, check: sign(`seen:${path}`) }).replace(/</g, '\\u003c');
  return siteScript(
    `(()=>{const d=${data};const f=()=>navigator.sendBeacon&&navigator.sendBeacon((document.documentElement.dataset.base||'')+'/pressa/seen',JSON.stringify({...d,query:location.search,from:document.referrer}));document.prerendering?document.addEventListener('prerenderingchange',f,{once:true}):f()})()`,
  );
}
/** Passes a visit on as if the application had served the page itself. */
export async function noteSeen(data: any, request: Request, address: string): Promise<boolean> {
  if (!data || typeof data.path !== 'string' || typeof data.check !== 'string' || !signedEquals(`seen:${data.path}`, data.check))
    return false;
  if (botOf(request.headers)) return false;
  const url = new URL(siteUrl(data.path));
  url.search = String(data.query ?? '').slice(0, 500);
  const headers = new Headers(request.headers);
  for (const name of ['content-type', 'content-length', 'referer']) headers.delete(name);
  if (URL.canParse(String(data.from ?? ''))) headers.set('referer', String(data.from).slice(0, 500));
  countHit(url.host, url.pathname);
  await doAction('page.served', { request: new Request(url, { headers }), url, user: null, address, status: 200, type: 'text/html' });
  return true;
}
