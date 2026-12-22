import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkBackup, createBackup, openArchive, readBackup, removeBackup, tarEntries, tarFile } from '../src/core/archive.ts';
import { run } from '../src/core/db.ts';
import { savePost } from '../src/core/posts.ts';
import { deleteFile, getFile, listFiles, putFile, sign, type Bucket } from '../src/core/s3.ts';
import { isSealed, seal, unseal } from '../src/core/vault.ts';
import { account, freshSite } from './setup.ts';

const PASSWORD = 'correct horse battery';
async function* stream(data: Buffer, step = 70_000): AsyncGenerator<Buffer> { for (let at = 0; at < data.length; at += step) yield data.subarray(at, at + step); }
const collect = async (source: AsyncIterable<Buffer>): Promise<Buffer> => { const parts: Buffer[] = []; for await (const part of source) parts.push(part); return Buffer.concat(parts); };

describe('sealed files', () => {
  it('come back unchanged for every length around the size of a piece', async () => {
    for (const length of [0, 1, 1024 * 1024 - 1, 1024 * 1024, 1024 * 1024 + 1, 2 * 1024 * 1024]) {
      const data = randomBytes(length);
      const sealed = await collect(seal(stream(data), PASSWORD));
      expect(isSealed(sealed)).toBe(true);
      expect((await unseal(sealed, PASSWORD)).equals(data), String(length)).toBe(true);
    }
  });
  it('refuse a wrong password and any change, also a cut and a swap of pieces', async () => {
    const piece = 1024 * 1024 + 16;
    const head = 31;
    const sealed = await collect(seal(stream(randomBytes(2.5 * 1024 * 1024)), PASSWORD));
    const changed = Buffer.from(sealed); changed[head + 500] ^= 1;
    const swapped = Buffer.concat([sealed.subarray(0, head), sealed.subarray(head + piece, head + 2 * piece), sealed.subarray(head, head + piece), sealed.subarray(head + 2 * piece)]);
    for (const wrong of [changed, swapped, sealed.subarray(0, head + piece), sealed.subarray(0, head + 2 * piece), sealed.subarray(0, -1), sealed.subarray(0, head), sealed.subarray(0, 12), Buffer.concat([sealed, Buffer.alloc(20)])]) await expect(unseal(wrong, PASSWORD)).rejects.toThrow('Nie udało się otworzyć');
    await expect(unseal(sealed, 'another password')).rejects.toThrow('Nie udało się otworzyć');
    await expect(collect(seal(stream(Buffer.from('x')), 'short'))).rejects.toThrow('12');
  });
});

describe('trial of a copy', () => {
  beforeEach(freshSite);
  it('reads everything apart from the site', async () => {
    const admin = await account('boss', 'administrator');
    await run("INSERT INTO {media} (file, name, mime, bytes, alt, title, caption, uuid, created_at) VALUES ('2026/lost.webp', 'lost', 'image/webp', 1, '', '', '', 'u-1', '2026-01-01')");
    await savePost({ type: 'post', title: 'One', content: '<p>x</p>' }, undefined, admin.id);
    await savePost({ title: 'Two' }, 1, admin.id);
    const name = await createBackup();
    const archive = await readBackup(name);
    removeBackup(name);
    const sealed = await collect(seal(stream(archive), PASSWORD));
    expect(await checkBackup(await openArchive(sealed, PASSWORD))).toMatchObject({ posts: 1, users: 1, files: 1, missing: 1 });
    const data = JSON.parse([...tarEntries(gunzipSync(archive))][0].data.toString());
    const pack = (change: (tables: Record<string, any[]>) => void): Buffer => { const copy = structuredClone(data); change(copy.tables); return gzipSync(tarFile([{ name: 'database.json', data: Buffer.from(JSON.stringify(copy)) }])); };
    await expect(checkBackup(archive.subarray(0, archive.length - 60))).rejects.toThrow('uszkodzone');
    await expect(checkBackup(pack((tables) => { tables.posts = []; }))).rejects.toThrow('brakuje danych');
    await expect(checkBackup(pack((tables) => { tables.users[0].role = 'editor'; }))).rejects.toThrow('administratora');
    expect(await checkBackup(pack((tables) => { delete tables.drafts; for (const post of tables.posts) { delete post.version; delete post.editor_id; } }))).toMatchObject({ posts: 1 });
  });
});

/** Answers like a storage, keeps files in memory and can be told to fail. TEST_S3 runs the same tests against a real one. */
describe('storage', () => {
  let server: Server;
  let place: Bucket;
  let failures = 0;
  const files = new Map<string, Buffer>();
  const uploads = new Map<string, Buffer[]>();
  const real = process.env.TEST_S3 ? new URL(process.env.TEST_S3) : null;
  const read = async (request: IncomingMessage): Promise<Buffer> => collect(request as AsyncIterable<Buffer>);
  beforeAll(async () => {
    if (real) { place = { endpoint: real.origin, region: 'us-east-1', bucket: real.pathname.slice(1), key: real.username, secret: real.password }; return; }
    server = createServer(async (request, response) => {
      const url = new URL(request.url!, 'http://x');
      const name = decodeURIComponent(url.pathname.replace(/^\/copies\/?/, ''));
      const body = await read(request);
      const id = url.searchParams.get('uploadId') ?? '';
      const say = (status: number, text = '', headers = {}): void => { response.writeHead(status, headers).end(text); };
      if (!request.headers.authorization?.includes('Credential=key/')) return say(403, '<Error><Code>InvalidAccessKeyId</Code></Error>');
      if (failures-- > 0) return say(503);
      if (request.method === 'POST' && url.searchParams.has('uploads')) { uploads.set('u1', []); return say(200, '<InitiateMultipartUploadResult><UploadId>u1</UploadId></InitiateMultipartUploadResult>'); }
      if (request.method === 'POST') { files.set(name, Buffer.concat(uploads.get(id)!)); return say(200, '<CompleteMultipartUploadResult/>'); }
      if (request.method === 'PUT' && id) { uploads.get(id)![Number(url.searchParams.get('partNumber')) - 1] = body; return say(200, '', { etag: '"p"' }); }
      if (request.method === 'PUT') { files.set(name, body); return say(200); }
      if (request.method === 'DELETE') { files.delete(name); return say(204); }
      if (!name) return say(200, `<ListBucketResult><IsTruncated>false</IsTruncated>${[...files].filter(([key]) => key.startsWith(url.searchParams.get('prefix')!)).map(([key, data]) => `<Contents><Key>${key}</Key><Size>${data.length}</Size><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents>`).join('')}</ListBucketResult>`);
      const file = files.get(name);
      if (!file) return say(404, '<Error><Code>NoSuchKey</Code></Error>');
      response.writeHead(200, { 'content-length': file.length }).end(request.method === 'HEAD' ? undefined : file);
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    place = { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, region: 'us-east-1', bucket: 'copies', key: 'key', secret: 'secret' };
  });
  afterAll(() => void server?.close());

  it('signs requests as the documentation of the protocol shows', () => {
    const hash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    expect(sign({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/', query: { lifecycle: '' }, hash, date: '20130524T000000Z' }, { region: 'us-east-1', key: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }))
      .toContain('Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543');
  });
  it('takes small and large files, lists them and gives them back', async () => {
    const [small, large] = [randomBytes(1000), randomBytes(12 * 1024 * 1024 + 5)];
    await putFile(place, 'site.pl/ż ó+(1).enc', stream(small));
    await putFile(place, 'site.pl/large.enc', stream(large), 5 * 1024 * 1024);
    expect((await listFiles(place, 'site.pl/')).map((file) => [file.name, file.size]).sort()).toEqual([['site.pl/large.enc', large.length], ['site.pl/ż ó+(1).enc', small.length]].sort());
    expect(await listFiles(place, 'other/')).toEqual([]);
    expect((await getFile(place, 'site.pl/large.enc')).equals(large)).toBe(true);
    expect((await getFile(place, 'site.pl/ż ó+(1).enc')).equals(small)).toBe(true);
    for (const name of ['site.pl/large.enc', 'site.pl/ż ó+(1).enc']) await deleteFile(place, name);
    expect(await listFiles(place, 'site.pl/')).toEqual([]);
  });
  it('tries again after a passing fault and says why it was refused', async () => {
    if (!real) failures = 1;
    await putFile(place, 'again', stream(Buffer.from('x')));
    expect((await getFile(place, 'again')).toString()).toBe('x');
    await deleteFile(place, 'again');
    await expect(listFiles({ ...place, key: 'nobody' }, '')).rejects.toThrow(/Magazyn odmówił: InvalidAccessKeyId/);
    await expect(getFile(place, 'absent')).rejects.toMatchObject({ status: 404 });
  });
});
