import { rebaseHtml, requestBase } from '@/core/base';
import { isDemo } from '@/core/demo';
import { developerBar } from '@/core/developer-bar';
import { domainOf, hasDomains, outward, outwardHtml, ownMap, wholeAddresses } from '@/core/domains';
import { freshAddresses } from '@/core/media';
import { panelPolicy, panelTrial } from '@/core/panel-scripts';
import type { Profile } from '@/core/profile';
import { siteUrl } from '@/core/render';
import { scriptPolicy, trialPolicy } from '@/core/scripts';

/** Pages of a site in a subfolder leave with the folder added to their links. */
export async function rebase(request: Request, response: Response): Promise<Response> {
  const base = requestBase(request);
  if (!base || !response.headers.get('content-type')?.startsWith('text/html') || !response.body) return response;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(rebaseHtml(await response.text(), base), { status: response.status, statusText: response.statusText, headers });
}

/** Adds the developer bar to a finished page; the page has headers for one person already. */
export async function addBar(response: Response, profile: Profile): Promise<Response> {
  const html = await response.text();
  const end = html.lastIndexOf('</body>');
  return new Response(end < 0 ? html : `${html.slice(0, end)}${developerBar(profile)}${html.slice(end)}`, response);
}

/** Reads the whole page while its language is still set and before the headers are sent, so a failing template becomes an error page. */
export async function complete(response: Response, admin: boolean): Promise<Response> {
  if (!response.headers.get('content-type')?.startsWith('text/html') || !response.body) return response;
  if (!admin) return new Response(freshAddresses(await response.text()), response);
  const page = new Response(await response.text(), response);
  const policy = page.headers.get('Content-Security-Policy') ?? '';
  // A page that brings a stricter rule of its own keeps it.
  if (policy.startsWith(POLICY) && !policy.includes('script-src')) {
    page.headers.set('Content-Security-Policy', policy + panelPolicy());
    page.headers.set('Content-Security-Policy-Report-Only', panelTrial());
  }
  return page;
}

/** Addresses of languages with domains of their own, in the form for the domain this page is read from. */
export async function settle(response: Response, admin: boolean, here: string, path: string): Promise<Response> {
  if (admin || !hasDomains()) return response;
  const location = response.headers.get('location');
  if (location) response.headers.set('Location', location.startsWith('/') ? outward(location, here) : wholeAddresses(location));
  const type = response.headers.get('content-type') ?? '';
  if (!response.body || !/^(text\/(html|plain|markdown)|application\/([\w.+-]*xml))/.test(type) || path.startsWith('/uploads/'))
    return response;
  const body = await response.text();
  const own = here ? domainOf(here) : '';
  return new Response(
    /^\/sitemap(-(\d+|news))?\.xml$/.test(path)
      ? ownMap(body, here)
      : type.startsWith('text/html')
        ? outwardHtml(body, here)
        : path === '/robots.txt' && own
          ? body.replaceAll(siteUrl(), own)
          : wholeAddresses(body),
    response,
  );
}

/** Scripts stay open, because the owner may add analytics and chat; the rest closes the usual ways of abusing injected markup. */
const POLICY = "object-src 'none'; base-uri 'self'; frame-ancestors 'self'";
/** Sets the rules about scripts. Hashes belong to the page just drawn, so a copy that is kept takes them along and is never given new ones. */
export function ruled(response: Response, personal: boolean, site = !personal): Response {
  const { headers } = response;
  if (headers.has('Content-Security-Policy')) return response;
  headers.set('Content-Security-Policy', `${POLICY}${personal ? "; form-action 'self'" : ''}${site ? scriptPolicy() : ''}`);
  if (site && trialPolicy()) headers.set('Content-Security-Policy-Report-Only', trialPolicy());
  return response;
}
export function secure(response: Response, personal: boolean, site = !personal): Response {
  const { headers } = ruled(response, personal, site);
  headers.set('X-Content-Type-Options', 'nosniff');
  if (isDemo()) headers.set('X-Robots-Tag', 'noindex');
  if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('Permissions-Policy', `camera=(${personal ? 'self' : ''}), microphone=(${personal ? 'self' : ''}), geolocation=()`);
  if (siteUrl().startsWith('https:')) headers.set('Strict-Transport-Security', 'max-age=31536000');
  if (personal && !headers.has('Cache-Control')) headers.set('Cache-Control', 'private, no-store');
  return response;
}
