import type { APIRoute } from 'astro';
import { errorResponse } from '@/core/error-page';
import { isHidden } from '@/core/render';
import { newsMap, sitemapPart } from '@/core/sitemap';

/** A part of the map of a large site. */
export const GET: APIRoute = async ({ params, request }) => {
  const map = isHidden()
    ? null
    : params.part === 'news'
      ? await newsMap()
      : /^\d{1,4}$/.test(params.part ?? '')
        ? await sitemapPart(Number(params.part))
        : null;
  return map ? new Response(map, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } }) : errorResponse(404, { request });
};
