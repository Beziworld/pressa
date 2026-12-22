import { createPublicKey, verify } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import packed from '../../package.json' with { type: 'json' };
import { createBackup, tarEntries } from './archive.ts';
import { doAction } from './hooks.ts';
import { sendMail } from './mail.ts';
import { option, setOption } from './options.ts';
import { siteUrl } from './render.ts';
import { escapeHtml } from './util.ts';
import { t } from './i18n.ts';

export const REPOSITORY = 'Beziworld/pressa';
export const VERSION: string = packed.version;
/** Releases are signed; a package signed with another key is never installed. */
const KEY = createPublicKey({ key: Buffer.from('MCowBQYDK2VwAyEAevNHy97ie3IiTj+mUY7FouXJMENI4FppgXSLPtVM7MM=', 'base64'), format: 'der', type: 'spki' });
const LIMIT = 200 * 1048576;

export interface Release { version: string; notes: string; url: string; published: string; archive: string; signature: string }
export interface UpdateState { checked: string; error: string; releases: Release[] }

interface Parts { line: [number, number]; patch: number; stage: number; round: number }
const STAGES = ['dev', 'beta', 'rc'];
/** Reads a version such as 1.2.3, 1.2.0-rc.1 or 1.3.0-dev. A finished version stands above its own test versions. */
export function parseVersion(value: string): Parts | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-(dev|beta|rc)(?:\.(\d+))?)?$/.exec(value);
  return match && { line: [Number(match[1]), Number(match[2])], patch: Number(match[3]), stage: match[4] ? STAGES.indexOf(match[4]) : STAGES.length, round: Number(match[5] ?? 0) };
}
export function compareVersions(a: string, b: string): number {
  const [left, right] = [parseVersion(a), parseVersion(b)];
  if (!left || !right) return 0;
  const [x, y] = [left, right].map((item) => [...item.line, item.patch, item.stage, item.round]);
  const index = x.findIndex((part, place) => part !== y[place]);
  return index < 0 ? 0 : x[index] - y[index];
}
export const isNewer = (candidate: string, current = VERSION): boolean => compareVersions(candidate, current) > 0;
/** The first two numbers, which name a line of versions. Only fixes appear within a line. */
export const lineOf = (value: string): string => parseVersion(value)?.line.join('.') ?? '';
export const isTestVersion = (value: string): boolean => (parseVersion(value)?.stage ?? 0) < STAGES.length;

export interface Offers { /** Newest fix of the installed line. */ fix: Release | null; /** Newest version of a higher line. */ next: Release | null; /** Everything the higher version brings, newest first. */ passed: Release[] }
/**
 * Splits newer releases into fixes of the installed line and new versions. Fixes may be installed
 * without a second thought, while moving to a higher line is always a decision of the owner.
 */
export function sortReleases(releases: Release[], current = VERSION, tests = false): Offers {
  const line = lineOf(current);
  const newer = releases.filter((item) => isNewer(item.version, current)).sort((a, b) => compareVersions(b.version, a.version));
  // Whoever runs a test version gets the next ones of the same line and, above all, the finished one.
  const fix = newer.find((item) => lineOf(item.version) === line && (tests || isTestVersion(current) || !isTestVersion(item.version))) ?? null;
  const higher = newer.filter((item) => lineOf(item.version) !== line && (tests || !isTestVersion(item.version)));
  const next = higher[0] ?? null;
  return { fix, next, passed: higher.filter((item) => item === next || !isTestVersion(item.version)) };
}

/** The part of release notes written in a language. Notes without such parts are given whole. */
export function notesFor(notes: string, code: string): string {
  const parts = new Map(notes.replace(/\r\n?/g, '\n').split(/^### /m).slice(1).map((part) => [part.slice(0, part.indexOf('\n')).trim(), part.slice(part.indexOf('\n') + 1).replace(/^#+ .*$[\s\S]*/m, '').trim()]));
  return parts.get({ pl: 'Polski', de: 'Deutsch' }[code] ?? 'English') ?? parts.get('English') ?? notes.trim();
}

export const updateState = (): UpdateState => ({ checked: '', error: '', releases: [], ...option<Partial<UpdateState>>('update_state', {}) });
export const updateOffers = (): Offers => sortReleases(updateState().releases, VERSION, option('update_tests'));
/** Whether the owner chose to stay below the offered version. The next line asks again. */
export const isDeclined = (release: Release | null): boolean => !!release && option('update_declined') === lineOf(release.version);
/** What the panel should draw attention to. */
export const availableUpdate = (): Release | null => { const { fix, next } = updateOffers(); return fix ?? (isDeclined(next) ? null : next); };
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

const read = (data: any): Release => {
  const asset = (ending: string): string => data.assets?.find((item: any) => String(item.name).endsWith(ending))?.browser_download_url ?? '';
  return { version: String(data.tag_name).replace(/^v/, ''), notes: String(data.body ?? '').slice(0, 12_000), url: String(data.html_url), published: String(data.published_at), archive: asset('.tar.gz'), signature: asset('.tar.gz.sig') };
};
/** Asks the official repository for its releases and remembers those above the installed version. */
export async function checkUpdates(): Promise<UpdateState> {
  let state: UpdateState = { ...updateState(), checked: new Date().toISOString(), error: '' };
  try {
    const data = JSON.parse((await fetchFile(`https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`, 10 * 1048576)).toString());
    if (!Array.isArray(data)) throw new Error('Nie udało się pobrać aktualizacji.');
    state = { ...state, releases: data.filter((item) => !item.draft && parseVersion(String(item.tag_name))).map(read).filter((item) => isNewer(item.version)).slice(0, 40) };
  } catch (error) {
    state.error = t((error as Error).message);
  }
  await setOption('update_state', state);
  return state;
}

/** The signature covers the version too, so an old package cannot be passed off as a new one. */
export const isAuthentic = (archive: Buffer, signature: string, key = KEY): boolean => verify(null, archive, key, Buffer.from(signature.trim(), 'base64'));

/**
 * Installs an offered release: checks its signature, backs the site up, puts the new files
 * beside the current ones and swaps the folders. The launcher starts the new version with
 * the next request and returns to the previous one when it does not start.
 */
export async function installUpdate(version?: string): Promise<string> {
  const { fix, next } = updateOffers();
  const release = version === undefined ? fix : [fix, next].find((item) => item?.version === version);
  if (!release) throw new Error(version === undefined ? 'Pressa jest aktualna.' : 'Tej wersji nie można teraz zainstalować. Sprawdź aktualizacje ponownie.');
  // The way to a higher line is tested from the last fix of the one below it.
  if (fix && release !== fix) throw new Error('Najpierw zainstaluj najnowszą poprawkę obecnej wersji.');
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

/** Daily task: checks for releases, installs fixes when the owner agreed to it, and announces everything else once. */
export async function dailyUpdate(): Promise<string> {
  const state = await checkUpdates();
  if (state.error) throw new Error(state.error);
  const { fix, next } = updateOffers();
  if (fix && option('auto_update') && !isTestVersion(fix.version) && canInstall()) return installUpdate(fix.version);
  const release = availableUpdate();
  if (!release) return VERSION;
  if (option('update_announced', '') !== release.version && option('admin_email')) {
    await setOption('update_announced', release.version);
    const text = release === next ? t('Możesz przejść na nową wersję albo zostać na obecnej. Co się zmieni, przeczytasz na ekranie Aktualizacje:') : t('Poprawka czeka na ekranie Aktualizacje:');
    await sendMail({ to: option('admin_email'), subject: t('Pressa {version} jest gotowa do instalacji', { version: release.version }), html: `<p>${escapeHtml(text)} <a href="${siteUrl('/admin/updates')}">${siteUrl('/admin/updates')}</a></p>` });
  }
  return release.version;
}
