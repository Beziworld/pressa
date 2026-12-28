import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { backupFile, createPassing, openArchive, restoreBackup } from './archive.ts';
import { moveAddress } from './address.ts';
import { dataDir } from './db.ts';
import { t } from './i18n.ts';
import { option, setOption, siteAddress } from './options.ts';
import { seal } from './vault.ts';

/**
 * Moving to another server with one code. The old site makes an archive of everything, together
 * with the key of its secrets, and gives it only to somebody who holds the code. The archive is
 * sealed with the same code, so it stays secret also on a connection without encryption.
 */
const LIFE = 864e5;
interface Offer {
  mark: string;
  until: string;
}
const digest = (text: string): string => createHash('sha256').update(text).digest('base64url');
export const offerNow = (): Offer | null => {
  const offer = option<Offer | null>('move_offer', null);
  return offer && offer.until > new Date().toISOString() ? offer : null;
};
/** The code for the new server: the address of this site and a secret known to nobody else. */
export async function makeOffer(): Promise<string> {
  const secret = randomBytes(24).toString('base64url');
  await setOption('move_offer', { mark: digest(secret), until: new Date(Date.now() + LIFE).toISOString() } satisfies Offer);
  return `${siteAddress()}#${secret}`;
}
export const dropOffer = async (): Promise<void> => {
  await setOption('move_offer', null);
  dropPieces(true);
};
const KEY = 'secret-key:';
/** The archive for whoever has shown the code, or null. */
export async function giveSite(secret: string): Promise<ReadableStream | null> {
  const offer = offerNow();
  if (!offer || digest(secret) !== offer.mark) return null;
  const name = await createPassing();
  const file = backupFile(name);
  const key = process.env.APP_KEY || readFileSync(path.join(dataDir(), '.key'), 'utf8').trim();
  async function* whole(): AsyncGenerator<Buffer> {
    try {
      // The key goes in front, in a frame of a fixed length.
      const frame = Buffer.alloc(1024);
      frame.write(KEY + key, 0);
      yield frame;
      yield* createReadStream(file) as AsyncIterable<Buffer>;
    } finally {
      rmSync(file, { force: true });
    }
  }
  return Readable.toWeb(Readable.from(seal(whole(), secret))) as ReadableStream;
}
/** Parts small enough for a server that ends every request after a while. */
export const PIECE = 8 * 1048576;
const sealedFile = (offer: Offer): string =>
  path.join(dataDir('cache'), `move-${createHash('sha256').update(offer.mark).digest('hex').slice(0, 24)}.sealed`);
const making = globalThis as unknown as { __pressaGiving?: { file: string; failed?: string } };
export type Part = { ready: false; failed?: string } | { ready: true; size: number } | Buffer;
/** The same archive for a new server that takes it piece by piece: made once, kept until the code is over. */
export async function givePart(secret: string, from: number | null): Promise<Part | null> {
  const offer = offerNow();
  if (!offer || digest(secret) !== offer.mark) return null;
  const file = sealedFile(offer);
  if (existsSync(file)) {
    const { size } = statSync(file);
    if (from === null) return { ready: true, size };
    const piece = Buffer.alloc(Math.max(0, Math.min(PIECE, size - from)));
    const handle = await open(file, 'r');
    try {
      await handle.read(piece, 0, piece.length, from);
    } finally {
      await handle.close();
    }
    return piece;
  }
  if (making.__pressaGiving?.file === file) return { ready: false, failed: making.__pressaGiving.failed };
  making.__pressaGiving = { file };
  void (async () => {
    const draft = `${file}.part`;
    await pipeline(
      Readable.fromWeb((await giveSite(secret))! as import('node:stream/web').ReadableStream),
      createWriteStream(draft, { mode: 0o600 }),
    );
    renameSync(draft, file);
    making.__pressaGiving = undefined;
  })().catch((error: Error) => {
    console.error('[move]', error);
    making.__pressaGiving = { file, failed: error.message };
    setTimeout(() => {
      making.__pressaGiving = undefined;
    }, 60_000).unref();
  });
  return { ready: false };
}
/** Removes archives made for codes that are over. */
export function dropPieces(all = false): number {
  const offer = offerNow();
  const kept = offer && !all ? path.basename(sealedFile(offer)) : '';
  const old = readdirSync(dataDir('cache')).filter(
    (name) => /^move-[0-9a-f]{24}\.sealed(\.part)?$/.test(name) && !(kept && name.startsWith(kept)),
  );
  for (const name of old) rmSync(path.join(dataDir('cache'), name), { force: true });
  return old.length;
}
export function readOffer(code: string): { address: string; secret: string } {
  const [address, secret = ''] = code.trim().split('#');
  if (!/^https?:\/\/\S+$/.test(address) || !/^[\w-]{32}$/.test(secret)) throw new Error('Wklej cały kod ze starej strony.');
  return { address: address.replace(/\/+$/, ''), secret };
}
/** Fetches the archive in pieces to a file. A piece that fails is asked for again, so a weak line costs one piece and not the whole. */
async function fetchPieces(
  ask: (headers: Record<string, string>) => Promise<Response>,
  size: number,
  file: string,
  tell: (text: string) => void,
): Promise<void> {
  const target = createWriteStream(file, { mode: 0o600 });
  try {
    for (let from = 0, failures = 0; from < size;) {
      try {
        const answer = await ask({ 'X-Pressa-From': String(from) });
        const piece = Buffer.from(await answer.arrayBuffer());
        if (!answer.ok || !piece.length || piece.length > size - from) throw new Error(String(answer.status));
        if (!target.write(piece)) await once(target, 'drain');
        from += piece.length;
        failures = 0;
        tell(t('Pobrane {done} z {total} MB.', { done: Math.round(from / 1048576), total: Math.max(1, Math.round(size / 1048576)) }));
      } catch (error) {
        if (++failures > 6) throw new Error('Połączenie ze starą stroną się zrywa. Spróbuj ponownie za kilka minut.', { cause: error });
        await new Promise((resolve) => {
          setTimeout(resolve, WAIT * 2 ** failures);
        });
      }
    }
  } finally {
    await new Promise((resolve) => {
      target.end(resolve);
    });
  }
}
const WAIT = process.env.VITEST ? 1 : 1000;
/** Fills this empty installation with the site behind the code. Returns the address the site had. */
export async function takeSite(
  code: string,
  to: string,
  get: typeof fetch = fetch,
  tell: (text: string) => void = () => undefined,
): Promise<string> {
  const { address, secret } = readOffer(code);
  const ask = (headers: Record<string, string>, wait = 12e4): Promise<Response> =>
    get(`${address}/pressa/move`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, ...headers },
      redirect: 'error',
      signal: AbortSignal.timeout(wait),
    });
  let answer: Response;
  let file = '';
  for (let turn = 0; ; turn++) {
    // Older versions do not know about pieces and answer with the whole archive.
    try {
      answer = await ask({ 'X-Pressa-Part': 'prepare' }, 3 * 36e5);
    } catch {
      throw new Error('Stara strona nie odpowiada. Sprawdź, czy działa pod adresem z kodu.');
    }
    if (answer.status === 403) throw new Error('Kod wygasł albo ktoś go odwołał. Utwórz nowy na starej stronie.');
    if (!answer.ok || !answer.body) throw new Error('Stara strona nie oddała danych. Zaktualizuj ją i spróbuj ponownie.');
    if (!answer.headers.get('content-type')?.startsWith('application/json')) break;
    const state = (await answer.json()) as { ready: boolean; size?: number; failed?: string };
    if (state.failed) throw new Error('Stara strona nie zrobiła archiwum. Sprawdź na niej wolne miejsce na dysku.');
    if (state.ready) {
      file = path.join(dataDir('cache'), `take-${randomBytes(6).toString('hex')}`);
      await fetchPieces(ask, state.size!, file, tell);
      break;
    }
    if (turn > 2400) throw new Error('Stara strona zbyt długo robi archiwum. Spróbuj ponownie później.');
    tell(t('Stara strona przygotowuje archiwum.'));
    await new Promise((resolve) => {
      setTimeout(resolve, WAIT * 3);
    });
  }
  let key = '';
  async function* withoutKey(source: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
    let head = Buffer.alloc(0);
    for await (const part of source) {
      if (key) {
        yield part;
        continue;
      }
      head = Buffer.concat([head, part]);
      if (head.length < 1024) continue;
      const text = head.subarray(0, 1024).toString().replace(/\0+$/, '');
      if (!text.startsWith(KEY)) throw new Error('Archiwum jest uszkodzone.');
      key = text.slice(KEY.length);
      if (head.length > 1024) yield head.subarray(1024);
    }
  }
  tell(t('Układam treści i pliki na nowym serwerze.'));
  try {
    const plain = await openArchive(
      (file ? createReadStream(file) : Readable.fromWeb(answer.body as import('node:stream/web').ReadableStream)) as AsyncIterable<Buffer>,
      secret,
    );
    await restoreBackup(withoutKey(plain));
  } finally {
    if (file) rmSync(file, { force: true });
  }
  // Passwords of services were locked with the key of the old server.
  if (!process.env.APP_KEY && key) writeFileSync(path.join(dataDir(), '.key'), key, { mode: 0o600 });
  await dropOffer();
  await moveAddress(to, address);
  return address;
}
