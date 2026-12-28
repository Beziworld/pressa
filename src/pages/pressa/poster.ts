import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import type { APIRoute } from 'astro';
import { dataDir } from '@/core/db';
import { fetchOutside } from '@/core/outside';
import { signedEquals, sign } from '@/core/render';

const HOST = /^https:\/\/i\.vimeocdn\.com\//;
/** Picture of a film, taken once from its service and kept here, so that the service does not see the visitor. */
export const GET: APIRoute = async ({ url }) => {
  const [, kind, id] = /^(youtube|vimeo):([\w-]{1,20})$/.exec(url.searchParams.get('film') ?? '') ?? [];
  const empty = (): Response => new Response(null, { status: 404, headers: { 'Cache-Control': 'public, max-age=3600' } });
  // The key keeps strangers from filling the disk with pictures of films that are not on this site.
  if (!id || !signedEquals(`poster:${kind}:${id}`, `${url.searchParams.get('key') ?? ''}${sign(`poster:${kind}:${id}`).slice(20)}`))
    return empty();
  const file = path.join(dataDir('cache', 'posters'), `${kind}-${id}.webp`);
  if (!existsSync(file)) {
    try {
      let source = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
      if (kind === 'vimeo')
        source =
          JSON.parse(
            (
              await fetchOutside(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${id}`)}&width=1280`, {
                limit: 200_000,
              })
            ).body.toString(),
          ).thumbnail_url ?? '';
      if (kind === 'vimeo' && !HOST.test(source)) return empty();
      const large =
        kind === 'youtube'
          ? await fetchOutside(`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, { limit: 5_000_000 }).catch(() => null)
          : null;
      const picture = large ?? (await fetchOutside(source, { limit: 5_000_000 }));
      const draft = `${file}.${randomBytes(4).toString('hex')}`;
      await writeFile(
        draft,
        await sharp(picture.body)
          .resize({ width: 1280, height: 720, fit: 'cover', withoutEnlargement: true })
          .webp({ quality: 72 })
          .toBuffer(),
      );
      await rename(draft, file);
    } catch {
      return empty();
    }
  }
  return new Response(new Uint8Array(await readFile(file)), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=2592000' },
  });
};
