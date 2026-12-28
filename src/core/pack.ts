import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { isShared } from './litespeed.ts';

const [brotli, zip] = [promisify(brotliCompress), promisify(gzip)];
const TEXT = /^(text\/(html|css|plain|xml)|application\/((rss|atom|ld)\+)?(xml|json|javascript))\b/;
/**
 * Pages for visitors leave compressed, and a browser that has the same page already gets a short
 * answer instead. Answers made for one person are left alone, because the length of a compressed
 * page that holds a secret can give the secret away.
 */
export async function pack(request: Request, response: Response): Promise<Response> {
  if (
    !['GET', 'HEAD'].includes(request.method) ||
    response.status !== 200 ||
    !/^(hit|miss)/.test(response.headers.get('x-pressa-cache') ?? '') ||
    response.headers.has('content-encoding') ||
    response.headers.has('set-cookie') ||
    !TEXT.test(response.headers.get('content-type') ?? '')
  )
    return response;
  const body = Buffer.from(await response.arrayBuffer());
  const headers = new Headers(response.headers);
  // Weak, because the same page may leave in several encodings.
  const tag = `W/"${createHash('sha1').update(body).digest('base64url').slice(0, 22)}"`;
  headers.set('ETag', tag);
  headers.append('Vary', 'Accept-Encoding');
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  // The web server keeps the page whole and does the rest itself, for each browser as it needs.
  if (isShared(response)) return new Response(new Uint8Array(body), { status: response.status, statusText: response.statusText, headers });
  if ((request.headers.get('if-none-match') ?? '').split(',').some((item) => item.trim() === tag)) {
    headers.delete('content-length');
    return new Response(null, { status: 304, headers });
  }
  const takes = (request.headers.get('accept-encoding') ?? '').toLowerCase();
  const kind =
    body.length < 1024
      ? ''
      : /\bbr\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/.test(takes)
        ? 'br'
        : /\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/.test(takes)
          ? 'gzip'
          : '';
  const sent =
    kind === 'br'
      ? await brotli(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } })
      : kind
        ? await zip(body, { level: 6 })
        : body;
  if (kind) headers.set('Content-Encoding', kind);
  headers.set('Content-Length', String(sent.length));
  return new Response(new Uint8Array(sent), { status: response.status, statusText: response.statusText, headers });
}
