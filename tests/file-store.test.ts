import { existsSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { get, run } from '../src/core/db.ts';
import { awayFiles, freeFiles, localFile, returnFiles, sendFiles, tryStore, uploadPath } from '../src/core/file-store.ts';
import { deleteMedia, findMedia, replaceFile, storeFile, type Media } from '../src/core/media.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { freshSite } from './setup.ts';

/** A storage in memory that knows as much of the protocol as the site uses. */
const files = new Map<string, Buffer>();
let reads = 0;
let server: Server;
beforeAll(async () => {
  server = createServer(async (request: IncomingMessage, response) => {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    const url = new URL(request.url!, 'http://x');
    const name = decodeURIComponent(url.pathname.replace(/^\/box\/?/, ''));
    if (!name) {
      response.end(
        `<ListBucketResult><IsTruncated>false</IsTruncated>${[...files].map(([key, data]) => `<Contents><Key>${key}</Key><Size>${data.length}</Size><LastModified>2026-01-01T00:00:00Z</LastModified></Contents>`).join('')}</ListBucketResult>`,
      );
      return;
    }
    if (request.method === 'PUT') {
      files.set(name, Buffer.concat(parts));
      response.end();
      return;
    }
    if (request.method === 'DELETE') {
      files.delete(name);
      response.writeHead(204).end();
      return;
    }
    const file = files.get(name);
    if (!file) {
      response.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
      return;
    }
    if (request.method === 'GET') reads++;
    response.writeHead(200, { 'content-length': file.length }).end(request.method === 'HEAD' ? undefined : file);
  });
  await new Promise<void>((ready) => {
    server.listen(0, '127.0.0.1', ready);
  });
});
afterAll(() => void server.close());
beforeEach(async () => {
  await freshSite();
  files.clear();
  reads = 0;
  const values = {
    media_store: 's3',
    store_endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    store_region: 'auto',
    store_bucket: 'box',
    store_key: 'key',
    store_secret: encrypt('secret'),
    store_folder: 'site-a',
    store_free: 7,
  };
  for (const [name, value] of Object.entries(values)) await setOption(name, value);
});
const again = async (media: Media): Promise<Media> => (await findMedia(media.id))!;
const old = (media: Media): void => utimesSync(uploadPath(media.file), new Date('2026-01-01'), new Date('2026-01-01'));

it('sends a file, frees the server of it and brings it back when it is asked for', async () => {
  await tryStore();
  expect(files.size).toBe(0);
  reads = 0;
  const media = await storeFile('note.txt', Buffer.from('hello'), null);
  expect(await sendFiles()).toBe(0);
  expect(files.get(`site-a/${media.file}`)?.toString()).toBe('hello');
  expect(await freeFiles()).toBe(0);
  old(media);
  expect(await freeFiles()).toBe(1);
  expect(existsSync(uploadPath(media.file))).toBe(false);
  expect(await awayFiles()).toBe(1);
  const stored = await again(media);
  const places = await Promise.all([localFile(stored), localFile(stored), localFile(stored)]);
  expect(readFileSync(places[0], 'utf8')).toBe('hello');
  expect(reads).toBe(1);
});
it('never removes a file the storage does not really have', async () => {
  const media = await storeFile('a.txt', Buffer.from('text'), null);
  await sendFiles();
  old(media);
  files.set(`site-a/${media.file}`, Buffer.from('cut'));
  expect(await freeFiles()).toBe(0);
  expect(existsSync(uploadPath(media.file))).toBe(true);
  await sendFiles();
  expect(files.get(`site-a/${media.file}`)?.toString()).toBe('text');
  // Half of a file that arrives is refused as well.
  rmSync(uploadPath(media.file));
  files.set(`site-a/${media.file}`, Buffer.from('cut'));
  await expect(localFile(await again(media))).rejects.toThrow();
  expect(existsSync(uploadPath(media.file))).toBe(false);
});
it('sends a replaced file again and takes a deleted one out', async () => {
  const media = await storeFile('b.txt', Buffer.from('one'), null);
  await sendFiles();
  await replaceFile(await again(media), 'b.txt', Buffer.from('second'));
  await sendFiles();
  expect(files.get(`site-a/${media.file}`)?.toString()).toBe('second');
  await deleteMedia(media.id);
  expect(files.size).toBe(0);
  reads = 0;
});
it('leaves the storage of the original alone in a test copy', async () => {
  const media = await storeFile('c.txt', Buffer.from('kept'), null);
  await sendFiles();
  await setOption('environment', 'test');
  rmSync(uploadPath(media.file));
  expect(readFileSync(await localFile(await again(media)), 'utf8')).toBe('kept');
  await run('UPDATE {media} SET stored_at = NULL');
  await sendFiles();
  expect((await get('SELECT stored_at FROM {media}'))!.stored_at).toBeNull();
  await run("UPDATE {media} SET stored_at = '2026-01-01'");
  await deleteMedia(media.id);
  expect(files.size).toBe(1);
});
it('brings everything back before the storage is left', async () => {
  const list = [await storeFile('d.txt', Buffer.from('d'), null), await storeFile('e.txt', Buffer.from('e'), null)];
  await sendFiles();
  list.forEach(old);
  await freeFiles();
  expect(await returnFiles(Date.now() + 10_000, async () => undefined)).toBe(0);
  expect(await awayFiles()).toBe(0);
});
