import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option, setOption } from './options.ts';
import { siteUrl } from './render.ts';
import { isAuthentic, isPackage, VERSION } from './updates.ts';
import { escapeHtml } from './util.ts';

/**
 * Compares the files of the application with the list signed at the release. It shows a file
 * that somebody replaced, removed or added. A program that already runs with full rights could
 * also change this check, so a clean result is a good sign and not a proof.
 */
export const FILE_LIST = 'files.json';
interface FileList {
  version: string;
  files: Record<string, string>;
}
export interface FileReport {
  /** `none`: not a package; `unsigned`: made without the key; `forged`: the list itself is not the released one. */
  state: 'none' | 'unsigned' | 'forged' | 'changed' | 'good';
  checked: string;
  count: number;
  changed: string[];
  missing: string[];
  added: string[];
}
const digest = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
const APP = 'pressa-app/app/';
/** Files of the application. The .htaccess, .user.ini and config.php belong to the owner, who may change them. */
const isOurs = (name: string): boolean =>
  name.startsWith(APP) || ['index.php', 'pressa-app/server.mjs', 'pressa-app/node.json', 'pressa-app/version.json'].includes(name);
/** The list of files that goes into a package. */
export const listFiles = (version: string, files: { name: string; data: Buffer }[]): string =>
  JSON.stringify({
    version,
    files: Object.fromEntries(files.filter(({ name }) => isOurs(name)).map(({ name, data }) => [name, digest(data)])),
  } satisfies FileList);

async function* walk(root: string, folder: string): AsyncGenerator<string> {
  for (const entry of await readdir(path.join(root, folder), { withFileTypes: true })) {
    const name = `${folder}${entry.name}`;
    // Files that start this version again after a return to it.
    if (name === `${APP}launcher`) continue;
    if (entry.isDirectory()) yield* walk(root, `${name}/`);
    else yield name;
  }
}
export async function checkFiles(key?: Parameters<typeof isAuthentic>[2], version = VERSION): Promise<FileReport> {
  const report: FileReport = { state: 'none', checked: new Date().toISOString(), count: 0, changed: [], missing: [], added: [] };
  if (!isPackage()) return report;
  const root = path.join(process.env.PRESSA_HOME!, '..');
  const read = (name: string): Promise<Buffer | null> => readFile(path.join(root, name)).catch(() => null);
  const [list, signature] = [await read(`pressa-app/${FILE_LIST}`), await read(`pressa-app/${FILE_LIST}.sig`)];
  // Released packages always carry both files, and only test builds go without the signature.
  if (!list || !signature) return { ...report, state: version.endsWith('-dev') ? 'unsigned' : 'forged' };
  let known: FileList;
  try {
    if (!isAuthentic(list, signature.toString(), key)) return { ...report, state: 'forged' };
    known = JSON.parse(list.toString()) as FileList;
  } catch {
    return { ...report, state: 'forged' };
  }
  if (known.version !== version) return { ...report, state: 'forged' };
  for (const [name, wanted] of Object.entries(known.files)) {
    const data = await read(name);
    if (!data) report.missing.push(name);
    else if (digest(data) !== wanted) report.changed.push(name);
    report.count++;
  }
  for await (const name of walk(root, APP)) if (!Object.hasOwn(known.files, name)) report.added.push(name);
  report.state = report.changed.length + report.missing.length + report.added.length ? 'changed' : 'good';
  return report;
}

export const fileReport = (): FileReport | null => option<FileReport | null>('files_state', null);
export const isTampered = (report: FileReport | null): boolean => report?.state === 'forged' || report?.state === 'changed';
/** One sentence about the result, for the panel and for messages. */
export function tellFiles(report: FileReport): string {
  if (report.state === 'none') return t('Ta instalacja pochodzi z repozytorium. Zmiany plików pokaże polecenie git status.');
  if (report.state === 'unsigned') return t('To paczka próbna bez podpisanej listy plików.');
  if (report.state === 'forged') return t('Brakuje podpisanej listy plików albo ktoś ją zmienił.');
  if (report.state === 'good') return t('Wszystkie pliki są takie jak w wydaniu: {count}.', { count: report.count });
  return t('Pliki inne niż w wydaniu: zmienione {changed}, brakujące {missing}, dodane {added}.', {
    changed: report.changed.length,
    missing: report.missing.length,
    added: report.added.length,
  });
}
/** Checks the files, remembers the result and writes to the owner once about each new difference. */
export async function watchFiles(): Promise<FileReport> {
  const full = await checkFiles();
  const mark = isTampered(full) ? digest(Buffer.from(JSON.stringify([VERSION, full.state, full.changed, full.missing, full.added]))) : '';
  const report = { ...full, changed: full.changed.slice(0, 50), missing: full.missing.slice(0, 50), added: full.added.slice(0, 50) };
  await setOption('files_state', report);
  if (mark && mark !== option('files_told', '') && option('admin_email')) {
    const url = siteUrl('/admin/tools#files');
    await sendMail({
      topic: 'system',
      to: option('admin_email'),
      subject: t('Zmienione pliki Pressy: {site}', { site: option('site_title') }),
      html: `<p>${escapeHtml(tellFiles(full))}</p><p>${escapeHtml(t('Jeśli to nie Ty je zmieniasz, ktoś mógł włamać się na serwer. Lista jest tutaj:'))} <a href="${url}">${url}</a></p>`,
    });
  }
  await setOption('files_told', mark);
  return report;
}
