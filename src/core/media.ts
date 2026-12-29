import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { writeWhole } from './whole-file.ts';
import path from 'node:path';
import sharp from 'sharp';
import { all, count, dataDir, get, insert, now, run, update } from './db.ts';
import { aiNote, aiMark, markInside, type AiMark } from './ai-marks.ts';
import { applyFilters, doAction } from './hooks.ts';
import { t } from './i18n.ts';
import { dropStored, localFile } from './file-store.ts';
import { checkContent, cleanSvg, scanFile } from './file-check.ts';
import { withoutPlace } from './place.ts';
import { sign, signedEquals } from './render.ts';
import { isSmall } from './memory.ts';
import { option, setOption } from './options.ts';
import { dropOriginal, isMarked, pictureFor, prepareLater, RESIZABLE } from './pictures.ts';
import { escapeHtml, slugify } from './util.ts';

// Cached handles would keep replaced files open.
if (isSmall()) sharp.cache(false);
else sharp.cache({ files: 0 });

export interface Media {
  id: number;
  file: string;
  name: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  alt: string;
  title: string;
  caption: string;
  source_url: string | null;
  user_id: number | null;
  folder_id: number | null;
  trashed_at: string | null;
  created_at: string;
  uuid: string;
  focus_x: number | null;
  focus_y: number | null;
  credit: string | null;
  license: string | null;
  access: string | null;
  stored_at: string | null;
  quality: number | null;
  outline: string | null;
  original_bytes: number | null;
  ai: AiMark | null;
  /** The picture shown in its place on dark pages. */ dark_id: number | null;
}

/** Formats a browser does not execute. A drawing in SVG is stripped of scripts before it is stored; HTML is left out. */
export const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  zip: 'application/zip',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
  csv: 'text/csv',
  vtt: 'text/vtt',
  txt: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  epub: 'application/epub+zip',
};

export const findMedia = async (id: number | null | undefined): Promise<Media | undefined> =>
  id ? get<Media>('SELECT * FROM {media} WHERE id = ?', id) : undefined;
export const MEDIA_SORTS = {
  new: 'id DESC',
  old: 'id',
  name: 'LOWER(name), id',
  large: 'bytes DESC, id DESC',
  small: 'bytes, id',
} as const;
export type MediaSort = keyof typeof MEDIA_SORTS;
/** `folder` null means files outside of folders; without it the whole library is searched. */
export interface MediaQuery {
  search?: string;
  kind?: string;
  folder?: number | null;
  trashed?: boolean;
  /** Pictures that nobody has described, or files made with a program. */ only?: 'nameless' | 'ai';
  /** Account that has added the file. */ user?: number;
  sort?: MediaSort;
  page?: number;
  perPage?: number;
}
/** Documents are all files that are not seen or heard, so sheets and plain texts are among them. */
const DOCUMENTS = 'application/';
/** Condition for the words people look for, in every description of a file, and for its kind. */
export function matching(search: string, kind: string): [string, (string | number)[]] {
  const like = `%${search.trim().toLowerCase().replace(/[%_!]/g, '!$&')}%`;
  const columns = ['name', 'title', 'alt', 'caption', 'credit'];
  const type = kind === DOCUMENTS ? ['image/', 'video/', 'audio/'] : [kind];
  return [
    `(${columns.map((column) => `LOWER(COALESCE(${column}, '')) LIKE ? ESCAPE '!'`).join(' OR ')}) AND ${type.map(() => `mime ${kind === DOCUMENTS ? 'NOT ' : ''}LIKE ?`).join(' AND ')}`,
    [...columns.map(() => like), ...type.map((item) => `${item}%`)],
  ];
}
/** The part of a question about files that both lists of the library share. */
export function mediaFilter({ search = '', kind = '', only, user }: MediaQuery): [string, (string | number)[]] {
  const [match, params] = matching(search, kind);
  const more = [
    only === 'nameless' ? "mime LIKE 'image/%' AND TRIM(COALESCE(alt, '')) = ''" : only === 'ai' ? "COALESCE(ai, '') <> ''" : '',
    user ? 'user_id = ?' : '',
  ].filter(Boolean);
  if (user) params.push(user);
  return [[match, ...more].join(' AND '), params];
}
export async function listMedia(query: MediaQuery = {}): Promise<{
  items: Media[];
  pages: number;
  total: number;
}> {
  const { folder, trashed = false, sort = 'new', page = 1, perPage = 40 } = query;
  const [match, params] = mediaFilter(query);
  const where = `${match} AND trashed_at IS ${trashed ? 'NOT ' : ''}NULL${folder === undefined ? '' : ' AND COALESCE(folder_id, 0) = ?'}`;
  if (folder !== undefined) params.push(folder ?? 0);
  const total = await count(`SELECT COUNT(*) FROM {media} WHERE ${where}`, ...params);
  return {
    items: await all<Media>(
      `SELECT * FROM {media} WHERE ${where} ORDER BY ${MEDIA_SORTS[sort]} LIMIT ? OFFSET ?`,
      ...params,
      perPage,
      (page - 1) * perPage,
    ),
    pages: Math.ceil(total / perPage),
    total,
  };
}

/** Size of an image as people see it, with the rotation from its notes applied. */
/** Millions of pixels. Phones take pictures of 200, and only a JPEG can be read without unpacking all of it. */
const MOST = { jpeg: 210, other: 100 };
async function sizeOf(bytes: Buffer): Promise<{ width: number; height: number }> {
  const info = await sharp(bytes, { limitInputPixels: false })
    .metadata()
    .catch(() => null);
  if (!info?.width) throw new Error('To nie jest poprawny obraz.');
  // A few kilobytes can claim to be a picture that fills the memory of the server.
  const most = info.format === 'jpeg' ? MOST.jpeg : MOST.other;
  if (info.format !== 'svg' && info.width * info.height! > most * 1e6)
    throw new Error(
      t('Obraz ma za duże wymiary: {width} na {height} pikseli. Najwięcej {most} milionów pikseli.', {
        width: info.width,
        height: info.height!,
        most,
      }),
    );
  return (info.orientation ?? 1) >= 5 ? { width: info.height!, height: info.width } : { width: info.width, height: info.height! };
}
const cleaned = (bytes: Buffer, mime: string): Buffer =>
  mime === 'image/svg+xml' ? cleanSvg(bytes) : mime.startsWith('image/') && option('strip_place') ? withoutPlace(bytes) : bytes;
const digest = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
/** The same file, when the library already has it. */
export async function findTwin(name: string, content: Buffer): Promise<Media | undefined> {
  const mime = MIME[path.extname(name).slice(1).toLowerCase()];
  if (!mime) return undefined;
  let bytes: Buffer;
  // A file nobody can read has no twin; the reason is told when it is stored.
  try {
    bytes = cleaned(content, mime);
  } catch {
    return undefined;
  }
  const mark = digest(bytes);
  for (const media of await all<Media>(
    'SELECT * FROM {media} WHERE bytes = ? AND mime = ? AND trashed_at IS NULL ORDER BY id',
    bytes.length,
    mime,
  )) {
    const data = await localFile(media)
      .then((file) => readFile(file))
      .catch(() => null);
    if (data && digest(data) === mark) return media;
  }
  return undefined;
}
const dropRenditions = (id: number): void => {
  for (const name of readdirSync(dataDir('cache')))
    if (name.startsWith(`${id}-`)) rmSync(path.join(dataDir('cache'), name), { force: true });
};

const REPLACED = 'media_replaced';
/** Files whose content has changed under the same address, with the moment of the change. */
const replaced = (): Record<string, string> => option(REPLACED, {});
/**
 * Browsers keep files for a year, so a replaced file gets a number in the address on the way to a
 * visitor. Texts in the database keep the plain address.
 */
export function freshAddresses(html: string): string {
  const files = replaced();
  // A change of the watermark changes every picture at once.
  const look = option('image_look');
  if (!html.includes('/uploads/') || (!look && !Object.keys(files).length)) return html;
  return html.replace(/\/uploads\/([\w./-]+)(\?size=\w+)?/g, (whole, file: string, size?: string) => {
    const mark = [Object.hasOwn(files, file) ? files[file] : '', look && /\.(jpe?g|png|webp|avif)$/i.test(file) ? look : '']
      .filter(Boolean)
      .join('.');
    return mark ? `${whole}${size ? '&amp;' : '?'}v=${mark}` : whole;
  });
}
/** Puts a new file in the place of an old one, under the same address. An image in another format is converted. */
export async function replaceFile(media: Media, original: string, content: Buffer): Promise<Media> {
  const { name, bytes: given } = await applyFilters('upload', { name: original, bytes: content });
  const mime = MIME[path.extname(name).slice(1).toLowerCase()];
  if (given.length > option('upload_max_mb') * 1024 * 1024)
    throw new Error(t('Plik przekracza {value} MB.', { value: option('upload_max_mb') }));
  let bytes = given;
  if (mime !== media.mime) {
    if (!mime || !RESIZABLE.includes(mime) || !RESIZABLE.includes(media.mime))
      throw new Error(t('Wybierz plik tego samego typu: {value}.', { value: path.extname(media.file).slice(1) }));
    await sizeOf(given);
    bytes = await sharp(given)
      .rotate()
      .toFormat(media.mime.slice(6) as 'jpeg' | 'png' | 'webp' | 'avif', media.mime === 'image/png' ? {} : { quality: 88 })
      .toBuffer();
  }
  bytes = cleaned(bytes, media.mime);
  const size = media.mime.startsWith('image/') ? await sizeOf(bytes) : { width: null, height: null };
  checkContent(given, mime!);
  await scanFile(given);
  const target = path.join(dataDir('uploads'), media.file);
  const draft = `${target}.${randomBytes(4).toString('hex')}`;
  await writeFile(draft, bytes);
  await rename(draft, target);
  dropRenditions(media.id);
  dropOriginal(media);
  await update('media', media.id, { bytes: bytes.length, ...size, stored_at: null, quality: null, outline: null, original_bytes: null });
  await setOption(REPLACED, { ...replaced(), [media.file]: Date.now().toString(36) });
  const next = (await findMedia(media.id))!;
  prepareLater(next);
  await doAction('media.replaced', next);
  return next;
}

/** Subtitles in the format of browsers, from the older one with commas in times. */
export function toVtt(bytes: Buffer): Buffer {
  let text = bytes.toString('utf8');
  // Older files of Polish films come in the encoding of Windows.
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1250').decode(bytes);
  const body = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    .replace(/<\/?font\b[^>]*>/gi, '')
    .trim();
  if (!/\d{2}:\d{2}:\d{2}\.\d{3} --> /.test(body)) throw new Error('To nie jest plik z napisami SRT.');
  return Buffer.from(`WEBVTT\n\n${body}\n`);
}
export async function storeFile(
  original: string,
  content: Buffer,
  userId: number | null,
  extra: { alt?: string; title?: string; caption?: string; source_url?: string; folder_id?: number | null } = {},
): Promise<Media> {
  // Subtitles of most programs come as SRT, and browsers read only VTT.
  const subtitles = /\.srt$/i.test(original);
  const { name, bytes: given } = await applyFilters('upload', {
    name: subtitles ? original.replace(/\.srt$/i, '.vtt') : original,
    bytes: subtitles ? toVtt(content) : content,
  });
  const extension = path.extname(name).slice(1).toLowerCase();
  const mime = MIME[extension];
  if (['heic', 'heif'].includes(extension))
    throw new Error('Zdjęcia HEIC zamieniamy na JPEG w przeglądarce, na ekranie Media i w edytorze. Tą drogą wyślij od razu JPEG.');
  if (!mime) throw new Error(t('Pliki .{value} są niedozwolone.', { value: extension || '?' }));
  if (given.length > option('upload_max_mb') * 1024 * 1024)
    throw new Error(t('Plik przekracza {value} MB.', { value: option('upload_max_mb') }));
  checkContent(given, mime);
  await scanFile(given);
  const bytes = cleaned(given, mime);
  const { width, height } = mime.startsWith('image/') ? await sizeOf(bytes) : { width: null, height: null };
  const folder = now().slice(0, 7).replace('-', '/');
  const title = path.basename(name, path.extname(name)).slice(0, 200);
  const file = `${folder}/${slugify(title).slice(0, 80) || 'plik'}-${randomBytes(3).toString('hex')}.${extension}`;
  const place = path.join(dataDir('uploads', folder), path.basename(file));
  await writeWhole(place, bytes);
  // A file nobody has written down in the library would only take up room.
  const id = await insert('media', {
    file,
    name: name.slice(0, 300),
    mime,
    bytes: bytes.length,
    width,
    height,
    alt: extra.alt ?? '',
    title: extra.title || title,
    caption: extra.caption ?? '',
    source_url: extra.source_url ?? null,
    folder_id: extra.folder_id ?? null,
    user_id: userId,
    ai: await markInside(given, mime),
    created_at: now(),
  }).catch(async (error) => {
    await rm(place, { force: true });
    throw error;
  });
  const media = (await findMedia(id))!;
  prepareLater(media);
  await doAction('media.added', media);
  return media;
}
export const updateMedia = (
  id: number,
  data: Pick<Media, 'alt' | 'title' | 'caption'> &
    Partial<Pick<Media, 'focus_x' | 'focus_y' | 'credit' | 'license' | 'access' | 'source_url' | 'ai' | 'dark_id'>>,
): Promise<void> => update('media', id, data);
/** The file stays on the disk and in the content until the trash is emptied. */
export const trashMedia = (id: number): Promise<void> => update('media', id, { trashed_at: now() });
export const restoreMedia = (id: number): Promise<void> => update('media', id, { trashed_at: null });
/** With `trashedBefore` the file goes only if it is still in the trash since then. */
export async function deleteMedia(id: number, trashedBefore?: string): Promise<boolean> {
  const media = await findMedia(id);
  if (!media) return false;
  const { changes } = await (trashedBefore
    ? run('DELETE FROM {media} WHERE id = ? AND trashed_at <= ?', id, trashedBefore)
    : run('DELETE FROM {media} WHERE id = ?', id));
  if (!changes) return false;
  await run('UPDATE {posts} SET featured_id = NULL WHERE featured_id = ?', id);
  await run('UPDATE {media} SET dark_id = NULL WHERE dark_id = ?', id);
  rmSync(path.join(dataDir('uploads'), media.file), { force: true });
  dropRenditions(id);
  dropOriginal(media);
  await dropStored(media);
  if (Object.hasOwn(replaced(), media.file)) {
    const { [media.file]: _, ...rest } = replaced();
    await setOption(REPLACED, rest);
  }
  await doAction('media.deleted', media);
  return true;
}

export const mediaUrl = (media: Media | null | undefined, size?: string): string => {
  if (!media) return '';
  const width = size ? option('image_sizes')[size] : undefined;
  return `/uploads/${media.file}${width && RESIZABLE.includes(media.mime) && (media.width ?? 0) > width ? `?size=${size}` : ''}`;
};
/** WebP version in one of the configured sizes, made on the first request. */
export const rendition = async (media: Media, size: string): Promise<string | null> => (await pictureFor(media, size))?.file ?? null;
/** Attributes that let a browser choose among the sizes of a picture. The whole file is left out when it carries a watermark, because its smaller versions are enough. */
export function sourcesOf(media: Media, sizes: string): string {
  if (!RESIZABLE.includes(media.mime)) return '';
  const candidates = Object.entries(option('image_sizes'))
    .filter(([, width]) => width < (media.width ?? 0))
    .sort((a, b) => a[1] - b[1])
    .map(([name, width]) => `${mediaUrl(media, name)} ${width}w`);
  return candidates.length
    ? ` srcset="${escapeHtml([...candidates, ...(isMarked(media) ? [] : [`${mediaUrl(media)} ${media.width}w`])].join(', '))}" sizes="${escapeHtml(sizes)}"`
    : '';
}
/** The picture for dark pages, when there is one that everybody may open. */
async function darkOf(media: Media): Promise<Media | undefined> {
  if (!media.dark_id || media.dark_id === media.id) return undefined;
  const dark = await findMedia(media.dark_id);
  return dark?.mime.startsWith('image/') && !dark.access && !dark.trashed_at ? dark : undefined;
}
/** Style of a picture: the point that stays in view, the blurred outline shown until the file comes, and the file for dark pages. */
export function lookOf(media: Media, dark?: Media, size = 'large'): string {
  const focus =
    media.focus_x === null || media.focus_y === null || media.focus_x === undefined
      ? ''
      : `object-position:${media.focus_x}% ${media.focus_y}%`;
  const soft =
    option('image_soft') && media.outline && /^data:image\/webp;base64,[\w+/=]+$/.test(media.outline)
      ? `background:url(${media.outline}) center/cover`
      : '';
  // A variable costs nothing on a light page, where no rule reads it and the second file is never asked for.
  const other = dark ? `--dark:url(${mediaUrl(dark, size)})` : '';
  const style = [focus, soft, other].filter(Boolean).join(';');
  return style ? ` style="${escapeHtml(style)}"${soft ? ' data-soft' : ''}${other ? ' data-dark' : ''}` : '';
}
export interface ImageOptions {
  size?: string;
  sizes?: string;
  className?: string;
  eager?: boolean;
  alt?: string;
}
export async function imageTag(
  /** Number of the picture, or the picture itself when it was already read. */ id: number | Media | null | undefined,
  { size = 'large', sizes = '100vw', className = '', eager = false, alt }: ImageOptions = {},
): Promise<string> {
  const media = typeof id === 'object' ? id : await findMedia(id);
  if (!media?.mime.startsWith('image/')) return '';
  return `<img src="${escapeHtml(mediaUrl(media, size))}"${sourcesOf(media, eager ? sizes : `auto, ${sizes}`)} alt="${escapeHtml(alt ?? media.alt)}" width="${media.width}" height="${media.height}"${className ? ` class="${escapeHtml(className)}"` : ''}${lookOf(media, await darkOf(media), size)} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
}
/** Pictures in a text get their sizes, so that a phone does not download a file meant for a large screen and nothing jumps when they come. */
export async function finishPictures(html: string): Promise<string> {
  const files = [...new Set([...html.matchAll(/<img\b[^>]*\ssrc="\/uploads\/([\w./-]+)/g)].map((match) => match[1]))].slice(0, 300);
  if (!files.length) return html;
  const known = new Map(
    (await all<Media>(`SELECT * FROM {media} WHERE file IN (${files.map(() => '?').join(', ')})`, ...files)).map((media) => [
      media.file,
      media,
    ]),
  );
  const dark = new Map<string, Media>();
  for (const media of known.values()) {
    const other = await darkOf(media);
    if (other) dark.set(media.file, other);
  }
  return html.replace(/<img\b[^>]*>/g, (tag) => {
    const media = known.get(/\ssrc="\/uploads\/([\w./-]+)/.exec(tag)?.[1] ?? '');
    if (!media || !media.width || /\s(srcset|style)=/.test(tag) || /\ssrc="[^"]*[?&](?:amp;)?key=/.test(tag)) return tag;
    const add = [
      sourcesOf(media, /\sloading="lazy"/.test(tag) ? 'auto, (max-width: 60rem) 100vw, 60rem' : '(max-width: 60rem) 100vw, 60rem'),
      /\s(width|height)=/.test(tag) ? '' : ` width="${media.width}" height="${media.height}"`,
      lookOf(media, dark.get(media.file)),
      /\sdecoding=/.test(tag) ? '' : ' decoding="async"',
    ].join('');
    return tag.replace(/\s*\/?>$/, `${add}>`);
  });
}

/** A part of a picture, given in percent of its sides, as a new file or in the place of the old one. */
/** How a picture has to be turned, and then whether it has to be mirrored, for each note a camera leaves about it (EXIF). */
const TURNS: Record<number, [angle: 0 | 90 | 180 | 270, mirrored: boolean]> = {
  1: [0, false],
  2: [0, true],
  3: [180, false],
  4: [180, true],
  5: [90, true],
  6: [90, false],
  7: [270, true],
  8: [270, false],
};
export async function cropImage(
  media: Media,
  area: { left: number; top: number; width: number; height: number },
  userId: number | null,
  fresh: boolean,
): Promise<Media> {
  if (!RESIZABLE.includes(media.mime) || !media.width || !media.height) throw new Error('Tego pliku nie da się przyciąć.');
  const [left, top] = [Math.round((area.left / 100) * media.width), Math.round((area.top / 100) * media.height)];
  const [width, height] = [
    Math.min(media.width - left, Math.round((area.width / 100) * media.width)),
    Math.min(media.height - top, Math.round((area.height / 100) * media.height)),
  ];
  if (![left, top, width, height].every(Number.isFinite) || left < 0 || top < 0 || width < 10 || height < 10)
    throw new Error('Zaznacz większy fragment obrazu.');
  // The part is cut out before it is turned, so a large photo from a phone never lies in memory whole, and it is written only once.
  const file = await localFile(media);
  const [angle, mirrored] = TURNS[(await sharp(file).metadata()).orientation ?? 1] ?? TURNS[1];
  const [w, h] = [media.width, media.height];
  const x = mirrored ? w - left - width : left;
  const part = {
    0: { left: x, top, width, height },
    90: { left: top, top: w - x - width, width: height, height: width },
    180: { left: w - x - width, top: h - top - height, width, height },
    270: { left: h - top - height, top: x, width: height, height: width },
  }[angle];
  const cut = sharp(file).extract(part);
  if (angle) cut.rotate(angle);
  // The library mirrors before it turns, so for a picture on its side the other axis is the right one.
  if (mirrored) angle % 180 ? cut.flip() : cut.flop();
  const bytes = await cut
    .toFormat(media.mime.slice(6) as 'jpeg' | 'png' | 'webp' | 'avif', media.mime === 'image/png' ? {} : { quality: 90 })
    .toBuffer();
  if (!fresh) {
    await update('media', media.id, { focus_x: null, focus_y: null });
    return replaceFile(media, media.file, bytes);
  }
  const made = await storeFile(media.name, bytes, userId, {
    alt: media.alt,
    title: media.title,
    caption: media.caption,
    source_url: media.source_url ?? undefined,
    folder_id: media.folder_id,
  });
  await update('media', made.id, { credit: media.credit, license: media.license, access: media.access, ai: media.ai });
  return (await findMedia(made.id))!;
}

/** Turns a picture by a right angle in its place. The way back is to turn it on. */
export async function turnImage(media: Media, angle: number): Promise<Media> {
  if (!RESIZABLE.includes(media.mime) || ![90, 180, 270].includes(angle)) throw new Error('Tego pliku nie da się obrócić.');
  const upright = await sharp(await localFile(media))
    .autoOrient()
    .toBuffer();
  const bytes = await sharp(upright)
    .rotate(angle)
    .toFormat(media.mime.slice(6) as 'jpeg' | 'png' | 'webp' | 'avif', media.mime === 'image/png' ? {} : { quality: 92 })
    .toBuffer();
  // The point that stays in view goes along with the picture.
  const [x, y] = [media.focus_x, media.focus_y];
  if (x !== null && y !== null) {
    const [left, top] = angle === 90 ? [100 - y, x] : angle === 180 ? [100 - x, 100 - y] : [y, 100 - x];
    await update('media', media.id, { focus_x: left, focus_y: top });
  }
  return replaceFile(media, media.file, bytes);
}

export type FileAccess = '' | 'members' | 'link';
const linkMark = (media: Media, until: number): string => sign(`file:${media.id}:${media.file}:${until}`);
/** Address that opens a protected file until the given moment. */
export const timedUrl = (media: Media, until: Date): string =>
  `${mediaUrl(media)}?until=${until.getTime()}&key=${linkMark(media, until.getTime())}`;
export function mayOpen(media: Media, signedIn: boolean, params: URLSearchParams): boolean {
  if (!media.access) return true;
  if (media.access === 'members' && signedIn) return true;
  const until = Number(params.get('until'));
  return until > Date.now() && signedEquals(`file:${media.id}:${media.file}:${until}`, params.get('key') ?? '');
}

const creditLine = (media: Media): string => {
  const words = escapeHtml([media.credit, media.license].filter(Boolean).join(', '));
  const by = media.credit
    ? `${escapeHtml(t('Fot.'))} ${/^https?:\/\//.test(media.source_url ?? '') ? `<a href="${escapeHtml(media.source_url!)}" rel="noopener nofollow">${words}</a>` : words}`
    : '';
  const mark = aiMark(media.ai);
  return `<small class="image-credit">${[by, mark ? escapeHtml(aiNote(mark, media.mime)) : ''].filter(Boolean).join('. ')}</small>`;
};
/** The line about the author of a file and about the part of a program in it; empty when there is nothing to say. */
export async function creditHtml(id: number | null | undefined): Promise<string> {
  const media = await findMedia(id);
  return media && (media.credit || aiMark(media.ai)) ? creditLine(media) : '';
}
/**
 * Names the author and the licence under pictures that have them, and says which pictures, films and
 * recordings were made by a program. One that stands outside of a frame is told of at the end of the text.
 */
export async function withCredits(html: string): Promise<string> {
  const FILE = /<(?:img|video|audio|source)\b[^>]*\ssrc="[^"]*\/uploads\/([\w./-]+)/g;
  const files = [...new Set([...html.matchAll(FILE)].map((match) => match[1]))].slice(0, 200);
  if (!files.length) return html;
  const known = new Map(
    (
      await all<Media>(`SELECT * FROM {media} WHERE (credit <> '' OR ai <> '') AND file IN (${files.map(() => '?').join(', ')})`, ...files)
    ).map((media) => [media.file, media]),
  );
  if (!known.size) return html;
  const told = new Set<string>();
  const made = html.replace(/<figure\b[^>]*>(?:(?!<\/?figure\b)[\s\S])*<\/figure>/g, (figure) => {
    const media = [...figure.matchAll(FILE)].map((match) => known.get(match[1])).find(Boolean);
    if (!media) return figure;
    told.add(media.file);
    return /<\/figcaption>/.test(figure)
      ? figure.replace('</figcaption>', ` ${creditLine(media)}</figcaption>`)
      : figure.replace('</figure>', `<figcaption>${creditLine(media)}</figcaption></figure>`);
  });
  const left = [...new Set([...known.values()].filter((media) => aiMark(media.ai) && !told.has(media.file)))];
  const notes = [...new Set(left.map((media) => aiNote(aiMark(media.ai)!, media.mime)))];
  return notes.length ? `${made}<p class="image-credit">${escapeHtml(t('W tej treści: {list}.', { list: notes.join(', ') }))}</p>` : made;
}
