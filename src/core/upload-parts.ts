import { closeSync, existsSync, openSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { dataDir } from './db.ts';
import { t } from './i18n.ts';
import { option } from './options.ts';

/**
 * A large file sent in parts, so a hosting with a small limit accepts it and a broken connection
 * costs one part. The name of the sending comes from the browser and is the same when somebody
 * chooses the file again, so it goes on from where it stopped.
 */
const KEPT = 2 * 864e5;
const LARGEST_PART = 9 * 1048576;
const fileOf = (user: number, id: string): string => {
  if (!/^[0-9a-f]{16,64}$/.test(id)) throw new Error('Nieprawidłowe wysyłanie.');
  return path.join(dataDir('cache', 'parts'), `${user}-${id}`);
};
/** Bytes that have arrived so far. */
export const received = (user: number, id: string): number => { const file = fileOf(user, id); return existsSync(file) ? statSync(file).size : 0; };
/** Adds a part and says how much there is. A part sent twice is written in the same place. */
export function addPart(user: number, id: string, start: number, part: Buffer, total: number): number {
  if (total > option('upload_max_mb') * 1048576) throw new Error(t('Plik przekracza {value} MB.', { value: option('upload_max_mb') }));
  const size = received(user, id);
  if (!Number.isInteger(start) || start < 0 || start > size || part.length > LARGEST_PART || start + part.length > total) throw new Error('Nieprawidłowe wysyłanie.');
  const file = openSync(fileOf(user, id), size ? 'r+' : 'w', 0o600);
  try { writeSync(file, part, 0, part.length, start); } finally { closeSync(file); }
  return received(user, id);
}
export async function takeWhole(user: number, id: string): Promise<Buffer> {
  const file = fileOf(user, id);
  const bytes = await readFile(file);
  rmSync(file, { force: true });
  return bytes;
}
/** Forgets what somebody began to send and left. */
export function pruneParts(): number {
  const place = dataDir('cache', 'parts');
  const old = readdirSync(place).filter((name) => statSync(path.join(place, name)).mtimeMs < Date.now() - KEPT);
  for (const name of old) rmSync(path.join(place, name), { force: true });
  return old.length;
}
