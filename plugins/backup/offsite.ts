import { createHmac, randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import {
  backupFile,
  backupPassword,
  baseOf,
  checkBackup,
  completed,
  createBackup,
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
import { freshSeal, seal, SHORTEST_PASSWORD, unsealStream } from '@/core/vault';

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
  [name: string]: unknown;
}
/** What happened last, kept so that the panel can tell without asking the storage. */
export interface State {
  /** Start of watching, so a new site gets time for its first copy. */
  since?: string;
  /** `usual` is the size of the last copy that was not suspiciously small. */
  made?: { name: string; size: number; at: string; small?: boolean; usual?: number };
  sent?: { name: string; at: string; error?: string };
  checked?: { name: string; at: string; error?: string; found?: Checked };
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
  option<{ at?: string; print?: string }>('backup_server', {}).at === address(settings)
    ? (option<{ print?: string }>('backup_server', {}).print ?? '')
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

/**
 * One password for all copies: those here, once the owner asks for it, and those outside. Two of
 * them would only be easier to mix up on the day they are needed.
 */
export async function lock(password: string, again: string): Promise<void> {
  if (password.length < SHORTEST_PASSWORD) throw new Error('Hasło do kopii musi mieć co najmniej 12 znaków.');
  if (password !== again) throw new Error('Hasła nie są takie same.');
  await setOption('plugin_backup', { ...option('plugin_backup', {}), password: encrypt(password) });
  await setOption('backup_sealed', true);
}
/** New copies here stay readable from now on. The password is forgotten unless copies outside of the server still need it. */
export async function unlock(): Promise<void> {
  await setOption('backup_sealed', false);
  const settings = option<Partial<Settings>>('plugin_backup', {});
  if (!settings.offsite) await setOption('plugin_backup', { ...settings, password: '' });
}
/** The key of this installation is not a part of copies, so nobody can use the mark to guess the password. */
const lockMark = (settings: Settings): string =>
  createHmac('sha256', instanceKey())
    .update(`backup:${sealsHere() ? 1 : 0}:${decrypt(String(settings.password ?? ''))}`)
    .digest('base64url')
    .slice(0, 22);

/** In an address or a form this stands before a copy from outside, because an encrypted one here has a name of the same form. */
export const AWAY = 'away/';
export const awayIn = (name: string): string => (name.startsWith(AWAY) ? name.slice(AWAY.length) : '');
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
  const copies = all.filter(({ name }) => !isGuard(name)).sort((a, b) => orderOf(b.name).localeCompare(orderOf(a.name)));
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
export const unfinished = (): Unfinished | null => option<Unfinished | null>('backup_transfer', null);
/** Encrypts a copy on the way and sends it; one that is encrypted already goes as it is. Old ones go only after the new one has arrived. A broken transfer goes on from where it stopped. */
export async function send(settings: Settings, name: string): Promise<void> {
  if (!sends(settings)) throw new Error('Wysyłanie kopii jest wyłączone.');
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
    const where = `${settings.offsite}|${settings.offsite === 'sftp' ? `${address(settings)}|${settings.directory ?? ''}` : `${settings.endpoint}|${settings.bucket}`}|${folder}`;
    const left = unfinished();
    const known = left?.name === name && left.mark === mark && left.place === where ? left : null;
    if (left && !known && left.place === where) await place.drop(`${folder}/${awayName(left.name)}`, left);
    const begin = known ? Buffer.from(known.begin, 'base64') : freshSeal();
    const going: Going = {
      known: known ?? undefined,
      lock: Number(settings.lock_days) > 0 ? new Date(Date.now() + Number(settings.lock_days) * 864e5) : undefined,
      save: (kept) =>
        setOption('backup_transfer', {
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
      await setOption('backup_transfer', null);
      const again = freshSeal();
      await place.put(target, content(again), {
        ...going,
        known: undefined,
        save: (kept) =>
          setOption('backup_transfer', {
            ...kept,
            name,
            mark,
            begin: again.toString('base64'),
            at: now(),
            place: where,
          } satisfies Unfinished),
      });
    }
    if (unfinished()) await setOption('backup_transfer', null);
    await remember({ sent: { name, at: now() } });
    // A key without the right to delete is a good idea, so a refusal here is not a failure.
    for (const old of spare(await remoteCopies(settings).catch(() => []), Number(settings.keep_offsite) || 30, settings))
      await place.remove(`${folder}/${old.name}`).catch(() => undefined);
  } catch (error) {
    await remember({ sent: { name, at: state().sent?.at ?? '', error: t((error as Error).message) } });
    throw error;
  }
}
/** Goes on with a transfer that broke off, for two days from its last part. Tells whether there was anything to do. */
export async function finish(settings: Settings): Promise<boolean> {
  const left = unfinished();
  if (!left || !sends(settings)) return false;
  // A part arrives every few minutes at worst, so a fresh one means that the transfer is still going.
  if (Date.now() - Date.parse(left.at) < 20 * 6e4) return false;
  if (Date.now() - Date.parse(left.at) > 2 * 864e5 || !listBackups().some((copy) => copy.name === left.name)) {
    await placeOf(settings).drop(`${await folderOf(settings)}/${awayName(left.name)}`, left);
    await setOption('backup_transfer', null);
    return false;
  }
  await send(settings, left.name);
  return true;
}

/** Copies with the files, the newest first. */
const whole = () => listBackups().filter(({ name }) => !isGuard(name));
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
  if (sends(settings)) await send(settings, name);
  return name;
}

/** Tries to restore the newest copy apart from the site; the one outside of the server when copies are sent there. */
export async function tryOut(settings: Settings): Promise<Checked | null> {
  let name = '';
  try {
    const remote = settings.offsite ? (await remoteCopies(settings))[0] : undefined;
    if (settings.offsite && !remote && (state().sent?.at || !isTest())) throw new Error('W magazynie nie ma żadnej kopii.');
    const copy = remote ?? whole()[0];
    if (!copy) return null;
    name = copy.name;
    const found = await (remote ? useCopy(settings, name, checkBackup) : checkBackup(openBackup(name)));
    await remember({ checked: { name, at: now(), found }, ...(found.missing ? {} : { good: plainName(name) }) });
    return found;
  } catch (cause) {
    // Until a copy with the new password exists, the newest one opens only with the earlier password, which nobody keeps.
    const error =
      name.endsWith(SEALED) && state().lock && state().lock !== lockMark(settings)
        ? new Error('Od zmiany hasła do kopii nie powstała jeszcze nowa kopia. Utwórz ją, a potem sprawdź.', { cause })
        : (cause as Error);
    await remember({ checked: { name, at: now(), error: t(error.message) } });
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
      await setOption('backup_met', { at: address(settings), print });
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
  );
  const found = (await place.list(folder)).some((file) => file.name === name);
  await place.remove(name).catch(() => undefined);
  if (!found) throw new Error('Magazyn przyjął plik, ale go nie pokazuje. Sprawdź uprawnienia klucza do listowania.');
}

/** The key shown at the last check of the connection, when it still waits to be accepted. */
export const metPrint = (settings: Settings): string => {
  const met = option<{ at?: string; print?: string }>('backup_met', {});
  return met.at === address(settings) && met.print !== knownPrint(settings) ? (met.print ?? '') : '';
};
/** Accepts exactly the key a person has seen; one shown by the server later does not count. */
export async function acceptServer(settings: Settings, print: string): Promise<void> {
  if (!print || print !== metPrint(settings)) throw new Error('Ten odcisk nie czeka już na decyzję. Sprawdź połączenie jeszcze raz.');
  await setOption('backup_server', { at: address(settings), print });
  await setOption('backup_met', {});
}

/** The most important thing to say about copies, or null when all is well. */
export function alarm(settings: Settings, at = Date.now()): string | null {
  const { made, sent, checked, since } = state();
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
  if (sends(settings) && (sent?.error || (settings.daily && older(sent?.at || since, weekly ? 9 : 2))))
    return 'Ostatnia kopia nie trafiła poza serwer.';
  if (made?.small) return 'Ostatnia kopia jest dużo mniejsza niż zwykle. Starsze zostają. Jeśli to zamierzone, utwórz kopię ręcznie.';
  if (checked?.found?.missing) return 'W kopii brakuje plików z biblioteki.';
  if (settings.check !== false && older(checked?.at ?? since, 15))
    return 'Od ponad dwóch tygodni nikt nie sprawdził, czy kopię da się przywrócić.';
  return null;
}
