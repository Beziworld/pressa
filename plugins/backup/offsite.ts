import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { backupFile, checkBackup, createBackup, listBackups, NAME, readBackup, removeBackup, type Checked } from '@/core/archive';
import { now } from '@/core/db';
import { t } from '@/core/i18n';
import { decrypt, isTest, option, setOption, siteAddress } from '@/core/options';
import { deleteFile, getFile, listFiles, putFile, type Bucket, type StoredFile } from '@/core/s3';
import { deleteRemote, getRemote, listRemote, meetServer, putRemote, type Server } from './sftp.ts';
import { seal, SHORTEST_PASSWORD, unseal } from '@/core/vault';

export interface Settings { keep: number; offsite?: string; host?: string; port?: number; user?: string; server_password?: string; directory?: string; endpoint?: string; region?: string; bucket?: string; folder?: string; key?: string; secret?: string; password?: string; keep_offsite?: number; [name: string]: unknown }
/** What happened last, kept so that the panel can tell without asking the storage. */
export interface State {
  /** Start of watching, so a new site gets time for its first copy. */
  since?: string;
  /** `usual` is the size of the last copy that was not suspiciously small. */
  made?: { name: string; size: number; at: string; small?: boolean; usual?: number };
  sent?: { name: string; at: string; error?: string };
  checked?: { name: string; at: string; error?: string; skipped?: boolean; found?: Checked };
  /** Name of the last copy that was restored for trial without a fault; it is never removed. */
  good?: string;
}
export const state = (): State => option<State>('backup_state', {});
export const remember = (part: State): Promise<void> => setOption('backup_state', { ...state(), ...part });

/** A test copy knows the same storage, so it only looks and never writes there. */
export const sends = (settings: Settings): boolean => !!settings.offsite && !isTest();
/** Most addresses name their region, and a request signed for another one is refused. */
export const regionOf = (endpoint: string): string => /^https?:\/\/s3[.-]([a-z0-9-]+)\.(?!com(?:$|[/:]))/i.exec(endpoint)?.[1]?.replace(/^amazonaws$/, '') || 'us-east-1';
export function bucketOf(settings: Settings): Bucket {
  const endpoint = String(settings.endpoint ?? '');
  const place = { endpoint, region: String(settings.region || regionOf(endpoint)), bucket: String(settings.bucket ?? ''), key: String(settings.key ?? ''), secret: decrypt(String(settings.secret ?? '')) };
  if (!place.endpoint || !place.bucket || !place.key || !place.secret) throw new Error('Uzupełnij adres magazynu, nazwę, identyfikator klucza i klucz.');
  return place;
}
/** The key of the server is remembered together with its address, so a new address has to be met first. */
const address = (settings: Settings): string => `${String(settings.host ?? '').trim()}:${Number(settings.port) || 22}`;
export const knownPrint = (settings: Settings): string => option<{ at?: string; print?: string }>('backup_server', {}).at === address(settings) ? option<{ print?: string }>('backup_server', {}).print ?? '' : '';
function serverOf(settings: Settings): Server {
  const server = { host: String(settings.host ?? '').trim(), port: Number(settings.port) || 22, user: String(settings.user ?? '').trim(), password: decrypt(String(settings.server_password ?? '')), print: knownPrint(settings) };
  if (!server.host || !server.user || !server.password) throw new Error('Uzupełnij adres serwera, użytkownika i hasło.');
  return server;
}
/** What copies need from a place outside of the server, whichever kind it is. */
interface Place { put(name: string, source: AsyncIterable<Buffer>): Promise<unknown>; get(name: string): Promise<Buffer>; list(folder: string): Promise<StoredFile[]>; remove(name: string): Promise<void> }
function placeOf(settings: Settings): Place {
  if (settings.offsite === 'sftp') {
    const server = serverOf(settings);
    const wanted = String(settings.directory ?? '').trim();
    // A single slash is the root of the server, and an empty field the home folder of the account.
    const root = wanted ? `${wanted.replace(/\/+$/, '')}/` : '';
    const full = (name: string): string => `${root}${name}`;
    return {
      put: (name, source) => putRemote(server, full(name), source), get: (name) => getRemote(server, full(name)), remove: (name) => deleteRemote(server, full(name)),
      list: async (folder) => (await listRemote(server, full(folder))).map((file) => ({ ...file, name: file.name.slice(root.length) })),
    };
  }
  const bucket = bucketOf(settings);
  return { put: (name, source) => putFile(bucket, name, source), get: (name) => getFile(bucket, name), list: (folder) => listFiles(bucket, `${folder}/`), remove: (name) => deleteFile(bucket, name) };
}
/** Folder of this installation. Without one in the settings it carries a random ending, so two sites never share it by accident. */
export async function folderOf(settings: Settings): Promise<string> {
  if (settings.folder) return String(settings.folder).replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '') || 'pressa';
  if (!option('backup_place', '')) { const { host, pathname } = new URL(siteAddress()); await setOption('backup_place', `${`${host}${pathname}`.replace(/[^\w.-]+/g, '-').replace(/^[.-]+|-+$/g, '')}-${randomBytes(4).toString('hex')}`); }
  return option('backup_place', '');
}
export function passwordOf(settings: Settings): string {
  const password = decrypt(String(settings.password ?? ''));
  if (password.length < SHORTEST_PASSWORD) throw new Error('Hasło do kopii musi mieć co najmniej 12 znaków.');
  return password;
}

const ENDING = '.enc';
/** Copies of this site in the storage. Other files there are never listed nor removed. */
export async function remoteCopies(settings: Settings): Promise<StoredFile[]> {
  const folder = await folderOf(settings);
  const prefix = `${folder}/`;
  return (await placeOf(settings).list(folder)).map((file) => ({ ...file, name: file.name.slice(prefix.length) })).filter((file) => file.name.endsWith(ENDING) && NAME.test(file.name.slice(0, -ENDING.length)));
}
/** Reads a copy from the storage. It has to be sealed with the password, so a file put there by somebody else is never taken for a copy. */
export async function readRemote(settings: Settings, name: string, password = passwordOf(settings)): Promise<Buffer> {
  if (!name.endsWith(ENDING) || !NAME.test(name.slice(0, -ENDING.length))) throw new Error('Nie ma takiej kopii.');
  return unseal(await placeOf(settings).get(`${await folderOf(settings)}/${name}`), password);
}

/** Copies beyond the limit, without the last one known to be good. While the newest looks wrong nothing is removed. */
const spare = <T extends { name: string }>(copies: T[], keep: number): T[] => (state().made?.small ? [] : copies.slice(keep).filter((copy) => copy.name.replace(/\.enc$/, '') !== state().good));

/** Opens the file only when somebody starts to read, so a refused connection never leaves it open. */
async function* contentOf(name: string): AsyncGenerator<Buffer> { yield* createReadStream(backupFile(name)) as AsyncIterable<Buffer>; }

/** Encrypts a copy on the way and sends it. Old ones go only after the new one has arrived. */
export async function send(settings: Settings, name: string): Promise<void> {
  if (!sends(settings)) throw new Error('Wysyłanie kopii jest wyłączone.');
  try {
    const place = placeOf(settings);
    const folder = await folderOf(settings);
    await place.put(`${folder}/${name}${ENDING}`, seal(contentOf(name), passwordOf(settings)));
    await remember({ sent: { name, at: now() } });
    // A key without the right to delete is a good idea, so a refusal here is not a failure.
    for (const old of spare(await remoteCopies(settings).catch(() => []), Number(settings.keep_offsite) || 30)) await place.remove(`${folder}/${old.name}`).catch(() => undefined);
  } catch (error) {
    await remember({ sent: { name, at: state().sent?.at ?? '', error: t((error as Error).message) } });
    throw error;
  }
}

/**
 * Makes a copy, removes the oldest ones and sends the new one away when that is switched on.
 * A copy much smaller than usual means that something may be missing; one made by hand is taken as the new usual size.
 */
export async function make(settings: Settings, byHand = false): Promise<string> {
  const usual = state().made?.usual ?? listBackups()[0]?.size ?? 0;
  const name = await createBackup();
  const { size } = listBackups().find((copy) => copy.name === name)!;
  const small = !byHand && usual > 200_000 && size < usual / 2;
  await remember({ made: { name, size, at: now(), small, usual: small ? usual : size } });
  for (const old of spare(listBackups(), Number(settings.keep) || 7)) removeBackup(old.name);
  if (sends(settings)) await send(settings, name);
  return name;
}

/** The trial holds the whole copy in memory, so one larger than this waits for the command line instead of slowing the site down. */
const LARGEST = 150 * 1024 * 1024;
/** Tries to restore the newest copy apart from the site; the one outside of the server when copies are sent there. */
export async function tryOut(settings: Settings): Promise<Checked | null> {
  let name = '';
  try {
    const remote = settings.offsite ? (await remoteCopies(settings))[0] : undefined;
    if (settings.offsite && !remote && (state().sent?.at || !isTest())) throw new Error('W magazynie nie ma żadnej kopii.');
    const copy = remote ?? listBackups()[0];
    if (!copy) return null;
    name = copy.name;
    if (copy.size > LARGEST) { await remember({ checked: { name, at: now(), skipped: true } }); return null; }
    const found = await checkBackup(remote ? await readRemote(settings, name) : await readBackup(name));
    await remember({ checked: { name, at: now(), found }, ...(found.missing ? {} : { good: name.replace(/\.enc$/, '') }) });
    return found;
  } catch (error) {
    await remember({ checked: { name, at: now(), error: t((error as Error).message) } });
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
      throw new Error(server.print
        ? t('Serwer przedstawia się innym kluczem niż wcześniej. Ktoś mógł się pod niego podszyć albo serwer został wymieniony. Nowy odcisk: {print}', { print })
        : t('Porównaj odcisk klucza serwera z podanym przez hosting i go zaakceptuj: {print}', { print }));
    }
  }
  const place = placeOf(settings);
  const folder = await folderOf(settings);
  if (isTest()) return void (await place.list(folder));
  const name = `${folder}/pressa-connection.txt`;
  await place.put(name, (async function* () { yield Buffer.from('Pressa'); })());
  const found = (await place.list(folder)).some((file) => file.name === name);
  await place.remove(name).catch(() => undefined);
  if (!found) throw new Error('Magazyn przyjął plik, ale go nie pokazuje. Sprawdź uprawnienia klucza do listowania.');
}

/** The key shown at the last check of the connection, when it still waits to be accepted. */
export const metPrint = (settings: Settings): string => { const met = option<{ at?: string; print?: string }>('backup_met', {}); return met.at === address(settings) && met.print !== knownPrint(settings) ? met.print ?? '' : ''; };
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
  if (checked?.error) return 'Próbne przywrócenie kopii się nie udało. Sprawdź to, zanim kopia będzie potrzebna.';
  if (settings.daily && older(made?.at ?? since, 2)) return 'Od ponad dwóch dni nie powstała nowa kopia.';
  if (sends(settings) && (sent?.error || (settings.daily && older(sent?.at || since, 2)))) return 'Ostatnia kopia nie trafiła poza serwer.';
  if (made?.small) return 'Ostatnia kopia jest dużo mniejsza niż zwykle. Starsze zostają. Jeśli to zamierzone, utwórz kopię ręcznie.';
  if (checked?.found?.missing) return 'W kopii brakuje plików z biblioteki.';
  if (settings.check !== false && older(checked?.at ?? since, 15)) return 'Od ponad dwóch tygodni nikt nie sprawdził, czy kopię da się przywrócić.';
  return null;
}
