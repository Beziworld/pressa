import { randomBytes } from 'node:crypto';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import { XMLParser } from 'fast-xml-parser';
import { t } from '@/core/i18n';
import type { StoredFile } from '@/core/s3';

/** A place reached over WebDAV (RFC 4918), such as Nextcloud, a disk in a home network or a storage box. */
export interface Dav {
  url: string;
  user: string;
  password: string;
}
const xml = new XMLParser({ removeNSPrefix: true, parseTagValue: false, isArray: (name) => name === 'response' || name === 'propstat' });
/** Time without a single byte in either direction after which a connection is given up. */
const SILENCE = 120_000;

function addressOf({ url }: Dav, name: string): URL {
  let base: URL;
  try {
    base = new URL(url);
  } catch {
    throw new Error('Adres WebDAV jest nieprawidłowy.');
  }
  if (!/^https?:$/.test(base.protocol)) throw new Error('Adres WebDAV jest nieprawidłowy.');
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/${name.split('/').map(encodeURIComponent).join('/')}`;
  return base;
}
interface Sent {
  headers?: Record<string, string>;
  body?: AsyncIterable<Buffer> | string;
  size?: number;
}
function call(place: Dav, method: string, name: string, { headers = {}, body, size }: Sent = {}): Promise<IncomingMessage> {
  const address = addressOf(place, name);
  const failed = (reason: string): Error => new Error(t('Nie udało się połączyć z magazynem: {reason}', { reason }));
  return new Promise((resolve, reject) => {
    const request = (address.protocol === 'https:' ? https : http).request(address, {
      method,
      timeout: SILENCE,
      headers: {
        'User-Agent': 'Pressa',
        Authorization: `Basic ${Buffer.from(`${place.user}:${place.password}`).toString('base64')}`,
        // Many servers take only files whose length they know from the beginning.
        ...(size === undefined ? {} : { 'Content-Length': String(size) }),
        ...(typeof body === 'string' ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}),
        ...headers,
      },
    });
    request.on('response', resolve);
    request.on('timeout', () => request.destroy(new Error(t('serwer nie odpowiada'))));
    request.on('error', (error) => reject(failed(error.message)));
    if (typeof body === 'string' || !body) request.end(body);
    else {
      const source = Readable.from(body);
      // A source that breaks has to break the request too, or the server would keep half of a file.
      source.on('error', (error) => {
        reject(error);
        request.destroy();
      });
      request.on('close', () => source.destroy());
      source.pipe(request);
    }
  });
}
async function textOf(response: IncomingMessage, limit = 20 * 1048576): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of response) {
    size += part.length;
    if (size > limit) throw new Error('Odpowiedź jest za duża.');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}
const REASONS: Record<number, string> = {
  401: 'Magazyn nie przyjmuje nazwy użytkownika albo hasła.',
  403: 'To konto nie może zapisywać w tym folderze.',
  409: 'Nie ma folderu z adresu WebDAV. Załóż go najpierw na serwerze.',
  507: 'W magazynie zabrakło miejsca.',
};
/** Ends a request whose answer has no content worth reading. */
async function done(response: IncomingMessage, good: number[]): Promise<void> {
  const status = response.statusCode ?? 0;
  response.resume();
  if (!good.includes(status))
    throw new Error(Object.hasOwn(REASONS, status) ? REASONS[status] : t('Magazyn odmówił: {reason}', { reason: String(status) }));
}
/** The folder of the site is made on the first use; 405 says that it is already there. */
async function folderFor(place: Dav, name: string): Promise<void> {
  const parts = name.split('/').slice(0, -1);
  for (let depth = 1; depth <= parts.length; depth++)
    await done(await call(place, 'MKCOL', `${parts.slice(0, depth).join('/')}/`), [200, 201, 301, 405]);
}
/** A file gets its name only after the whole of it has arrived, so a broken transfer never looks like a copy. */
export async function putDav(place: Dav, name: string, source: AsyncIterable<Buffer>, size?: number): Promise<void> {
  await folderFor(place, name);
  const draft = `${name}.${randomBytes(4).toString('hex')}.part`;
  try {
    await done(
      await call(place, 'PUT', draft, { body: source, size, headers: { 'Content-Type': 'application/octet-stream' } }),
      [200, 201, 204],
    );
    if (size !== undefined) {
      const found = (await listDav(place, name.split('/').slice(0, -1).join('/'))).find((file) => file.name === draft);
      if (found && found.size !== size) throw new Error('Plik w magazynie ma inny rozmiar niż wysłany.');
    }
    await done(
      await call(place, 'MOVE', draft, { headers: { Destination: addressOf(place, name).href, Overwrite: 'T' } }),
      [200, 201, 204],
    );
  } catch (error) {
    await deleteDav(place, draft).catch(() => undefined);
    throw error;
  }
}
export async function useDav<T>(place: Dav, name: string, use: (body: AsyncIterable<Buffer>) => Promise<T>): Promise<T> {
  const response = await call(place, 'GET', name);
  if (response.statusCode !== 200) await done(response, []);
  // Ends the download also when nobody has read it to the end.
  try {
    return await use(response as AsyncIterable<Buffer>);
  } finally {
    response.destroy();
  }
}
export const deleteDav = async (place: Dav, name: string): Promise<void> => done(await call(place, 'DELETE', name), [200, 202, 204, 404]);
/** Files of a folder, the newest first. A folder that is not there yet has none. */
export async function listDav(place: Dav, folder: string): Promise<StoredFile[]> {
  const response = await call(place, 'PROPFIND', folder ? `${folder}/` : '', {
    headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
    body: '<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><resourcetype/><getcontentlength/><getlastmodified/></prop></propfind>',
  });
  if (response.statusCode === 404) {
    response.resume();
    return [];
  }
  if (response.statusCode !== 207) await done(response, []);
  const files: StoredFile[] = [];
  for (const item of xml.parse(await textOf(response))?.multistatus?.response ?? []) {
    const good = (item.propstat ?? []).find((one: any) => / 200 /.test(`${one.status} `))?.prop;
    if (!good || (typeof good.resourcetype === 'object' && 'collection' in good.resourcetype)) continue;
    let name =
      String(item.href ?? '')
        .replace(/\/+$/, '')
        .split('/')
        .at(-1) ?? '';
    try {
      name = decodeURIComponent(name);
    } catch {
      continue;
    }
    const at = new Date(String(good.getlastmodified ?? ''));
    if (name)
      files.push({
        name: folder ? `${folder}/${name}` : name,
        size: Number(good.getcontentlength ?? 0),
        at: Number.isNaN(at.getTime()) ? '' : at.toISOString(),
      });
  }
  return files.sort((a, b) => b.at.localeCompare(a.at));
}
