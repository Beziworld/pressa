import { createReadStream } from 'node:fs';
import { crc32 } from 'node:zlib';

/** Packs files into a zip while it is being sent, so a gallery of any size needs little memory. Photographs are packed already, so they go as they are. */
export async function* zipOf(files: { name: string; path: string }[]): AsyncGenerator<Buffer> {
  const list: Buffer[] = [];
  let offset = 0;
  const used = new Set<string>();
  for (const { name, path } of files) {
    let own = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
    for (let turn = 2; used.has(own.toLowerCase()); turn++) own = name.replace(/(\.\w+)?$/, (ending) => `-${turn}${ending}`);
    used.add(own.toLowerCase());
    const title = Buffer.from(own);
    const head = Buffer.alloc(30);
    // The sum and the size follow the file, because they are known only after it has been read.
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0808, 6);
    head.writeUInt16LE(0x21, 12);
    head.writeUInt16LE(title.length, 26);
    yield head;
    yield title;
    let [sum, size] = [0, 0];
    for await (const part of createReadStream(path) as AsyncIterable<Buffer>) {
      sum = crc32(part, sum);
      size += part.length;
      yield part;
    }
    const tail = Buffer.alloc(16);
    tail.writeUInt32LE(0x08074b50, 0);
    tail.writeUInt32LE(sum, 4);
    tail.writeUInt32LE(size, 8);
    tail.writeUInt32LE(size, 12);
    yield tail;
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0808, 8);
    entry.writeUInt16LE(0x21, 14);
    entry.writeUInt32LE(sum, 16);
    entry.writeUInt32LE(size, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(title.length, 28);
    entry.writeUInt32LE(offset, 42);
    list.push(entry, title);
    offset += 30 + title.length + size + 16;
    if (offset > 0xf0000000) throw new Error('Za dużo plików na jedno archiwum.');
  }
  const index = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  yield index;
  yield end;
}
