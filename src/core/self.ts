import { request as plainRequest } from 'node:http';
import { siteAddress } from './options.ts';

/** Name under which the site asks itself, so that statistics leave these requests out. */
export const SELF_AGENT = 'Mozilla/5.0 (compatible; PressaBot/1.0; own site)';
export interface Answer {
  status: number;
  headers: Headers;
  body: Buffer;
}

/**
 * Asks this very site for a page, over the local port when it is known, because the public address
 * may not be reachable from the server itself. Otherwise the public address is asked.
 */
export async function askSelf(
  address: string,
  {
    host = new URL(siteAddress()).host,
    headers = {},
    outside = false,
  }: { host?: string; headers?: Record<string, string>; outside?: boolean } = {},
): Promise<Answer> {
  // On a hosting account the application listens on a socket and answers only to those who know its secret.
  const listen = process.env.PRESSA_LISTEN || process.env.PORT || (process.env.VITEST ? '' : '4321');
  const port = Number(listen);
  const all = { 'User-Agent': SELF_AGENT, Accept: 'text/html,*/*', ...headers };
  if (!outside && listen) {
    const name = process.env.PRESSA_LISTEN ? '127.0.0.1' : (process.env.HOST ?? '');
    const place =
      Number.isInteger(port) && port > 0
        ? { host: !name || ['0.0.0.0', '::', 'true'].includes(name) ? 'localhost' : name, port }
        : { socketPath: listen };
    return new Promise((resolve, reject) => {
      const own = {
        ...(siteAddress().startsWith('https:') ? { 'X-Forwarded-Proto': 'https' } : {}),
        ...(process.env.PRESSA_SECRET ? { 'X-Pressa-Secret': process.env.PRESSA_SECRET } : {}),
      };
      const call = plainRequest({ ...place, path: address, headers: { ...own, ...all, Host: host }, timeout: 20_000 }, (answer) => {
        const parts: Buffer[] = [];
        answer
          .on('data', (part: Buffer) => parts.push(part))
          .on('end', () =>
            resolve({
              status: answer.statusCode ?? 0,
              headers: new Headers(
                Object.entries(answer.headers).flatMap(([key, value]) =>
                  value === undefined ? [] : [value].flat().map((item) => [key, item] as [string, string]),
                ),
              ),
              body: Buffer.concat(parts),
            }),
          )
          .on('error', reject);
      });
      call
        .on('timeout', () => call.destroy(new Error('timeout')))
        .on('error', reject)
        .end();
    });
  }
  const answer = await fetch(new URL(address, `${siteAddress()}/`), {
    headers: all,
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  return { status: answer.status, headers: answer.headers, body: Buffer.from(await answer.arrayBuffer()) };
}
