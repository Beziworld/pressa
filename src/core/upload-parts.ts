import { closeSync, existsSync, openAsBlob, openSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs';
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
export const received = (user: number, id: string): number => {
  const file = fileOf(user, id);
  return existsSync(file) ? statSync(file).size : 0;
};
/**
 * Adds a part and says how much there is. A part sent twice is written in the same place.
 * `most` replaces the limit of the library for files that only pass through, such as a backup to be restored.
 */
export function addPart(user: number, id: string, start: number, part: Buffer, total: number, most = option('upload_max_mb')): number {
  if (total > most * 1048576) throw new Error(t('Plik przekracza {value} MB.', { value: most }));
  const size = received(user, id);
  if (!Number.isInteger(start) || start < 0 || start > size || part.length > LARGEST_PART || start + part.length > total)
    throw new Error('Nieprawidłowe wysyłanie.');
  const file = openSync(fileOf(user, id), size ? 'r+' : 'w', 0o600);
  try {
    writeSync(file, part, 0, part.length, start);
  } finally {
    closeSync(file);
  }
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
/** Mark of a field whose file has been sent before the form. */
export const HANDED = '_handed:';
/** Files of a form that came in parts take their places in it, read from the disk only when they are needed. */
export async function handedForm(form: FormData, user: number): Promise<{ form: FormData; done: () => void }> {
  const files: string[] = [];
  const next = new FormData();
  for (const [name, value] of form) {
    if (!name.startsWith(HANDED) || typeof value !== 'string') {
      next.append(name, value);
      continue;
    }
    const [id, size, ...rest] = value.split('|');
    const file = fileOf(user, id);
    if (!existsSync(file) || statSync(file).size !== Number(size)) throw new Error('Plik nie dotarł w całości. Wybierz go jeszcze raz.');
    files.push(file);
    next.append(name.slice(HANDED.length), new File([await openAsBlob(file)], rest.join('|') || 'file'));
  }
  return {
    form: next,
    done: () => {
      for (const file of files) rmSync(file, { force: true });
    },
  };
}
/** What PHP in front of the application takes in one request, in bytes; zero when there is no PHP or no limit. */
export function phpLimit(): number {
  const read = (text = ''): number => {
    const found = /^\s*(\d+)\s*([KMG]?)/i.exec(text);
    return found ? Number(found[1]) * ({ K: 1024, M: 1048576, G: 1073741824 }[found[2].toUpperCase()] ?? 1) : 0;
  };
  const limits = [process.env.PRESSA_PHP_POST, process.env.PRESSA_PHP_FILE].map(read).filter(Boolean);
  return limits.length ? Math.min(...limits) : 0;
}
/** Size of a part that this server lets through, for the browser; nothing when the usual one is fine. */
export const partSize = (): number | undefined => {
  const limit = phpLimit();
  return limit && limit < 2.2 * 1048576 ? Math.max(131_072, Math.floor(limit * 0.7)) : undefined;
};
