import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { APIRoute } from 'astro';
import { get } from '@/core/db';
import { localFile } from '@/core/file-store';
import { errorResponse } from '@/core/error-page';
import { mayOpen, rendition, type Media } from '@/core/media';

/** Serves only files known to the media library, with range support for audio and video. */
export const GET: APIRoute = async ({ params, url, request, locals }) => {
  const media = await get<Media>('SELECT * FROM {media} WHERE file = ?', params.file ?? '');
  if (!media) return errorResponse(404, { request, title: 'Nie ma takiego pliku', text: 'Został usunięty albo adres zawiera literówkę.' });
  if (!mayOpen(media, !!locals.user, url.searchParams)) return errorResponse(403, { request, title: 'Ten plik nie jest dla wszystkich', text: media.access === 'members' ? 'Zaloguj się, aby go otworzyć.' : 'Link wygasł albo jest niepełny. Poproś o nowy.' });
  const resized = await rendition(media, url.searchParams.get('size') ?? '').catch(() => null);
  const file = resized ?? await localFile(media).catch((error) => { console.error('[store]', error.message); return ''; });
  const size = (await stat(file).catch(() => null))?.size;
  if (size === undefined) return errorResponse(404, { request, title: 'Nie ma takiego pliku', text: 'Został usunięty albo adres zawiera literówkę.' });
  const headers = new Headers({
    'Content-Type': resized ? 'image/webp' : media.mime, 'Cache-Control': media.access ? 'private, no-store' : 'public, max-age=31536000, immutable', 'Accept-Ranges': 'bytes',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; img-src 'self'",
  });
  if (!/^(image|video|audio)\//.test(media.mime) && media.mime !== 'application/pdf') headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(media.name)}`);
  const range = request.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/);
  let [start, end] = [0, size - 1];
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  headers.set('Content-Length', String(end - start + 1));
  return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, { status: headers.has('Content-Range') ? 206 : 200, headers });
};
