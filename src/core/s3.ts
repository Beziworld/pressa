import { createHash, createHmac } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { t } from './i18n.ts';
import { chunks } from './vault.ts';

/** A place for files that speaks the S3 protocol: Amazon, Cloudflare R2, Backblaze B2, OVH, Hetzner, MinIO and others. */
export interface Bucket {
  endpoint: string;
  region: string;
  bucket: string;
  key: string;
  secret: string;
}
export interface StoredFile {
  name: string;
  size: number;
  at: string;
}
const PART = 16 * 1024 * 1024;
const sha = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
const mac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data).digest();
const encode = (value: string): string =>
  encodeURIComponent(value).replace(/[!'()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`);

/** Signature version 4 of a request, as the protocol describes it. */
export function sign(
  {
    method,
    host,
    path,
    query,
    hash,
    date,
    more = {},
  }: {
    method: string;
    host: string;
    path: string;
    query: Record<string, string>;
    hash: string;
    date: string;
    more?: Record<string, string>;
  },
  place: Pick<Bucket, 'region' | 'key' | 'secret'>,
): string {
  const headers = Object.entries({ host, 'x-amz-content-sha256': hash, 'x-amz-date': date, ...more }).sort(([a], [b]) => (a < b ? -1 : 1));
  const names = headers.map(([name]) => name).join(';');
  const search = Object.keys(query)
    .sort()
    .map((name) => `${encode(name)}=${encode(query[name])}`)
    .join('&');
  const request = [method, path, search, headers.map(([name, value]) => `${name}:${value}\n`).join(''), names, hash].join('\n');
  const scope = `${date.slice(0, 8)}/${place.region}/s3/aws4_request`;
  const key = [place.region, 's3', 'aws4_request'].reduce<Buffer>(
    (result, part) => mac(result, part),
    mac(`AWS4${place.secret}`, date.slice(0, 8)),
  );
  const signature = mac(key, ['AWS4-HMAC-SHA256', date, scope, sha(request)].join('\n')).toString('hex');
  return `AWS4-HMAC-SHA256 Credential=${place.key}/${scope}, SignedHeaders=${names}, Signature=${signature}`;
}

const xml = new XMLParser({ parseTagValue: false, isArray: (name) => name === 'Contents' });
const pause = (attempt: number): Promise<void> => new Promise((done) => setTimeout(done, 400 * 3 ** attempt));

export class StorageError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call(
  place: Bucket,
  method: string,
  name: string,
  {
    query = {},
    body,
    wait = 60_000,
    more = {},
  }: { query?: Record<string, string>; body?: Buffer | string; wait?: number; more?: Record<string, string> } = {},
): Promise<Response> {
  let base: URL;
  try {
    base = new URL(place.endpoint);
  } catch {
    throw new Error('Adres magazynu jest nieprawidłowy.');
  }
  const path = `${base.pathname.replace(/\/+$/, '')}/${encode(place.bucket)}${name ? `/${name.split('/').map(encode).join('/')}` : ''}`;
  const search = Object.keys(query)
    .sort()
    .map((item) => `${encode(item)}=${encode(query[item])}`)
    .join('&');
  const hash = sha(body ?? '');
  for (let attempt = 0; ; attempt++) {
    const date = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
    let response: Response;
    try {
      response = await fetch(`${base.origin}${path}${search ? `?${search}` : ''}`, {
        method,
        body: body as BodyInit | undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(wait),
        headers: {
          'x-amz-content-sha256': hash,
          'x-amz-date': date,
          ...more,
          ...(Object.keys(more).length && body ? { 'Content-MD5': createHash('md5').update(body).digest('base64') } : {}),
          Authorization: sign({ method, host: base.host, path, query, hash, date, more }, place),
        },
      });
    } catch (error) {
      if (attempt < 2) {
        await pause(attempt);
        continue;
      }
      throw new Error(
        t('Nie udało się połączyć z magazynem: {reason}', {
          reason: ((error as Error).cause as Error)?.message || (error as Error).message,
        }),
      );
    }
    if (response.ok) return response;
    const text = await response.text().catch(() => '');
    if ((response.status >= 500 || response.status === 429) && attempt < 2) {
      await pause(attempt);
      continue;
    }
    const said = /<Code>([^<]*)<\/Code>/.exec(text)?.[1] ?? '';
    throw new StorageError(response.status, t('Magazyn odmówił: {reason}', { reason: said || String(response.status) }));
  }
}

/** How far a transfer has got. Whoever keeps it can go on after a break instead of sending everything again. */
export interface Transfer {
  upload?: string;
  parts?: { tag: string; sum: string }[];
}
export interface Sending {
  part?: number;
  known?: Transfer;
  save?: (state: Transfer) => Promise<void>;
  /** Until when nobody may delete or replace the file, not even the owner of the storage. */ lockUntil?: Date;
}
/**
 * Sends a stream of unknown length without a copy on the disk. A part that fails is sent again.
 * An unfinished file is taken back, unless somebody keeps the state of the transfer: then the
 * parts that have arrived wait, and the same stream sent later skips them.
 */
export async function putFile(
  place: Bucket,
  name: string,
  source: AsyncIterable<Buffer>,
  { part = PART, known, save, lockUntil }: Sending = {},
): Promise<number> {
  let size = 0;
  let upload = known?.upload ?? '';
  const there = known?.parts ?? [];
  const parts: { tag: string; sum: string }[] = [];
  const more: Record<string, string> = lockUntil
    ? { 'x-amz-object-lock-mode': 'COMPLIANCE', 'x-amz-object-lock-retain-until-date': lockUntil.toISOString() }
    : {};
  const send = async (data: Buffer): Promise<void> => {
    const sum = sha(data);
    const earlier = there[parts.length];
    if (earlier) {
      if (earlier.sum !== sum) throw new StorageError(409, t('Zmieniła się treść wysyłanego pliku.'));
      parts.push(earlier);
      return;
    }
    const response = await call(place, 'PUT', name, {
      query: { partNumber: String(parts.length + 1), uploadId: upload },
      body: data,
      wait: 600_000,
    });
    await response.body?.cancel();
    parts.push({ tag: response.headers.get('etag') ?? '', sum });
    await save?.({ upload, parts });
  };
  try {
    let held: Buffer | null = null;
    for await (const data of chunks(source, part)) {
      size += data.length;
      if (held) {
        if (!upload) {
          upload =
            xml.parse(await (await call(place, 'POST', name, { query: { uploads: '' }, more })).text())?.InitiateMultipartUploadResult
              ?.UploadId ?? '';
          if (!upload) throw new Error('Magazyn nie przyjmuje dużych plików.');
        }
        await send(held);
      }
      held = data;
    }
    if (!upload) await (await call(place, 'PUT', name, { body: held ?? Buffer.alloc(0), wait: 600_000, more })).body?.cancel();
    else {
      await send(held!);
      const list = parts
        .map(
          ({ tag }, index) =>
            `<Part><PartNumber>${index + 1}</PartNumber><ETag>${tag.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</ETag></Part>`,
        )
        .join('');
      // This answer may carry an error although its status says that all went well.
      const answer = await (
        await call(place, 'POST', name, {
          query: { uploadId: upload },
          body: `<CompleteMultipartUpload>${list}</CompleteMultipartUpload>`,
          wait: 600_000,
        })
      ).text();
      if (!answer.includes('CompleteMultipartUploadResult'))
        throw new Error(t('Magazyn odmówił: {reason}', { reason: /<Code>([^<]*)<\/Code>/.exec(answer)?.[1] ?? '?' }));
    }
  } catch (error) {
    // The storage has said no, so there is nothing to go on with.
    const refused = error instanceof StorageError && error.status < 500 && error.status !== 429;
    if (upload && (!save || refused)) await dropUpload(place, name, upload);
    throw error;
  }
  const stored = Number((await call(place, 'HEAD', name)).headers.get('content-length'));
  if (stored !== size) throw new Error('Plik w magazynie ma inny rozmiar niż wysłany.');
  return size;
}
/** Parts of an unfinished file cost as much as a file, although no list shows them. */
export const dropUpload = async (place: Bucket, name: string, upload: string): Promise<void> => {
  await call(place, 'DELETE', name, { query: { uploadId: upload } }).catch(() => undefined);
};
/** Hands a file over as it arrives. */
export async function useFile<T>(place: Bucket, name: string, use: (body: AsyncIterable<Buffer>) => Promise<T>): Promise<T> {
  const { body } = await call(place, 'GET', name, { wait: 6 * 3_600_000 });
  const reader = body!.getReader();
  async function* parts(): AsyncGenerator<Buffer> {
    for (let part = await reader.read(); !part.done; part = await reader.read())
      yield Buffer.from(part.value.buffer, part.value.byteOffset, part.value.byteLength);
  }
  // Ends the download also when nobody has read it to the end.
  try {
    return await use(parts());
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
export const getFile = async (place: Bucket, name: string): Promise<Buffer> =>
  Buffer.from(await (await call(place, 'GET', name, { wait: 1_800_000 })).arrayBuffer());
export const deleteFile = async (place: Bucket, name: string): Promise<void> => {
  await (await call(place, 'DELETE', name)).body?.cancel();
};
/** Files whose names start with `prefix`, the newest first. */
export async function listFiles(place: Bucket, prefix: string, wait = 15_000): Promise<StoredFile[]> {
  const files: StoredFile[] = [];
  for (let token = ''; ;) {
    const page = xml.parse(
      await (
        await call(place, 'GET', '', { query: { 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) }, wait })
      ).text(),
    )?.ListBucketResult;
    for (const item of page?.Contents ?? []) files.push({ name: String(item.Key), size: Number(item.Size), at: String(item.LastModified) });
    token = page?.IsTruncated === 'true' ? String(page.NextContinuationToken ?? '') : '';
    if (!token) return files.sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
  }
}
