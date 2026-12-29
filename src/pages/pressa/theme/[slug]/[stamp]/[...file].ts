import type { APIRoute } from 'astro';
import { requestBase, withBase } from '@/core/base';
import { errorResponse } from '@/core/error-page';
import { readThemeFile } from '@/core/theme-store';
import { editorStyleBelow, findTheme } from '@/core/themes';

const KINDS: Record<string, string> = {
  css: 'text/css; charset=utf-8',
  webp: 'image/webp',
  avif: 'image/avif',
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
};
/** Files of a theme installed in the panel. The address holds a part of the hash of the package, so a file under it never changes. */
export const GET: APIRoute = async ({ params, request }) => {
  const { slug = '', stamp = '', file = '' } = params;
  const type = KINDS[file.split('.').pop() ?? ''];
  const data = type && (await readThemeFile(slug, stamp, file));
  if (!data) return errorResponse(404, { request });
  // The editor needs the styles of the parent as well; on the site those have a link of their own.
  const below = file === 'editor.css' && findTheme(slug) ? editorStyleBelow(slug) : undefined;
  return new Response(
    below
      ? Buffer.concat([Buffer.from(`@import url(${JSON.stringify(withBase(requestBase(request), below))});\n`), data])
      : new Uint8Array(data),
    {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    },
  );
};
