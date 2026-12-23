import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { backupFile, createBackup, openArchive, restoreBackup } from './archive.ts';
import { moveAddress } from './address.ts';
import { dataDir } from './db.ts';
import { option, setOption, siteAddress } from './options.ts';
import { seal } from './vault.ts';

/**
 * Moving to another server with one code. The old site makes an archive of everything, together
 * with the key of its secrets, and gives it only to somebody who holds the code. The archive is
 * sealed with the same code, so it stays secret also on a connection without encryption.
 */
const LIFE = 864e5;
interface Offer { mark: string; until: string }
const digest = (text: string): string => createHash('sha256').update(text).digest('base64url');
export const offerNow = (): Offer | null => { const offer = option<Offer | null>('move_offer', null); return offer && offer.until > new Date().toISOString() ? offer : null; };
/** The code for the new server: the address of this site and a secret known to nobody else. */
export async function makeOffer(): Promise<string> {
  const secret = randomBytes(24).toString('base64url');
  await setOption('move_offer', { mark: digest(secret), until: new Date(Date.now() + LIFE).toISOString() } satisfies Offer);
  return `${siteAddress()}#${secret}`;
}
export const dropOffer = (): Promise<void> => setOption('move_offer', null);
const KEY = 'secret-key:';
/** The archive for whoever has shown the code, or null. */
export async function giveSite(secret: string): Promise<ReadableStream | null> {
  const offer = offerNow();
  if (!offer || digest(secret) !== offer.mark) return null;
  const name = await createBackup();
  const file = backupFile(name);
  const key = process.env.APP_KEY || readFileSync(path.join(dataDir(), '.key'), 'utf8').trim();
  async function* whole(): AsyncGenerator<Buffer> {
    try {
      // The key goes in front, in a frame of a fixed length.
      const frame = Buffer.alloc(1024);
      frame.write(KEY + key, 0);
      yield frame;
      yield* createReadStream(file) as AsyncIterable<Buffer>;
    } finally { rmSync(file, { force: true }); }
  }
  return Readable.toWeb(Readable.from(seal(whole(), secret))) as ReadableStream;
}
export function readOffer(code: string): { address: string; secret: string } {
  const [address, secret = ''] = code.trim().split('#');
  if (!/^https?:\/\/\S+$/.test(address) || !/^[\w-]{32}$/.test(secret)) throw new Error('Wklej cały kod ze starej strony.');
  return { address: address.replace(/\/+$/, ''), secret };
}
/** Fills this empty installation with the site behind the code. Returns the address the site had. */
export async function takeSite(code: string, to: string, get: typeof fetch = fetch): Promise<string> {
  const { address, secret } = readOffer(code);
  let answer: Response;
  try { answer = await get(`${address}/pressa/move`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` }, redirect: 'error', signal: AbortSignal.timeout(3 * 36e5) }); } catch { throw new Error('Stara strona nie odpowiada. Sprawdź, czy działa pod adresem z kodu.'); }
  if (answer.status === 403) throw new Error('Kod wygasł albo ktoś go odwołał. Utwórz nowy na starej stronie.');
  if (!answer.ok || !answer.body) throw new Error('Stara strona nie oddała danych. Zaktualizuj ją i spróbuj ponownie.');
  let key = '';
  async function* withoutKey(source: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
    let head = Buffer.alloc(0);
    for await (const part of source) {
      if (key) { yield part; continue; }
      head = Buffer.concat([head, part]);
      if (head.length < 1024) continue;
      const text = head.subarray(0, 1024).toString().replace(/\0+$/, '');
      if (!text.startsWith(KEY)) throw new Error('Archiwum jest uszkodzone.');
      key = text.slice(KEY.length);
      if (head.length > 1024) yield head.subarray(1024);
    }
  }
  const plain = await openArchive(Readable.fromWeb(answer.body as import('node:stream/web').ReadableStream) as AsyncIterable<Buffer>, secret);
  await restoreBackup(withoutKey(plain));
  // Passwords of services were locked with the key of the old server.
  if (!process.env.APP_KEY && key) writeFileSync(path.join(dataDir(), '.key'), key, { mode: 0o600 });
  await dropOffer();
  await moveAddress(to, address);
  return address;
}
