import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { all, count, dataDir, get, insert, now, run, update } from './db.ts';
import { applyFilters, doAction } from './hooks.ts';
import { t } from './i18n.ts';
import { dropStored, localFile } from './file-store.ts';
import { checkContent, cleanSvg, scanFile } from './file-check.ts';
import { withoutPlace } from './place.ts';
import { sign, signedEquals } from './render.ts';
import { option, setOption } from './options.ts';
import { escapeHtml, slugify } from './util.ts';

// Cached handles would keep replaced files open.
sharp.cache({ files: 0 });

export interface Media { id: number; file: string; name: string; mime: string; bytes: number; width: number | null; height: number | null; alt: string; title: string; caption: string; source_url: string | null; user_id: number | null; folder_id: number | null; trashed_at: string | null; created_at: string; uuid: string; focus_x: number | null; focus_y: number | null; credit: string | null; license: string | null; access: string | null; stored_at: string | null }

/** Formats a browser does not execute. A drawing in SVG is stripped of scripts before it is stored; HTML is left out. */
export const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml',
  pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav', zip: 'application/zip', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', csv: 'text/csv', txt: 'text/plain',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const RESIZABLE = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];

export const findMedia = async (id: number | null | undefined): Promise<Media | undefined> => (id ? get<Media>('SELECT * FROM {media} WHERE id = ?', id) : undefined);
/** `folder` null means files outside of folders; without it the whole library is searched. */
export interface MediaQuery { search?: string; kind?: string; folder?: number | null; trashed?: boolean; page?: number; perPage?: number }
export async function listMedia({ search = '', kind = '', folder, trashed = false, page = 1, perPage = 40 }: MediaQuery = {}): Promise<{ items: Media[]; pages: number; total: number }> {
  const like = `%${search}%`;
  const params: (string | number)[] = [like, like, `${kind}%`];
  const where = `(name LIKE ? OR title LIKE ?) AND mime LIKE ? AND trashed_at IS ${trashed ? 'NOT ' : ''}NULL${folder === undefined ? '' : ' AND COALESCE(folder_id, 0) = ?'}`;
  if (folder !== undefined) params.push(folder ?? 0);
  const total = await count(`SELECT COUNT(*) FROM {media} WHERE ${where}`, ...params);
  return { items: await all<Media>(`SELECT * FROM {media} WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, perPage, (page - 1) * perPage), pages: Math.ceil(total / perPage), total };
}

/** Size of an image as people see it, with the rotation from its notes applied. */
async function sizeOf(bytes: Buffer): Promise<{ width: number; height: number }> {
  const info = await sharp(bytes).metadata().catch(() => null);
  if (!info?.width) throw new Error('To nie jest poprawny obraz.');
  return (info.orientation ?? 1) >= 5 ? { width: info.height!, height: info.width } : { width: info.width, height: info.height! };
}
const cleaned = (bytes: Buffer, mime: string): Buffer => (mime === 'image/svg+xml' ? cleanSvg(bytes) : mime.startsWith('image/') && option('strip_place') ? withoutPlace(bytes) : bytes);
const digest = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
/** The same file, when the library already has it. */
export async function findTwin(name: string, content: Buffer): Promise<Media | undefined> {
  const mime = MIME[path.extname(name).slice(1).toLowerCase()];
  if (!mime) return undefined;
  let bytes: Buffer;
  // A file nobody can read has no twin; the reason is told when it is stored.
  try { bytes = cleaned(content, mime); } catch { return undefined; }
  const mark = digest(bytes);
  for (const media of await all<Media>('SELECT * FROM {media} WHERE bytes = ? AND mime = ? AND trashed_at IS NULL ORDER BY id', bytes.length, mime)) {
    const data = await localFile(media).then((file) => readFile(file)).catch(() => null);
    if (data && digest(data) === mark) return media;
  }
  return undefined;
}
const dropRenditions = (id: number): void => { for (const name of readdirSync(dataDir('cache'))) if (name.startsWith(`${id}-`)) rmSync(path.join(dataDir('cache'), name), { force: true }); };

const REPLACED = 'media_replaced';
/** Files whose content has changed under the same address, with the moment of the change. */
const replaced = (): Record<string, string> => option(REPLACED, {});
/**
 * Browsers keep files for a year, so a replaced file gets a number in the address on the way to a
 * visitor. Texts in the database keep the plain address.
 */
export function freshAddresses(html: string): string {
  const files = replaced();
  if (!html.includes('/uploads/') || !Object.keys(files).length) return html;
  return html.replace(/\/uploads\/([\w./-]+)(\?size=\w+)?/g, (whole, file: string, size?: string) => (Object.hasOwn(files, file) ? `${whole}${size ? '&amp;' : '?'}v=${files[file]}` : whole));
}
/** Puts a new file in the place of an old one, under the same address. An image in another format is converted. */
export async function replaceFile(media: Media, original: string, content: Buffer): Promise<Media> {
  const { name, bytes: given } = await applyFilters('upload', { name: original, bytes: content });
  const mime = MIME[path.extname(name).slice(1).toLowerCase()];
  if (given.length > option('upload_max_mb') * 1024 * 1024) throw new Error(t('Plik przekracza {value} MB.', { value: option('upload_max_mb') }));
  let bytes = given;
  if (mime !== media.mime) {
    if (!mime || !RESIZABLE.includes(mime) || !RESIZABLE.includes(media.mime)) throw new Error(t('Wybierz plik tego samego typu: {value}.', { value: path.extname(media.file).slice(1) }));
    await sizeOf(given);
    bytes = await sharp(given).rotate().toFormat(media.mime.slice(6) as 'jpeg' | 'png' | 'webp' | 'avif', media.mime === 'image/png' ? {} : { quality: 88 }).toBuffer();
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
  await update('media', media.id, { bytes: bytes.length, ...size, stored_at: null });
  await setOption(REPLACED, { ...replaced(), [media.file]: Date.now().toString(36) });
  const next = (await findMedia(media.id))!;
  await doAction('media.replaced', next);
  return next;
}

export async function storeFile(original: string, content: Buffer, userId: number | null, extra: { alt?: string; title?: string; caption?: string; source_url?: string; folder_id?: number | null } = {}): Promise<Media> {
  const { name, bytes: given } = await applyFilters('upload', { name: original, bytes: content });
  const extension = path.extname(name).slice(1).toLowerCase();
  const mime = MIME[extension];
  if (!mime) throw new Error(t('Pliki .{value} są niedozwolone.', { value: extension || '?' }));
  if (given.length > option('upload_max_mb') * 1024 * 1024) throw new Error(t('Plik przekracza {value} MB.', { value: option('upload_max_mb') }));
  checkContent(given, mime);
  await scanFile(given);
  const bytes = cleaned(given, mime);
  const { width, height } = mime.startsWith('image/') ? await sizeOf(bytes) : { width: null, height: null };
  const folder = now().slice(0, 7).replace('-', '/');
  const title = path.basename(name, path.extname(name)).slice(0, 200);
  const file = `${folder}/${slugify(title).slice(0, 80) || 'plik'}-${randomBytes(3).toString('hex')}.${extension}`;
  await writeFile(path.join(dataDir('uploads', folder), path.basename(file)), bytes);
  const id = await insert('media', { file, name: name.slice(0, 300), mime, bytes: bytes.length, width, height, alt: extra.alt ?? '', title: extra.title || title, caption: extra.caption ?? '', source_url: extra.source_url ?? null, folder_id: extra.folder_id ?? null, user_id: userId, created_at: now() });
  const media = (await findMedia(id))!;
  await doAction('media.added', media);
  return media;
}
export const updateMedia = (id: number, data: Pick<Media, 'alt' | 'title' | 'caption'> & Partial<Pick<Media, 'focus_x' | 'focus_y' | 'credit' | 'license' | 'access' | 'source_url'>>): Promise<void> => update('media', id, data);
/** The file stays on the disk and in the content until the trash is emptied. */
export const trashMedia = (id: number): Promise<void> => update('media', id, { trashed_at: now() });
export const restoreMedia = (id: number): Promise<void> => update('media', id, { trashed_at: null });
/** With `trashedBefore` the file goes only if it is still in the trash since then. */
export async function deleteMedia(id: number, trashedBefore?: string): Promise<boolean> {
  const media = await findMedia(id);
  if (!media) return false;
  const { changes } = await (trashedBefore ? run('DELETE FROM {media} WHERE id = ? AND trashed_at <= ?', id, trashedBefore) : run('DELETE FROM {media} WHERE id = ?', id));
  if (!changes) return false;
  await run('UPDATE {posts} SET featured_id = NULL WHERE featured_id = ?', id);
  rmSync(path.join(dataDir('uploads'), media.file), { force: true });
  dropRenditions(id);
  await dropStored(media);
  if (Object.hasOwn(replaced(), media.file)) { const { [media.file]: _, ...rest } = replaced(); await setOption(REPLACED, rest); }
  await doAction('media.deleted', media);
  return true;
}

export const mediaUrl = (media: Media | null | undefined, size?: string): string => {
  if (!media) return '';
  const width = size ? option('image_sizes')[size] : undefined;
  return `/uploads/${media.file}${width && RESIZABLE.includes(media.mime) && (media.width ?? 0) > width ? `?size=${size}` : ''}`;
};
/** WebP rendition in one of the configured sizes, created on the first request. */
export async function rendition(media: Media, size: string): Promise<string | null> {
  const width = option('image_sizes')[size];
  if (!width || !RESIZABLE.includes(media.mime)) return null;
  const target = path.join(dataDir('cache'), `${media.id}-${width}.webp`);
  if (!existsSync(target)) {
    const draft = `${target}.${randomBytes(4).toString('hex')}`;
    await sharp(await localFile(media)).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 82 }).toFile(draft);
    await rename(draft, target);
  }
  return target;
}
export interface ImageOptions { size?: string; sizes?: string; className?: string; eager?: boolean; alt?: string }
export async function imageTag(id: number | null | undefined, { size = 'large', sizes = '100vw', className = '', eager = false, alt }: ImageOptions = {}): Promise<string> {
  const media = await findMedia(id);
  if (!media?.mime.startsWith('image/')) return '';
  const candidates = RESIZABLE.includes(media.mime) ? Object.entries(option('image_sizes')).filter(([, width]) => width < (media.width ?? 0)).map(([name, width]) => `${mediaUrl(media, name)} ${width}w`) : [];
  const srcset = candidates.length ? ` srcset="${escapeHtml([...candidates, `${mediaUrl(media)} ${media.width}w`].join(', '))}" sizes="${escapeHtml(sizes)}"` : '';
  return `<img src="${escapeHtml(mediaUrl(media, size))}"${srcset} alt="${escapeHtml(alt ?? media.alt)}" width="${media.width}" height="${media.height}"${className ? ` class="${escapeHtml(className)}"` : ''}${media.focus_x === null || media.focus_y === null || media.focus_x === undefined ? '' : ` style="object-position:${media.focus_x}% ${media.focus_y}%"`} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
}

/** A part of a picture, given in percent of its sides, as a new file or in the place of the old one. */
export async function cropImage(media: Media, area: { left: number; top: number; width: number; height: number }, userId: number | null, fresh: boolean): Promise<Media> {
  if (!RESIZABLE.includes(media.mime) || !media.width || !media.height) throw new Error('Tego pliku nie da się przyciąć.');
  const [left, top] = [Math.round((area.left / 100) * media.width), Math.round((area.top / 100) * media.height)];
  const [width, height] = [Math.min(media.width - left, Math.round((area.width / 100) * media.width)), Math.min(media.height - top, Math.round((area.height / 100) * media.height))];
  if (![left, top, width, height].every(Number.isFinite) || left < 0 || top < 0 || width < 10 || height < 10) throw new Error('Zaznacz większy fragment obrazu.');
  const turned = await sharp(await localFile(media)).rotate().toBuffer();
  const bytes = await sharp(turned).extract({ left, top, width, height }).toFormat(media.mime.slice(6) as 'jpeg' | 'png' | 'webp' | 'avif', media.mime === 'image/png' ? {} : { quality: 90 }).toBuffer();
  if (!fresh) { await update('media', media.id, { focus_x: null, focus_y: null }); return replaceFile(media, media.file, bytes); }
  const made = await storeFile(media.name, bytes, userId, { alt: media.alt, title: media.title, caption: media.caption, source_url: media.source_url ?? undefined, folder_id: media.folder_id });
  await update('media', made.id, { credit: media.credit, license: media.license, access: media.access });
  return (await findMedia(made.id))!;
}

export type FileAccess = '' | 'members' | 'link';
const linkMark = (media: Media, until: number): string => sign(`file:${media.id}:${media.file}:${until}`);
/** Address that opens a protected file until the given moment. */
export const timedUrl = (media: Media, until: Date): string => `${mediaUrl(media)}?until=${until.getTime()}&key=${linkMark(media, until.getTime())}`;
export function mayOpen(media: Media, signedIn: boolean, params: URLSearchParams): boolean {
  if (!media.access) return true;
  if (media.access === 'members' && signedIn) return true;
  const until = Number(params.get('until'));
  return until > Date.now() && signedEquals(`file:${media.id}:${media.file}:${until}`, params.get('key') ?? '');
}

/** Names the author and the licence under pictures that have them. */
export async function withCredits(html: string): Promise<string> {
  const files = [...new Set([...html.matchAll(/<img\b[^>]*\ssrc="[^"]*\/uploads\/([\w./-]+)/g)].map((match) => match[1]))].slice(0, 200);
  if (!files.length) return html;
  const known = new Map((await all<Media>(`SELECT * FROM {media} WHERE credit != '' AND file IN (${files.map(() => '?').join(', ')})`, ...files)).map((media) => [media.file, media]));
  if (!known.size) return html;
  const line = (media: Media): string => {
    const words = escapeHtml([media.credit, media.license].filter(Boolean).join(', '));
    return `<small class="image-credit">${escapeHtml(t('Fot.'))} ${/^https?:\/\//.test(media.source_url ?? '') ? `<a href="${escapeHtml(media.source_url!)}" rel="noopener nofollow">${words}</a>` : words}</small>`;
  };
  return html.replace(/<figure\b[^>]*>(?:(?!<\/?figure\b)[\s\S])*<\/figure>/g, (figure) => {
    const media = known.get(/<img\b[^>]*\ssrc="[^"]*\/uploads\/([\w./-]+)/.exec(figure)?.[1] ?? '');
    if (!media) return figure;
    return /<\/figcaption>/.test(figure) ? figure.replace('</figcaption>', ` ${line(media)}</figcaption>`) : figure.replace('</figure>', `<figcaption>${line(media)}</figcaption></figure>`);
  });
}
