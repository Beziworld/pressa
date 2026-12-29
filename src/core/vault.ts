import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';

/**
 * Encryption of copies with a password of the owner, both of those that leave the server and of those that stay.
 *
 * Layout: the mark (8 bytes), salt (16), start of the nonce (7), then pieces of up to 1 MiB, each
 * followed by its 16-byte seal. The nonce of a piece holds its number and tells whether it is the
 * last one, so pieces cannot be swapped, left out or cut off without notice. The key comes from
 * scrypt with N = 2^15, r = 8, p = 1 and the cipher is AES-256-GCM. The number in the mark stands
 * for these parameters: other ones need another mark, so older versions never misread a file.
 */
const MARK = Buffer.from('PRESSA1\n');
const PIECE = 1024 * 1024;
const SEAL = 16;
const HEAD = MARK.length + 16 + 7;
export const SHORTEST_PASSWORD = 12;

const derive = promisify<string, Buffer, number, object, Buffer>(scrypt);
const keyOf = (password: string, salt: Buffer): Promise<Buffer> =>
  derive(password.normalize('NFC'), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const nonce = (start: Buffer, number: number, last: boolean): Buffer => {
  const rest = Buffer.alloc(5);
  rest.writeUInt32BE(number, 0);
  rest[4] = last ? 1 : 0;
  return Buffer.concat([start, rest]);
};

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

/** Length of a sealed file, known before it is sealed. */
export const sealedSize = (size: number): number => HEAD + size + SEAL * Math.max(1, Math.ceil(size / PIECE));
/** Random beginning of a sealed file. Kept only to seal the very same content once more, after a transfer that broke off. */
export const freshSeal = (): Buffer => randomBytes(16 + 7);
export async function* seal(source: AsyncIterable<Buffer>, password: string, begin = freshSeal()): AsyncGenerator<Buffer> {
  if (password.length < SHORTEST_PASSWORD) throw new Error('Hasło do kopii musi mieć co najmniej 12 znaków.');
  const [salt, start] = [begin.subarray(0, 16), begin.subarray(16, 23)];
  const key = await keyOf(password, salt);
  yield Buffer.concat([MARK, salt, start]);
  const close = (data: Buffer, number: number, last: boolean): Buffer => {
    const cipher = createCipheriv('aes-256-gcm', key, nonce(start, number, last));
    return Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  };
  let number = 0;
  let held: Buffer = Buffer.alloc(0);
  let first = true;
  for await (const piece of chunks(source, PIECE)) {
    if (!first) yield close(held, number++, false);
    [held, first] = [piece, false];
  }
  yield close(held, number, true);
}

const WRONG = 'Nie udało się otworzyć kopii. Hasło jest inne albo plik jest uszkodzony.';
const BROKEN = 'Nie udało się otworzyć kopii do końca. Hasło pasuje, ale plik jest uszkodzony albo niepełny.';
/**
 * Opens a sealed file piece by piece, so its size does not matter. Each piece is proved before it is
 * given out, and only the end tells whether the file is whole: nothing may be acted on before that.
 * A wrong password and a damaged beginning cannot be told apart; once a piece has opened, the password is right.
 */
export async function* unsealStream(source: AsyncIterable<Buffer>, password: string): AsyncGenerator<Buffer> {
  const reader = new Reader(source);
  try {
    const head = await reader.take(HEAD);
    if (!isSealed(head)) throw new Error('To nie jest zaszyfrowana kopia.');
    if (head.length < HEAD) throw new Error(WRONG);
    const start = head.subarray(MARK.length + 16);
    const key = await keyOf(password, head.subarray(MARK.length, MARK.length + 16));
    let piece = await reader.take(PIECE + SEAL);
    for (let number = 0; ; number++) {
      const next = await reader.take(PIECE + SEAL);
      const last = !next.length;
      let open: Buffer;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, nonce(start, number, last), { authTagLength: SEAL });
        decipher.setAuthTag(piece.subarray(piece.length - SEAL));
        open = Buffer.concat([decipher.update(piece.subarray(0, piece.length - SEAL)), decipher.final()]);
      } catch {
        throw new Error(number ? BROKEN : WRONG);
      }
      if (open.length) yield open;
      if (last) return;
      piece = next;
    }
  } finally {
    await reader.stop();
  }
}
/** Opens a whole sealed file in memory. */
export async function unseal(data: Buffer, password: string): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of unsealStream(once(data), password)) parts.push(part);
  return Buffer.concat(parts);
}
export async function* once(data: Buffer): AsyncGenerator<Buffer> {
  yield data;
}

/** Reads a stream in portions of any size. */
export class Reader {
  private readonly source: AsyncIterator<Buffer>;
  private held: Buffer = Buffer.alloc(0);
  constructor(source: AsyncIterable<Buffer>) {
    this.source = source[Symbol.asyncIterator]();
  }
  /** The next part as it came, up to `most` bytes; empty at the end. */
  async some(most: number): Promise<Buffer> {
    while (!this.held.length) {
      const { value, done } = await this.source.next();
      if (done) return this.held;
      this.held = Buffer.isBuffer(value) ? value : Buffer.from(value);
    }
    const part = this.held.subarray(0, most);
    this.held = this.held.subarray(part.length);
    return part;
  }
  /** Exactly `size` bytes, or what is left. */
  async take(size: number): Promise<Buffer> {
    const parts: Buffer[] = [];
    let length = 0;
    while (length < size) {
      const part = await this.some(size - length);
      if (!part.length) break;
      parts.push(part);
      length += part.length;
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts);
  }
  /** Tells the source that nobody reads any more, so it can close its file or connection. */
  async stop(): Promise<void> {
    await this.source.return?.(undefined);
  }
  /** What has been read too early, followed by the rest. */
  async *rest(before: Buffer): AsyncGenerator<Buffer> {
    try {
      if (before.length) yield before;
      for (let part = await this.some(1 << 20); part.length; part = await this.some(1 << 20)) yield part;
    } finally {
      await this.stop();
    }
  }
}
