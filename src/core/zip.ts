import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/** Reading and writing of small zip archives, which is what documents of office programs are. */
const FILES = 5000;
const WHOLE = 400 * 1048576;
export function readZip(archive: Buffer): Map<string, () => Buffer> {
  const broken = (): Error => new Error('Plik jest uszkodzony albo ma inny format.');
  let end = -1;
  for (let at = archive.length - 22; at >= Math.max(0, archive.length - 66_000); at--)
    if (archive.readUInt32LE(at) === 0x06054b50) {
      end = at;
      break;
    }
  if (end < 0) throw broken();
  const files = new Map<string, () => Buffer>();
  let at = archive.readUInt32LE(end + 16);
  const count = Math.min(archive.readUInt16LE(end + 10), FILES);
  let given = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > archive.length || archive.readUInt32LE(at) !== 0x02014b50) throw broken();
    const [method, packed, size, length, extra, comment, start] = [
      archive.readUInt16LE(at + 10),
      archive.readUInt32LE(at + 20),
      archive.readUInt32LE(at + 24),
      archive.readUInt16LE(at + 28),
      archive.readUInt16LE(at + 30),
      archive.readUInt16LE(at + 32),
      archive.readUInt32LE(at + 42),
    ];
    const name = archive.toString('utf8', at + 46, at + 46 + length).replaceAll('\\', '/');
    at += 46 + length + extra + comment;
    files.set(name, () => {
      if (start + 30 > archive.length || archive.readUInt32LE(start) !== 0x04034b50) throw broken();
      const from = start + 30 + archive.readUInt16LE(start + 26) + archive.readUInt16LE(start + 28);
      const bytes = archive.subarray(from, from + packed);
      // The declared size is only a promise, so the unpacking itself has a limit as well.
      given += size;
      if (given > WHOLE) throw new Error('Po rozpakowaniu plik jest za duży.');
      if (method === 0) return Buffer.from(bytes);
      if (method !== 8) throw broken();
      try {
        return inflateRawSync(bytes, { maxOutputLength: Math.min(WHOLE, size + 1024) });
      } catch {
        throw broken();
      }
    });
  }
  return files;
}
export function makeZip(files: [name: string, content: Buffer | string][]): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const bytes = Buffer.from(content);
    const packed = deflateRawSync(bytes);
    const title = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc32(bytes), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(bytes.length, 22);
    head.writeUInt16LE(title.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(0x21, 14);
    entry.writeUInt32LE(crc32(bytes), 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(bytes.length, 24);
    entry.writeUInt16LE(title.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(head, title, packed);
    list.push(entry, title);
    offset += head.length + title.length + packed.length;
  }
  const index = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, index, end]);
}
