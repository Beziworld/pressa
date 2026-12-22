import { lookup } from 'node:dns/promises';
import http, { type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { t } from './i18n.ts';

const LOCAL = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) LOCAL.addSubnet(net, bits);
for (const [net, bits] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) LOCAL.addSubnet(net, bits, 'ipv6');

/** Address to connect to, or null when it belongs to the server itself or its private network. */
export async function publicAddress(address: URL): Promise<{ address: string; family: number } | null> {
  if (!/^https?:$/.test(address.protocol) || !/^(|80|443)$/.test(address.port)) return null;
  const host = address.hostname.replace(/^\[|\]$/g, '');
  const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  return found.every((item) => !/^::ffff:/i.test(item.address) && !LOCAL.check(item.address, item.family === 6 ? 'ipv6' : 'ipv4')) ? (found[0] ?? null) : null;
}
/** Connects to the checked address, because a second lookup of the name could give another one. */
function open(address: URL, target: { address: string; family: number }, signal: AbortSignal, headers: Record<string, string>): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const lookup: LookupFunction = (_, options, done) => (options.all ? done(null, [target]) : done(null, target.address, target.family));
    (address.protocol === 'https:' ? https : http).get(address, { lookup, agent: false, signal, headers: { 'User-Agent': 'Pressa', ...headers } }, resolve).on('error', reject);
  });
}
/**
 * Fetches something from an address somebody has given. It never reaches the server itself or its
 * private network, follows a few redirects and stops at the limit of size. Secrets in `headers` go
 * only to the first host.
 */
export async function fetchOutside(source: string, { limit = 20 * 1048576, signal = AbortSignal.timeout(30_000), headers = {} }: { limit?: number; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<{ body: Buffer; headers: IncomingHttpHeaders }> {
  let address = new URL(source);
  const { host } = address;
  for (let hop = 0; hop < 4; hop++) {
    const target = await publicAddress(address);
    if (!target) throw new Error('adres jest niedozwolony');
    const response = await open(address, target, signal, address.host === host && address.protocol === 'https:' ? headers : {});
    const status = response.statusCode ?? 0;
    const next = response.headers.location;
    if (status >= 300 && status < 400 && next) {
      response.destroy();
      address = new URL(next, address);
      continue;
    }
    if (status !== 200) { response.destroy(); throw new Error(t('serwer odpowiedział {status}', { status })); }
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
/** The same for a file, without its headers. */
export const download = async (source: string, limit: number, signal: AbortSignal): Promise<Buffer> => (await fetchOutside(source, { limit, signal })).body;
