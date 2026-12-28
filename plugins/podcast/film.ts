import { execFile } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { dataDir } from '@/core/db';
import { localFile } from '@/core/file-store';
import type { Media } from '@/core/media';
import { option } from '@/core/options';

/** Smaller copies of films and a picture of the first scene, made with FFmpeg when the server has it. */
export const HEIGHTS = [1080, 720, 480] as const;
const folder = (): string => {
  const place = dataDir('plugins', 'podcast', 'films');
  if (!existsSync(place)) mkdirSync(place, { recursive: true });
  return place;
};
const tool = (): string => String(option<Record<string, any>>('plugin_podcast', {}).ffmpeg || 'ffmpeg');
/** Arguments go to the program as a list, so a name of a file can never become a command. */
const work = (args: string[], minutes = 180): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(tool(), args, { timeout: minutes * 6e4, maxBuffer: 20 * 1048576, windowsHide: true }, (error, out, wrong) =>
      error ? reject(Object.assign(error, { said: String(wrong).slice(-2000) })) : resolve(`${out}${wrong}`),
    );
  });
let known: { tool: string; there: boolean; at: number } | undefined;
export async function hasTool(): Promise<boolean> {
  if (known?.tool !== tool() || known.at < Date.now() - 6e5)
    known = {
      tool: tool(),
      there: await work(['-version'], 1).then(
        (said) => said.includes('ffmpeg'),
        () => false,
      ),
      at: Date.now(),
    };
  return known.there;
}
export async function sizeOf(file: string): Promise<{ width: number; height: number; seconds: number } | null> {
  // With nothing to make the program stops with an error, after it has described the file.
  const said = await work(['-hide_banner', '-i', file], 2).catch((error) => String(error.said ?? ''));
  const size = /Video:.*?\s(\d{2,5})x(\d{2,5})[\s,]/.exec(said);
  const time = /Duration: (\d+):(\d\d):(\d\d)/.exec(said);
  // A film turned on its side by a phone says so apart from its size.
  const turned = /rotation of -?90|rotate\s*:\s*(90|270)/.test(said);
  return size
    ? {
        width: Number(size[turned ? 2 : 1]),
        height: Number(size[turned ? 1 : 2]),
        seconds: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0,
      }
    : null;
}
const nameOf = (media: number, kind: string): string => path.join(folder(), `${media}-${kind}`);
export const posterFile = (media: number): string | null => {
  const file = nameOf(media, 'poster.jpg');
  return existsSync(file) ? file : null;
};
export const copiesOf = (media: number): number[] => HEIGHTS.filter((height) => existsSync(nameOf(media, `${height}.mp4`)));
export const copyOf = (media: number, height: number): string | null => {
  const file = nameOf(media, `${height}.mp4`);
  return HEIGHTS.includes(height as 720) && existsSync(file) ? file : null;
};
export const dropCopies = (media: number): void => {
  for (const name of readdirSync(folder())) if (name.startsWith(`${media}-`)) rmSync(path.join(folder(), name), { force: true });
};
/** Makes what is missing, one copy at a time, so a break loses only the one being made. */
export async function makeCopies(media: Media, report: (done: number, total: number) => Promise<void>): Promise<number> {
  const source = await localFile(media);
  const size = await sizeOf(source);
  if (!size) throw new Error('Nie udało się odczytać tego filmu.');
  if (!posterFile(media.id)) {
    const draft = nameOf(media.id, 'poster.part.jpg');
    await work(
      [
        '-y',
        '-ss',
        String(Math.min(3, size.seconds / 4)),
        '-i',
        source,
        '-frames:v',
        '1',
        '-vf',
        'scale=min(1280\\,iw):-2',
        '-q:v',
        '4',
        draft,
      ],
      5,
    );
    if (existsSync(draft)) renameSync(draft, nameOf(media.id, 'poster.jpg'));
  }
  // The shorter side decides, so a film held upright gets the same quality as one held level.
  const side = Math.min(size.width, size.height);
  const wanted = HEIGHTS.filter(
    (height) => height < side || (height === Math.min(side, 1080) && statSync(source).size / Math.max(1, size.seconds) > 700_000),
  );
  let made = 0;
  for (const [index, height] of wanted.entries()) {
    if (!copyOf(media.id, height)) {
      const draft = nameOf(media.id, `${height}.part.mp4`);
      const scale = size.width >= size.height ? `scale=-2:${height}` : `scale=${height}:-2`;
      await work([
        '-y',
        '-i',
        source,
        '-vf',
        scale,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '24',
        '-maxrate',
        `${{ 1080: 5000, 720: 2800, 480: 1300 }[height]}k`,
        '-bufsize',
        `${{ 1080: 10000, 720: 5600, 480: 2600 }[height]}k`,
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-threads',
        '2',
        '-movflags',
        '+faststart',
        draft,
      ]);
      renameSync(draft, nameOf(media.id, `${height}.mp4`));
      made++;
    }
    await report(index + 1, wanted.length);
  }
  return made;
}
/** Gives a file whole or in the piece that was asked for, straight from the disk. */
export function sendFile(file: string, type: string, request: Request): Response {
  const size = statSync(file).size;
  const headers = new Headers({
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=604800',
    'X-Content-Type-Options': 'nosniff',
  });
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  let [start, end] = [0, size - 1];
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  headers.set('Content-Length', String(end - start + 1));
  return new Response(request.method === 'HEAD' ? null : (Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream), {
    status: headers.has('Content-Range') ? 206 : 200,
    headers,
  });
}
