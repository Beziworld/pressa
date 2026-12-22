import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createGzip, gunzip } from 'node:zlib';
import { all, bind, dataDir, insert, moveOldData, now, run, syncIds, transaction } from './db.ts';
import { isTest, loadOptions, markAsTest, option, setOption } from './options.ts';
import { PORTABLE, schema, TABLES } from './schema.ts';
import { isSealed, unseal } from './vault.ts';

const FORMAT = 1;
/** Sessions and unfinished sign-ins never leave the site. */
const PRIVATE = ['sessions', 'password_resets', 'login_challenges', 'presence', 'live_people', 'share_links'];
export const NAME = /^pressa-[\w-]+\.tar\.gz$/;

function header(name: string, size: number): Buffer {
  const block = Buffer.alloc(512);
  // Long paths are split into the prefix field of the ustar format.
  const cut = Buffer.byteLength(name) > 100 ? name.lastIndexOf('/', 150) : -1;
  block.write(cut > 0 ? name.slice(cut + 1) : name, 0, 100);
  block.write('0000644\0', 100);
  block.write('0000000\0', 108);
  block.write('0000000\0', 116);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  block.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136);
  block.write('        ', 148);
  block.write('0', 156);
  block.write('ustar\0', 257);
  block.write('00', 263);
  if (cut > 0) block.write(name.slice(0, cut), 345, 155);
  block.write(`${block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}
const padding = (size: number): Buffer => Buffer.alloc((512 - (size % 512)) % 512);

export const tarFile = (list: { name: string; data: Buffer }[]): Buffer => Buffer.concat([...list.flatMap(({ name, data }) => [header(name, data.length), data, padding(data.length)]), Buffer.alloc(1024)]);

export function* tarEntries(archive: Buffer): Generator<{ name: string; data: Buffer }> {
  const text = (start: number, length: number): string => {
    const part = archive.subarray(start, start + length);
    const end = part.indexOf(0);
    return part.subarray(0, end < 0 ? length : end).toString();
  };
  for (let offset = 0; offset + 512 <= archive.length && archive[offset];) {
    const size = parseInt(text(offset + 124, 12), 8) || 0;
    const prefix = text(offset + 345, 155);
    yield { name: prefix ? `${prefix}/${text(offset, 100)}` : text(offset, 100), data: archive.subarray(offset + 512, offset + 512 + size) };
    offset += 512 + Math.ceil(size / 512) * 512;
  }
}

const files = (dir: string, base = ''): string[] =>
  readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((item) => {
    const name = base ? `${base}/${item.name}` : item.name;
    return item.isDirectory() ? files(dir, name) : [name];
  });

/** Writes the whole database and the uploads into one archive and returns its file name. */
export async function createBackup(): Promise<string> {
  // Taken before the data, because a copy compares later changes with this moment.
  const created = now();
  const tables = await transaction(async () => {
    const data: Record<string, unknown[]> = {};
    for (const table of TABLES) if (!PRIVATE.includes(table)) data[table] = await all(`SELECT * FROM {${table}}`);
    return data;
  });
  const content = Buffer.from(JSON.stringify({ format: FORMAT, created, tables }));
  const uploads = dataDir('uploads');
  async function* parts(): AsyncGenerator<Buffer> {
    yield header('database.json', content.length);
    yield content;
    yield padding(content.length);
    for (const name of files(uploads)) {
      const file = path.join(uploads, name);
      const { size } = await stat(file);
      yield header(`uploads/${name}`, size);
      if (size) yield* createReadStream(file, { end: size - 1 }) as AsyncIterable<Buffer>;
      yield padding(size);
    }
    yield Buffer.alloc(1024);
  }
  const name = `pressa-${now().slice(0, 19).replace(/[T:]/g, '-')}.tar.gz`;
  const target = path.join(dataDir('backups'), name);
  try {
    await pipeline(Readable.from(parts()), createGzip(), createWriteStream(`${target}.part`, { mode: 0o600 }));
    await rename(`${target}.part`, target);
  } catch (error) {
    rmSync(`${target}.part`, { force: true });
    throw error;
  }
  return name;
}

/**
 * Replaces the content of the site with an archive. The database changes as a whole or not at all.
 * A test copy stays one, whatever the archive says; `copy` makes this installation a new test copy.
 */
export async function restoreBackup(archive: Buffer, copy?: { url: string }): Promise<void> {
  let content: Buffer;
  try {
    content = await promisify(gunzip)(archive);
  } catch {
    throw new Error('To nie jest archiwum kopii zapasowej.');
  }
  const entries = [...tarEntries(content)];
  const database = entries.find((entry) => entry.name === 'database.json');
  const data = database ? (JSON.parse(database.data.toString()) as { format: number; created?: string; tables: Record<string, Record<string, unknown>[]> }) : null;
  if (data?.format !== FORMAT) throw new Error('Archiwum nie zawiera danych albo pochodzi z innej wersji.');
  if (!data.tables.users?.some((user) => user.role === 'administrator')) throw new Error('W kopii nie ma konta administratora.');
  const place = copy ?? (isTest() ? { url: option('site_url') } : null);
  const restore = (): Promise<void> => transaction(async () => {
    for (const table of [...TABLES].reverse()) await run(`DELETE FROM {${table}}`);
    for (const table of TABLES) {
      if (PRIVATE.includes(table)) continue;
      const rows = data.tables[table] ?? [];
      // Rows may point at others of the same table, so the links are set once all of them exist.
      for (const row of rows) {
        if (!Object.keys(row).every((key) => /^\w+$/.test(key))) throw new Error('Archiwum jest uszkodzone.');
        await insert(table, 'parent_id' in row ? { ...row, parent_id: null } : row);
      }
      for (const row of rows) if (row.parent_id) await run(`UPDATE {${table}} SET parent_id = ? WHERE id = ?`, bind(row.parent_id), bind(row.id));
    }
    await syncIds(TABLES);
    // An older version kept these as data of its plugins.
    await moveOldData([...(data.tables.media_folders ? [] : ['mailLog' as const]), ...(data.tables.redirects ? [] : ['seo' as const])]);
    // Settled before anybody can see the restored data, so a copy never acts as the live site.
    await loadOptions();
    if (place) await markAsTest(place.url, data.created);
    else if (isTest()) await setOption('environment', 'production');
    // Pages kept in memory show the content from before.
    // Copies made by older versions may hold published entries without a date.
    await run("UPDATE {posts} SET published_at = created_at WHERE published_at IS NULL AND status IN ('publish', 'future')");
    await setOption('content_version', now());
  });
  await restore().catch(async (error) => { await loadOptions(); throw error; });
  const uploads = dataDir('uploads');
  for (const entry of entries) {
    if (!entry.name.startsWith('uploads/')) continue;
    const target = path.resolve(uploads, entry.name.slice(8));
    if (!target.startsWith(uploads + path.sep)) continue;
    mkdirSync(path.dirname(target), { recursive: true });
    // Unchanged files are left alone, and the others are swapped at once, so a running site never serves half of a file.
    if (existsSync(target) && (await readFile(target)).equals(entry.data)) continue;
    await writeFile(`${target}.part`, entry.data);
    await rename(`${target}.part`, target);
  }
  rmSync(dataDir('cache'), { recursive: true, force: true });
  await loadOptions();
}

/** Opens a sealed archive with the password; others are returned as they are. */
export const openArchive = (data: Buffer, password: string): Promise<Buffer> => (isSealed(data) ? unseal(data, password) : Promise.resolve(data));

export interface Checked { created: string; posts: number; users: number; files: number; missing: number }
/**
 * Restores an archive for trial into an empty database in memory, away from the site, and counts
 * what came back. Throws when the archive could not be restored.
 */
export async function checkBackup(archive: Buffer): Promise<Checked> {
  let content: Buffer;
  try { content = await promisify(gunzip)(archive); } catch { throw new Error('Archiwum jest uszkodzone.'); }
  const entries = new Map([...tarEntries(content)].map((entry) => [entry.name, entry.data]));
  let data: { format: number; created?: string; tables: Record<string, Record<string, unknown>[]> } | undefined;
  try { data = JSON.parse(entries.get('database.json')?.toString() ?? ''); } catch { throw new Error('Archiwum jest uszkodzone.'); }
  if (data?.format !== FORMAT) throw new Error('Archiwum nie zawiera danych albo pochodzi z innej wersji.');
  const { DatabaseSync: Database } = await import('node:sqlite');
  const trial = new Database(':memory:');
  try {
    const named = (sql: string): string => sql.replace(/\{(\w+)\}/g, '$1');
    trial.exec('PRAGMA foreign_keys = OFF');
    for (const step of schema('sqlite').flat()) if (typeof step === 'string') trial.exec(named(step));
    trial.exec('BEGIN');
    let written = 0;
    for (const table of TABLES) for (const stored of data.tables[table] ?? []) {
      // The same completion a real restore does for rows from before they had an identity.
      const row = (PORTABLE as readonly string[]).includes(table) && !stored.uuid ? { ...stored, uuid: randomUUID() } : stored;
      const keys = Object.keys(row);
      if (!keys.every((key) => /^\w+$/.test(key))) throw new Error('Archiwum jest uszkodzone.');
      trial.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((key) => bind(row[key])));
      // Visitors of the site do not have to wait until a large copy is read.
      if (++written % 500 === 0) await new Promise((next) => setImmediate(next));
    }
    trial.exec('COMMIT');
    if (trial.prepare('PRAGMA foreign_key_check').all().length) throw new Error('W kopii brakuje danych, do których odwołują się inne.');
    const count = (sql: string): number => Number(Object.values(trial.prepare(sql).get() ?? { n: 0 })[0]);
    if (!count("SELECT COUNT(*) FROM users WHERE role = 'administrator'")) throw new Error('W kopii nie ma konta administratora.');
    const media = trial.prepare('SELECT file FROM media').all() as { file: string }[];
    return { created: data.created ?? '', posts: count('SELECT COUNT(*) FROM posts'), users: count('SELECT COUNT(*) FROM users'), files: media.length, missing: media.filter(({ file }) => !entries.has(`uploads/${file}`)).length };
  } finally {
    trial.close();
  }
}

export const listBackups = (): { name: string; size: number; created: string }[] =>
  readdirSync(dataDir('backups')).filter((name) => NAME.test(name)).map((name) => {
    const info = statSync(path.join(dataDir('backups'), name));
    return { name, size: info.size, created: info.mtime.toISOString() };
  }).sort((a, b) => b.created.localeCompare(a.created));
export function backupFile(name: string): string {
  const file = path.join(dataDir('backups'), name);
  if (!NAME.test(name) || !existsSync(file)) throw new Error('Nie ma takiej kopii.');
  return file;
}
export const readBackup = (name: string): Promise<Buffer> => readFile(backupFile(name));
export const removeBackup = (name: string): void => rmSync(backupFile(name));
