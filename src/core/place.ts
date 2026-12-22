import { crc32 } from 'node:zlib';

/**
 * Takes the place where a picture was made out of its file. The values are overwritten where they
 * stand, so the picture itself, its colours and its rotation stay exactly as they were.
 */
export function withoutPlace(file: Buffer): Buffer {
  const next = Buffer.from(file);
  let changed = false;
  for (const start of headers(next)) changed = clearExif(next, start) || changed;
  changed = clearXmp(next) || changed;
  if (!changed) return file;
  if (next.subarray(1, 4).toString() === 'PNG') sumPng(next);
  return next;
}
/** Where the data of a camera begins: after its name in JPEG and AVIF, or in a chunk of WebP and PNG. */
function* headers(file: Buffer): Generator<number> {
  for (const [name, skip] of [['Exif\0\0', 6], ['EXIF', 8], ['eXIf', 4]] as const) for (let at = file.indexOf(name, 0, 'latin1'); at >= 0; at = file.indexOf(name, at + 4, 'latin1')) {
    const start = at + skip;
    const order = file.subarray(start, start + 2).toString('latin1');
    if (order === 'II' || order === 'MM') yield start;
  }
}
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const GPS = 0x8825;
function clearExif(file: Buffer, start: number): boolean {
  const little = file[start] === 0x49;
  const word = (at: number): number => (at + 2 <= file.length ? (little ? file.readUInt16LE(at) : file.readUInt16BE(at)) : 0);
  const long = (at: number): number => (at + 4 <= file.length ? (little ? file.readUInt32LE(at) : file.readUInt32BE(at)) : 0);
  if (word(start + 2) !== 42) return false;
  let changed = false;
  const first = start + long(start + 4);
  for (let index = 0; index < Math.min(word(first), 500); index++) {
    const entry = first + 2 + index * 12;
    if (word(entry) !== GPS) continue;
    const table = start + long(entry + 8);
    const items = Math.min(word(table), 100);
    if (table + 2 + items * 12 > file.length) continue;
    for (let item = 0; item < items; item++) {
      const at = table + 2 + item * 12;
      const size = (SIZES[word(at + 2)] ?? 0) * long(at + 4);
      const place = size > 4 ? start + long(at + 8) : at + 8;
      if (size > 0 && place + size <= file.length) file.fill(0, place, place + size);
    }
    // An empty table says that nothing is known about the place.
    file.fill(0, table + 2, table + 2 + items * 12);
    file.fill(0, table, table + 2);
    changed = true;
  }
  return changed;
}
function clearXmp(file: Buffer): boolean {
  let changed = false;
  for (let from = file.indexOf('<x:xmpmeta', 0, 'latin1'); from >= 0; from = file.indexOf('<x:xmpmeta', from + 10, 'latin1')) {
    const end = file.indexOf('</x:xmpmeta>', from, 'latin1');
    if (end < 0) break;
    const text = file.subarray(from, end).toString('latin1');
    const next = text.replace(/(exif:GPS\w+\s*=\s*)("[^"]*"|'[^']*')/g, (_, name: string, value: string) => name + value[0] + ' '.repeat(value.length - 2) + value[0])
      .replace(/(<exif:GPS(\w+)[^>]*>)([\s\S]*?)(<\/exif:GPS\2>)/g, (_, open: string, __, value: string, close: string) => open + ' '.repeat(value.length) + close);
    if (next !== text) { file.write(next, from, 'latin1'); changed = true; }
  }
  return changed;
}
/** A changed part of a PNG needs a new sum, or viewers call the file damaged. */
function sumPng(file: Buffer): void {
  for (let at = 8; at + 12 <= file.length;) {
    const size = file.readUInt32BE(at);
    if (at + 12 + size > file.length) return;
    if (['eXIf', 'iTXt'].includes(file.subarray(at + 4, at + 8).toString('latin1'))) file.writeUInt32BE(crc32(file.subarray(at + 4, at + 8 + size)), at + 8 + size);
    at += 12 + size;
  }
}
