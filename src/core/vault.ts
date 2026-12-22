import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';

/**
 * Encryption of files that leave the server, with a password only the owner knows.
 *
 * Layout: the mark (8 bytes), salt (16), start of the nonce (7), then pieces of up to 1 MiB, each
 * followed by its 16-byte seal. The nonce of a piece holds its number and tells whether it is the
 * last one, so pieces cannot be swapped, left out or cut off without notice. The key comes from
 * scrypt with N = 2^15, r = 8, p = 1 and the cipher is AES-256-GCM.
 */
const MARK = Buffer.from('PRESSA1\n');
const PIECE = 1024 * 1024;
const SEAL = 16;
const HEAD = MARK.length + 16 + 7;
export const SHORTEST_PASSWORD = 12;

const derive = promisify<string, Buffer, number, object, Buffer>(scrypt);
const keyOf = (password: string, salt: Buffer): Promise<Buffer> => derive(password.normalize('NFC'), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const nonce = (start: Buffer, number: number, last: boolean): Buffer => { const rest = Buffer.alloc(5); rest.writeUInt32BE(number, 0); rest[4] = last ? 1 : 0; return Buffer.concat([start, rest]); };

export const isSealed = (data: Buffer): boolean => data.subarray(0, MARK.length).equals(MARK);

/** Regroups a stream into buffers of the same size; only the last one may be shorter. */
export async function* chunks(source: AsyncIterable<Buffer>, size: number): AsyncGenerator<Buffer> {
  let waiting: Buffer[] = [];
  let length = 0;
  for await (const part of source) {
    waiting.push(part);
    length += part.length;
    if (length < size) continue;
    const joined = Buffer.concat(waiting);
    let at = 0;
    for (; joined.length - at >= size; at += size) yield joined.subarray(at, at + size);
    waiting = [joined.subarray(at)];
    length = joined.length - at;
  }
  if (length) yield Buffer.concat(waiting);
}

export async function* seal(source: AsyncIterable<Buffer>, password: string): AsyncGenerator<Buffer> {
  if (password.length < SHORTEST_PASSWORD) throw new Error('Hasło do kopii musi mieć co najmniej 12 znaków.');
  const [salt, start] = [randomBytes(16), randomBytes(7)];
  const key = await keyOf(password, salt);
  yield Buffer.concat([MARK, salt, start]);
  const close = (data: Buffer, number: number, last: boolean): Buffer => { const cipher = createCipheriv('aes-256-gcm', key, nonce(start, number, last)); return Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]); };
  let number = 0;
  let held: Buffer = Buffer.alloc(0);
  let first = true;
  for await (const piece of chunks(source, PIECE)) {
    if (!first) yield close(held, number++, false);
    [held, first] = [piece, false];
  }
  yield close(held, number, true);
}

/** Opens a whole sealed file. A wrong password and a damaged file cannot be told apart. */
export async function unseal(data: Buffer, password: string): Promise<Buffer> {
  if (!isSealed(data)) throw new Error('To nie jest zaszyfrowana kopia.');
  const start = data.subarray(MARK.length + 16, HEAD);
  const key = await keyOf(password, data.subarray(MARK.length, MARK.length + 16));
  const parts: Buffer[] = [];
  try {
    for (let at = HEAD, number = 0; ; number++) {
      const end = Math.min(at + PIECE + SEAL, data.length);
      const last = end === data.length;
      const decipher = createDecipheriv('aes-256-gcm', key, nonce(start, number, last), { authTagLength: SEAL });
      decipher.setAuthTag(data.subarray(end - SEAL, end));
      parts.push(decipher.update(data.subarray(at, end - SEAL)), decipher.final());
      if (last) return Buffer.concat(parts);
      at = end;
    }
  } catch {
    throw new Error('Nie udało się otworzyć kopii. Hasło jest inne albo plik jest uszkodzony.');
  }
}
