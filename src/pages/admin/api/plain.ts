import { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';
import type { APIRoute } from 'astro';
import { errorResponse } from '@/core/error-page';
import { plainArchive } from '@/core/plain-site';
import { can } from '@/core/users';

/** Gives the published site as plain HTML pages in one archive. */
export const POST: APIRoute = ({ locals, request }) => {
  if (!can(locals.user, '*')) return errorResponse(403, { request });
  const stream = Readable.from(plainArchive()).on('error', (error) => {
    console.error('[plain]', error);
    packed.destroy(error);
  });
  const packed = stream.pipe(createGzip());
  return new Response(Readable.toWeb(packed) as ReadableStream, {
    headers: {
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="site-html-${new Date().toISOString().slice(0, 10)}.tar.gz"`,
      'Cache-Control': 'private, no-store',
    },
  });
};
