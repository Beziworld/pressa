/** Reads what a feed has to say about a recording: how long it plays. The file itself is never decoded. */
const BITRATES: Record<string, number[]> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
export interface Frame {
  size: number;
  seconds: number;
  rate: number;
  version: number;
  mono: boolean;
}
/** One frame of an MP3 at a place in the file, or null when no frame begins there. */
export function frameAt(data: Buffer, at: number): Frame | null {
  if (at + 4 > data.length || data[at] !== 0xff || (data[at + 1] & 0xe0) !== 0xe0) return null;
  const [version, layer] = [(data[at + 1] >> 3) & 3, 4 - ((data[at + 1] >> 1) & 3)];
  const rate = RATES[version]?.[(data[at + 2] >> 2) & 3];
  const bitrate = BITRATES[`${version === 3 ? 1 : 2}-${layer}`]?.[data[at + 2] >> 4];
  if (version === 1 || layer === 4 || !rate || !bitrate) return null;
  const padding = (data[at + 2] >> 1) & 1;
  const samples = layer === 1 ? 384 : layer === 2 || version === 3 ? 1152 : 576;
  const size =
    layer === 1 ? (Math.floor((12_000 * bitrate) / rate) + padding) * 4 : Math.floor(((samples / 8) * bitrate * 1000) / rate) + padding;
  return { size, seconds: samples / rate, rate, version, mono: data[at + 3] >> 6 === 3 };
}
/** Where sound begins, after a tag with a title and a cover. */
const startOf = (data: Buffer): number =>
  data.subarray(0, 3).toString('latin1') === 'ID3' && data.length > 10
    ? 10 + ((data[6] & 127) << 21) + ((data[7] & 127) << 14) + ((data[8] & 127) << 7) + (data[9] & 127) + (data[5] & 16 ? 10 : 0)
    : 0;
/** Every frame in order. Rubbish between frames is stepped over. */
export function* frames(data: Buffer): Generator<Frame & { at: number }> {
  let at = startOf(data);
  while (at < data.length - 4) {
    const frame = frameAt(data, at);
    // Two frames in a row are a frame; one alone may be a piece of a picture.
    if (frame && (at + frame.size >= data.length - 4 || frameAt(data, at + frame.size))) {
      yield { ...frame, at };
      at += frame.size;
    } else at++;
  }
}
function mp3Seconds(data: Buffer): number {
  const start = startOf(data);
  let at = start;
  while (at < Math.min(data.length - 4, start + 65_536) && !(frameAt(data, at) && frameAt(data, at + frameAt(data, at)!.size))) at++;
  const first = frameAt(data, at);
  if (!first) return 0;
  // Files of changing quality say in the first frame how many of them there are.
  const xing = at + 4 + (first.version === 3 ? (first.mono ? 17 : 32) : first.mono ? 9 : 17);
  const mark = data.subarray(xing, xing + 4).toString('latin1');
  if ((mark === 'Xing' || mark === 'Info') && data[xing + 7] & 1) return data.readUInt32BE(xing + 8) * first.seconds;
  let total = 0;
  for (const frame of frames(data)) total += frame.seconds;
  return total;
}
function mp4Seconds(data: Buffer, from = 0, to = data.length): number {
  for (let at = from; at + 8 <= to;) {
    let size = data.readUInt32BE(at);
    const name = data.subarray(at + 4, at + 8).toString('latin1');
    let head = 8;
    if (size === 1 && at + 16 <= to) {
      size = Number(data.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) size = to - at;
    if (size < head) return 0;
    if (name === 'moov') return mp4Seconds(data, at + head, Math.min(to, at + size));
    if (name === 'mvhd') {
      const long = data[at + head] === 1;
      const base = at + head + (long ? 20 : 12);
      return (long ? Number(data.readBigUInt64BE(base + 4)) : data.readUInt32BE(base + 4)) / (data.readUInt32BE(base) || 1);
    }
    at += size;
  }
  return 0;
}
const wavSeconds = (data: Buffer): number => {
  if (data.subarray(0, 4).toString('latin1') !== 'RIFF' || data.length < 44) return 0;
  const rate = data.readUInt32LE(28);
  for (let at = 12; at + 8 <= data.length;) {
    const size = data.readUInt32LE(at + 4);
    if (data.subarray(at, at + 4).toString('latin1') === 'data') return rate ? Math.min(size, data.length - at - 8) / rate : 0;
    at += 8 + size + (size % 2);
  }
  return 0;
};
/** Length in whole seconds; zero when the file is of another kind or damaged. */
export function secondsOf(data: Buffer): number {
  try {
    return Math.round(
      data.subarray(4, 8).toString('latin1') === 'ftyp'
        ? mp4Seconds(data)
        : data.subarray(0, 4).toString('latin1') === 'RIFF'
          ? wavSeconds(data)
          : mp3Seconds(data),
    );
  } catch {
    return 0;
  }
}
/** Cuts an MP3 between frames into parts no larger than the limit, so that each of them plays by itself. */
export function cut(data: Buffer, limit: number): { from: number; bytes: Buffer }[] {
  const parts: { from: number; bytes: Buffer }[] = [];
  let [begin, at, clock, since] = [-1, 0, 0, 0];
  for (const frame of frames(data)) {
    if (begin < 0) begin = frame.at;
    if (frame.at + frame.size - begin > limit) {
      parts.push({ from: since, bytes: data.subarray(begin, at) });
      begin = frame.at;
      since = clock;
    }
    at = frame.at + frame.size;
    clock += frame.seconds;
  }
  if (begin >= 0 && at > begin) parts.push({ from: since, bytes: data.subarray(begin, at) });
  return parts;
}

export interface Cue {
  from: number;
  to: number;
  text: string;
}
const stamp = (seconds: number): string => {
  const all = Math.max(0, seconds);
  return `${String(Math.floor(all / 3600)).padStart(2, '0')}:${String(Math.floor((all % 3600) / 60)).padStart(2, '0')}:${(all % 60).toFixed(3).padStart(6, '0')}`;
};
export const toVtt = (cues: Cue[]): string =>
  `WEBVTT\n\n${cues.map((cue) => `${stamp(cue.from)} --> ${stamp(cue.to)}\n${cue.text.replace(/-->/g, '→').trim()}\n`).join('\n')}`;
const time = (text: string): number =>
  text
    .replace(',', '.')
    .split(':')
    .reduce((sum, part) => sum * 60 + Number(part), 0);
/** Reads WebVTT and SRT. A plain text gives nothing, because nobody knows when it is said. */
export const readCues = (source: string): Cue[] =>
  source
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .flatMap((block): Cue[] => {
      const lines = block.split('\n');
      const at = lines.findIndex((line) => line.includes('-->'));
      const found = at < 0 ? null : /^((?:\d+:)?\d\d:\d\d[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d\d:\d\d[.,]\d{1,3})/.exec(lines[at].trim());
      const text = lines
        .slice(at + 1)
        .join('\n')
        .replace(/<[^>]+>/g, '')
        .trim();
      return found && text ? [{ from: time(found[1]), to: time(found[2]), text }] : [];
    });
export const clock = (seconds: number): string => {
  const [hours, minutes, rest] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), Math.floor(seconds % 60)];
  return `${hours ? `${hours}:` : ''}${String(minutes).padStart(hours ? 2 : 1, '0')}:${String(rest).padStart(2, '0')}`;
};
/** Seconds of a time written by hand, such as `12:30` or `1:02:03`. */
export const secondsFrom = (text: unknown): number | null =>
  /^\d{1,3}(:[0-5]?\d){0,2}$/.test(String(text ?? '').trim())
    ? String(text)
        .trim()
        .split(':')
        .reduce((sum, part) => sum * 60 + Number(part), 0)
    : null;
