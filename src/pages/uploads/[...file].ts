import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { APIRoute } from 'astro';
import { get } from '@/core/db';
import { localFile } from '@/core/file-store';
import { errorResponse } from '@/core/error-page';
import { isWriter } from '@/core/access';
import { mayOpen, type Media } from '@/core/media';
import { isMarked, markedOriginal, pictureFor } from '@/core/pictures';

/** Serves only files known to the media library, with range support for audio and video. */
export const GET: APIRoute = async ({ params, url, request, locals }) => {
  const media = await get<Media>('SELECT * FROM {media} WHERE file = ?', params.file ?? '');
  if (!media) return errorResponse(404, { request, title: 'Nie ma takiego pliku', text: 'Został usunięty albo adres zawiera literówkę.' });
  if (!mayOpen(media, !!locals.user, url.searchParams))
    return errorResponse(403, {
      request,
      title: 'Ten plik nie jest dla wszystkich',
      text: media.access === 'members' ? 'Zaloguj się, aby go otworzyć.' : 'Link wygasł albo jest niepełny. Poproś o nowy.',
    });
  const resized = await pictureFor(media, url.searchParams.get('size') ?? '', request.headers.get('accept') ?? '').catch((error) => {
    console.error('[pictures]', media.file, error.message);
    return null;
  });
  // People who work on the site see the file as it was uploaded; everybody else sees it signed.
  const plain = isMarked(media) && !resized && isWriter(locals.user);
  const marked = resized || plain ? null : await markedOriginal(media).catch(() => null);
  const file =
    resized?.file ??
    marked ??
    (await localFile(media).catch((error) => {
      console.error('[store]', error.message);
      return '';
    }));
  const size = (await stat(file).catch(() => null))?.size;
  if (size === undefined)
    return errorResponse(404, { request, title: 'Nie ma takiego pliku', text: 'Został usunięty albo adres zawiera literówkę.' });
  const headers = new Headers({
    'Content-Type': resized?.mime ?? media.mime,
    'Cache-Control':
      media.access || plain
        ? 'private, no-store'
        : resized && !resized.final
          ? 'public, max-age=300'
          : 'public, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; img-src 'self'",
  });
  if (resized) headers.set('Vary', 'Accept');
  if (!/^(image|video|audio)\//.test(media.mime) && media.mime !== 'application/pdf')
    headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(media.name)}`);
  const range = request.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/);
  let [start, end] = [0, size - 1];
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  headers.set('Content-Length', String(end - start + 1));
  return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, {
    status: headers.has('Content-Range') ? 206 : 200,
    headers,
  });
};
