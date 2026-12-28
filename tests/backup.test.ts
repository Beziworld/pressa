import { schema, TABLES } from '../src/core/schema.ts';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync, gzipSync } from 'node:zlib';
import ssh2 from 'ssh2';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acceptServer, alarm, finish, openHere, unfinished, folderOf, knownPrint, make, metPrint, useCopy, regionOf, remoteCopies, RHYTHMS, spare, send, state, tryConnection, tryOut, type Settings } from '../plugins/backup/offsite.ts';
import { baseOf, checkBackup, completed, createBackup, guard, isGuard, listBackups, openArchive, readBackup, removeBackup, restoreBackup, tarEntries, tarFile } from '../src/core/archive.ts';
import { closeDb, count, insert, now, run, transaction } from '../src/core/db.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { emptyTrashNow } from '../src/core/trash.ts';
import { findPost, savePost, trashPost } from '../src/core/posts.ts';
import { addTask, removeTasks } from '../src/core/schedule.ts';
import { deleteFile, getFile, listFiles, putFile, sign, type Bucket, type Transfer } from '../src/core/s3.ts';
import { isSealed, seal, unseal, unsealStream } from '../src/core/vault.ts';
import { account, freshSite } from './setup.ts';

// Other test files make copies at the same time, and these tests clear their folder.
const home = process.env.DATA_DIR!;
beforeAll(() => { process.env.DATA_DIR = `${home}-backup`; });
afterAll(async () => { await closeDb(); rmSync(process.env.DATA_DIR!, { recursive: true, force: true }); process.env.DATA_DIR = home; });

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
  it('open piece by piece the same as whole, whatever portions they come in', async () => {
    const data = randomBytes(2.2 * 1024 * 1024);
    const sealed = await collect(seal(stream(data), PASSWORD));
    for (const step of [1000, 65_536, 1024 * 1024 + 16, 5_000_000]) expect((await collect(unsealStream(stream(sealed, step), PASSWORD))).equals(data)).toBe(true);
    await expect(collect(unsealStream(stream(sealed.subarray(0, -1)), PASSWORD))).rejects.toThrow('Nie udało się otworzyć');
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

describe('restoring', () => {
  beforeEach(freshSite);
  it('changes nothing until the whole copy proved to be sound, and leaves no files behind', async () => {
    const admin = await account('boss', 'administrator');
    const uploads = `${process.env.DATA_DIR}/uploads`;
    mkdirSync(`${uploads}/2026/01`, { recursive: true });
    writeFileSync(`${uploads}/2026/01/a.txt`, 'first');
    writeFileSync(`${uploads}/2026/01/b.txt`, 'same');
    const post = await savePost({ type: 'post', title: 'Kept' }, undefined, admin.id);
    const name = await createBackup();
    const archive = await readBackup(name);
    removeBackup(name);
    writeFileSync(`${uploads}/2026/01/a.txt`, 'second');
    await savePost({ title: 'Later' }, post.id, admin.id);
    const sealed = await collect(seal(stream(archive), PASSWORD));
    const broken = Buffer.from(sealed); broken[broken.length - 20] ^= 1;
    for (const wrong of [archive.subarray(0, -10), Buffer.concat([archive.subarray(0, -8), Buffer.alloc(8)])]) await expect(restoreBackup(stream(wrong))).rejects.toThrow('uszkodzone');
    await expect(restoreBackup(await openArchive(broken, PASSWORD))).rejects.toThrow('Nie udało się otworzyć');
    expect((await findPost(post.id))!.title).toBe('Later');
    expect(readFileSync(`${uploads}/2026/01/a.txt`, 'utf8')).toBe('second');
    await restoreBackup(await openArchive(stream(sealed), PASSWORD));
    expect((await findPost(post.id))!.title).toBe('Kept');
    expect(readFileSync(`${uploads}/2026/01/a.txt`, 'utf8')).toBe('first');
    expect(readFileSync(`${uploads}/2026/01/b.txt`, 'utf8')).toBe('same');
    // The same file twice, followed by another one: the later counts and nothing gets mixed up.
    const list = [...tarEntries(gunzipSync(archive))].filter((entry) => !entry.name.startsWith('uploads/'));
    const upload = (file: string, text: string) => ({ name: `uploads/2026/01/${file}`, data: Buffer.from(text) });
    await restoreBackup(gzipSync(tarFile([...list, upload('a.txt', 'old'), upload('a.txt', 'new'), upload('b.txt', 'other'), upload('../../../outside.txt', 'no')])));
    expect(['a', 'b'].map((file) => readFileSync(`${uploads}/2026/01/${file}.txt`, 'utf8'))).toEqual(['new', 'other']);
    expect(readdirSync(process.env.DATA_DIR!).filter((item) => item.startsWith('restore-') || item === 'outside.txt')).toEqual([]);
  });
  it('gives up on a broken archive without waiting for a silent source', async () => {
    let closed = false;
    async function* silent(): AsyncGenerator<Buffer> { try { yield gzipSync(tarFile([{ name: 'database.json', data: Buffer.from('{broken') }]), { finishFlush: 2 }).subarray(0, -1); await new Promise((done) => { setTimeout(done, 20_000).unref(); }); } finally { closed = true; } }
    await expect(restoreBackup(silent())).rejects.toThrow('uszkodzone');
    expect(closed).toBe(false);
  });
});
describe('which copies stay', () => {
  const copies = (...moments: string[]) => moments.map((moment) => ({ name: `pressa-${moment}.tar.gz` }));
  const gone = (list: { name: string }[], keep: number, settings: object = {}) => spare(list, keep, settings).map(({ name }) => name.slice(7, 20));
  beforeEach(freshSite);
  it('keeps the newest and one for each day, week and month', () => {
    // 21 December 2026 is a Monday.
    const list = copies('2026-12-22-02-30-00', '2026-12-21-14-30-00', '2026-12-21-02-30-00', '2026-12-20-02-30-00', '2026-12-10-02-30-00', '2026-11-30-02-30-00', '2026-11-02-02-30-00');
    expect(gone(list, 1)).toHaveLength(6);
    expect(gone(list, 1, { keep_days: 3 })).toEqual(['2026-12-21-02', '2026-12-10-02', '2026-11-30-02', '2026-11-02-02']);
    expect(gone(list, 1, { keep_weeks: 3 })).toEqual(['2026-12-21-14', '2026-12-21-02', '2026-11-30-02', '2026-11-02-02']);
    expect(gone(list, 1, { keep_months: 2 })).toEqual(['2026-12-21-14', '2026-12-21-02', '2026-12-20-02', '2026-12-10-02', '2026-11-02-02']);
    expect(gone(copies('2026-12-22-02-30-00', '2026-12-21-02-30-00-before'), 1)).toEqual([]);
    expect(gone(copies('2026-12-22-02-30-00', '2026-12-22-02-30-00-2'), 1)).toEqual(['2026-12-22-02']);
    expect(spare(copies('2026-12-22-02-30-00', '2026-12-22-02-30-00-2'), 1, {})[0].name).toBe('pressa-2026-12-22-02-30-00.tar.gz');
    // Half past eleven on Sunday and half past midnight on Monday in Warsaw.
    expect(gone(copies('2026-12-20-23-30-00', '2026-12-20-22-30-00'), 1, { keep_days: 2 })).toEqual([]);
  });
  it('follow the rhythm of the settings', () => {
    let rhythm = 'daily';
    const task = addTask('rhythm-test', 'x', () => undefined).follow(() => RHYTHMS[rhythm]);
    expect(task.expression).toBe('30 2 * * *');
    rhythm = 'hourly';
    expect(task.expression).toBe('30 0-23 * * *');
    removeTasks('site');
  });
  it('makes a small copy before a big change, unless it is switched off', async () => {
    for (const old of listBackups()) removeBackup(old.name);
    await setOption('active_plugins', []);
    await guard();
    expect(listBackups()).toEqual([]);
    await setOption('active_plugins', ['backup']);
    mkdirSync(`${process.env.DATA_DIR}/uploads/2026/01`, { recursive: true });
    writeFileSync(`${process.env.DATA_DIR}/uploads/2026/01/a.txt`, 'file');
    await guard();
    const [made] = listBackups();
    expect(isGuard(made.name)).toBe(true);
    expect([...tarEntries(gunzipSync(await readBackup(made.name)))].map(({ name }) => name)).toEqual(['database.json']);
    // Restoring over a changed file keeps that file as well, so the restore can be taken back.
    const boss = await account('boss', 'administrator');
    const post = await savePost({ type: 'post', title: 'Now' }, undefined, boss.id);
    const whole = await createBackup();
    const archive = await readBackup(whole);
    await savePost({ title: 'Later' }, post.id, boss.id);
    writeFileSync(`${process.env.DATA_DIR}/uploads/2026/01/a.txt`, 'changed');
    for (const old of listBackups()) removeBackup(old.name);
    await expect(restoreBackup(archive.subarray(0, -9))).rejects.toThrow('uszkodzone');
    expect(listBackups()).toEqual([]);
    await restoreBackup(archive);
    const [undo] = listBackups();
    expect([undo.name.includes('-before'), (await findPost(post.id))!.title, readFileSync(`${process.env.DATA_DIR}/uploads/2026/01/a.txt`, 'utf8')]).toEqual([true, 'Now', 'file']);
    await restoreBackup(await readBackup(undo.name));
    expect([(await findPost(post.id))!.title, readFileSync(`${process.env.DATA_DIR}/uploads/2026/01/a.txt`, 'utf8')]).toEqual(['Later', 'changed']);
    for (const old of listBackups()) removeBackup(old.name);
    await Promise.all([guard(), guard(), guard()]);
    expect(listBackups()).toHaveLength(3);
    for (const old of listBackups()) removeBackup(old.name);
    await savePost({ title: 'Thrown' }, post.id, boss.id);
    for (let count = 0; count < 5; count++) { const extra = await savePost({ type: 'post', title: `T${count}` }, undefined, boss.id); await trashPost(extra.id); }
    await emptyTrashNow();
    expect(listBackups()).toHaveLength(1);
    await setOption('plugin_backup', { guard: false });
    for (const old of listBackups()) removeBackup(old.name);
    await guard();
    expect(listBackups()).toEqual([]);
  });
  it('restores a site in time that grows with its entries and not with their square', async () => {
    await freshSite();
    const boss = await account('boss', 'administrator');
    const fill = async (from: number, to: number): Promise<number> => {
      const begun = performance.now();
      await transaction(async () => { for (let index = from; index < to; index++) await insert('posts', { uuid: `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`, type: 'post', status: 'draft', title: 'A', slug: `a-${index}`, content: 'a', excerpt: '', author_id: boss.id, created_at: now(), updated_at: now() }); });
      return performance.now() - begun;
    };
    const taken = await fill(0, 9000);
    const archive = await readBackup(await createBackup());
    const begun = performance.now();
    await restoreBackup(archive);
    const spent = performance.now() - begun;
    expect(await count('SELECT COUNT(*) FROM {posts}')).toBe(9000);
    expect(spent / taken).toBeLessThan(4);
  }, 120_000);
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
    const data = JSON.parse([...tarEntries(gunzipSync(archive))].find((entry) => entry.name === 'database.json')!.data.toString());
    const pack = (change: (tables: Record<string, any[]>) => void): Buffer => { const copy = structuredClone(data); change(copy.tables); return gzipSync(tarFile([{ name: 'database.json', data: Buffer.from(JSON.stringify(copy)) }])); };
    await expect(checkBackup(archive.subarray(0, archive.length - 60))).rejects.toThrow('uszkodzone');
    await expect(checkBackup(Buffer.concat([archive.subarray(0, -8), Buffer.alloc(8)]))).rejects.toThrow('uszkodzone');
    await expect(checkBackup(Buffer.from('nothing'))).rejects.toThrow('uszkodzone');
    await expect(checkBackup(pack((tables) => { tables.posts = []; }))).rejects.toThrow('brakuje danych');
    await expect(checkBackup(pack((tables) => { tables.users[0].role = 'editor'; }))).rejects.toThrow('administratora');
    expect(await checkBackup(pack((tables) => { delete tables.drafts; for (const post of tables.posts) { delete post.version; delete post.editor_id; delete post.uuid; } tables.posts.push({ ...tables.posts[0], id: 2, slug: 'two' }); }))).toMatchObject({ posts: 2 });
  });
});

/** Answers like a storage, keeps files in memory and can be told to fail. TEST_S3 runs the same tests against a real one. */
describe('storage', () => {
  let server: Server;
  let place: Bucket;
  let failures = 0;
  let bytes = 0;
  let seen: Record<string, unknown> = {};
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
      bytes += body.length;
      if (request.method === 'PUT') seen = request.headers;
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
    await putFile(place, 'site.pl/large.enc', stream(large), { part: 5 * 1024 * 1024 });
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

  it('goes on from the last part that has arrived', async () => {
    const large = randomBytes(12 * 1024 * 1024);
    async function* broken(): AsyncGenerator<Buffer> { yield* stream(large.subarray(0, 11 * 1024 * 1024)); throw new Error('cable'); }
    let kept: Transfer | undefined;
    const save = async (state: Transfer): Promise<void> => { kept = structuredClone(state); };
    await expect(putFile(place, 'long.enc', broken(), { part: 5 * 1024 * 1024, save })).rejects.toThrow('cable');
    expect(kept!.parts).toHaveLength(1);
    const sent = bytes;
    await putFile(place, 'long.enc', stream(large), { part: 5 * 1024 * 1024, known: kept, save });
    if (!real) expect(bytes - sent).toBeLessThan(8 * 1024 * 1024);
    expect((await getFile(place, 'long.enc')).equals(large)).toBe(true);
    // Another content under the same name never gets mixed with the old parts.
    await expect(putFile(place, 'long.enc', stream(randomBytes(12 * 1024 * 1024)), { part: 5 * 1024 * 1024, known: kept, save })).rejects.toThrow('Zmieniła się');
    await deleteFile(place, 'long.enc');
  });
  it.skipIf(!!real)('asks the storage to keep a file from being deleted', async () => {
    await putFile(place, 'locked', stream(Buffer.from('x')), { lockUntil: new Date('2030-01-01') });
    expect(seen).toMatchObject({ 'x-amz-object-lock-mode': 'COMPLIANCE', 'x-amz-object-lock-retain-until-date': '2030-01-01T00:00:00.000Z' });
    expect(seen['content-md5']).toBeTruthy();
    expect(seen.authorization).toContain('SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-object-lock-mode;x-amz-object-lock-retain-until-date');
    await deleteFile(place, 'locked');
  });

  describe('of a site', () => {
    const settings = (): Settings => ({ daily: true, keep: 1, keep_offsite: 1, offsite: 's3', endpoint: place.endpoint, region: place.region, bucket: place.bucket, key: place.key, secret: encrypt(place.secret), password: encrypt(PASSWORD) });
    const clean = (): void => { for (const { name } of listBackups()) removeBackup(name); };
    beforeEach(async () => { await freshSite(); clean(); await account('boss', 'administrator'); await setOption('site_url', 'https://example.com/blog'); });
    afterAll(clean);
    it('go out sealed, into a folder of their own, and are tried out', async () => {
      const name = await make(settings());
      const folder = await folderOf(settings());
      expect(folder).toMatch(/^example\.com-blog-[0-9a-f]{8}$/);
      expect((await remoteCopies(settings())).map((file) => file.name)).toEqual([`${name}.enc`]);
      expect((await tryOut(settings()))!.users).toBe(1);
      expect(state()).toMatchObject({ good: name, sent: { name } });
      expect(alarm(settings())).toBeNull();
      expect(alarm(settings(), Date.now() + 3 * 864e5)).toContain('dwóch dni');
      // A file that anybody could have put there is not a copy, although it can be restored.
      await putFile(place, `${folder}/${name}.enc`, stream(await readBackup(name)));
      await expect(useCopy(settings(), `${name}.enc`, checkBackup)).rejects.toThrow('zaszyfrowana');
      await deleteFile(place, `${folder}/${name}.enc`);
      await expect(tryOut(settings())).rejects.toThrow('W magazynie nie ma');
      expect(alarm(settings())).toContain('nie udało');
    });
    it('stay when the new one looks wrong, and the last good one always', async () => {
      const first = await make({ ...settings(), offsite: '' });
      await setOption('backup_state', { good: first, made: { name: first, size: 9_000_000, usual: 9_000_000, at: new Date().toISOString() } });
      await new Promise((next) => setTimeout(next, 1100));
      const second = await make({ ...settings(), offsite: '' });
      expect(state().made).toMatchObject({ small: true, usual: 9_000_000 });
      expect(listBackups().map((copy) => copy.name).sort()).toEqual([first, second].sort());
      await new Promise((next) => setTimeout(next, 1100));
      const third = await make({ ...settings(), offsite: '' }, true);
      expect(state().made!.small).toBe(false);
      expect(listBackups().map((copy) => copy.name).sort()).toEqual([first, third].sort());
    });
    it('between whole ones hold only changed files, here and in the storage', async () => {
      const uploads = `${process.env.DATA_DIR}/uploads/2026`;
      mkdirSync(uploads, { recursive: true });
      for (const [name, size] of [['same.bin', 300_000], ['edited.bin', 1000], ['removed.bin', 1000]] as const) writeFileSync(`${uploads}/${name}`, randomBytes(size));
      const same = readFileSync(`${uploads}/same.bin`);
      const only: Settings = { ...settings(), changes: true, keep: 1, keep_offsite: 1 };
      const first = await make(only);
      expect(baseOf(first)).toBe('');
      await new Promise((next) => setTimeout(next, 1100));
      writeFileSync(`${uploads}/edited.bin`, 'new');
      rmSync(`${uploads}/removed.bin`);
      const second = await make(only);
      expect(baseOf(second)).toBe(first);
      const weight = (name: string): number => listBackups().find((copy) => copy.name === name)!.size;
      expect(weight(second)).toBeLessThan(weight(first) - 250_000);
      expect(state().made!.small).toBe(false);
      // The limit is one copy, and the whole one stays because the other needs it.
      expect(listBackups().map((copy) => copy.name).sort()).toEqual([first, second].sort());
      expect((await remoteCopies(only)).map((file) => file.name).sort()).toEqual([`${first}.enc`, `${second}.enc`].sort());
      await expect(checkBackup(await readBackup(second))).rejects.toThrow('tylko zmiany');
      expect((await checkBackup(openHere(second))).users).toBe(1);
      const names = async (source: AsyncIterable<Buffer>): Promise<string[]> => [...tarEntries(gunzipSync(await collect(source)))].map((entry) => entry.name).filter((name) => /^uploads\/2026\/\w+\.bin$/.test(name)).sort();
      expect(await names(openHere(second))).toEqual(['uploads/2026/edited.bin', 'uploads/2026/same.bin']);
      const aside = await readBackup(first);
      removeBackup(first);
      await expect(checkBackup(openHere(second))).rejects.toThrow(first);
      expect(await useCopy(only, `${second}.enc`, names)).toEqual(['uploads/2026/edited.bin', 'uploads/2026/same.bin']);
      writeFileSync(`${uploads}/same.bin`, 'lost');
      await useCopy(only, `${second}.enc`, restoreBackup);
      expect(readFileSync(`${uploads}/same.bin`).equals(same)).toBe(true);
      expect(readFileSync(`${uploads}/edited.bin`, 'utf8')).toBe('new');
      expect(aside.length).toBeGreaterThan(300_000);
      expect((await collect(completed(aside))).length).toBeGreaterThan(300_000);
      rmSync(uploads, { recursive: true, force: true });
    }, 30_000);
    it('are never written by a test copy', async () => {
      const name = await make({ ...settings(), offsite: '' });
      await setOption('environment', 'test');
      await expect(send(settings(), name)).rejects.toThrow('wyłączone');
      await tryConnection(settings());
      expect(await listFiles(place, await folderOf(settings()))).toEqual([]);
    });
    it('are signed for the region named in the address', () => {
      const names = { 'https://s3.eu-central-1.amazonaws.com': 'eu-central-1', 'https://s3.us-west-004.backblazeb2.com': 'us-west-004', 'https://s3.gra.io.cloud.ovh.net': 'gra', 'https://s3.amazonaws.com': 'us-east-1', 'https://abc.r2.cloudflarestorage.com': 'us-east-1', 'http://127.0.0.1:9000': 'us-east-1' };
      for (const [address, region] of Object.entries(names)) expect(regionOf(address), address).toBe(region);
    });
  });
});

/** The same path over SFTP, against a small server made here, or a real one from TEST_SFTP=sftp://user:pass@host:port/folder. */
describe('another server', () => {
  const real = process.env.TEST_SFTP ? new URL(process.env.TEST_SFTP) : null;
  const files = new Map<string, Buffer>();
  let dropAfter = 0;
  let written = 0;
  const { STATUS_CODE: { OK, NO_SUCH_FILE, EOF } } = ssh2.utils.sftp;
  let server: InstanceType<typeof ssh2.Server> | null = null;
  let port = 0;
  /** The library makes a key that it cannot read itself about once in two hundred times. */
  const hostKey = (): string => {
    const key = ssh2.utils.generateKeyPairSync('ed25519').private;
    return ssh2.utils.parseKey(key) instanceof Error ? hostKey() : key;
  };
  const start = async (): Promise<void> => {
    server = new ssh2.Server({ hostKeys: [hostKey()] }, (client) => {
      (client as unknown as { setNoDelay(on: boolean): void }).setNoDelay(true);
      client.on('error', () => undefined).on('authentication', (context) => (context.method === 'password' && context.username === 'copies' && context.password === 'pass' ? context.accept() : context.reject(['password'])));
      client.on('session', (accept) => accept().on('sftp', (open) => {
        const sftp = open();
        const handles: { name: string; list?: string[] }[] = [];
        const at = (handle: Buffer) => handles[handle.readUInt32BE(0)];
        const give = (id: number, item: { name: string; list?: string[] }): void => { const handle = Buffer.alloc(4); handle.writeUInt32BE(handles.push(item) - 1, 0); sftp.handle(id, handle); };
        const attrs = (name: string) => ({ mode: 0o100600, uid: 0, gid: 0, size: files.get(name)!.length, atime: 0, mtime: 1_767_225_600 });
        sftp.on('OPEN', (id, name, flags) => { if (flags & 2 && (flags & 16 || !files.has(name))) files.set(name, Buffer.alloc(0)); if (!files.has(name)) return void sftp.status(id, NO_SUCH_FILE); give(id, { name }); })
          .on('WRITE', (id, handle, offset, data) => { written += data.length; if (dropAfter && offset > dropAfter) return void client.end(); const { name } = at(handle); const old = files.get(name)!; const next = Buffer.alloc(Math.max(old.length, offset + data.length)); old.copy(next); data.copy(next, offset); files.set(name, next); sftp.status(id, OK); })
          .on('READ', (id, handle, offset, length) => { const data = files.get(at(handle).name)!.subarray(offset, offset + length); if (data.length) sftp.data(id, data); else sftp.status(id, EOF); })
          .on('CLOSE', (id) => void sftp.status(id, OK)).on('MKDIR', (id) => void sftp.status(id, OK)).on('FSETSTAT', (id) => void sftp.status(id, OK))
          .on('FSTAT', (id, handle) => void sftp.attrs(id, attrs(at(handle).name)))
          .on('STAT', (id, name) => void (files.has(name) ? sftp.attrs(id, attrs(name)) : sftp.status(id, NO_SUCH_FILE)))
          .on('OPENDIR', (id, name) => { const list = [...files.keys()].filter((file) => file.startsWith(`${name}/`)); if (list.length) give(id, { name, list }); else sftp.status(id, NO_SUCH_FILE); })
          .on('READDIR', (id, handle) => { const item = at(handle); const list = item.list!.splice(0); if (!list.length) return void sftp.status(id, EOF); sftp.name(id, list.map((name) => ({ filename: name.slice(item.name.length + 1), longname: name, attrs: attrs(name) }))); })
          .on('REMOVE', (id, name) => void sftp.status(id, files.delete(name) ? OK : NO_SUCH_FILE))
          .on('RENAME', (id, from, to) => { files.set(to, files.get(from)!); files.delete(from); sftp.status(id, OK); });
      }));
    });
    await new Promise<void>((ready) => server!.listen(port, '127.0.0.1', ready));
    port = (server.address() as AddressInfo).port;
  };
  /** What a person does on the screen: looks at the fingerprint and accepts it. */
  const meet = async (): Promise<void> => { await tryConnection(settings()).catch(() => undefined); await acceptServer(settings(), metPrint(settings())); };
  const settings = (): Settings => (real
    ? { keep: 1, keep_offsite: 1, offsite: 'sftp', host: real.hostname, port: Number(real.port), user: real.username, server_password: encrypt(decodeURIComponent(real.password)), directory: real.pathname.slice(1), password: encrypt(PASSWORD) }
    : { keep: 1, keep_offsite: 1, offsite: 'sftp', host: '127.0.0.1', port, user: 'copies', server_password: encrypt('pass'), directory: 'deep/folder', password: encrypt(PASSWORD) });
  beforeAll(async () => { if (!real) await start(); });
  afterAll(() => void server?.close());
  beforeEach(async () => { await freshSite(); await account('boss', 'administrator'); await setOption('site_url', 'https://example.com'); });

  it('gets no password before its key is known, and none when the key has changed', async () => {
    await expect(make(settings())).rejects.toThrow('Najpierw sprawdź połączenie');
    await expect(tryConnection(settings())).rejects.toThrow('Porównaj odcisk');
    expect(knownPrint(settings())).toBe('');
    await expect(acceptServer(settings(), 'SHA256:other')).rejects.toThrow('nie czeka');
    await meet();
    await tryConnection(settings());
    expect(knownPrint(settings())).toMatch(/^SHA256:[\w+/]{43}$/);
    await expect(tryConnection({ ...settings(), server_password: encrypt('wrong') })).rejects.toThrow('nie przyjął');
    expect(knownPrint({ ...settings(), host: 'localhost' })).toBe('');
    if (real) return;
    await new Promise<void>((done) => { server!.close(() => done()); });
    await start();
    await expect(tryConnection(settings())).rejects.toThrow('innym kluczem');
    await expect(make(settings())).rejects.toThrow('innym kluczem');
    await meet();
    await tryConnection(settings());
  }, 30_000);
  it('keeps sealed copies, gives them back and drops the oldest', async () => {
    await meet();
    const first = await make(settings());
    expect((await tryOut(settings()))!.users).toBe(1);
    await setOption('backup_state', { ...state(), good: undefined });
    await new Promise((next) => setTimeout(next, 1100));
    const second = await make(settings());
    const left = (await remoteCopies(settings())).map((file) => file.name);
    expect(left).toContain(`${second}.enc`);
    if (real) expect(left).not.toContain(`${first}.enc`); else expect(left).toHaveLength(1);
    expect([...files.keys()].some((name) => name.endsWith('.part'))).toBe(false);
  }, 30_000);
  it.skipIf(!!real)('goes on with a broken transfer after a while', async () => {
    await meet();
    const uploads = `${process.env.DATA_DIR}/uploads/2026`;
    mkdirSync(uploads, { recursive: true });
    writeFileSync(`${uploads}/large.bin`, randomBytes(3_000_000));
    const name = await createBackup();
    dropAfter = 1_000_000;
    await expect(send(settings(), name)).rejects.toThrow();
    dropAfter = 0;
    const left = unfinished()!;
    const draft = files.get(left.draft!)!;
    expect(draft.length).toBeGreaterThan(100_000);
    expect(await finish(settings())).toBe(false);
    await setOption('backup_transfer', { ...left, at: new Date(Date.now() - 36e5).toISOString() });
    written = 0;
    expect(await finish(settings())).toBe(true);
    expect(written).toBeLessThan(3_000_000 - draft.length + 200_000);
    expect(option('backup_transfer', null) ?? null).toBeNull();
    expect((await useCopy(settings(), `${name}.enc`, checkBackup)).users).toBe(1);
    rmSync(uploads, { recursive: true, force: true });
  }, 30_000);
});

it('creates and fills tables after those they point to', () => {
  const steps = schema('sqlite').flat().filter((step): step is string => typeof step === 'string');
  for (const step of steps) {
    const [, name] = /^CREATE TABLE (?:IF NOT EXISTS )?\{(\w+)\}/.exec(step) ?? [];
    if (!name) continue;
    expect(TABLES, name).toContain(name);
    for (const [, target] of step.matchAll(/REFERENCES \{(\w+)\}/g)) if (target !== name) expect(TABLES.indexOf(target), `${name} before ${target}`).toBeLessThan(TABLES.indexOf(name));
  }
});
