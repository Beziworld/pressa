import { readFile } from 'node:fs/promises';
import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { findMedia } from '@/core/media';
import { localFile } from '@/core/file-store';
import { option } from '@/core/options';

const kept = new Map<string, Buffer>();
const MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#2145d6"/><path d="M176 392V120h104a88 88 0 0 1 0 176h-46v96z" fill="#fff"/><circle cx="276" cy="208" r="34" fill="#2145d6"/></svg>';
/** The logo of the panel as an icon of an application. `full` leaves room for the shapes phones cut icons to. */
export const GET: APIRoute = async ({ url }) => {
  const size = url.searchParams.get('size') === '512' ? 512 : 192;
  const full = url.searchParams.has('full');
  const logo = await findMedia(option('panel_logo'));
  const key = `${logo?.id ?? 0}:${logo?.bytes ?? 0}:${size}:${full}`;
  if (!kept.has(key)) {
    const inner = Math.round(size * (full ? 0.62 : 0.8));
    const picture = logo ? await readFile(await localFile(logo).then(String)).then((data) => sharp(data).resize(inner, inner, { fit: 'contain', background: '#ffffff00' }).png().toBuffer()).catch(() => null) : null;
    const image = picture ? await sharp({ create: { width: size, height: size, channels: 4, background: '#ffffff' } }).composite([{ input: picture }]).png().toBuffer() : await sharp(Buffer.from(MARK)).resize(size, size).png().toBuffer();
    if (kept.size > 20) kept.clear();
    kept.set(key, image);
  }
  return new Response(new Uint8Array(kept.get(key)!), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' } });
};
