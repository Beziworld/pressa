import type { APIRoute } from 'astro';
import { errorResponse } from '@/core/error-page';
import { listFeed } from '@/core/feed';
import { resolve } from '@/core/query';

/** Feed of a category, a tag, an author or a type of content, at the address of its list. */
export const GET: APIRoute = async ({ url, request }) => {
  const list = new URL(url);
  list.pathname = url.pathname.replace(/feed\/?$/, '');
  return (await listFeed(await resolve(list))) ?? errorResponse(404, { request });
};
