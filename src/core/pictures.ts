import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { copyFile, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isCalm, rest } from './calm.ts';
import sharp, { type Sharp } from 'sharp';
import { all, count, dataDir, run, update } from './db.ts';
import { localFile } from './file-store.ts';
import { findMedia, type Media } from './media.ts';
import { isSmall, releaseMemory } from './memory.ts';
import { option } from './options.ts';

/**
 * Smaller versions of pictures. They are made on this server, without a limit of number, and the
 * file somebody has uploaded stays as it was. A browser gets AVIF when it knows it and WebP
 * otherwise; the first visitor never waits for AVIF, which takes longer to make.
 */
export const RESIZABLE = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
export type Format = 'webp' | 'avif';

/** One picture at a time is worked on in the background, so that visitors keep the rest of the processor. */
const store = globalThis as unknown as {
  __pressaPictures?: { line: Map<string, () => Promise<unknown>>; busy: boolean; making: Map<string, Promise<string>> };
};
const state = () => (store.__pressaPictures ??= { line: new Map(), busy: false, making: new Map() });
const LONGEST_LINE = 1000;
function later(name: string, work: () => Promise<unknown>): void {
  const current = state();
  if (current.line.size >= LONGEST_LINE || current.line.has(name)) return;
  current.line.set(name, work);
  if (current.busy) return;
  current.busy = true;
  void (async () => {
    for (let next = current.line.entries().next(); !next.done; next = current.line.entries().next()) {
      const [key, run_] = next.value;
      const started = performance.now();
      if (isCalm() || isSmall()) sharp.concurrency(1);
      releaseMemory();
      try {
        await run_();
      } catch (error) {
        console.error('[pictures]', key, (error as Error).message);
      }
      current.line.delete(key);
      await rest(performance.now() - started);
    }
    current.busy = false;
  })();
}
/** Waits until the background work is over. */
export async function picturesReady(): Promise<void> {
  while (state().busy)
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
}

/** Likeness of two greyscale pictures of the same size, from 0 to 1, as the structure of small squares shows it (SSIM). */
export function likeness(one: Uint8Array, two: Uint8Array, width: number, height: number): number {
  const [SIDE, C1, C2] = [8, 6.5025, 58.5225];
  let [sum, squares] = [0, 0];
  for (let top = 0; top + SIDE <= height; top += SIDE)
    for (let left = 0; left + SIDE <= width; left += SIDE) {
      let [a, b, aa, bb, ab] = [0, 0, 0, 0, 0];
      for (let y = top; y < top + SIDE; y++)
        for (let x = left; x < left + SIDE; x++) {
          const [p, q] = [one[y * width + x], two[y * width + x]];
          a += p;
          b += q;
          aa += p * p;
          bb += q * q;
          ab += p * q;
        }
      const n = SIDE * SIDE;
      const [ma, mb] = [a / n, b / n];
      const [va, vb, cov] = [aa / n - ma * ma, bb / n - mb * mb, ab / n - ma * mb];
      sum += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      squares++;
    }
  return squares ? sum / squares : 1;
}
const QUALITIES = [52, 60, 68, 75, 82, 88];
/** From this likeness people do not tell a picture from its original at its usual size. */
const ALIKE = 0.965;
const USUAL = 80;
/** The lowest quality at which this very picture still looks like itself: a sky needs less than a face or small print. */
export async function bestQuality(source: Buffer): Promise<number> {
  const { data: sample, info } = await sharp(source)
    .rotate()
    .resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const raw = { width: info.width, height: info.height, channels: info.channels as 3 };
  const grey = await sharp(sample, { raw }).greyscale().raw().toBuffer();
  for (const quality of QUALITIES) {
    const packed = await sharp(sample, { raw }).webp({ quality }).toBuffer();
    if (likeness(grey, await sharp(packed).greyscale().raw().toBuffer(), info.width, info.height) >= ALIKE) return quality;
  }
  return QUALITIES.at(-1)!;
}
/** A blurred drawing of a few dozen bytes, shown until the picture comes. Pictures one can see through have none. */
async function outlineOf(source: Buffer): Promise<string> {
  if ((await sharp(source).metadata()).hasAlpha) {
    // A reduced picture is enough to notice a transparent place, and it takes a fraction of the memory of the whole.
    const clear = await sharp(source).resize({ width: 640, height: 640, fit: 'inside' }).extractChannel('alpha').raw().toBuffer();
    if (clear.some((value) => value < 255)) return '';
  }
  const small = await sharp(source).rotate().resize({ width: 16, height: 16, fit: 'inside' }).flatten().webp({ quality: 30 }).toBuffer();
  return `data:image/webp;base64,${small.toString('base64')}`;
}
/** Looks at a picture once and writes down what it is like. */
export async function examine(media: Media): Promise<Media> {
  if (!RESIZABLE.includes(media.mime) || media.quality) return media;
  const source = await readFile(await localFile(media));
  const facts = { quality: await bestQuality(source).catch(() => USUAL), outline: await outlineOf(source).catch(() => '') };
  await update('media', media.id, facts);
  return { ...media, ...facts };
}

export type Corner = 'tl' | 'tr' | 'bl' | 'br' | 'center';
/** Whether a watermark belongs on this picture. */
export function isMarked(media: Pick<Media, 'id' | 'mime' | 'folder_id'>): boolean {
  const mark = option('mark_image');
  if (!mark || !RESIZABLE.includes(media.mime) || [mark, option('site_icon'), option('panel_logo'), option('mail_logo')].includes(media.id))
    return false;
  const folders = option('mark_folders');
  return !folders.length || folders.includes(String(media.folder_id ?? 0));
}
/** Smaller pictures than this stay without a watermark, because it could not be read there. */
const MARK_FROM = 480;
const markKey = (): string =>
  createHash('sha256')
    .update(JSON.stringify([option('mark_image'), option('mark_place'), option('mark_size'), option('mark_opacity'), option('image_look')]))
    .digest('hex')
    .slice(0, 6);
async function stamp(image: Sharp): Promise<Sharp> {
  const mark = await findMedia(option('mark_image'));
  if (!mark) return image;
  const { data, info } = await image.png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
  if (info.width < MARK_FROM) return sharp(data);
  const width = Math.round((info.width * Math.min(100, Math.max(5, option('mark_size')))) / 100);
  const edge = Math.round(info.width * 0.025);
  const faded = await sharp(await localFile(mark), { density: 200 })
    .resize({ width: Math.min(width, info.width - 2 * edge), height: Math.max(1, info.height - 2 * edge), fit: 'inside' })
    .ensureAlpha()
    .composite([
      {
        input: Buffer.from([0, 0, 0, Math.round((255 * Math.min(100, Math.max(5, option('mark_opacity')))) / 100)]),
        raw: { width: 1, height: 1, channels: 4 },
        tile: true,
        blend: 'dest-in',
      },
    ])
    .png()
    .toBuffer({ resolveWithObject: true });
  const [w, h] = [faded.info.width, faded.info.height];
  const place = option('mark_place') as Corner;
  const left = place === 'center' ? (info.width - w) / 2 : place.endsWith('l') ? edge : info.width - w - edge;
  const top = place === 'center' ? (info.height - h) / 2 : place.startsWith('t') ? edge : info.height - h - edge;
  return sharp(data).composite([{ input: faded.data, left: Math.max(0, Math.round(left)), top: Math.max(0, Math.round(top)) }]);
}

const cacheFile = (media: Media, width: number, kind: string): string =>
  path.join(dataDir('cache'), `${media.id}-${width || 'full'}${isMarked(media) ? `-${markKey()}` : ''}.${kind}`);
/** Makes a file once, however many people ask for it at the same time. */
function once(target: string, make: () => Promise<Buffer>): Promise<string> {
  const { making } = state();
  let work = making.get(target);
  if (!work) {
    work = (async () => {
      const draft = `${target}.${randomBytes(4).toString('hex')}`;
      try {
        await writeFile(draft, await make());
        await rename(draft, target);
      } finally {
        rmSync(draft, { force: true });
        making.delete(target);
      }
      return target;
    })();
    making.set(target, work);
  }
  return work;
}
const shrink = async (media: Media, width: number): Promise<Sharp> => {
  const image = sharp(await localFile(media))
    .rotate()
    .resize(width ? { width, withoutEnlargement: true } : { width: media.width ?? undefined, withoutEnlargement: true });
  return isMarked(media) ? stamp(image) : image;
};
const webp = async (media: Media, width: number): Promise<string> => {
  const target = cacheFile(media, width, 'webp');
  return existsSync(target)
    ? target
    : once(target, async () => (await shrink(media, width)).webp({ quality: media.quality ?? USUAL }).toBuffer());
};
/** An AVIF that is not smaller than its WebP is stored empty, so that nobody tries again. */
const avif = async (media: Media, width: number): Promise<string> => {
  const target = cacheFile(media, width, 'avif');
  if (existsSync(target)) return target;
  const other = statSync(await webp(media, width)).size;
  return once(target, async () => {
    const made = await (
      await shrink(media, width)
    )
      .avif({ quality: Math.round((media.quality ?? USUAL) * 0.72), effort: 3, ...(isSmall() ? { chromaSubsampling: '4:2:0' } : {}) })
      .toBuffer();
    return made.length < other * 0.95 ? made : Buffer.alloc(0);
  });
};

export interface Picture {
  file: string;
  mime: string;
  /** False when a better version is on its way, so nobody should keep this one for long. */ final: boolean;
}
/** A picture in one of the sizes from the settings, in the best format the browser takes. */
export async function pictureFor(media: Media, size: string, accept = ''): Promise<Picture | null> {
  const width = option('image_sizes')[size];
  if (!width || !RESIZABLE.includes(media.mime)) return null;
  const wants = option('image_format') === 'auto' && accept.includes('image/avif');
  if (wants) {
    const ready = cacheFile(media, width, 'avif');
    const bytes = statSync(ready, { throwIfNoEntry: false })?.size;
    if (bytes) {
      used(ready);
      return { file: ready, mime: 'image/avif', final: true };
    }
    if (bytes === undefined) later(`avif ${media.id} ${width}`, async () => avif(await examine(media), width));
    const file = await webp(media, width);
    used(file);
    return { file, mime: 'image/webp', final: bytes === 0 };
  }
  const file = await webp(media, width);
  used(file);
  return { file, mime: 'image/webp', final: true };
}
/** The whole picture with its watermark, in its own format, for people who only visit the site. */
export async function markedOriginal(media: Media): Promise<string | null> {
  if (!isMarked(media)) return null;
  const kind = media.mime.slice(6) as 'jpeg' | 'png' | 'webp' | 'avif';
  const target = cacheFile(media, 0, kind);
  const file = existsSync(target)
    ? target
    : await once(target, async () => (await shrink(media, 0)).toFormat(kind, kind === 'png' ? {} : { quality: 88 }).toBuffer());
  used(file);
  return file;
}
/** Notes that a file is in use, once a day, so that the ones nobody sees can go first. */
function used(file: string): void {
  const info = statSync(file, { throwIfNoEntry: false });
  if (info && info.mtimeMs < Date.now() - 864e5)
    try {
      utimesSync(file, new Date(), new Date());
    } catch {
      /* another process has just removed it */
    }
}

/** Makes all versions of a picture. */
export async function prepare(media: Media): Promise<void> {
  if (!RESIZABLE.includes(media.mime)) return;
  const known = await examine(media);
  for (const width of Object.values(option('image_sizes'))) {
    if (width >= (known.width ?? 0)) continue;
    await webp(known, width);
    if (option('image_format') === 'auto') await avif(known, width);
    releaseMemory();
  }
}
export function prepareLater(media: Media): void {
  if (process.env.VITEST || !RESIZABLE.includes(media.mime)) return;
  if (option('image_ready')) later(`all ${media.id}`, () => prepare(media));
  else later(`look ${media.id}`, () => examine(media));
}
/** Goes through the library until the time is over. Returns whether everything is ready. */
export async function prepareAll(
  state_: Record<string, any>,
  until: number,
  report: (done: number, total: number) => Promise<void>,
): Promise<boolean> {
  const marks = RESIZABLE.map(() => '?').join(', ');
  const total = await count(`SELECT COUNT(*) FROM {media} WHERE trashed_at IS NULL AND mime IN (${marks})`, ...RESIZABLE);
  state_.last ??= 0;
  state_.done ??= 0;
  for (;;) {
    const list = await all<Media>(
      `SELECT * FROM {media} WHERE trashed_at IS NULL AND mime IN (${marks}) AND id > ? ORDER BY id LIMIT 20`,
      ...RESIZABLE,
      state_.last,
    );
    if (!list.length) return true;
    for (const media of list) {
      await prepare(media).catch((error) => {
        state_.wrong = (state_.wrong ?? 0) + 1;
        console.error('[pictures]', media.file, error.message);
      });
      state_.last = media.id;
      state_.done++;
      await report(state_.done, total);
      if (Date.now() > until) return false;
    }
  }
}

/** Removes the versions nobody has seen for the longest time, once they take more space than allowed. */
export function sweepPictures(limit = option('image_space_mb') * 1048576): number {
  if (limit <= 0) return 0;
  const folder = dataDir('cache');
  const list = readdirSync(folder, { withFileTypes: true })
    .filter((item) => item.isFile())
    .map((item) => {
      const file = path.join(folder, item.name);
      const info = statSync(file, { throwIfNoEntry: false });
      return { file, time: info?.mtimeMs ?? 0, size: info?.size ?? 0 };
    })
    .sort((a, b) => b.time - a.time);
  let [size, gone] = [0, 0];
  for (const item of list) {
    size += item.size;
    // Drafts of files that were never finished go as well.
    if (size <= limit && !(/\.[a-f0-9]{8}$/.test(item.file) && item.time < Date.now() - 36e5)) continue;
    rmSync(item.file, { force: true });
    gone++;
  }
  return gone;
}
export const pictureWeight = (): number =>
  readdirSync(dataDir('cache'), { withFileTypes: true }).reduce(
    (sum, item) => sum + (item.isFile() ? (statSync(path.join(dataDir('cache'), item.name), { throwIfNoEntry: false })?.size ?? 0) : 0),
    0,
  );

/** Old uploads much larger than any screen needs. The original moves aside and can come back at any time. */
const originalFile = (media: Pick<Media, 'file'>): string =>
  path.join(dataDir('originals', path.dirname(media.file)), path.basename(media.file));
export const hasOriginal = (media: Pick<Media, 'file' | 'original_bytes'>): boolean =>
  !!media.original_bytes && existsSync(path.join(path.resolve(process.env.DATA_DIR || './data'), 'originals', media.file));
const SLIM = ['image/jpeg', 'image/png', 'image/webp'];
const HEAVY =
  "trashed_at IS NULL AND original_bytes IS NULL AND mime IN ('image/jpeg', 'image/png', 'image/webp') AND (bytes > 400000 OR width > ? OR height > ?) AND bytes > 60000";
const bound = (): number => option('image_max') || 2560;
async function slimmer(media: Media): Promise<Buffer | null> {
  const file = await localFile(media);
  if (!SLIM.includes(media.mime) || ((await sharp(file).metadata()).pages ?? 1) > 1) return null;
  const image = sharp(file).rotate().resize({ width: bound(), height: bound(), fit: 'inside', withoutEnlargement: true });
  const quality = Math.min(90, (media.quality ?? USUAL) + 6);
  const made = await (
    media.mime === 'image/jpeg'
      ? image.jpeg({ quality, mozjpeg: true })
      : media.mime === 'image/webp'
        ? image.webp({ quality })
        : image.png({ compressionLevel: 9, effort: 10 })
  ).toBuffer();
  // A small gain is not worth another loss of quality.
  return made.length < Number(media.bytes) * 0.85 ? made : null;
}
export interface Savings {
  files: number;
  bytes: number;
  /** Expected gain, worked out from a few files taken evenly from the whole. */ saved: number;
  sample: { id: number; name: string; before: number; after: number }[];
}
export async function expectedSavings(): Promise<Savings> {
  const where = [bound(), bound()];
  const files = await count(`SELECT COUNT(*) FROM {media} WHERE ${HEAVY}`, ...where);
  if (!files) return { files: 0, bytes: 0, saved: 0, sample: [] };
  const bytes = await count(`SELECT COALESCE(SUM(bytes), 0) FROM {media} WHERE ${HEAVY}`, ...where);
  const sample: Savings['sample'] = [];
  const picks = Math.min(8, files);
  for (let index = 0; index < picks; index++) {
    const [media] = await all<Media>(
      `SELECT * FROM {media} WHERE ${HEAVY} ORDER BY id LIMIT 1 OFFSET ?`,
      ...where,
      Math.floor((index * files) / picks),
    );
    if (!media) continue;
    const after = (await slimmer(await examine(media)).catch(() => null))?.length ?? Number(media.bytes);
    sample.push({ id: media.id, name: media.title || media.name, before: Number(media.bytes), after });
  }
  const [before, after] = [sample.reduce((sum, item) => sum + item.before, 0), sample.reduce((sum, item) => sum + item.after, 0)];
  return { files, bytes, saved: before ? Math.round(bytes * (1 - after / before)) : 0, sample };
}
const dropVersions = (id: number): void => {
  for (const name of readdirSync(dataDir('cache')))
    if (name.startsWith(`${id}-`)) rmSync(path.join(dataDir('cache'), name), { force: true });
};
async function swap(media: Media, bytes: Buffer, originalBytes: number | null): Promise<void> {
  const target = path.join(dataDir('uploads', path.dirname(media.file)), path.basename(media.file));
  const draft = `${target}.${randomBytes(4).toString('hex')}`;
  const { width, height } = await sharp(bytes).metadata();
  await writeFile(draft, bytes);
  await rename(draft, target);
  await update('media', media.id, { bytes: bytes.length, width, height, original_bytes: originalBytes, stored_at: null });
  dropVersions(media.id);
}
/** Makes one picture lighter under the same address. Returns the number of bytes saved. */
export async function slim(media: Media): Promise<number> {
  const made = await slimmer(await examine(media));
  if (!made) {
    await update('media', media.id, { original_bytes: 0 });
    return 0;
  }
  await copyFile(await localFile(media), originalFile(media));
  if ((await stat(originalFile(media))).size !== Number(media.bytes)) throw new Error('Kopia oryginału jest niepełna.');
  await swap(media, made, Number(media.bytes));
  return Number(media.bytes) - made.length;
}
export async function slimAll(
  state_: Record<string, any>,
  until: number,
  report: (done: number, total: number) => Promise<void>,
): Promise<boolean> {
  state_.total ??= await count(`SELECT COUNT(*) FROM {media} WHERE ${HEAVY}`, bound(), bound());
  state_.last ??= 0;
  state_.done ??= 0;
  state_.saved ??= 0;
  for (;;) {
    const [media] = await all<Media>(`SELECT * FROM {media} WHERE ${HEAVY} AND id > ? ORDER BY id LIMIT 1`, bound(), bound(), state_.last);
    if (!media) return true;
    try {
      state_.saved += await slim(media);
    } catch (error) {
      console.error('[pictures]', media.file, (error as Error).message);
    }
    state_.last = media.id;
    await report(++state_.done, state_.total);
    if (Date.now() > until) return false;
  }
}
/** Puts the file from before the slimming back. */
export async function bringOriginal(media: Media): Promise<void> {
  if (!hasOriginal(media)) throw new Error('Nie ma już oryginału tego obrazu.');
  const file = originalFile(media);
  const bytes = await readFile(file);
  const { width, height, orientation = 1 } = await sharp(bytes).metadata();
  // A zero says that somebody has decided about this picture, so the next slimming leaves it alone.
  await swap(media, bytes, 0);
  if (orientation >= 5) await update('media', media.id, { width: height, height: width });
  rmSync(file, { force: true });
}
export const dropOriginal = (media: Pick<Media, 'file'>): void =>
  rmSync(path.join(path.resolve(process.env.DATA_DIR || './data'), 'originals', media.file), { force: true });
export async function originalsWeight(): Promise<{ files: number; bytes: number }> {
  const rows = await all<Pick<Media, 'file' | 'original_bytes'>>('SELECT file, original_bytes FROM {media} WHERE original_bytes > 0');
  const there = rows.filter(hasOriginal);
  return { files: there.length, bytes: there.reduce((sum, item) => sum + Number(item.original_bytes), 0) };
}
/** Frees the space taken by originals; the lighter pictures stay. */
export async function forgetOriginals(): Promise<number> {
  const rows = await all<Pick<Media, 'file' | 'original_bytes'>>('SELECT file, original_bytes FROM {media} WHERE original_bytes > 0');
  for (const item of rows) dropOriginal(item);
  await run('UPDATE {media} SET original_bytes = 0 WHERE original_bytes > 0');
  return rows.length;
}
