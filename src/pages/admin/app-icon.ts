import { readFile } from 'node:fs/promises';
import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { findMedia } from '@/core/media';
import { localFile } from '@/core/file-store';
import { option } from '@/core/options';

const kept = new Map<string, Buffer>();
const MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="8" y1="52" x2="56" y2="4"><stop stop-color="#5468ff"/><stop offset=".55" stop-color="#a855f7"/><stop offset="1" stop-color="#f472d0"/></linearGradient></defs><rect width="64" height="64" fill="#0c0f19"/><g fill="url(#g)" transform="translate(13.200 12.500) scale(.61)"><path d="M10 4h25a21 21 0 0 1 0 42H26V33h9a8 8 0 0 0 0-16H10z"/><path d="M10 20.500h12.500V60H10z"/></g></svg>';
/** The logo of the panel as an icon of an application. `full` leaves room for the shapes phones cut icons to. */
export const GET: APIRoute = async ({ url }) => {
  const size = url.searchParams.get('size') === '512' ? 512 : 192;
  const full = url.searchParams.has('full');
  const logo = await findMedia(option('panel_logo'));
  const key = `${logo?.id ?? 0}:${logo?.bytes ?? 0}:${size}:${full}`;
  if (!kept.has(key)) {
    const inner = Math.round(size * (full ? 0.62 : 0.8));
    const picture = logo
      ? await readFile(await localFile(logo).then(String))
          .then((data) => sharp(data).resize(inner, inner, { fit: 'contain', background: '#ffffff00' }).png().toBuffer())
          .catch(() => null)
      : null;
    const image = picture
      ? await sharp({ create: { width: size, height: size, channels: 4, background: '#ffffff' } })
          .composite([{ input: picture }])
          .png()
          .toBuffer()
      : await sharp(Buffer.from(MARK), { density: 600 }).resize(size, size).png().toBuffer();
    if (kept.size > 20) kept.clear();
    kept.set(key, image);
  }
  return new Response(new Uint8Array(kept.get(key)!), {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' },
  });
};
