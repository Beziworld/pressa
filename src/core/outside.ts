import { lookup } from 'node:dns/promises';
import http, { type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { t } from './i18n.ts';

const LOCAL = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  LOCAL.addSubnet(net, bits);
for (const [net, bits] of [
  ['::', 127],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  LOCAL.addSubnet(net, bits, 'ipv6');

/** A server of names that does not answer is given up together with the request. */
const inTime = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise((resolve, reject) => {
    const stop = (): void => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
/** Address to connect to, or null when it belongs to the server itself or its private network. */
export async function publicAddress(
  address: URL,
  signal = AbortSignal.timeout(15_000),
): Promise<{ address: string; family: number } | null> {
  // Every request to another server asks for its address here first.
  if (process.env.PRESSA_DEMO === '1') throw new Error('To wersja demonstracyjna. Nie łączymy się z niej z innymi serwerami.');
  if (!/^https?:$/.test(address.protocol) || !/^(|80|443)$/.test(address.port)) return null;
  const host = address.hostname.replace(/^\[|\]$/g, '');
  const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await inTime(lookup(host, { all: true }), signal);
  return found.every((item) => !/^::ffff:/i.test(item.address) && !LOCAL.check(item.address, item.family === 6 ? 'ipv6' : 'ipv4'))
    ? (found[0] ?? null)
    : null;
}
/** Connects to the checked address, because a second lookup of the name could give another one. */
function open(
  address: URL,
  target: { address: string; family: number },
  signal: AbortSignal,
  headers: Record<string, string>,
  method = 'GET',
  body?: Buffer,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const lookup: LookupFunction = (_, options, done) => (options.all ? done(null, [target]) : done(null, target.address, target.family));
    (address.protocol === 'https:' ? https : http)
      .request(
        address,
        {
          method,
          lookup,
          agent: false,
          signal,
          headers: { 'User-Agent': 'Pressa', ...headers, ...(body ? { 'Content-Length': String(body.length) } : {}) },
        },
        resolve,
      )
      .on('error', reject)
      .end(body);
  });
}
/**
 * Fetches something from an address somebody has given. It never reaches the server itself or its
 * private network, follows a few redirects and stops at the limit of size. Secrets in `headers` go
 * only to the first host.
 */
export async function fetchOutside(
  source: string,
  {
    limit = 20 * 1048576,
    signal = AbortSignal.timeout(30_000),
    headers = {},
  }: { limit?: number; signal?: AbortSignal; headers?: Record<string, string> } = {},
): Promise<{ body: Buffer; headers: IncomingHttpHeaders }> {
  let address = new URL(source);
  const { host } = address;
  for (let hop = 0; hop < 4; hop++) {
    const target = await publicAddress(address, signal);
    if (!target) throw new Error('adres jest niedozwolony');
    const response = await open(address, target, signal, address.host === host && address.protocol === 'https:' ? headers : {});
    const status = response.statusCode ?? 0;
    const next = response.headers.location;
    if (status >= 300 && status < 400 && next) {
      response.destroy();
      address = new URL(next, address);
      continue;
    }
    if (status !== 200) {
      response.destroy();
      throw new Error(t('serwer odpowiedział {status}', { status }));
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response) {
      size += part.length;
      if (size > limit) throw new Error('plik jest za duży');
      parts.push(part);
    }
    return { body: Buffer.concat(parts), headers: response.headers };
  }
  throw new Error('za dużo przekierowań');
}
export interface Outgoing {
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer;
  limit?: number;
  signal?: AbortSignal;
  redirect?: 'follow' | 'manual' | 'error';
  /** Asked about the host of every step, so a redirect cannot lead where the caller may not go. */ allow?: (host: string) => void;
}
/** A whole request with any method, whose answer comes back whatever its status, for code that is not trusted. */
export async function requestOutside(
  source: string,
  {
    method = 'GET',
    headers = {},
    body,
    limit = 10 * 1048576,
    signal = AbortSignal.timeout(20_000),
    redirect = 'follow',
    allow,
  }: Outgoing = {},
): Promise<{ status: number; statusText: string; headers: Record<string, string>; body: Buffer }> {
  let address = new URL(source);
  const { origin } = address;
  // The answer is passed on as it comes, so it must not be packed, and these belong to the connection.
  let sent = Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !['accept-encoding', 'host', 'connection', 'content-length', 'transfer-encoding', 'upgrade'].includes(name.toLowerCase()),
    ),
  );
  for (let hop = 0; hop < 6; hop++) {
    allow?.(address.hostname);
    const target = await publicAddress(address, signal);
    if (!target) throw new Error(t('Z adresem {host} nie wolno się stąd łączyć.', { host: address.host }));
    const response = await open(address, target, signal, sent, method, body);
    const status = response.statusCode ?? 0;
    const next = response.headers.location;
    if ([301, 302, 303, 307, 308].includes(status) && next && redirect !== 'manual') {
      response.destroy();
      if (redirect === 'error') throw new TypeError('redirect');
      address = new URL(next, address);
      if (status === 303 || (status < 303 && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      // Secrets meant for one server never go to another.
      if (address.origin !== origin)
        sent = Object.fromEntries(
          Object.entries(sent).filter(([name]) => ['accept', 'accept-language', 'content-type', 'user-agent'].includes(name.toLowerCase())),
        );
      continue;
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response) {
      size += part.length;
      if (size > limit) {
        response.destroy();
        throw new Error(t('Odpowiedź jest za duża.'));
      }
      parts.push(part);
    }
    return {
      status,
      statusText: response.statusMessage ?? '',
      headers: Object.fromEntries(Object.entries(response.headers).map(([name, value]) => [name, String(value)])),
      body: Buffer.concat(parts),
    };
  }
  throw new Error(t('Adres przekierowuje bez końca.'));
}
/** The same for a file, without its headers. */
export const download = async (source: string, limit: number, signal: AbortSignal): Promise<Buffer> =>
  (await fetchOutside(source, { limit, signal })).body;
