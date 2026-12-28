import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { all, dataDir, now, run } from './db.ts';
import { secret } from './fields.ts';
import { t } from './i18n.ts';
import type { Media } from './media.ts';
import { isTest, option } from './options.ts';
import { deleteFile, listFiles, putFile, StorageError, useFile, type Bucket } from './s3.ts';

/**
 * Files of the library in a storage compatible with S3. The folder of uploads stays in front of it:
 * a new file is written there first and sent a moment later, and one that is no longer there comes
 * back when somebody asks for it. So the site works also while the storage does not.
 */
type Stored = Pick<Media, 'id' | 'file' | 'bytes' | 'stored_at'>;
const bucket = (): Bucket | null => {
  const place = {
    endpoint: option('store_endpoint'),
    region: option('store_region') || 'auto',
    bucket: option('store_bucket'),
    key: option('store_key'),
    secret: secret(option('store_secret')),
  };
  return place.endpoint && place.bucket && place.key && place.secret ? place : null;
};
export const isStoring = (): boolean => option('media_store') === 's3' && !!bucket();
const nameOf = (file: string): string => `${option('store_folder').replace(/^\/+|\/+$/g, '') || 'media'}/${file}`;
export const uploadPath = (file: string): string => path.join(dataDir('uploads'), file);

const store = globalThis as unknown as { __pressaFetching?: Map<string, Promise<string>> };
const fetching = (): Map<string, Promise<string>> => (store.__pressaFetching ??= new Map());
/** Path of a file on this server; one that lies only in the storage is brought first. */
export async function localFile(media: Stored): Promise<string> {
  const target = uploadPath(media.file);
  if (existsSync(target) || !media.stored_at) return target;
  const place = bucket();
  if (!place) return target;
  // People who ask for the same file at once wait for one download.
  let work = fetching().get(media.file);
  if (!work) {
    work = (async () => {
      const draft = `${target}.${randomBytes(4).toString('hex')}.part`;
      mkdirSync(path.dirname(target), { recursive: true });
      try {
        await useFile(place, nameOf(media.file), (body) => pipeline(Readable.from(body), createWriteStream(draft)));
        if (statSync(draft).size !== Number(media.bytes)) throw new Error('Plik w magazynie ma inny rozmiar niż wysłany.');
        await rename(draft, target);
      } finally {
        rmSync(draft, { force: true });
      }
      return target;
    })().finally(() => fetching().delete(media.file));
    fetching().set(media.file, work);
  }
  return work;
}

/** Sends files that are not in the storage yet, for as long as the time allows, and says how many are left. */
export async function sendFiles(
  until = Date.now() + 45_000,
  report: (done: number, total: number) => Promise<void> = async () => undefined,
): Promise<number> {
  const place = bucket();
  // A test copy knows the same storage as the site it was made from, so it only reads there.
  if (!place || !isStoring() || isTest()) return 0;
  const waiting = (await all<Stored>('SELECT id, file, bytes, stored_at FROM {media} WHERE stored_at IS NULL ORDER BY id')).filter(
    (media) => existsSync(uploadPath(media.file)),
  );
  let done = 0;
  for (const media of waiting) {
    if (Date.now() > until) break;
    const { size, mtimeMs } = statSync(uploadPath(media.file));
    await putFile(place, nameOf(media.file), createReadStream(uploadPath(media.file)) as AsyncIterable<Buffer>);
    // A file replaced while it was being sent is sent once more.
    if (existsSync(uploadPath(media.file)) && statSync(uploadPath(media.file)).mtimeMs === mtimeMs && size === Number(media.bytes))
      await run('UPDATE {media} SET stored_at = ? WHERE id = ?', now(), media.id);
    await report(++done, waiting.length);
  }
  return waiting.length - done;
}
/** Frees the server of files that lie safely in the storage and have been here for the set number of days. */
export async function freeFiles(date = Date.now()): Promise<number> {
  const days = option('store_free');
  const place = bucket();
  if (!place || !isStoring() || days < 1) return 0;
  const old = (await all<Stored>('SELECT id, file, bytes, stored_at FROM {media} WHERE stored_at IS NOT NULL')).filter((media) => {
    const file = uploadPath(media.file);
    return existsSync(file) && statSync(file).mtimeMs < date - days * 864e5;
  });
  if (!old.length) return 0;
  // Nothing is removed on the word of the database alone: the storage has to show the file with the right size.
  const there = new Map((await listFiles(place, nameOf(''), 60_000)).map((file) => [file.name, file.size]));
  let freed = 0;
  for (const media of old) {
    if (there.get(nameOf(media.file)) !== Number(media.bytes)) {
      await run('UPDATE {media} SET stored_at = NULL WHERE id = ?', media.id);
      continue;
    }
    rmSync(uploadPath(media.file), { force: true });
    freed++;
  }
  return freed;
}
/** Takes a deleted file out of the storage as well. A failure leaves a file nobody links to, so it stops nothing. */
export async function dropStored(media: Stored): Promise<void> {
  const place = bucket();
  if (!media.stored_at || !place || isTest()) return;
  await deleteFile(place, nameOf(media.file)).catch((error) => {
    if (!(error instanceof StorageError && error.status === 404)) console.error('[store]', error.message);
  });
}
/** Brings every file back, before the storage is switched off. */
export async function returnFiles(until: number, report: (done: number, total: number) => Promise<void>): Promise<number> {
  const away = (await all<Stored>('SELECT id, file, bytes, stored_at FROM {media} WHERE stored_at IS NOT NULL')).filter(
    (media) => !existsSync(uploadPath(media.file)),
  );
  let done = 0;
  for (const media of away) {
    if (Date.now() > until) break;
    await localFile(media);
    await report(++done, away.length);
  }
  return away.length - done;
}
/** Files that lie only in the storage. */
export const awayFiles = async (): Promise<number> =>
  (await all<Stored>('SELECT id, file, bytes, stored_at FROM {media} WHERE stored_at IS NOT NULL')).filter(
    (media) => !existsSync(uploadPath(media.file)),
  ).length;
/** Writes, reads and removes a small file, so wrong settings come out before anything depends on them. */
export async function tryStore(): Promise<void> {
  const place = bucket();
  if (!place) throw new Error('Uzupełnij adres, nazwę, identyfikator klucza i klucz magazynu.');
  const name = nameOf(`.pressa-${randomBytes(6).toString('hex')}`);
  await putFile(place, name, Readable.from([Buffer.from('pressa')]) as AsyncIterable<Buffer>);
  const text = await useFile(place, name, async (body) => {
    let all = '';
    for await (const part of body) all += part.toString();
    return all;
  });
  await deleteFile(place, name);
  if (text !== 'pressa') throw new Error(t('Magazyn oddał inny plik, niż dostał.'));
}
