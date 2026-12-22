import { createReadStream } from 'node:fs';
import { backupFile, checkBackup, createBackup, listBackups, NAME, openArchive, readBackup, removeBackup, type Checked } from '@/core/archive';
import { now } from '@/core/db';
import { t } from '@/core/i18n';
import { decrypt, isTest, option, setOption, siteAddress } from '@/core/options';
import { deleteFile, getFile, listFiles, putFile, type Bucket, type StoredFile } from '@/core/s3';
import { seal, SHORTEST_PASSWORD } from '@/core/vault';

export interface Settings { keep: number; offsite?: boolean; endpoint?: string; region?: string; bucket?: string; folder?: string; key?: string; secret?: string; password?: string; keep_offsite?: number; [name: string]: unknown }
/** What happened last, kept so that the panel can tell without asking the storage. */
export interface State {
  made?: { name: string; size: number; at: string; small?: boolean };
  sent?: { name: string; at: string; error?: string };
  checked?: { name: string; at: string; error?: string; found?: Checked };
}
export const state = (): State => option<State>('backup_state', {});
const remember = (part: State): Promise<void> => setOption('backup_state', { ...state(), ...part });

/** A test copy knows the same storage, so it only looks and never writes there. */
export const sends = (settings: Settings): boolean => !!settings.offsite && !isTest();
export function bucketOf(settings: Settings): Bucket {
  const place = { endpoint: String(settings.endpoint ?? ''), region: String(settings.region || 'auto'), bucket: String(settings.bucket ?? ''), key: String(settings.key ?? ''), secret: decrypt(String(settings.secret ?? '')) };
  if (!place.endpoint || !place.bucket || !place.key || !place.secret) throw new Error('Uzupełnij adres magazynu, nazwę, identyfikator klucza i klucz.');
  return place;
}
const folderOf = (settings: Settings): string => String(settings.folder || new URL(siteAddress()).host).replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '') || 'pressa';
export function passwordOf(settings: Settings): string {
  const password = decrypt(String(settings.password ?? ''));
  if (password.length < SHORTEST_PASSWORD) throw new Error('Hasło do kopii musi mieć co najmniej 12 znaków.');
  return password;
}

const ENDING = '.enc';
/** Copies of this site in the storage. Other files there are never listed nor removed. */
export async function remoteCopies(settings: Settings): Promise<StoredFile[]> {
  const prefix = `${folderOf(settings)}/`;
  return (await listFiles(bucketOf(settings), prefix)).map((file) => ({ ...file, name: file.name.slice(prefix.length) })).filter((file) => file.name.endsWith(ENDING) && NAME.test(file.name.slice(0, -ENDING.length)));
}
export async function readRemote(settings: Settings, name: string): Promise<Buffer> {
  if (!name.endsWith(ENDING) || !NAME.test(name.slice(0, -ENDING.length))) throw new Error('Nie ma takiej kopii.');
  return getFile(bucketOf(settings), `${folderOf(settings)}/${name}`);
}

/** Encrypts a copy on the way and sends it. Old ones go only after the new one has arrived. */
export async function send(settings: Settings, name: string): Promise<void> {
  try {
    const place = bucketOf(settings);
    await putFile(place, `${folderOf(settings)}/${name}${ENDING}`, seal(createReadStream(backupFile(name)) as AsyncIterable<Buffer>, passwordOf(settings)));
    await remember({ sent: { name, at: now() } });
    // A key without the right to delete is a good idea, so a refusal here is not a failure.
    for (const old of (await remoteCopies(settings).catch(() => [])).slice(Number(settings.keep_offsite) || 30)) await deleteFile(place, `${folderOf(settings)}/${old.name}`).catch(() => undefined);
  } catch (error) {
    await remember({ sent: { ...state().sent, name, at: state().sent?.at ?? '', error: t((error as Error).message) } });
    throw error;
  }
}

/** Makes a copy, removes the oldest ones and sends the new one away when that is switched on. */
export async function make(settings: Settings): Promise<string> {
  const before = listBackups()[0];
  const name = await createBackup();
  const [made] = listBackups().filter((copy) => copy.name === name);
  // A copy much smaller than the one before usually means that something is missing.
  await remember({ made: { name, size: made.size, at: now(), small: !!before && before.size > 200_000 && made.size < before.size / 2 } });
  for (const old of listBackups().slice(Number(settings.keep) || 7)) removeBackup(old.name);
  if (sends(settings)) await send(settings, name);
  return name;
}

/** Tries to restore the newest copy apart from the site; the one outside of the server when there is one. */
export async function tryOut(settings: Settings): Promise<Checked | null> {
  let name = '';
  try {
    const remote = settings.offsite ? (await remoteCopies(settings))[0] : undefined;
    name = remote?.name ?? listBackups()[0]?.name ?? '';
    if (!name) return null;
    const found = await checkBackup(remote ? await openArchive(await readRemote(settings, name), passwordOf(settings)) : await readBackup(name));
    await remember({ checked: { name, at: now(), found } });
    return found;
  } catch (error) {
    await remember({ checked: { name, at: now(), error: t((error as Error).message) } });
    throw error;
  }
}

/** Writes a small file and looks for it, which is all that sending needs. */
export async function tryConnection(settings: Settings): Promise<void> {
  const place = bucketOf(settings);
  passwordOf(settings);
  const name = `${folderOf(settings)}/pressa-connection.txt`;
  await putFile(place, name, (async function* () { yield Buffer.from('Pressa'); })());
  const found = (await listFiles(place, name)).length > 0;
  await deleteFile(place, name).catch(() => undefined);
  if (!found) throw new Error('Magazyn przyjął plik, ale go nie pokazuje. Sprawdź uprawnienia klucza do listowania.');
}

/** The most important thing to say about copies, or null when all is well. */
export function alarm(settings: Settings, at = Date.now()): string | null {
  const { made, sent, checked } = state();
  if (checked?.error) return 'Próbne przywrócenie kopii się nie udało. Sprawdź to, zanim kopia będzie potrzebna.';
  if (sends(settings) && sent?.error) return 'Ostatnia kopia nie trafiła poza serwer.';
  if (settings.daily && made && at - Date.parse(made.at) > 2 * 864e5) return 'Od ponad dwóch dni nie powstała nowa kopia.';
  if (made?.small) return 'Ostatnia kopia jest dużo mniejsza od poprzedniej.';
  return null;
}
