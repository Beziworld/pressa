import type { APIRoute } from 'astro';
import { liveParts } from '@/core/live-parts';
import { withLanguage, splitPath } from '@/core/i18n';

/** Parts of a page made for the person who asks. */
export const GET: APIRoute = async ({ url, request, locals }) => {
  const path = url.searchParams.get('path') ?? '/';
  const wanted = url.searchParams.getAll('part').map((item) => {
    const at = item.indexOf(':');
    return { name: at < 0 ? item : item.slice(0, at), argument: at < 0 ? '' : item.slice(at + 1, at + 101) };
  });
  const parts = await withLanguage(splitPath(path).language, true, () => liveParts(wanted, { request, user: locals.user, path }));
  return Response.json({ parts }, { headers: { 'Cache-Control': 'private, no-store' } });
};
