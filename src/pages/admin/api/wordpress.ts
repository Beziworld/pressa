import { Readable } from 'node:stream';
import type { APIRoute } from 'astro';
import { errorResponse } from '@/core/error-page';
import { wordpressExport } from '@/core/wxr';
import { can } from '@/core/users';

/** Gives everything in the format of WordPress. Addresses of e-mail are inside, so only somebody who may do everything gets it. */
export const POST: APIRoute = ({ locals, request }) => {
  if (!can(locals.user, '*')) return errorResponse(403, { request });
  const stream = Readable.from(wordpressExport(), { objectMode: false }).on('error', (error) => console.error('[wordpress]', error));
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="wordpress-${new Date().toISOString().slice(0, 10)}.xml"`,
      'Cache-Control': 'private, no-store',
    },
  });
};
