import { createPublicKey, verify } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { version } from '../../package.json';
import { createBackup, tarEntries } from './archive.ts';
import { doAction } from './hooks.ts';
import { sendMail } from './mail.ts';
import { option, setOption } from './options.ts';
import { siteUrl } from './render.ts';
import { escapeHtml } from './util.ts';
import { t } from './i18n.ts';

export const REPOSITORY = 'Beziworld/pressa';
export const VERSION: string = version;
/** Releases are signed; a package signed with another key is never installed. */
const KEY = createPublicKey({ key: Buffer.from('MCowBQYDK2VwAyEAevNHy97ie3IiTj+mUY7FouXJMENI4FppgXSLPtVM7MM=', 'base64'), format: 'der', type: 'spki' });
const LIMIT = 200 * 1048576;

export interface Release { version: string; notes: string; url: string; published: string; archive: string; signature: string }
export interface UpdateState { checked: string; error: string; release: Release | null }

const numbers = (value: string): number[] => value.replace(/^v/, '').split('.').map(Number);
export function isNewer(candidate: string, current = VERSION): boolean {
  if (!/^v?\d+\.\d+\.\d+$/.test(candidate)) return false;
  const [a, b] = [numbers(candidate), numbers(current)];
  const index = a.findIndex((part, place) => part !== b[place]);
  return index >= 0 && a[index] > b[index];
}
/** Whether the version only differs in its last number, which is reserved for fixes. */
export const isPatch = (candidate: string, current = VERSION): boolean => isNewer(candidate, current) && numbers(candidate).slice(0, 2).join() === numbers(current).slice(0, 2).join();

/** The part of release notes written in a language. Notes without such parts are given whole. */
export function notesFor(notes: string, code: string): string {
  const parts = new Map(notes.replace(/\r\n?/g, '\n').split(/^### /m).slice(1).map((part) => [part.slice(0, part.indexOf('\n')).trim(), part.slice(part.indexOf('\n') + 1).replace(/^#+ .*$[\s\S]*/m, '').trim()]));
  return parts.get({ pl: 'Polski', de: 'Deutsch' }[code] ?? 'English') ?? parts.get('English') ?? notes.trim();
}

export const updateState = (): UpdateState => option<UpdateState>('update_state', { checked: '', error: '', release: null });
export const availableUpdate = (): Release | null => { const { release } = updateState(); return release && isNewer(release.version) ? release : null; };
/** Whether this is the package for hosting; other installations are updated with git. */
export const isPackage = (): boolean => !!home() && existsSync(path.join(home(), 'version.json'));
/** Windows keeps the files of a running program locked, so there the package is replaced by hand. */
export const canInstall = (): boolean => isPackage() && process.platform !== 'win32';
const home = (): string => process.env.PRESSA_HOME ?? '';

async function fetchFile(url: string, limit: number): Promise<Buffer> {
  if (!url.startsWith('https://')) throw new Error('Nie udało się pobrać aktualizacji.');
  const response = await fetch(url, { headers: { 'User-Agent': 'Pressa', Accept: url.startsWith('https://api.') ? 'application/vnd.github+json' : 'application/octet-stream' }, signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) throw new Error(t('GitHub odpowiedział kodem {status}.', { status: response.status }));
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > limit) throw new Error('Nie udało się pobrać aktualizacji.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** Asks the official repository for the newest release and remembers the answer. */
export async function checkUpdates(): Promise<UpdateState> {
  let state: UpdateState = { ...updateState(), checked: new Date().toISOString(), error: '' };
  try {
    const data = JSON.parse((await fetchFile(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, 5 * 1048576)).toString());
    const asset = (ending: string): string => data.assets?.find((item: any) => String(item.name).endsWith(ending))?.browser_download_url ?? '';
    state = { ...state, release: { version: String(data.tag_name).replace(/^v/, ''), notes: String(data.body ?? '').slice(0, 20_000), url: String(data.html_url), published: String(data.published_at), archive: asset('.tar.gz'), signature: asset('.tar.gz.sig') } };
  } catch (error) {
    state.error = t((error as Error).message);
  }
  await setOption('update_state', state);
  return state;
}

/** The signature covers the version too, so an old package cannot be passed off as a new one. */
export const isAuthentic = (archive: Buffer, signature: string, key = KEY): boolean => verify(null, archive, key, Buffer.from(signature.trim(), 'base64'));

/**
 * Installs the newest release: checks its signature, backs the site up, puts the new files
 * beside the current ones and swaps the folders. The launcher starts the new version with
 * the next request and returns to the previous one when it does not start.
 */
export async function installUpdate(): Promise<string> {
  const release = availableUpdate();
  if (!release) throw new Error('Pressa jest aktualna.');
  if (!canInstall()) throw new Error(isPackage() ? 'Na Windows zatrzymaj Pressę i rozpakuj nową paczkę na obecne pliki.' : 'Ta instalacja aktualizuje się przez git.');
  if (!release.archive || !release.signature) throw new Error('Wydanie nie zawiera paczki do aktualizacji.');
  const lock = path.join(home(), 'updating');
  rmSync(path.join(home(), 'next'), { recursive: true, force: true });
  try {
    mkdirSync(lock);
  } catch {
    throw new Error('Aktualizacja już trwa.');
  }
  try {
    const [archive, signature] = await Promise.all([fetchFile(release.archive, LIMIT), fetchFile(release.signature, 1024)]);
    if (!isAuthentic(archive, signature.toString())) throw new Error('Podpis paczki jest nieprawidłowy. Nic nie zmieniono.');
    const files = [...tarEntries(await promisify(gunzip)(archive, { maxOutputLength: LIMIT * 4 }))].filter((entry) => !entry.name.endsWith('/'));
    const manifest = files.find((entry) => entry.name === 'pressa-app/version.json');
    if (!manifest || JSON.parse(manifest.data.toString()).version !== release.version) throw new Error('Paczka zawiera inną wersję, niż zapowiada wydanie. Nic nie zmieniono.');
    await createBackup();
    const next = path.join(home(), 'next');
    for (const { name, data } of files) {
      const target = path.resolve(next, name);
      if (!target.startsWith(next + path.sep)) throw new Error('Archiwum jest uszkodzone.');
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
    swap(next);
  } finally {
    rmSync(lock, { recursive: true, force: true });
    rmSync(path.join(home(), 'next'), { recursive: true, force: true });
  }
  await doAction('update.installed', release.version, VERSION);
  // The answer to this request leaves first; the next one starts the new version.
  setTimeout(() => process.kill(process.pid, 'SIGTERM'), 500).unref();
  return release.version;
}
function swap(next: string): void {
  const from = path.join(next, 'pressa-app');
  const at = (name: string): string => path.join(home(), name);
  rmSync(at('previous'), { recursive: true, force: true });
  writeFileSync(at('updated'), VERSION);
  renameSync(at('app'), at('previous'));
  try {
    renameSync(path.join(from, 'app'), at('app'));
  } catch (error) {
    renameSync(at('previous'), at('app'));
    throw error;
  }
  // The owner's .htaccess and config.php stay as they are.
  for (const name of ['server.mjs', 'node.json', 'version.json']) copyFileSync(path.join(from, name), at(name));
  copyFileSync(path.join(next, 'index.php'), path.join(home(), '..', 'index.php'));
}

/** Daily task: checks for a release, installs fixes when the owner agreed to it, and announces other versions once. */
export async function dailyUpdate(): Promise<string> {
  const state = await checkUpdates();
  if (state.error) throw new Error(state.error);
  const release = availableUpdate();
  if (!release) return VERSION;
  if (option('auto_update') && isPatch(release.version) && canInstall()) return installUpdate();
  if (option('update_announced', '') !== release.version && option('admin_email')) {
    await setOption('update_announced', release.version);
    await sendMail({ to: option('admin_email'), subject: t('Pressa {version} jest gotowa do instalacji', { version: release.version }), html: `<p>${escapeHtml(t('Nowa wersja czeka na ekranie Aktualizacje:'))} <a href="${siteUrl('/admin/updates')}">${siteUrl('/admin/updates')}</a></p>` });
  }
  return release.version;
}
