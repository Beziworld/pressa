import { randomBytes } from 'node:crypto';
import { copyFileSync, constants, closeSync, fsyncSync, linkSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';

/**
 * Files that are whole or not there at all. The content goes to a draft beside the place and takes
 * its name only once the disk has all of it, so neither a full disk nor a power cut leaves a file
 * that ends in the middle.
 */
const draftOf = (file: string): string => `${file}.${randomBytes(4).toString('hex')}.part`;
export async function writeWhole(file: string, data: Uint8Array | string, mode = 0o644): Promise<void> {
  const draft = draftOf(file);
  try {
    const place = await open(draft, 'wx', mode);
    try {
      await place.writeFile(data);
      await place.sync();
    } finally {
      await place.close();
    }
    await rename(draft, file);
  } catch (error) {
    await rm(draft, { force: true }).catch(() => undefined);
    throw error;
  }
}
function writeDraft(draft: string, data: Uint8Array | string, mode: number): void {
  const place = openSync(draft, 'wx', mode);
  try {
    const bytes = Buffer.from(data as Uint8Array);
    for (let at = 0; at < bytes.length;) at += writeSync(place, bytes, at);
    fsyncSync(place);
  } finally {
    closeSync(place);
  }
}
export function writeWholeSync(file: string, data: Uint8Array | string, mode = 0o644): void {
  const draft = draftOf(file);
  try {
    writeDraft(draft, data, mode);
    renameSync(draft, file);
  } catch (error) {
    rmSync(draft, { force: true });
    throw error;
  }
}
const read = (file: string): string => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return '';
    throw error;
  }
};
/**
 * A random secret kept in a file, made the first time it is needed. Processes that start together
 * settle on one, and an empty file left by an interrupted start never becomes a key anybody could guess.
 */
export function secretIn(file: string): string {
  const known = read(file);
  if (known) return known;
  const draft = draftOf(file);
  // Neither of these replaces a file that another process has put there in the meantime.
  const place = (): void => {
    try {
      linkSync(draft, file);
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST')
        try {
          copyFileSync(draft, file, constants.COPYFILE_EXCL);
        } catch (fault) {
          if ((fault as { code?: string }).code !== 'EEXIST') throw fault;
        }
    }
  };
  try {
    writeDraft(draft, randomBytes(32).toString('hex'), 0o600);
    place();
    // Only a file that is empty gives way: removing any other would leave its maker with a secret nobody else has.
    if (!read(file)) {
      rmSync(file, { force: true });
      place();
    }
  } finally {
    rmSync(draft, { force: true });
  }
  const secret = read(file);
  if (!secret) throw new Error(`The secret in ${file} could not be written.`);
  return secret;
}
