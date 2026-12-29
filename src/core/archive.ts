import { createHash, randomUUID } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, rmSync, statSync } from 'node:fs';
import { copyFile, readFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { dialect, all, bind, dataDir, insertMany, moveOldData, now, run, syncIds, transaction } from './db.ts';
import { t } from './i18n.ts';
import { isActive, plugins, pluginSettings, syncPlugins } from './plugins.ts';
import { erased, keepErased, repeatErasures } from './privacy.ts';
import { thaw } from './freeze.ts';
import { decrypt, encrypt, isTest, loadOptions, markAsTest, option, setOption } from './options.ts';
import { isFromTest, isKept, withLive, type Tables } from './keep.ts';
import { dumpTables, fillTables, makeTables, tablesIn } from './own-tables.ts';
import { PORTABLE, schema, TABLES } from './schema.ts';
import { isSealed, once, Reader, seal, SHORTEST_PASSWORD, unsealStream } from './vault.ts';

const FORMAT = 1;
/** Sessions and unfinished sign-ins never leave the site, and the index of the search is made anew. */
const PRIVATE = [
  'pulse',
  'api_repeats',
  'sessions',
  'sso_marks',
  'faults',
  'outbox',
  'outer_links',
  'blocks',
  'password_resets',
  'login_challenges',
  'presence',
  'live_people',
  'share_links',
  'search_words',
  'search_state',
  'api_events',
  'field_facts',
  'fact_state',
  'push_devices',
];
export const NAME = /^pressa-[\w-]+\.tar\.gz(?:\.enc)?$/;
/** Ending of an encrypted copy. */
export const SEALED = '.enc';
/** Name of a copy whether it is encrypted or not. Copies refer to each other by it. */
export const plainName = (name: string): string => (name.endsWith(SEALED) ? name.slice(0, -SEALED.length) : name);

/**
 * Whether copies on this server are encrypted. The password lies in the settings, locked with the
 * key of this installation, because copies are made at night and before updates, when nobody is
 * there to give it. So it protects a file that got out, and not a server that was taken over.
 */
export const sealsHere = (): boolean => option<boolean>('backup_sealed', false);
/** The present password of copies, or an empty string when there is none or it was locked with another key. */
export const backupPassword = (): string =>
  decrypt(String(option<Record<string, unknown>>('plugin_backup', {}).password ?? '')) || process.env.BACKUP_PASSWORD || '';
export const LOST = 'Nie da się odczytać zapisanego hasła do kopii. Ustaw je ponownie na ekranie Kopie zapasowe.';
/**
 * One password for all copies: those here, once the owner asks for it, and those outside. Two of
 * them would only be easier to mix up on the day they are needed.
 */
export async function sealCopies(password: string, again: string): Promise<void> {
  if (password.length < SHORTEST_PASSWORD) throw new Error('Hasło do kopii musi mieć co najmniej 12 znaków.');
  if (password !== again) throw new Error('Hasła nie są takie same.');
  await setOption('plugin_backup', { ...option('plugin_backup', {}), password: encrypt(password) });
  await setOption('backup_sealed', true);
}
/** Password for a new copy; empty when copies stay readable. Never falls back to a readable copy when the owner wants encrypted ones. */
function sealingPassword(): string {
  if (!sealsHere()) return '';
  const password = backupPassword();
  if (!password) throw new Error(LOST);
  return password;
}

function header(name: string, size: number): Buffer {
  const block = Buffer.alloc(512);
  // Long paths are split into the prefix field of the ustar format.
  const cut = Buffer.byteLength(name) > 100 ? name.lastIndexOf('/', 150) : -1;
  block.write(cut > 0 ? name.slice(cut + 1) : name, 0, 100);
  block.write('0000644\0', 100);
  block.write('0000000\0', 108);
  block.write('0000000\0', 116);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  block.write(
    `${Math.floor(Date.now() / 1000)
      .toString(8)
      .padStart(11, '0')}\0`,
    136,
  );
  block.write('        ', 148);
  block.write('0', 156);
  block.write('ustar\0', 257);
  block.write('00', 263);
  if (cut > 0) block.write(name.slice(0, cut), 345, 155);
  block.write(
    `${block
      .reduce((sum, byte) => sum + byte, 0)
      .toString(8)
      .padStart(6, '0')}\0 `,
    148,
  );
  return block;
}
const padding = (size: number): Buffer => Buffer.alloc((512 - (size % 512)) % 512);

export const tarFile = (list: { name: string; data: Buffer }[]): Buffer =>
  Buffer.concat([...list.flatMap(({ name, data }) => [header(name, data.length), data, padding(data.length)]), Buffer.alloc(1024)]);

export function* tarEntries(archive: Buffer): Generator<{ name: string; data: Buffer }> {
  const text = (start: number, length: number): string => {
    const part = archive.subarray(start, start + length);
    const end = part.indexOf(0);
    return part.subarray(0, end < 0 ? length : end).toString();
  };
  for (let offset = 0; offset + 512 <= archive.length && archive[offset];) {
    const size = parseInt(text(offset + 124, 12), 8) || 0;
    const prefix = text(offset + 345, 155);
    yield {
      name: prefix ? `${prefix}/${text(offset, 100)}` : text(offset, 100),
      data: archive.subarray(offset + 512, offset + 512 + size),
    };
    offset += 512 + Math.ceil(size / 512) * 512;
  }
}

/** An archive in memory, or one read as it comes from a disk or the network. */
export type Source = Buffer | AsyncIterable<Buffer>;
export interface Entry {
  name: string;
  size: number;
  read(): AsyncGenerator<Buffer>;
}
/** Goes through a packed archive of any size, one file at a time. What the caller does not read is skipped. */
async function* entriesOf(source: Source): AsyncGenerator<Entry> {
  const unpack = createGunzip();
  // The error of the source has to reach whoever reads the unpacked end.
  const flow = pipeline(Readable.from(Buffer.isBuffer(source) ? once(source) : source), unpack).catch((error) => {
    unpack.destroy(error);
  });
  const reader = new Reader(unpack as AsyncIterable<Buffer>);
  const text = (block: Buffer, start: number, length: number): string => {
    const part = block.subarray(start, start + length);
    const end = part.indexOf(0);
    return part.subarray(0, end < 0 ? length : end).toString();
  };
  try {
    for (let block = await reader.take(512); block.length === 512 && block[0]; block = await reader.take(512)) {
      const size = parseInt(text(block, 124, 12), 8) || 0;
      const prefix = text(block, 345, 155);
      let left = size;
      async function* read(): AsyncGenerator<Buffer> {
        while (left > 0) {
          const part = await reader.some(left);
          if (!part.length) throw new Error('Archiwum jest uszkodzone.');
          left -= part.length;
          yield part;
        }
      }
      yield { name: prefix ? `${prefix}/${text(block, 0, 100)}` : text(block, 0, 100), size, read };
      for await (const _ of read()) {
        /* skipped */
      }
      await reader.take((512 - (size % 512)) % 512);
    }
    // The sum that proves the archive whole stands at its very end.
    while ((await reader.some(1 << 20)).length) {
      /* only read */
    }
    await flow;
    // After a failure nobody waits for the source, which may stay silent for a long time.
  } finally {
    unpack.destroy();
  }
}
export interface Stored {
  format: number;
  created?: string;
  tables: Record<string, Record<string, unknown>[]>;
}
const gather = async (entry: Entry): Promise<Buffer> => {
  const parts: Buffer[] = [];
  for await (const part of entry.read()) parts.push(part);
  return Buffer.concat(parts);
};
/** Reads the data of an archive and hands the other files over. Returns only when the whole archive proved to be sound. */
/** What an archive of changes needs: the earlier copy and the files that have to be taken from it. */
interface Base {
  base: string;
  absent: string[];
}
export type OpenBase = <T>(name: string, use: (archive: Source) => Promise<T>) => Promise<T>;
/** Finds the copy among those on this server, encrypted or not. */
export const openHere =
  (password = backupPassword()): OpenBase =>
  async (name, use) => {
    const file = localName(name);
    if (!file) throw new Error(t('Ta kopia zawiera tylko zmiany. Potrzebna jest do niej kopia {name}.', { name }));
    return use(await openArchive(backupStream(file), password));
  };
/** Name of the whole copy an archive of changes is based on, or an empty string. The name says it, so nothing has to be opened. */
export const baseOf = (name: string): string => {
  const [, moment] = /-since-([\d-]+)\.tar\.gz(?:\.enc)?$/.exec(name) ?? [];
  return moment ? `pressa-${moment}.tar.gz` : '';
};
/** An archive of changes put together with the files of the copy it is based on. Any other archive passes unchanged. */
export async function* completed(source: Source, openBase: OpenBase = openHere()): AsyncGenerator<Buffer> {
  const pack = createGzip({ level: 0 });
  const flow = pipeline(Readable.from(plain()), pack).catch((error) => {
    pack.destroy(error);
  });
  try {
    yield* pack as AsyncIterable<Buffer>;
    await flow;
  } finally {
    pack.destroy();
  }
  async function* plain(): AsyncGenerator<Buffer> {
    let wanted: Base | null = null;
    for await (const entry of entriesOf(source))
      if (entry.name === 'base.json') wanted = JSON.parse((await gather(entry)).toString()) as Base;
      else yield* packed(entry);
    if (wanted) yield* fromBase(wanted);
    yield Buffer.alloc(1024);
  }
  async function* packed(entry: Entry): AsyncGenerator<Buffer> {
    yield header(entry.name, entry.size);
    yield* entry.read();
    yield padding(entry.size);
  }
  async function* fromBase({ base, absent }: Base): AsyncGenerator<Buffer> {
    if (!absent.length) return;
    if (!NAME.test(base) || base !== plainName(base) || baseOf(base)) throw new Error('Archiwum jest uszkodzone.');
    const left = new Set(absent);
    // The place that holds the copy lends it only for the time of a call, so the call lasts until the last file is read.
    const [lent, over] = [Promise.withResolvers<Source>(), Promise.withResolvers<void>()];
    const loan = openBase(base, async (archive) => {
      lent.resolve(archive);
      await over.promise;
    }).catch((error) => {
      lent.reject(error);
      throw error;
    });
    loan.catch(() => undefined);
    try {
      for await (const entry of entriesOf(await lent.promise)) if (left.delete(entry.name)) yield* packed(entry);
    } finally {
      over.resolve();
      await loan.catch(() => undefined);
    }
    if (left.size) throw new Error('W kopii podstawowej brakuje plików tej kopii.');
  }
}
/** Files of a copy with their sizes and times, written at its beginning, or null for a copy that does not say. */
async function filesOfCopy(name: string): Promise<Map<string, string> | null> {
  for await (const entry of entriesOf(await openArchive(backupStream(name), backupPassword())))
    return entry.name === 'files.json'
      ? new Map(Object.entries(JSON.parse((await gather(entry)).toString()) as Record<string, string>))
      : null;
  return null;
}
export async function readArchive(source: Source, file: (entry: Entry, data: Stored | null) => Promise<void> | void): Promise<Stored> {
  let data: Stored | null = null;
  try {
    for await (const entry of entriesOf(source))
      if (entry.name === 'database.json') data = JSON.parse((await gather(entry)).toString()) as Stored;
      else if (entry.name === 'base.json')
        throw Object.assign(new Error('Ta kopia zawiera tylko zmiany i nie da się jej odczytać bez kopii podstawowej.'), { code: 'BASE' });
      else if (entry.name !== 'files.json') await file(entry, data);
  } catch (error) {
    // Errors of the format speak the language of zlib; those of the storage and the password say what happened.
    if (error instanceof SyntaxError || /^(Z_|ERR_STREAM|ERR_BUFFER)/.test(String((error as { code?: string }).code ?? '')))
      throw new Error('Archiwum jest uszkodzone.');
    throw error;
  }
  if (data?.format !== FORMAT) throw new Error('Archiwum nie zawiera danych albo pochodzi z innej wersji.');
  return data;
}
/** Only the data of an archive, without reading the files after it. Good for a look; before anything changes the whole archive has to be read. */
export async function storedOf(source: Source): Promise<Stored> {
  try {
    for await (const entry of entriesOf(source))
      if (entry.name === 'database.json') {
        const data = JSON.parse((await gather(entry)).toString()) as Stored;
        if (data.format === FORMAT) return data;
        break;
      }
  } catch (error) {
    if (error instanceof SyntaxError || /^(Z_|ERR_STREAM|ERR_BUFFER)/.test(String((error as { code?: string }).code ?? '')))
      throw new Error('Archiwum jest uszkodzone.');
    throw error;
  }
  throw new Error('Archiwum nie zawiera danych albo pochodzi z innej wersji.');
}
/** Place of an uploaded file, or an empty string for a name that would lead out of the folder. */
export function uploadIn(folder: string, name: string): string {
  if (!name.startsWith('uploads/')) return '';
  const target = path.resolve(folder, name.slice(8));
  return target.startsWith(folder + path.sep) ? target : '';
}
const digestOf = async (file: string): Promise<string> => {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part as Buffer);
  return hash.digest('hex');
};

const files = (dir: string, base = ''): string[] =>
  readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((item) => {
    const name = base ? `${base}/${item.name}` : item.name;
    return item.isDirectory() ? files(dir, name) : [name];
  });

/** Copies made just before a big change hold the database and only those files that the change replaces or deletes. */
export const isGuard = (name: string): boolean => /-before\.tar\.gz(\.enc)?$/.test(name);
/** Copies of the database alone, which may be made more often than those with all files. Restoring one leaves the files as they are. */
export const isDatabase = (name: string): boolean => /-database\.tar\.gz(\.enc)?$/.test(name);
export const createDatabaseCopy = (): Promise<string> => createBackup([], '', false, '-database');
const KEEP_GUARDS = 5;
/** Archives made only to carry the site somewhere else, removed as soon as it is there. */
const isPassing = (name: string): boolean => /-passing\.tar\.gz$/.test(name);
/**
 * An archive for a test copy, a trial or another server. Whoever takes it has no password to ask
 * for, so it is never encrypted; the caller removes it, and one left by a killed process goes with
 * the next copy made a day later.
 */
export const createPassing = (before?: string[]): Promise<string> => createBackup(before, '', true);
/** Deleting this many things for good counts as a big change. */
export const MANY = 5;
/**
 * Makes a way back before an import or another change of many entries at once. `lost` names the
 * uploaded files that will be replaced or deleted. A copy that cannot be made stops the change,
 * because then nobody could take it back.
 */
export async function guard(lost: string[] = []): Promise<void> {
  if (!isActive('backup') || pluginSettings('backup').guard === false) return;
  try {
    await createBackup(lost);
  } catch (error) {
    console.error('[backup]', error);
    throw new Error(
      t('Nie udało się zrobić kopii przed zmianą, więc nic nie zmieniono: {reason}', { reason: t((error as Error).message) }),
    );
  }
  for (const old of listBackups()
    .filter(({ name }) => isGuard(name))
    .slice(KEEP_GUARDS))
    rmSync(path.join(dataDir('backups'), old.name), { force: true });
}
/**
 * Writes the whole database and the uploads into one archive and returns its file name. `since`
 * names an earlier whole copy: files that have not changed from that time are then left out, and
 * the archive needs that copy to be restored. With a password in the settings the archive is
 * encrypted on its way to the disk, so its readable form never lies there.
 */
export async function createBackup(before?: string[], since = '', passing = false, kind = '-before'): Promise<string> {
  // Settled first, so nothing is read for a copy that could not be written.
  const password = passing ? '' : sealingPassword();
  for (const name of readdirSync(dataDir('backups')).filter(isPassing)) {
    const file = path.join(dataDir('backups'), name);
    if (Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > 864e5) rmSync(file, { force: true });
  }
  // Taken before the data, because a copy compares later changes with this moment.
  const created = now();
  const tables = await transaction(async () => {
    const data: Record<string, unknown[]> = {};
    for (const table of TABLES) if (!PRIVATE.includes(table)) data[table] = await all(`SELECT * FROM {${table}}`);
    return { ...data, ...(await dumpTables()) };
  });
  const content = Buffer.from(JSON.stringify({ format: FORMAT, created, tables }));
  const uploads = dataDir('uploads');
  const list = before?.filter((file) => existsSync(path.join(uploads, file))) ?? files(uploads);
  const marks = new Map<string, string>();
  if (!before)
    for (const file of list) {
      const info = await stat(path.join(uploads, file)).catch(() => null);
      if (info) marks.set(`uploads/${file}`, `${info.size}.${Math.round(info.mtimeMs)}`);
    }
  // An earlier copy that does not open, for example after a change of the password, is no base: a whole copy is made instead.
  const known =
    since && !before
      ? await filesOfCopy(since).catch((error) => {
          console.error('[backup]', error);
          return null;
        })
      : null;
  const absent = known ? [...marks].filter(([file, mark]) => known.get(file) === mark).map(([file]) => file) : [];
  const left = new Set(absent);
  function* small(name: string, value: unknown): Generator<Buffer> {
    const data = Buffer.from(JSON.stringify(value));
    yield header(name, data.length);
    yield data;
    yield padding(data.length);
  }
  async function* parts(): AsyncGenerator<Buffer> {
    if (known) yield* small('base.json', { base: plainName(since), absent } satisfies Base);
    else if (!before) yield* small('files.json', Object.fromEntries(marks));
    yield header('database.json', content.length);
    yield content;
    yield padding(content.length);
    for (const name of list.filter((file) => !left.has(`uploads/${file}`))) {
      const file = path.join(uploads, name);
      const { size } = await stat(file);
      yield header(`uploads/${name}`, size);
      if (size) yield* createReadStream(file, { end: size - 1 }) as AsyncIterable<Buffer>;
      yield padding(size);
    }
    yield Buffer.alloc(1024);
  }
  // Two copies of the same second never share a name, not even while they are being written, and the later one has the higher number, also after the earlier one is gone.
  const moment = now().slice(0, 19).replace(/[T:]/g, '-');
  let name = '';
  const turns = readdirSync(dataDir('backups'))
    .filter((file) => file.startsWith(`pressa-${moment}`))
    .map((file) => Number(/^-(\d+)/.exec(file.slice(7 + moment.length))?.[1] ?? 1));
  for (let turn = Math.max(0, ...turns) + 1; !name; turn++) {
    const free = `pressa-${moment}${turn > 1 ? `-${turn}` : ''}${passing ? '-passing' : before ? kind : known ? `-since-${plainName(since).slice(7, -7)}` : ''}.tar.gz${password ? SEALED : ''}`;
    try {
      closeSync(openSync(path.join(dataDir('backups'), `${free}.part`), 'wx', 0o600));
      name = free;
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST' || turn > 999) throw error;
    }
  }
  const target = path.join(dataDir('backups'), name);
  try {
    const packed = createGzip();
    const file = createWriteStream(`${target}.part`, { mode: 0o600 });
    await (password
      ? pipeline(Readable.from(parts()), packed, (source) => seal(source as AsyncIterable<Buffer>, password), file)
      : pipeline(Readable.from(parts()), packed, file));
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
export async function restoreBackup(archive: Source, copy?: { url: string }): Promise<void> {
  // Files wait beside the site until the whole archive has been read, so a broken one changes nothing.
  const stage = dataDir(`restore-${randomUUID()}`);
  // One left behind by a restore that was killed is of no use to anybody.
  for (const name of readdirSync(dataDir()))
    if (
      name.startsWith('restore-') &&
      path.join(dataDir(), name) !== stage &&
      Date.now() - (await stat(path.join(dataDir(), name))).mtimeMs > 86_400_000
    )
      rmSync(path.join(dataDir(), name), { recursive: true, force: true });
  const ready = new Map<string, { place: string; digest: string }>();
  let count = 0;
  try {
    const data = await readArchive(archive, async (entry) => {
      const target = uploadIn(dataDir('uploads'), entry.name);
      if (!target) return;
      const place = path.join(stage, String(count++));
      const hash = createHash('sha256');
      async function* seen(): AsyncGenerator<Buffer> {
        for await (const part of entry.read()) {
          hash.update(part);
          yield part;
        }
      }
      await pipeline(Readable.from(seen()), createWriteStream(place));
      // An archive may hold the same file twice; the later one counts.
      const earlier = ready.get(target);
      if (earlier) rmSync(earlier.place, { force: true });
      ready.set(target, { place, digest: hash.digest('hex') });
    });
    if (!data.tables.users?.some((user) => user.role === 'administrator')) throw new Error('W kopii nie ma konta administratora.');
    // Only now it is known that the archive is sound and which files it replaces. A new test copy has nothing to lose.
    if (!copy) {
      const replaced: string[] = [];
      for (const [target, { digest }] of ready)
        if (existsSync(target) && (await digestOf(target)) !== digest)
          replaced.push(path.relative(dataDir('uploads'), target).replaceAll(path.sep, '/'));
      await guard(replaced);
    }
    await restoreData(data, copy);
    for (const [target, { place, digest }] of ready) {
      mkdirSync(path.dirname(target), { recursive: true });
      // Unchanged files are left alone, and the others are swapped at once, so a running site never serves half of a file.
      if (existsSync(target) && (await digestOf(target)) === digest) continue;
      // The library may lie on another disk, where a file can only be copied.
      await rename(place, target).catch(async (error) => {
        if (error.code !== 'EXDEV') throw error;
        await copyFile(place, `${target}.part`);
        await rename(`${target}.part`, target);
      });
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  for (const name of ['cache', 'pages']) rmSync(dataDir(name), { recursive: true, force: true });
  await loadOptions();
  // A command has no plugins, so the server erases the data when it starts.
  if (!plugins().length) return;
  syncPlugins();
  await repeatErasures();
}
async function restoreData(data: Stored, copy?: { url: string }): Promise<void> {
  const place = copy ?? (isTest() ? { url: option('site_url') } : null);
  // Made before the exchange, because MariaDB ends a transaction whenever a table is made.
  const own = tablesIn(data.tables.options);
  await makeTables(own);
  // Orders, accounts and other things that came in on the live site are never replaced by those of a test copy.
  const merged = !place && isFromTest(data.tables as Tables);
  const known = erased();
  // A copy from before the encryption, or from the days of an earlier password, must not switch it off or bring that password back.
  const lock = !copy && sealsHere() ? option<Record<string, unknown>>('plugin_backup', {}).password : undefined;
  const restore = (): Promise<void> =>
    transaction(async () => {
      let tables = data.tables as Tables;
      if (merged) {
        const live: Tables = {};
        for (const table of TABLES) if (!PRIVATE.includes(table) || isKept(table)) live[table] = await all(`SELECT * FROM {${table}}`);
        tables = { ...withLive(tables, live, await dialect()), ...(await dumpTables()) };
      }
      // Every row removed asks which others point at it, which without an index reads the whole table each time. MySQL keeps such indexes by itself.
      const nested = (await dialect()) === 'mysql' ? [] : ['posts', 'terms', 'comments', 'media_folders', 'editorial_notes'];
      for (const table of nested) await run(`CREATE INDEX {${table}_restore} ON {${table}} (parent_id)`);
      for (const table of [...TABLES].reverse()) await run(`DELETE FROM {${table}}`);
      for (const table of nested) await run(`DROP INDEX {${table}_restore}`);
      for (const table of TABLES) {
        if (PRIVATE.includes(table) && !(merged && isKept(table))) continue;
        const rows = tables[table] ?? [];
        // Rows may point at others of the same table, so the links are set once all of them exist.
        if (!rows.every((row) => Object.keys(row).every((key) => /^\w+$/.test(key)))) throw new Error('Archiwum jest uszkodzone.');
        await insertMany(
          table,
          rows.map((row) => ('parent_id' in row ? { ...row, parent_id: null } : row)),
        );
        for (const row of rows)
          if (row.parent_id) await run(`UPDATE {${table}} SET parent_id = ? WHERE id = ?`, bind(row.parent_id), bind(row.id));
      }
      await fillTables(own, tables);
      await syncIds([...TABLES, ...Object.keys(own)]);
      // An older version kept these as data of its plugins.
      await moveOldData([...(data.tables.media_folders ? [] : ['mailLog' as const]), ...(data.tables.redirects ? [] : ['seo' as const])]);
      // Settled before anybody can see the restored data, so a copy never acts as the live site.
      await loadOptions();
      // A copy is often made while changes are frozen, and the site that comes out of it has to work.
      if (option('read_only')) await thaw();
      if (place) await markAsTest(place.url, data.created);
      else if (isTest()) await setOption('environment', 'production');
      await keepErased(known, data.created, !merged);
      if (lock !== undefined) {
        await setOption('plugin_backup', { ...option('plugin_backup', {}), password: lock });
        await setOption('backup_sealed', true);
      }
      // Pages kept in memory show the content from before.
      // Copies made by older versions may hold published entries without a date.
      await run("UPDATE {posts} SET published_at = created_at WHERE published_at IS NULL AND status IN ('publish', 'future')");
      if (!merged) {
        // What the copy holds as not sent may have gone out after it was made. Nothing leaves twice without a person.
        await run(
          "UPDATE {mail_log} SET status = 'failed', error = ?, next_at = NULL WHERE status IN ('retry', 'sending')",
          t('Wysyłanie zostało przerwane.'),
        );
        await setOption('restored_at', now());
      }
      await setOption('content_version', now());
    });
  await restore().catch(async (error) => {
    await loadOptions();
    throw error;
  });
}

/** Opens a sealed archive with the password; others are passed on as they are. */
export async function openArchive(source: Source, password: string): Promise<AsyncIterable<Buffer>> {
  const reader = new Reader(Buffer.isBuffer(source) ? once(source) : source);
  const start = await reader.take(8);
  if (isSealed(start) && !password) {
    await reader.stop();
    throw new Error('Ta kopia jest zaszyfrowana. Podaj do niej hasło.');
  }
  const whole = reader.rest(start);
  return isSealed(start) ? unsealStream(whole, password) : whole;
}

export interface Checked {
  created: string;
  posts: number;
  users: number;
  files: number;
  missing: number;
}
/**
 * Restores an archive for trial into an empty database in memory, away from the site, and counts
 * what came back. Throws when the archive could not be restored.
 */
export async function checkBackup(archive: Source): Promise<Checked> {
  const names = new Set<string>();
  const data = await readArchive(archive, (entry) => void names.add(entry.name));
  const { DatabaseSync: Database } = await import('node:sqlite');
  const trial = new Database(':memory:');
  try {
    const named = (sql: string): string => sql.replace(/\{(\w+)\}/g, '$1');
    trial.exec('PRAGMA foreign_keys = OFF');
    for (const step of schema('sqlite').flat()) if (typeof step === 'string') trial.exec(named(step));
    trial.exec('BEGIN');
    let written = 0;
    for (const table of TABLES)
      for (const stored of data.tables[table] ?? []) {
        // The same completion a real restore does for rows from before they had an identity.
        const row = (PORTABLE as readonly string[]).includes(table) && !stored.uuid ? { ...stored, uuid: randomUUID() } : stored;
        const keys = Object.keys(row);
        if (!keys.every((key) => /^\w+$/.test(key))) throw new Error('Archiwum jest uszkodzone.');
        trial
          .prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
          .run(...keys.map((key) => bind(row[key])));
        // Visitors of the site do not have to wait until a large copy is read.
        if (++written % 500 === 0) await new Promise((next) => setImmediate(next));
      }
    trial.exec('COMMIT');
    if (trial.prepare('PRAGMA foreign_key_check').all().length) throw new Error('W kopii brakuje danych, do których odwołują się inne.');
    const count = (sql: string): number => Number(Object.values(trial.prepare(sql).get() ?? { n: 0 })[0]);
    if (!count("SELECT COUNT(*) FROM users WHERE role = 'administrator'")) throw new Error('W kopii nie ma konta administratora.');
    const media = trial.prepare('SELECT file, stored_at FROM media').all() as { file: string; stored_at: string | null }[];
    return {
      created: data.created ?? '',
      posts: count('SELECT COUNT(*) FROM posts'),
      users: count('SELECT COUNT(*) FROM users'),
      files: media.length,
      missing: media.filter(({ file, stored_at }) => !stored_at && !names.has(`uploads/${file}`)).length,
    };
  } finally {
    trial.close();
  }
}

export const listBackups = (): { name: string; size: number; created: string }[] =>
  readdirSync(dataDir('backups'))
    .filter((name) => NAME.test(name) && !isPassing(name))
    .map((name) => {
      const info = statSync(path.join(dataDir('backups'), name));
      return { name, size: info.size, created: info.mtime.toISOString() };
    })
    .sort((a, b) => b.created.localeCompare(a.created));
export function backupFile(name: string): string {
  const file = path.join(dataDir('backups'), name);
  if (!NAME.test(name) || !existsSync(file)) throw new Error('Nie ma takiej kopii.');
  return file;
}
/** Name of the file that holds this copy here, encrypted or not; empty when there is none. */
export const localName = (name: string): string =>
  [plainName(name), plainName(name) + SEALED].find((file) => NAME.test(file) && existsSync(path.join(dataDir('backups'), file))) ?? '';
/** A copy that lies on this server, opened and put together with the one it is based on. */
export async function* openBackup(name: string, password = backupPassword()): AsyncGenerator<Buffer> {
  const own = await openArchive(backupStream(name), password);
  yield* baseOf(name) ? completed(own, openHere(password)) : own;
}
/** A copy read from the disk as it is needed, still encrypted when it is so there. */
export const backupStream = (name: string): AsyncIterable<Buffer> => createReadStream(backupFile(name)) as AsyncIterable<Buffer>;
/** Content of an archive by its full path. */
export const backupSource = (file: string): AsyncIterable<Buffer> => createReadStream(file) as AsyncIterable<Buffer>;
export const readBackup = (name: string): Promise<Buffer> => readFile(backupFile(name));
export const removeBackup = (name: string): void => rmSync(backupFile(name));
