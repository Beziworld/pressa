import { option } from './options.ts';

/** Name by which the server knows a request made by the rules below. */
const TAG = 'pressa';
/**
 * Rules by which a browser fetches a page of this site when somebody is about to press its link, so the
 * page opens at once. Only ready pages are fetched: the server refuses the others in `refusesAhead`.
 */
export function rulesAhead(): string {
  if (!option('links_ahead') || !option('cache_pages')) return '';
  const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/$/, '');
  return JSON.stringify({
    tag: TAG,
    prefetch: [
      {
        source: 'document',
        eagerness: 'moderate',
        where: {
          and: [
            { href_matches: `${base}/*` },
            { not: { href_matches: ['admin', 'api', 'uploads', 'pressa'].flatMap((name) => [`${base}/${name}`, `${base}/${name}/*`]) } },
            { not: { href_matches: `${base}/*\\?*` } },
            { not: { selector_matches: '[download], [rel~=nofollow], [data-no-ahead], [data-no-ahead] a' } },
          ],
        },
      },
    ],
  }).replaceAll('<', '\\u003c');
}
export const isAhead = (request: Request): boolean =>
  /prefetch|prerender/i.test(request.headers.get('sec-purpose') ?? '') &&
  (request.headers.get('sec-speculation-tags') ?? '').includes(`"${TAG}"`);
/** A page made for one person, such as a cart, may change before it is opened. After this answer the browser asks again on the press. */
export const refusesAhead = (request: Request, key: string): Response | null =>
  !key && isAhead(request) ? new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } }) : null;
