import { crc32, inflateSync } from 'node:zlib';

/** A part of a file that describes the picture; the picture itself is never touched. */
interface Notes {
  kind: 'exif' | 'xmp';
  from: number;
  to: number;
}
/** Longer notes than this are not notes of a camera. */
const MOST = 4 * 1048576;

/**
 * Takes the place where a picture was made out of its file. The values are overwritten where they
 * stand, so the picture, its colours and its rotation stay exactly as they were. The format is read
 * from the file and not from its name.
 */
export function withoutPlace(file: Buffer): Buffer {
  if (file.subarray(0, 8).equals(PNG)) return clearPng(file);
  const notes =
    file[0] === 0xff && file[1] === 0xd8
      ? inJpeg(file)
      : tag(file, 0) === 'RIFF' && tag(file, 8) === 'WEBP'
        ? inWebp(file)
        : tag(file, 4) === 'ftyp'
          ? inAvif(file)
          : [];
  if (!notes.length) return file;
  const next = Buffer.from(file);
  return notes.map((part) => clear(next, part)).some(Boolean) ? next : file;
}
const tag = (file: Buffer, at: number): string => file.subarray(at, at + 4).toString('latin1');
const clear = (file: Buffer, { kind, from, to }: Notes): boolean =>
  to > file.length || to - from > MOST ? false : kind === 'exif' ? clearExif(file.subarray(from, to)) : clearXmp(file.subarray(from, to));

const EXIF = 'Exif\0\0';
function inJpeg(file: Buffer): Notes[] {
  const found: Notes[] = [];
  for (let at = 2; at + 4 <= file.length && file[at] === 0xff;) {
    const kind = file[at + 1];
    if (kind === 0xff) {
      at++;
      continue;
    }
    // The picture begins here, and nothing after this describes it.
    if (kind === 0xda || kind === 0xd9) break;
    const [from, to] = [at + 4, at + 2 + file.readUInt16BE(at + 2)];
    if (kind === 0xe1 && to <= file.length) {
      if (file.subarray(from, from + 6).toString('latin1') === EXIF) found.push({ kind: 'exif', from: from + 6, to });
      else if (file.subarray(from, from + 19).toString('latin1') === 'http://ns.adobe.com') found.push({ kind: 'xmp', from, to });
    }
    if (to <= at + 2) break;
    at = to;
  }
  return found;
}
function inWebp(file: Buffer): Notes[] {
  const found: Notes[] = [];
  for (let at = 12; at + 8 <= file.length;) {
    const [name, size] = [tag(file, at), file.readUInt32LE(at + 4)];
    const from = at + 8;
    if (name === 'EXIF')
      found.push({ kind: 'exif', from: from + (file.subarray(from, from + 6).toString('latin1') === EXIF ? 6 : 0), to: from + size });
    if (name === 'XMP ') found.push({ kind: 'xmp', from, to: from + size });
    at = from + size + (size % 2);
  }
  return found;
}
/** Boxes inside of a part of an AVIF file. */
function* boxes(file: Buffer, from: number, to: number): Generator<{ name: string; from: number; to: number }> {
  for (let at = from; at + 8 <= to;) {
    let [size, head] = [file.readUInt32BE(at), 8];
    if (size === 1 && at + 16 <= to) {
      size = Number(file.readBigUInt64BE(at + 8));
      head = 16;
    }
    if (size === 0) size = to - at;
    if (size < head || at + size > to) return;
    yield { name: tag(file, at + 4), from: at + head, to: at + size };
    at += size;
  }
}
/** Notes of AVIF are items: one table names them and another says where they lie. */
function inAvif(file: Buffer): Notes[] {
  const found: Notes[] = [];
  try {
    for (const meta of boxes(file, 0, file.length)) {
      if (meta.name !== 'meta') continue;
      const parts = [...boxes(file, meta.from + 4, meta.to)];
      const [names, places, inside] = ['iinf', 'iloc', 'idat'].map((name) => parts.find((part) => part.name === name));
      if (!names || !places) continue;
      const kinds = new Map<number, Notes['kind']>();
      for (const item of boxes(file, names.from + (file[names.from] === 0 ? 6 : 8), names.to)) {
        const version = file[item.from];
        if (item.name !== 'infe' || version < 2) continue;
        const wide = version === 2 ? 2 : 4;
        const type = tag(file, item.from + 4 + wide + 2);
        if (type === 'Exif' || type === 'mime') kinds.set(file.readUIntBE(item.from + 4, wide), type === 'Exif' ? 'exif' : 'xmp');
      }
      let at = places.from + 4;
      const version = file[places.from];
      const sizes = file.readUInt16BE(at);
      at += 2;
      const [offsetSize, lengthSize, baseSize, indexSize] = [12, 8, 4, 0].map((shift) => (sizes >> shift) & 15);
      const number = (size: number): number => {
        const value = size === 0 ? 0 : size === 8 ? Number(file.readBigUInt64BE(at)) : file.readUIntBE(at, size);
        at += size;
        return value;
      };
      for (let count = number(version < 2 ? 2 : 4); count > 0; count--) {
        const id = number(version < 2 ? 2 : 4);
        const method = version > 0 ? number(2) & 15 : 0;
        at += 2;
        const base = number(baseSize);
        const extents = number(2);
        for (let extent = 0; extent < extents; extent++) {
          if (version > 0) number(indexSize);
          const from = base + number(offsetSize) + (method === 1 ? (inside?.from ?? NaN) : 0);
          const to = from + number(lengthSize);
          const kind = kinds.get(id);
          if (!kind || method > 1 || !(to <= file.length)) continue;
          // Four bytes in front say how far the data of the camera begins.
          found.push({ kind, from: kind === 'exif' ? from + 4 + file.readUInt32BE(from) : from, to });
        }
      }
    }
  } catch {
    /* a table that leads out of the file; what was found before still counts */
  }
  return found;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Every part of a PNG has a sum of its own. Packed notes with a place in them leave as a whole. */
function clearPng(file: Buffer): Buffer {
  const parts: Buffer[] = [file.subarray(0, 8)];
  let changed = false;
  let at = 8;
  for (; at + 12 <= file.length;) {
    const end = at + 12 + file.readUInt32BE(at);
    if (end > file.length) break;
    const name = tag(file, at + 4);
    const data = file.subarray(at + 8, end - 4);
    at = end;
    if (['eXIf', 'iTXt', 'tEXt', 'zTXt'].includes(name) && data.length <= MOST) {
      const title = data.subarray(0, Math.max(0, data.indexOf(0))).toString('latin1');
      const packed =
        name === 'zTXt'
          ? title.length + 2
          : name === 'iTXt' && data[title.length + 1] === 1
            ? data.indexOf(0, data.indexOf(0, title.length + 3) + 1) + 1
            : 0;
      const camera = /^(XML:com\.adobe\.xmp|Raw profile type )/i.test(title);
      if (camera && (packed || title !== 'XML:com.adobe.xmp')) {
        // Other programs keep whole notes of a camera here as packed or written out bytes.
        if (hasPlace(packed ? data.subarray(packed) : data.subarray(title.length + 1), !!packed)) {
          changed = true;
          continue;
        }
      } else if (name === 'eXIf' || camera) {
        const next = Buffer.from(data);
        if (name === 'eXIf' ? clearExif(next) : clearXmp(next)) {
          const head = Buffer.alloc(8);
          head.writeUInt32BE(next.length);
          head.write(name, 4, 'latin1');
          const sum = Buffer.alloc(4);
          sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), next])));
          parts.push(head, next, sum);
          changed = true;
          continue;
        }
      }
    }
    parts.push(file.subarray(end - 12 - data.length, end));
  }
  parts.push(file.subarray(at));
  return changed ? Buffer.concat(parts) : file;
}
function hasPlace(data: Buffer, packed: boolean): boolean {
  let text: Buffer;
  // What cannot be read cannot be trusted either.
  try {
    text = packed ? inflateSync(data, { maxOutputLength: MOST }) : data;
  } catch {
    return true;
  }
  if (text.includes('GPS', 0, 'latin1')) return true;
  const written = /^\s*\w+\s+\d+\s+([\da-fA-F\s]+)$/.exec(text.toString('latin1'))?.[1];
  if (!written) return false;
  const raw = Buffer.from(written.replace(/\s+/g, ''), 'hex');
  const start = raw.subarray(0, 6).toString('latin1') === EXIF ? 6 : 0;
  return raw.includes('GPS', 0, 'latin1') || clearExif(raw.subarray(start));
}

const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const GPS = 0x8825;
/** Clears the table of the place and the line that leads to it. Every step stays inside of the notes. */
function clearExif(data: Buffer): boolean {
  const order = data.subarray(0, 2).toString('latin1');
  if (order !== 'II' && order !== 'MM') return false;
  const word = (at: number): number => (at + 2 <= data.length ? (order === 'II' ? data.readUInt16LE(at) : data.readUInt16BE(at)) : 0);
  const long = (at: number): number => (at + 4 <= data.length ? (order === 'II' ? data.readUInt32LE(at) : data.readUInt32BE(at)) : 0);
  const first = long(4);
  if (word(2) !== 42 || first < 8) return false;
  const count = word(first);
  const end = first + 2 + count * 12;
  if (count > 1000 || end > data.length) return false;
  for (let index = 0; index < count; index++) {
    const entry = first + 2 + index * 12;
    if (word(entry) !== GPS) continue;
    const table = long(entry + 8);
    const items = word(table);
    if (table >= 8 && items <= 100 && table + 2 + items * 12 <= data.length) {
      for (let item = 0; item < items; item++) {
        const at = table + 2 + item * 12;
        const size = (SIZES[word(at + 2)] ?? 0) * long(at + 4);
        const place = size > 4 ? long(at + 8) : at + 8;
        if (size > 4 && place >= 8 && place + size <= data.length) data.fill(0, place, place + size);
      }
      data.fill(0, table, table + 2 + items * 12);
    }
    // The lines below move up, together with the address of the next table behind them.
    const tail = Math.min(end + 4, data.length);
    data.copyWithin(entry, entry + 12, tail);
    data.fill(0, tail - 12, tail);
    if (order === 'II') data.writeUInt16LE(count - 1, first);
    else data.writeUInt16BE(count - 1, first);
    return true;
  }
  return false;
}
/** Names of the place begin with GPS, whatever prefix a program gave to their dictionary. */
function clearXmp(data: Buffer): boolean {
  let text = data.toString('latin1');
  const before = text;
  text = text.replace(
    /((?:[\w.-]{1,40}:)?GPS\w{1,40}\s{0,20}=\s{0,20})("[^"<]*"|'[^'<]*')/g,
    (_, name: string, value: string) => name + value[0] + ' '.repeat(value.length - 2) + value[0],
  );
  const parts: string[] = [];
  let at = 0;
  for (const match of text.matchAll(/<((?:[\w.-]{1,40}:)?GPS\w{1,40})(?:\s[^<>]{0,2000})?>/g)) {
    if (match.index < at) continue;
    const from = match.index + match[0].length;
    const end = match[0].endsWith('/>') ? from : text.indexOf(`</${match[1]}`, from);
    // Notes cut in the middle: everything up to the end may be the place.
    const to = end < 0 ? text.length : end;
    parts.push(text.slice(at, from), ' '.repeat(to - from));
    at = to;
  }
  text = parts.join('') + text.slice(at);
  if (text === before) return false;
  data.write(text, 'latin1');
  return true;
}
