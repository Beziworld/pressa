import { isDemo } from './demo.ts';
import { PUBLIC_KEY } from './release-key.ts';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import packed from '../../package.json' with { type: 'json' };
import { createBackup, tarEntries } from './archive.ts';
import { count, dataDir, schemaVersion } from './db.ts';
import { tryVersion, type Trial } from './trial.ts';
import { doAction } from './hooks.ts';
import { afterUpdate, watchUpdate } from './pulse.ts';
import { sendMail } from './mail.ts';
import { option, setOption } from './options.ts';
import { siteUrl } from './render.ts';
import { escapeHtml } from './util.ts';
import { t } from './i18n.ts';

export const REPOSITORY = 'Beziworld/pressa';
export const VERSION: string = packed.version;
/** Releases are signed; a package signed with another key is never installed. */
const KEY = createPublicKey({ key: Buffer.from(PUBLIC_KEY, 'base64'), format: 'der', type: 'spki' });
const LIMIT = 200 * 1048576;

export interface Release {
  version: string;
  notes: string;
  url: string;
  published: string;
  archive: string;
  signature: string;
}
/** A known flaw of some versions, as published by the project. */
export interface Advisory {
  id: string;
  title: string;
  severity: string;
  url: string;
  ranges: string[];
}
/**
 * What the project says about a version after it has come out. `share` is the part of sites, in
 * per cent, that may install it by themselves; `hold` takes it back for everybody.
 */
export interface VersionNote {
  share?: number;
  hold?: boolean;
  /** A serious fault and the way around it, by language. */ warning?: Record<string, string>;
  url?: string;
}
export interface ProjectStatus {
  versions: Record<string, VersionNote>;
  /** Last day of support of each line. */ support: Record<string, string>;
}
export interface UpdateState {
  checked: string;
  error: string;
  releases: Release[];
  advisories: Advisory[];
  status?: ProjectStatus;
}

interface Parts {
  line: [number, number];
  patch: number;
  stage: number;
  round: number;
}
const STAGES = ['dev', 'beta', 'rc'];
/** Reads a version such as 1.2.3, 1.2.0-rc.1 or 1.3.0-dev. A finished version stands above its own test versions. */
export function parseVersion(value: string): Parts | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-(dev|beta|rc)(?:\.(\d+))?)?$/.exec(value);
  return (
    match && {
      line: [Number(match[1]), Number(match[2])],
      patch: Number(match[3]),
      stage: match[4] ? STAGES.indexOf(match[4]) : STAGES.length,
      round: Number(match[5] ?? 0),
    }
  );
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

export interface Offers {
  /** Newest fix of the installed line. */ fix: Release | null;
  /** Newest version of a higher line. */ next: Release | null;
  /** Everything the higher version brings, newest first. */ passed: Release[];
}
/**
 * Splits newer releases into fixes of the installed line and new versions. Fixes may be installed
 * without a second thought, while moving to a higher line is always a decision of the owner.
 */
export function sortReleases(releases: Release[], current = VERSION, tests = false): Offers {
  const line = lineOf(current);
  const newer = releases.filter((item) => isNewer(item.version, current)).sort((a, b) => compareVersions(b.version, a.version));
  // Whoever runs a test version gets the next ones of the same line and, above all, the finished one.
  const fix =
    newer.find((item) => lineOf(item.version) === line && (tests || isTestVersion(current) || !isTestVersion(item.version))) ?? null;
  const higher = newer.filter((item) => lineOf(item.version) !== line && (tests || !isTestVersion(item.version)));
  const next = higher[0] ?? null;
  return { fix, next, passed: higher.filter((item) => item === next || !isTestVersion(item.version)) };
}

/** The part of release notes written in a language. Notes without such parts are given whole. */
export function notesFor(notes: string, code: string): string {
  const parts = new Map(
    notes
      .replace(/\r\n?/g, '\n')
      .split(/^### /m)
      .slice(1)
      .map((part) => [
        part.slice(0, part.indexOf('\n')).trim(),
        part
          .slice(part.indexOf('\n') + 1)
          .replace(/^#+ .*$[\s\S]*/m, '')
          .trim(),
      ]),
  );
  return parts.get({ pl: 'Polski', de: 'Deutsch' }[code] ?? 'English') ?? parts.get('English') ?? notes.trim();
}

export const updateState = (): UpdateState => ({
  checked: '',
  error: '',
  releases: [],
  advisories: [],
  ...option<Partial<UpdateState>>('update_state', {}),
});
export const updateOffers = (): Offers =>
  sortReleases(
    updateState().releases.filter((item) => !noteOf(item.version).hold),
    VERSION,
    option('update_tests'),
  );
export const noteOf = (version: string): VersionNote => updateState().status?.versions[version] ?? {};
/** The last day of support of the installed line, when the project has named one. */
export const supportEnds = (version = VERSION): string => updateState().status?.support[lineOf(version)] ?? '';
/** A place from 0 to 99 of this site in the queue for a version. Another one for every version, so the same sites are not always first. */
export const placeInQueue = (version: string, key = siteUrl('/')): number =>
  createHash('sha256').update(`${key}:${version}`).digest().readUInt32BE(0) % 100;
export const isTurn = (version: string): boolean => placeInQueue(version) < (noteOf(version).share ?? 100);
/** Warning of the project about a version, in the language of the reader. */
export const warningFor = (code: string, version = VERSION): string => {
  const { warning } = noteOf(version);
  return warning?.[code] ?? warning?.en ?? '';
};
/** Reads the file of the project and keeps only what it may say: numbers, days and plain words. */
export function readStatus(data: any): ProjectStatus {
  const words = (value: unknown): Record<string, string> =>
    Object.fromEntries(
      Object.entries((value ?? {}) as Record<string, unknown>)
        .filter(([code, text]) => /^[a-z]{2}$/.test(code) && typeof text === 'string')
        .map(([code, text]) => [code, String(text).slice(0, 500)]),
    );
  const versions = Object.entries((data?.versions ?? {}) as Record<string, any>)
    .filter(([version]) => parseVersion(version))
    .slice(0, 100)
    .map(([version, item]): [string, VersionNote] => [
      version,
      {
        ...(Number.isFinite(item?.share) ? { share: Math.min(100, Math.max(0, Number(item.share))) } : {}),
        ...(item?.hold === true ? { hold: true } : {}),
        ...(item?.warning ? { warning: words(item.warning) } : {}),
        ...(/^https:\/\/github\.com\//.test(item?.url) ? { url: String(item.url) } : {}),
      },
    ]);
  return {
    versions: Object.fromEntries(versions),
    support: Object.fromEntries(
      Object.entries((data?.support ?? {}) as Record<string, unknown>)
        .filter(([line, day]) => /^\d+\.\d+$/.test(line) && /^\d{4}-\d\d-\d\d$/.test(String(day)))
        .map(([line, day]) => [line, String(day)]),
    ),
  };
}
/** Whether the owner chose to stay below the offered version. The next line asks again. */
export const isDeclined = (release: Release | null): boolean => !!release && option('update_declined') === lineOf(release.version);
/** Whether a version lies within a range such as `>= 1.0.0, < 1.0.3`. A range nobody can read counts as a hit, because silence would be worse. */
export function inRange(version: string, range: string): boolean {
  return range.split(',').every((part) => {
    const [, sign, edge] = /^\s*(<=|>=|<|>|=)?\s*v?(\S+)\s*$/.exec(part) ?? [];
    if (!edge || !parseVersion(edge)) return true;
    const order = compareVersions(version, edge);
    return { '<': order < 0, '<=': order <= 0, '>': order > 0, '>=': order >= 0 }[sign] ?? order === 0;
  });
}
/** Published flaws of the installed version. */
export const knownFlaws = (version = VERSION): Advisory[] =>
  updateState().advisories.filter((item) => item.ranges.some((range) => inRange(version, range)));
/** What the panel should draw attention to. */
export const availableUpdate = (): Release | null => {
  const { fix, next } = updateOffers();
  return fix ?? (isDeclined(next) ? null : next);
};
/** Whether this is the package for hosting; other installations are updated with git. */
export const isPackage = (): boolean => !!home() && existsSync(path.join(home(), 'version.json'));
/** Windows keeps the files of a running program locked, so there the package is replaced by hand. */
export const canInstall = (): boolean => isPackage() && process.platform !== 'win32';
const home = (): string => process.env.PRESSA_HOME ?? '';

async function fetchFile(url: string, limit: number): Promise<Buffer> {
  if (!url.startsWith('https://')) throw new Error('Nie udało się pobrać aktualizacji.');
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Pressa',
      Accept: url.startsWith('https://api.') ? 'application/vnd.github+json' : 'application/octet-stream',
    },
    signal: AbortSignal.timeout(180_000),
  });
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
  const assets = new Map<string, string>(
    (data.assets ?? []).map((item: any) => [String(item.name), String(item.browser_download_url ?? '')]),
  );
  // A release also holds packages with Node.js inside, in no certain order, and a signature belongs to one file only.
  const name = [...assets.keys()].find((item) => item.endsWith('.tar.gz') && !item.includes('-with-node-')) ?? '';
  return {
    version: String(data.tag_name).replace(/^v/, ''),
    notes: String(data.body ?? '').slice(0, 12_000),
    url: String(data.html_url),
    published: String(data.published_at),
    archive: assets.get(name) ?? '',
    signature: assets.get(`${name}.sig`) ?? '',
  };
};
const readAdvisory = (data: any): Advisory => ({
  id: String(data.ghsa_id),
  title: String(data.summary ?? '').slice(0, 300),
  severity: String(data.severity ?? ''),
  url: `https://github.com/${REPOSITORY}/security/advisories/${encodeURIComponent(String(data.ghsa_id))}`,
  ranges: (Array.isArray(data.vulnerabilities) ? data.vulnerabilities : [])
    .map((item: any) => String(item?.vulnerable_version_range ?? ''))
    .filter(Boolean),
});
/** Flaws are asked for apart from releases, so that trouble with one list does not hide the other. */
async function fetchAdvisories(): Promise<Advisory[] | null> {
  try {
    const data = JSON.parse(
      (
        await fetchFile(`https://api.github.com/repos/${REPOSITORY}/security-advisories?state=published&per_page=100`, 10 * 1048576)
      ).toString(),
    );
    return Array.isArray(data) ? data.filter((item) => /^GHSA-[\w-]+$/.test(item?.ghsa_id) && !item.withdrawn_at).map(readAdvisory) : null;
  } catch (error) {
    console.error('[updates]', (error as Error).message);
    return null;
  }
}
async function fetchStatus(): Promise<ProjectStatus | null> {
  try {
    return readStatus(
      JSON.parse((await fetchFile(`https://raw.githubusercontent.com/${REPOSITORY}/master/status.json`, 1048576)).toString()),
    );
  } catch (error) {
    console.warn('[updates]', (error as Error).message);
    return null;
  }
}
/** Writes to the owner once about every flaw of the installed version. */
export async function tellOfFlaws(): Promise<void> {
  const told = option<string[]>('update_flaws_told', []);
  const fresh = knownFlaws().filter((item) => !told.includes(item.id));
  if (!fresh.length || !option('admin_email')) return;
  const url = siteUrl('/admin/updates');
  const { fix } = updateOffers();
  await sendMail({
    topic: 'system',
    to: option('admin_email'),
    subject: t('Ważne: znana luka w Pressie {version} na {site}', { version: VERSION, site: option('site_title') }),
    html: `<ul>${fresh.map((item) => `<li><a href="${escapeHtml(item.url)}">${escapeHtml(item.title || item.id)}</a></li>`).join('')}</ul><p>${escapeHtml(fix ? t('Poprawka {version} już jest. Zainstaluj ją jak najszybciej:', { version: fix.version }) : t('Poprawki jeszcze nie ma. W opisie luki sprawdź, jak ograniczyć ryzyko, i zaglądaj tutaj:'))} <a href="${url}">${url}</a></p>`,
  });
  await setOption('update_flaws_told', [...told, ...fresh.map((item) => item.id)]);
}
/** Asks the official repository for its releases and remembers those above the installed version. */
export async function checkUpdates(): Promise<UpdateState> {
  let state: UpdateState = { ...updateState(), checked: new Date().toISOString(), error: '' };
  try {
    const data = JSON.parse((await fetchFile(`https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`, 10 * 1048576)).toString());
    if (!Array.isArray(data)) throw new Error('Nie udało się pobrać aktualizacji.');
    state = {
      ...state,
      releases: data
        .filter((item) => !item.draft && parseVersion(String(item.tag_name)))
        .map(read)
        .filter((item) => isNewer(item.version))
        .slice(0, 40),
    };
  } catch (error) {
    state.error = t((error as Error).message);
  }
  state.advisories = (await fetchAdvisories()) ?? state.advisories;
  state.status = (await fetchStatus()) ?? state.status;
  await setOption('update_state', state);
  return state;
}

/** The signature covers the version too, so an old package cannot be passed off as a new one. */
export const isAuthentic = (archive: Buffer, signature: string, key = KEY): boolean =>
  verify(null, archive, key, Buffer.from(signature.trim(), 'base64'));

/**
 * Installs an offered release: checks its signature, backs the site up, puts the new files
 * beside the current ones and swaps the folders. The launcher starts the new version with
 * the next request and returns to the previous one when it does not start.
 */
export async function installUpdate(version?: string): Promise<string> {
  const release = offered(version);
  return alone(async () => {
    const files = await fetchPackage(release);
    await createBackup();
    const next = path.join(home(), 'next');
    unpack(files, next);
    await swap(next);
    await setOption('update_skipped', '');
    await watchUpdate(VERSION, release.version);
    await doAction('update.installed', release.version, VERSION);
    restart();
    return release.version;
  });
}
/** The release that may be installed now, or the reason why none can. */
function offered(version?: string): Release {
  const { fix, next } = updateOffers();
  const release = version === undefined ? fix : [fix, next].find((item) => item?.version === version);
  if (!release)
    throw new Error(
      version === undefined ? 'Pressa jest aktualna.' : 'Tej wersji nie można teraz zainstalować. Sprawdź aktualizacje ponownie.',
    );
  // The way to a higher line is tested from the last fix of the one below it.
  if (fix && release !== fix) throw new Error('Najpierw zainstaluj najnowszą poprawkę obecnej wersji.');
  if (!canInstall())
    throw new Error(
      isPackage() ? 'Na Windows zatrzymaj Pressę i rozpakuj nową paczkę na obecne pliki.' : 'Ta instalacja aktualizuje się przez git.',
    );
  if (!release.archive || !release.signature) throw new Error('Wydanie nie zawiera paczki do aktualizacji.');
  return release;
}
type Entry = { name: string; data: Buffer };
/** Downloads a release and hands its files over only when the signature and the version are right. */
async function fetchPackage(release: Release): Promise<Entry[]> {
  const [archive, signature] = await Promise.all([fetchFile(release.archive, LIMIT), fetchFile(release.signature, 1024)]);
  if (!isAuthentic(archive, signature.toString())) throw new Error('Podpis paczki jest nieprawidłowy. Nic nie zmieniono.');
  const files = [...tarEntries(await promisify(gunzip)(archive, { maxOutputLength: LIMIT * 4 }))].filter(
    (entry) => !entry.name.endsWith('/'),
  );
  const manifest = files.find((entry) => entry.name === 'pressa-app/version.json');
  if (!manifest || JSON.parse(manifest.data.toString()).version !== release.version)
    throw new Error('Paczka zawiera inną wersję, niż zapowiada wydanie. Nic nie zmieniono.');
  return files;
}
function unpack(files: Entry[], folder: string): void {
  for (const { name, data } of files) {
    const target = path.resolve(folder, name);
    if (!target.startsWith(folder + path.sep)) throw new Error('Archiwum jest uszkodzone.');
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
}
/** Tries an offered release on a copy of the site and remembers what has changed on the main pages. */
export async function tryUpdate(version: string, report?: (done: number, total: number) => Promise<void>): Promise<Trial> {
  const release = offered(version);
  const place = dataDir('trial');
  try {
    unpack(await fetchPackage(release), path.join(place, 'version'));
    const trial = await tryVersion(
      path.join(place, 'version', 'pressa-app', 'server.mjs'),
      path.join(place, 'data'),
      release.version,
      report,
    );
    await setOption('update_trial', trial);
    return trial;
  } finally {
    rmSync(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
export const lastTrial = (): Trial | null => option<Trial | null>('update_trial', null);
const BUSY = 2 * 36e5;
const RUN = randomUUID();
/** Whether the process that holds the lock is gone. A number may be given to another process, so the age counts as well. */
function isLeft(lock: string): boolean {
  try {
    if (Date.now() - statSync(lock).mtimeMs > BUSY) return true;
    const owner = JSON.parse(readFileSync(path.join(lock, 'owner.json'), 'utf8'));
    if (owner.host !== hostname()) return false;
    if (owner.pid === process.pid) return owner.run !== RUN;
    process.kill(owner.pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}
/** One change of files at a time. */
export async function alone<T>(work: () => Promise<T>): Promise<T> {
  const lock = path.join(home(), 'updating');
  if (existsSync(lock) && isLeft(lock)) rmSync(lock, { recursive: true, force: true });
  try {
    mkdirSync(lock);
  } catch {
    throw new Error('Aktualizacja już trwa.');
  }
  try {
    writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, host: hostname(), run: RUN }));
    rmSync(path.join(home(), 'next'), { recursive: true, force: true });
    return await work();
  } finally {
    rmSync(lock, { recursive: true, force: true });
    rmSync(path.join(home(), 'next'), { recursive: true, force: true });
  }
}
/** Files that start the application; they belong to a version as much as the application itself. The .htaccess and config.php of the owner do not. */
const LAUNCHER = ['server.mjs', 'node.json', 'version.json', 'files.json', 'files.json.sig'];
/** Versions from before the list of files come without it, and a list of another version would be wrong. */
const dropList = (root: string, from: string): void => {
  for (const name of LAUNCHER)
    if (name.startsWith('files.json') && !existsSync(path.join(from, name))) rmSync(path.join(root, name), { force: true });
};
/** What the version that steps aside needs to come back. `schema` is the database it knows. */
interface Kept {
  version: string;
  schema: number;
}
/** Puts `app` in place of the running one, which stays next to it as `previous` with everything that starts it. */
export function exchange(root: string, app: string, files: string, page: string, kept: Kept): void {
  const at = (...name: string[]): string => path.join(root, ...name);
  for (const name of readdirSync(root))
    if (name.startsWith('aside-'))
      try {
        rmSync(at(name), { recursive: true, force: true });
      } catch {
        /* the next change tries again */
      }
  const aside = at(`aside-${Date.now()}`);
  const launcher = path.join(at('app'), 'launcher');
  mkdirSync(launcher, { recursive: true });
  for (const name of LAUNCHER) if (existsSync(at(name))) copyFileSync(at(name), path.join(launcher, name));
  if (existsSync(at('..', 'index.php'))) copyFileSync(at('..', 'index.php'), path.join(launcher, 'index.php'));
  writeFileSync(path.join(launcher, 'kept.json'), JSON.stringify(kept));
  writeFileSync(at('updated'), kept.version);
  move(at('app'), aside);
  try {
    move(app, at('app'));
  } catch (error) {
    move(aside, at('app'));
    rmSync(at('updated'), { force: true });
    throw error;
  }
  // The place of the files may have been inside of the folder that has just moved.
  const from = files.startsWith(app) ? at('app') + files.slice(app.length) : files;
  for (const name of LAUNCHER) if (existsSync(path.join(from, name))) copyFileSync(path.join(from, name), at(name));
  dropList(root, from);
  const start = page.startsWith(app) ? at('app') + page.slice(app.length) : page;
  if (existsSync(start)) copyFileSync(start, at('..', 'index.php'));
  // From here the other version is whole, and only the way back is still being made.
  rmSync(at('previous'), { recursive: true, force: true });
  move(aside, at('previous'));
}
/** Another program, such as a virus scanner, may hold a folder for a moment. */
function move(from: string, to: string): void {
  for (let turn = 1; ; turn++) {
    try {
      return renameSync(from, to);
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes((error as { code?: string }).code ?? '') || !existsSync(from) || existsSync(to))
        throw error;
      // Held for longer, a folder can still be copied; what is left of it goes with the next change.
      if (turn > 5) {
        // Half of a copy must not stand in the way of the folder that comes back.
        try {
          cpSync(from, to, { recursive: true });
        } catch (fault) {
          rmSync(to, { recursive: true, force: true });
          throw fault;
        }
        try {
          rmSync(from, { recursive: true, force: true });
        } catch {
          /* still held */
        }
        return;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * turn);
    }
  }
}
const swap = async (next: string): Promise<void> =>
  exchange(home(), path.join(next, 'pressa-app', 'app'), path.join(next, 'pressa-app'), path.join(next, 'index.php'), {
    version: VERSION,
    schema: await schemaVersion(),
  });

/** The version that can be brought back, and why it cannot when that is so. */
export async function previousVersion(): Promise<{ version: string; problem: string } | null> {
  try {
    const kept = JSON.parse(readFileSync(path.join(home(), 'previous', 'launcher', 'kept.json'), 'utf8')) as Kept;
    if (!isPackage() || !parseVersion(kept.version)) return null;
    // An older version would not understand a database that has moved on.
    // Versions before 1.0.3 cannot read passwords kept with their cost, so nobody could sign in there.
    if (
      compareVersions(kept.version, '1.0.3') < 0 &&
      (await count("SELECT COUNT(*) FROM {users} WHERE password LIKE 'scrypt$%$%$%$%$%' OR password LIKE 'old$%$scrypt$%$%$%$%$%'"))
    )
      return {
        version: kept.version,
        problem: t(
          'Od tamtej wersji zmienił się zapis haseł i starsza ich nie odczyta. Jeśli musisz wrócić, wgraj starszą paczkę ręcznie i ustawcie nowe hasła odnośnikiem z maila.',
        ),
      };
    return {
      version: kept.version,
      problem:
        kept.schema !== (await schemaVersion())
          ? t('Od tamtej wersji zmieniła się budowa bazy. Wróć przez przywrócenie kopii sprzed aktualizacji.')
          : canInstall()
            ? ''
            : t('Na Windows zatrzymaj Pressę i rozpakuj starszą paczkę na obecne pliki.'),
    };
  } catch {
    return null;
  }
}
/** Goes back to the version from before the last update. The present one stays aside, so this can be undone in the same way. */
export async function goBack(): Promise<string> {
  const previous = await previousVersion();
  if (!previous) throw new Error('Nie ma wersji, do której można wrócić.');
  if (previous.problem) throw new Error(previous.problem);
  return alone(async () => {
    await createBackup();
    const folder = path.join(home(), 'previous');
    exchange(home(), folder, path.join(folder, 'launcher'), path.join(folder, 'launcher', 'index.php'), {
      version: VERSION,
      schema: await schemaVersion(),
    });
    // The nightly task must not bring back what the owner has just left.
    await setOption('update_skipped', VERSION);
    await doAction('update.installed', previous.version, VERSION);
    restart();
    return previous.version;
  });
}
/** The answer to this request leaves first; the next one starts the other version. */
const restart = (): void => void setTimeout(() => process.kill(process.pid, 'SIGTERM'), 500).unref();
/** Days on which fixes may install themselves; Monday is 1 and Sunday 0. */
export const isUpdateDay = (date = new Date()): boolean =>
  option('update_days').includes(String(new Date(date.toLocaleString('en-US', { timeZone: option('timezone') })).getDay()));

/** The version that did not start on this server, so the launcher brought back the one before it. */
function refusedVersion(): string {
  try {
    return String(JSON.parse(readFileSync(path.join(home(), 'refused.json'), 'utf8')).version);
  } catch {
    return '';
  }
}
/** Whether a fix may install itself now: not one the owner has left, nor one that did not start here. */
export const installsItself = (version: string, date = new Date()): boolean =>
  version !== option('update_skipped') && version !== refusedVersion() && isUpdateDay(date);

/** Daily task: checks for releases, installs fixes when the owner agreed to it, and announces everything else once. */
export async function dailyUpdate(): Promise<string> {
  // A demonstration is updated from outside and begins anew every hour.
  if (isDemo()) return VERSION;
  const state = await checkUpdates();
  // A mail server out of order must not stop the fix itself.
  await tellOfFlaws().catch((error) => console.error('[mail]', (error as Error).message));
  if (state.error) throw new Error(state.error);
  const { fix, next } = updateOffers();
  if (fix && option('auto_update') && !isTestVersion(fix.version) && canInstall() && installsItself(fix.version) && isTurn(fix.version))
    return installUpdate(fix.version);
  const release = availableUpdate();
  if (!release) return VERSION;
  if (option('update_announced', '') !== release.version && option('admin_email')) {
    await setOption('update_announced', release.version);
    const text =
      release === next
        ? t('Możesz przejść na nową wersję albo zostać na obecnej. Co się zmieni, przeczytasz na ekranie Aktualizacje:')
        : t('Poprawka czeka na ekranie Aktualizacje:');
    await sendMail({
      topic: 'system',
      to: option('admin_email'),
      subject: t('Pressa {version} jest gotowa do instalacji', { version: release.version }),
      html: `<p>${escapeHtml(text)} <a href="${siteUrl('/admin/updates')}">${siteUrl('/admin/updates')}</a></p>`,
    });
  }
  return release.version;
}
/** Task of the first two days after an update. */
export const guardUpdate = (): Promise<unknown> =>
  afterUpdate({
    back: goBack,
    tell: async (text) => {
      if (option('admin_email'))
        await sendMail({
          topic: 'system',
          to: option('admin_email'),
          subject: t('Po aktualizacji: {site}', { site: option('site_title') }),
          html: `<p>${escapeHtml(text)}</p><p><a href="${siteUrl('/admin/pulse')}">${escapeHtml(t('Zdrowie strony'))}</a></p>`,
        });
    },
  });
