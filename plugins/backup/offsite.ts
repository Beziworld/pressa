import { createHmac, randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import {
  backupFile,
  backupPassword,
  baseOf,
  checkBackup,
  completed,
  createBackup,
  createDatabaseCopy,
  isDatabase,
  isGuard,
  listBackups,
  localName,
  LOST,
  NAME,
  backupStream,
  openBackup,
  openHere,
  plainName,
  removeBackup,
  SEALED,
  sealsHere,
  type Checked,
} from '@/core/archive';
import { now } from '@/core/db';
import { t } from '@/core/i18n';
import { decrypt, encrypt, instanceKey, isTest, option, setOption, siteAddress } from '@/core/options';
import { deleteFile, dropUpload, listFiles, putFile, useFile, type Bucket, type Sending, type StoredFile } from '@/core/s3';
import { deleteRemote, listRemote, meetServer, putRemote, useRemote, type Server } from './sftp.ts';
import { deleteDav, listDav, putDav, useDav, type Dav } from './webdav.ts';
import { freshSeal, seal, sealedSize, SHORTEST_PASSWORD, unsealStream } from '@/core/vault';

export interface Settings {
  keep: number;
  rhythm?: string;
  guard?: boolean;
  keep_days?: number;
  keep_weeks?: number;
  keep_months?: number;
  changes?: boolean;
  whole_days?: number;
  lock_days?: number;
  offsite?: string;
  host?: string;
  port?: number;
  user?: string;
  server_password?: string;
  directory?: string;
  endpoint?: string;
  region?: string;
  bucket?: string;
  folder?: string;
  key?: string;
  secret?: string;
  password?: string;
  keep_offsite?: number;
  dav?: string;
  base_rhythm?: string;
  keep_base?: number;
  /** Which place outside of the server these settings speak of: the first one, or `b` for the second. */
  slot?: '' | 'b';
  [name: string]: unknown;
}
/** What each place outside has of its own; the second one keeps it under names with `b_` in front. */
const PLACE = [
  'offsite',
  'endpoint',
  'region',
  'bucket',
  'key',
  'secret',
  'lock_days',
  'host',
  'port',
  'user',
  'server_password',
  'directory',
  'dav',
  'folder',
  'keep_offsite',
];
/** Settings of every place copies go to. The password and the time of keeping are common. */
export const placesOf = (settings: Settings): Settings[] =>
  [
    { ...settings, slot: '' as const },
    { ...settings, ...Object.fromEntries(PLACE.map((name) => [name, settings[`b_${name}`]])), slot: 'b' as const },
  ].filter((place) => place.offsite);
const own = (settings: Settings, name: string): string => (settings.slot ? `${name}_${settings.slot}` : name);
const sentAs = (settings: Settings): 'sent' | 'sent_b' => (settings.slot ? 'sent_b' : 'sent');
export const sentTo = (settings: Settings): State['sent'] => state()[sentAs(settings)];
/** What happened last, kept so that the panel can tell without asking the storage. */
export interface State {
  /** Start of watching, so a new site gets time for its first copy. */
  since?: string;
  /** `usual` is the size of the last copy that was not suspiciously small. */
  made?: { name: string; size: number; at: string; small?: boolean; usual?: number };
  sent?: { name: string; at: string; error?: string };
  /** The same for the second place. */
  sent_b?: { name: string; at: string; error?: string };
  /** The last copy of the database alone. */
  base?: { name: string; size: number; at: string; error?: string };
  checked?: { name: string; at: string; error?: string; found?: Checked; slot?: string };
  /** Name of the last copy that was restored for trial without a fault; it is never removed. */
  good?: string;
  /** Tells whether the password is still the one of the last copy, without saying anything about it. */
  lock?: string;
}
export const state = (): State => option<State>('backup_state', {});
export const remember = (part: State): Promise<void> => setOption('backup_state', { ...state(), ...part });

/** A test copy knows the same storage, so it only looks and never writes there. */
export const sends = (settings: Settings): boolean => !!settings.offsite && !isTest();
/** Most addresses name their region, and a request signed for another one is refused. */
export const regionOf = (endpoint: string): string =>
  /^https?:\/\/s3[.-]([a-z0-9-]+)\.(?!com(?:$|[/:]))/i.exec(endpoint)?.[1]?.replace(/^amazonaws$/, '') || 'us-east-1';
export function bucketOf(settings: Settings): Bucket {
  const endpoint = String(settings.endpoint ?? '');
  const place = {
    endpoint,
    region: String(settings.region || regionOf(endpoint)),
    bucket: String(settings.bucket ?? ''),
    key: String(settings.key ?? ''),
    secret: decrypt(String(settings.secret ?? '')),
  };
  if (!place.endpoint || !place.bucket || !place.key || !place.secret)
    throw new Error('Uzupełnij adres magazynu, nazwę, identyfikator klucza i klucz.');
  return place;
}
/** The key of the server is remembered together with its address, so a new address has to be met first. */
const address = (settings: Settings): string => `${String(settings.host ?? '').trim()}:${Number(settings.port) || 22}`;
export const knownPrint = (settings: Settings): string =>
  option<{ at?: string; print?: string }>(own(settings, 'backup_server'), {}).at === address(settings)
    ? (option<{ print?: string }>(own(settings, 'backup_server'), {}).print ?? '')
    : '';
function serverOf(settings: Settings): Server {
  const server = {
    host: String(settings.host ?? '').trim(),
    port: Number(settings.port) || 22,
    user: String(settings.user ?? '').trim(),
    password: decrypt(String(settings.server_password ?? '')),
    print: knownPrint(settings),
  };
  if (!server.host || !server.user || !server.password) throw new Error('Uzupełnij adres serwera, użytkownika i hasło.');
  return server;
}
/** State of a transfer in a form both kinds of places keep: parts of a file in a storage, or the name of an unfinished file on a server. */
interface Kept {
  upload?: string;
  parts?: { tag: string; sum: string }[];
  draft?: string;
}
interface Going {
  known?: Kept;
  save?: (state: Kept) => Promise<void>;
  lock?: Date;
  /** Length of the whole file, for places that want to know it from the beginning. */
  size?: number;
}
function davOf(settings: Settings): Dav {
  const place = {
    url: String(settings.dav ?? '').trim(),
    user: String(settings.user ?? '').trim(),
    password: decrypt(String(settings.server_password ?? '')),
  };
  if (!place.url || !place.user || !place.password) throw new Error('Uzupełnij adres WebDAV, użytkownika i hasło.');
  return place;
}
/** What copies need from a place outside of the server, whichever kind it is. */
interface Place {
  put(name: string, source: AsyncIterable<Buffer>, going?: Going): Promise<unknown>;
  /** Removes what is left of a transfer nobody will finish. */ drop(name: string, going: Kept): Promise<void>;
  use<T>(name: string, use: (body: AsyncIterable<Buffer>) => Promise<T>): Promise<T>;
  list(folder: string): Promise<StoredFile[]>;
  remove(name: string): Promise<void>;
}
function placeOf(settings: Settings): Place {
  if (settings.offsite === 'sftp') {
    const server = serverOf(settings);
    const wanted = String(settings.directory ?? '').trim();
    // A single slash is the root of the server, and an empty field the home folder of the account.
    const root = wanted ? `${wanted.replace(/\/+$/, '')}/` : '';
    const full = (name: string): string => `${root}${name}`;
    return {
      put: (name, source, going) =>
        putRemote(server, full(name), source, {
          known: going?.known?.draft,
          ...(going?.save ? { save: (draft) => going.save!({ draft }) } : {}),
        }),
      drop: async (_, { draft }) => {
        if (draft) await deleteRemote(server, draft).catch(() => undefined);
      },
      use: (name, use) => useRemote(server, full(name), use),
      remove: (name) => deleteRemote(server, full(name)),
      list: async (folder) => (await listRemote(server, full(folder))).map((file) => ({ ...file, name: file.name.slice(root.length) })),
    };
  }
  if (settings.offsite === 'webdav') {
    const dav = davOf(settings);
    return {
      put: (name, source, going) => putDav(dav, name, source, going?.size),
      // The protocol has no way of going on with a file, so a broken one goes from the beginning.
      drop: async () => undefined,
      use: (name, use) => useDav(dav, name, use),
      list: (folder) => listDav(dav, folder),
      remove: (name) => deleteDav(dav, name),
    };
  }
  const bucket = bucketOf(settings);
  return {
    put: (name, source, going) =>
      putFile(bucket, name, source, { known: going?.known, save: going?.save as Sending['save'], lockUntil: going?.lock }),
    drop: async (name, { upload }) => {
      if (upload) await dropUpload(bucket, name, upload);
    },
    use: (name, use) => useFile(bucket, name, use),
    list: (folder) => listFiles(bucket, `${folder}/`),
    remove: (name) => deleteFile(bucket, name),
  };
}
/** Folder of this installation. Without one in the settings it carries a random ending, so two sites never share it by accident. */
export async function folderOf(settings: Settings): Promise<string> {
  if (settings.folder)
    return (
      String(settings.folder)
        .replace(/[^\w.-]+/g, '-')
        .replace(/^[.-]+/, '') || 'pressa'
    );
  if (!option('backup_place', '')) {
    const { host, pathname } = new URL(siteAddress());
    await setOption(
      'backup_place',
      `${`${host}${pathname}`.replace(/[^\w.-]+/g, '-').replace(/^[.-]+|-+$/g, '')}-${randomBytes(4).toString('hex')}`,
    );
  }
  return option('backup_place', '');
}
export function passwordOf(settings: Settings): string {
  const password = decrypt(String(settings.password ?? ''));
  if (password.length < SHORTEST_PASSWORD) throw new Error('Hasło do kopii musi mieć co najmniej 12 znaków.');
  return password;
}

export { sealCopies as lock } from '@/core/archive';
/** New copies here stay readable from now on. The password is forgotten unless copies outside of the server still need it. */
export async function unlock(): Promise<void> {
  await setOption('backup_sealed', false);
  const settings = option<Partial<Settings>>('plugin_backup', {});
  if (!settings.offsite && !settings.b_offsite) await setOption('plugin_backup', { ...settings, password: '' });
}
/** The key of this installation is not a part of copies, so nobody can use the mark to guess the password. */
const lockMark = (settings: Settings): string =>
  createHmac('sha256', instanceKey())
    .update(`backup:${sealsHere() ? 1 : 0}:${decrypt(String(settings.password ?? ''))}`)
    .digest('base64url')
    .slice(0, 22);

/** In an address or a form this stands before a copy from outside, because an encrypted one here has a name of the same form. */
export const AWAY = 'away/';
const AWAY_B = 'away-b/';
export const awayIn = (name: string): string =>
  name.startsWith(AWAY) ? name.slice(AWAY.length) : name.startsWith(AWAY_B) ? name.slice(AWAY_B.length) : '';
export const awayAs = (place: Settings, name: string): string => `${place.slot ? AWAY_B : AWAY}${name}`;
/** Settings of the place a name with such a beginning speaks of. */
export function placeFor(settings: Settings, name: string): Settings {
  const place = placesOf(settings).find(({ slot }) => (slot === 'b') === name.startsWith(AWAY_B));
  if (!place) throw new Error('Nie ma takiej kopii.');
  return place;
}
/** Name of a copy outside of the server, where every one of them is encrypted. */
const awayName = (name: string): string => `${plainName(name)}${SEALED}`;
/** Copies of this site in the storage. Other files there are never listed nor removed. */
export async function remoteCopies(settings: Settings): Promise<StoredFile[]> {
  const folder = await folderOf(settings);
  const prefix = `${folder}/`;
  return (await placeOf(settings).list(folder))
    .map((file) => ({ ...file, name: file.name.slice(prefix.length) }))
    .filter((file) => file.name.endsWith(SEALED) && NAME.test(file.name));
}
/** Opens a copy from the storage as it arrives. It has to be sealed with the password, so a file put there by somebody else is never taken for a copy. */
export async function useCopy<T>(
  settings: Settings,
  name: string,
  use: (archive: AsyncIterable<Buffer>) => Promise<T>,
  password = passwordOf(settings),
): Promise<T> {
  if (!name.endsWith(SEALED) || !NAME.test(name)) throw new Error('Nie ma takiej kopii.');
  const open = async <R>(file: string, then: (archive: AsyncIterable<Buffer>) => Promise<R>): Promise<R> =>
    placeOf(settings).use(`${await folderOf(settings)}/${file}`, (body) => then(unsealStream(body, password)));
  // The whole copy may still lie on this server, which is quicker than bringing it back.
  return open(name, (archive) =>
    use(
      baseOf(name)
        ? completed(archive, (base, then) => (localName(base) ? openHere(password)(base, then) : open(awayName(base), then)))
        : archive,
    ),
  );
}

/** When an automatic copy is made, as cron reads it. Each names its hours, so all of them follow the clock of the site and one can take over from another. */
export const RHYTHMS: Record<string, string> = {
  hourly: '30 0-23 * * *',
  six: '30 0,6,12,18 * * *',
  daily: '30 2 * * *',
  weekly: '30 2 * * 1',
};
/** The same for copies of the database alone, at other hours, so they do not meet with whole ones. */
export const BASE_RHYTHMS: Record<string, string> = {
  hourly: '10 0-23 * * *',
  six: '10 3,9,15,21 * * *',
  daily: '10 14 * * *',
};
/** The moment is a part of the name, so copies here and in the storage are counted alike. Days are those of the site: the result reads its clock as if it were UTC. */
const momentOf = (name: string): number => {
  const [, day, hour, minute] = /^pressa-(\d{4}-\d\d-\d\d)-(\d\d)-(\d\d)/.exec(name) ?? [];
  return day
    ? Date.parse(`${new Date(`${day}T${hour}:${minute}:00Z`).toLocaleString('sv-SE', { timeZone: option('timezone') }).replace(' ', 'T')}Z`)
    : NaN;
};
/** A second copy of the same second carries a number and is the later one. */
const orderOf = (name: string): string => {
  const [, moment = '', turn = '1'] = /^pressa-(\d{4}(?:-\d\d){5})(?:-(\d+))?/.exec(name) ?? [];
  return `${moment}-${turn.padStart(3, '0')}`;
};
const PERIODS: [setting: 'keep_days' | 'keep_weeks' | 'keep_months', of: (at: number) => number | string][] = [
  ['keep_days', (at) => Math.floor(at / 864e5)],
  ['keep_weeks', (at) => Math.floor((at / 864e5 + 3) / 7)],
  ['keep_months', (at) => new Date(at).toISOString().slice(0, 7)],
];
/**
 * Copies nobody needs any more. The newest ones stay, then the last one of each day, week and month
 * for as many of them as the settings say, and always the last one known to be good. While the newest
 * looks wrong nothing is removed. Copies made before a big change have a limit of their own.
 */
export function spare<T extends { name: string }>(all: T[], keep: number, settings: Partial<Settings>): T[] {
  if (state().made?.small) return [];
  const copies = all
    .filter(({ name }) => !isGuard(name) && !isDatabase(name))
    .sort((a, b) => orderOf(b.name).localeCompare(orderOf(a.name)));
  const stay = new Set(copies.slice(0, keep));
  for (const [setting, of] of PERIODS) {
    const seen = new Set<number | string>();
    for (const copy of copies) {
      const at = momentOf(copy.name);
      if (seen.size >= (Number(settings[setting]) || 0) || Number.isNaN(at)) break;
      if (!seen.has(of(at))) {
        seen.add(of(at));
        stay.add(copy);
      }
    }
  }
  // A copy of changes is worth nothing without the one it is based on.
  const bases = new Set([...[...stay].map(({ name }) => baseOf(name)), baseOf(state().good ?? '')].filter(Boolean));
  return copies.filter((copy) => !stay.has(copy) && !bases.has(plainName(copy.name)) && plainName(copy.name) !== state().good);
}

/** Copies of the database alone have a number of their own, so frequent ones never push whole copies out. */
export const spareBases = <T extends { name: string }>(all: T[], settings: Partial<Settings>): T[] =>
  all
    .filter(({ name }) => isDatabase(name))
    .sort((a, b) => orderOf(b.name).localeCompare(orderOf(a.name)))
    .slice(Number(settings.keep_base) || 24);

/** Opens the file only when somebody starts to read, so a refused connection never leaves it open. */
async function* contentOf(name: string): AsyncGenerator<Buffer> {
  yield* backupStream(name);
}

/** A transfer that broke off. The same beginning seals the same file into the same bytes, so what has arrived still fits. */
interface Unfinished extends Kept {
  name: string;
  mark: string;
  begin: string;
  at: string;
  place: string;
}
export const unfinished = (settings: Settings = { keep: 1 }): Unfinished | null =>
  option<Unfinished | null>(own(settings, 'backup_transfer'), null);
/** Encrypts a copy on the way and sends it; one that is encrypted already goes as it is. Old ones go only after the new one has arrived. A broken transfer goes on from where it stopped. */
export async function send(settings: Settings, name: string): Promise<void> {
  if (!sends(settings)) throw new Error('Wysyłanie kopii jest wyłączone.');
  const transfer = own(settings, 'backup_transfer');
  try {
    const place = placeOf(settings);
    const folder = await folderOf(settings);
    const target = `${folder}/${awayName(name)}`;
    const content = (start: Buffer): AsyncIterable<Buffer> =>
      name.endsWith(SEALED) ? contentOf(name) : seal(contentOf(name), passwordOf(settings), start);
    const there = await remoteCopies(settings).catch(() => []);
    // Without the copy it is based on, a copy of changes could never be opened out there.
    const base = baseOf(name);
    if (base && !there.some((copy) => copy.name === awayName(base))) await send(settings, localName(base) || base);
    const { size, mtimeMs } = statSync(backupFile(name));
    const mark = `${size}.${Math.round(mtimeMs)}`;
    const where = `${settings.offsite}|${settings.offsite === 'sftp' ? `${address(settings)}|${settings.directory ?? ''}` : settings.offsite === 'webdav' ? settings.dav : `${settings.endpoint}|${settings.bucket}`}|${folder}`;
    const left = unfinished(settings);
    const known = left?.name === name && left.mark === mark && left.place === where ? left : null;
    if (left && !known && left.place === where) await place.drop(`${folder}/${awayName(left.name)}`, left);
    const begin = known ? Buffer.from(known.begin, 'base64') : freshSeal();
    const going: Going = {
      known: known ?? undefined,
      size: name.endsWith(SEALED) ? size : sealedSize(size),
      lock: Number(settings.lock_days) > 0 ? new Date(Date.now() + Number(settings.lock_days) * 864e5) : undefined,
      save: (kept) =>
        setOption(transfer, {
          ...kept,
          name,
          mark,
          begin: begin.toString('base64'),
          at: now(),
          place: where,
        } satisfies Unfinished),
    };
    try {
      await place.put(target, content(begin), going);
    } catch (error) {
      if (!known) throw error;
      // The place may have forgotten the parts, and then the file goes from the beginning.
      await place.drop(target, known);
      await setOption(transfer, null);
      const again = freshSeal();
      await place.put(target, content(again), {
        ...going,
        known: undefined,
        save: (kept) =>
          setOption(transfer, {
            ...kept,
            name,
            mark,
            begin: again.toString('base64'),
            at: now(),
            place: where,
          } satisfies Unfinished),
      });
    }
    if (unfinished(settings)) await setOption(transfer, null);
    // A database sent every hour says nothing about whole copies, so it leaves their date alone.
    await remember({ [sentAs(settings)]: { name, at: isDatabase(name) ? (sentTo(settings)?.at ?? '') : now() } });
    // A key without the right to delete is a good idea, so a refusal here is not a failure.
    const kept = await remoteCopies(settings).catch(() => []);
    for (const old of [...spare(kept, Number(settings.keep_offsite) || 30, settings), ...spareBases(kept, settings)])
      await place.remove(`${folder}/${old.name}`).catch(() => undefined);
  } catch (error) {
    await remember({ [sentAs(settings)]: { name, at: sentTo(settings)?.at ?? '', error: t((error as Error).message) } });
    throw error;
  }
}
/** Sends a copy to every place. One that fails does not stop the others. */
export async function sendAll(settings: Settings, name: string): Promise<void> {
  const faults: unknown[] = [];
  for (const place of placesOf(settings)) await send(place, name).catch((error) => faults.push(error));
  if (faults.length) throw faults[0];
}
/** Goes on with a transfer that broke off, for two days from its last part. Tells whether there was anything to do. */
export async function finish(settings: Settings): Promise<boolean> {
  const left = unfinished(settings);
  if (!left || !sends(settings)) return false;
  // A part arrives every few minutes at worst, so a fresh one means that the transfer is still going.
  if (Date.now() - Date.parse(left.at) < 20 * 6e4) return false;
  if (Date.now() - Date.parse(left.at) > 2 * 864e5 || !listBackups().some((copy) => copy.name === left.name)) {
    await placeOf(settings).drop(`${await folderOf(settings)}/${awayName(left.name)}`, left);
    await setOption(own(settings, 'backup_transfer'), null);
    return false;
  }
  await send(settings, left.name);
  return true;
}

/** Copies with the files, the newest first. */
const whole = () => listBackups().filter(({ name }) => !isGuard(name) && !isDatabase(name));
/** The whole copy new changes are counted from, or an empty string when it is time for the next one. */
function baseFor(settings: Settings): string {
  const last = whole().find(({ name }) => !baseOf(name));
  return last && Date.now() - Date.parse(last.created) < (Number(settings.whole_days) || 7) * 864e5 ? last.name : '';
}
/**
 * Makes a copy, removes the oldest ones and sends the new one away when that is switched on.
 * A copy much smaller than usual means that something may be missing; one made by hand is taken as the new usual size.
 */
export async function make(settings: Settings, byHand = false): Promise<string> {
  const usual = state().made?.usual ?? whole().find((copy) => !baseOf(copy.name))?.size ?? 0;
  // A copy and the one it is based on have to open with the same password, so a new password begins with a whole copy.
  const mark = lockMark(settings);
  const since = settings.changes && !byHand && state().lock === mark ? baseFor(settings) : '';
  const name = await createBackup(undefined, since);
  const { size } = listBackups().find((copy) => copy.name === name)!;
  // Only copies of the same kind can be compared.
  const small = !byHand && !baseOf(name) && usual > 200_000 && size < usual / 2;
  await remember({ made: { name, size, at: now(), small, usual: small || baseOf(name) ? usual : size }, lock: mark });
  for (const old of spare(listBackups(), Number(settings.keep) || 7, settings)) removeBackup(old.name);
  if (placesOf(settings).some(sends)) await sendAll(settings, name);
  return name;
}
/** Makes a copy of the database alone and sends it like any other. */
export async function makeDatabase(settings: Settings): Promise<string> {
  let name = '';
  try {
    name = await createDatabaseCopy();
    const { size } = listBackups().find((copy) => copy.name === name)!;
    await remember({ base: { name, size, at: now() } });
  } catch (error) {
    await remember({ base: { name: '', size: 0, at: '', ...state().base, error: t((error as Error).message) } });
    throw error;
  }
  for (const old of spareBases(listBackups(), settings)) removeBackup(old.name);
  if (placesOf(settings).some(sends)) await sendAll(settings, name);
  return name;
}

/**
 * Tries to restore the newest copy apart from the site; one outside of the server when copies are
 * sent there. Two places take turns, so a fault of either comes out in two weeks.
 */
export async function tryOut(all: Settings): Promise<Checked | null> {
  const places = placesOf(all);
  const settings = places.find(({ slot }) => slot !== (state().checked?.slot ?? 'b')) ?? places[0] ?? all;
  const slot = settings.slot ?? '';
  let name = '';
  try {
    const remote = settings.offsite ? (await remoteCopies(settings)).find((copy) => !isDatabase(copy.name)) : undefined;
    if (settings.offsite && !remote && (sentTo(settings)?.at || !isTest())) throw new Error('W magazynie nie ma żadnej kopii.');
    const copy = remote ?? whole()[0];
    if (!copy) return null;
    name = copy.name;
    const found = await (remote ? useCopy(settings, name, checkBackup) : checkBackup(openBackup(name)));
    await remember({ checked: { name, at: now(), found, slot }, ...(found.missing ? {} : { good: plainName(name) }) });
    return found;
  } catch (cause) {
    // Until a copy with the new password exists, the newest one opens only with the earlier password, which nobody keeps.
    const error =
      name.endsWith(SEALED) && state().lock && state().lock !== lockMark(settings)
        ? new Error('Od zmiany hasła do kopii nie powstała jeszcze nowa kopia. Utwórz ją, a potem sprawdź.', { cause })
        : (cause as Error);
    await remember({ checked: { name, at: now(), error: t(error.message), slot } });
    throw error;
  }
}

/**
 * Writes a small file and looks for it, which is all that sending needs. A test copy only looks.
 * A server gets the password only after somebody has accepted the fingerprint of its key.
 */
export async function tryConnection(settings: Settings): Promise<void> {
  passwordOf(settings);
  if (settings.offsite === 'sftp') {
    const server = serverOf(settings);
    const print = await meetServer(server);
    if (print !== server.print) {
      await setOption(own(settings, 'backup_met'), { at: address(settings), print });
      throw new Error(
        server.print
          ? t(
              'Serwer przedstawia się innym kluczem niż wcześniej. Ktoś mógł się pod niego podszyć albo serwer został wymieniony. Nowy odcisk: {print}',
              { print },
            )
          : t('Porównaj odcisk klucza serwera z podanym przez hosting i go zaakceptuj: {print}', { print }),
      );
    }
  }
  const place = placeOf(settings);
  const folder = await folderOf(settings);
  if (isTest()) return void (await place.list(folder));
  const name = `${folder}/pressa-connection.txt`;
  await place.put(
    name,
    (async function* () {
      yield Buffer.from('Pressa');
    })(),
    { size: 6 },
  );
  const found = (await place.list(folder)).some((file) => file.name === name);
  await place.remove(name).catch(() => undefined);
  if (!found) throw new Error('Magazyn przyjął plik, ale go nie pokazuje. Sprawdź uprawnienia klucza do listowania.');
}

/** The key shown at the last check of the connection, when it still waits to be accepted. */
export const metPrint = (settings: Settings): string => {
  const met = option<{ at?: string; print?: string }>(own(settings, 'backup_met'), {});
  return met.at === address(settings) && met.print !== knownPrint(settings) ? (met.print ?? '') : '';
};
/** Accepts exactly the key a person has seen; one shown by the server later does not count. */
export async function acceptServer(settings: Settings, print: string): Promise<void> {
  if (!print || print !== metPrint(settings)) throw new Error('Ten odcisk nie czeka już na decyzję. Sprawdź połączenie jeszcze raz.');
  await setOption(own(settings, 'backup_server'), { at: address(settings), print });
  await setOption(own(settings, 'backup_met'), {});
}

/** The most important thing to say about copies, or null when all is well. */
export function alarm(settings: Settings, at = Date.now()): string | null {
  const { made, base, checked, since } = state();
  const older = (moment: string | undefined, days: number): boolean => !!moment && at - Date.parse(moment) > days * 864e5;
  if (sealsHere() && !backupPassword()) return LOST;
  if (checked?.error) return 'Próbne przywrócenie kopii się nie udało. Sprawdź to, zanim kopia będzie potrzebna.';
  const weekly = settings.rhythm === 'weekly';
  if (
    settings.daily &&
    ['hourly', 'six'].includes(settings.rhythm ?? '') &&
    older(made?.at ?? since, settings.rhythm === 'six' ? 0.75 : 0.25)
  )
    return 'Kopie nie powstają tak często, jak mówi plan.';
  if (settings.daily && older(made?.at ?? since, weekly ? 9 : 2)) {
    if (weekly) return 'Od ponad tygodnia nie powstała nowa kopia.';
    return 'Od ponad dwóch dni nie powstała nowa kopia.';
  }
  for (const place of placesOf(settings)) {
    const sent = sentTo(place);
    // A place added later gets its time from the first copy sent there.
    if (sends(place) && (sent?.error || (settings.daily && older(sent?.at || (place.slot ? '' : since), weekly ? 9 : 2))))
      return place.slot ? 'Ostatnia kopia nie trafiła do drugiego miejsca.' : 'Ostatnia kopia nie trafiła poza serwer.';
  }
  if (
    settings.base_rhythm &&
    (base?.error || older(base?.at, settings.base_rhythm === 'daily' ? 2 : settings.base_rhythm === 'six' ? 0.75 : 0.25))
  )
    return 'Kopie samej bazy nie powstają tak często, jak mówi plan.';
  if (made?.small) return 'Ostatnia kopia jest dużo mniejsza niż zwykle. Starsze zostają. Jeśli to zamierzone, utwórz kopię ręcznie.';
  if (checked?.found?.missing) return 'W kopii brakuje plików z biblioteki.';
  if (settings.check !== false && older(checked?.at ?? since, 15))
    return 'Od ponad dwóch tygodni nikt nie sprawdził, czy kopię da się przywrócić.';
  return null;
}
