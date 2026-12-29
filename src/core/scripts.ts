import { createHash } from 'node:crypto';
import { now } from './db.ts';
import { option, setOption } from './options.ts';
import { noteStopped } from './panel-scripts.ts';
import { pageHashes, pluginServers } from './site-scripts.ts';

/** A script that wants to run on the site: from an address of another server, or as code pasted in the panel. */
export interface Wanted {
  key: string;
  kind: 'server' | 'code' | 'inline';
  about: string;
  page: string;
  at: string;
}
export interface Allowed {
  key: string;
  about: string;
  by: string;
  at: string;
}
export const isGuarded = (): boolean => option('scripts_guard', false);
export const allowedScripts = (): Allowed[] => option<Allowed[]>('scripts_allowed', []);
export const wantedScripts = (): Wanted[] => option<Wanted[]>('scripts_wanted', []);
const MOST = 60;

/** The rule itself. Old browsers that know no hashes fall back to the names of servers. */
function rule(own: boolean): string {
  const servers = allowedScripts()
    .map((item) => item.key)
    .filter((key) => key.startsWith('https://') || key.startsWith('http://'));
  const parts = [
    "'self'",
    ...(own ? [...pageHashes(), "'report-sample'"] : ["'unsafe-inline'"]),
    "'wasm-unsafe-eval'",
    'blob:',
    ...new Set([...pluginServers(), ...servers]),
  ];
  return `script-src ${parts.join(' ')}; report-uri /pressa/scripts`;
}
/** Rule for browsers: scripts of the site and of agreed servers only, also when another script tries to bring them in. */
export const scriptPolicy = (): string => (isGuarded() ? `; ${rule(option('scripts_own'))}` : '');
/** The full rule on trial: browsers stop nothing and only report what they would stop. */
export const trialPolicy = (): string => (option('scripts_watch') && !(isGuarded() && option('scripts_own')) ? rule(true) : '');
async function want(item: Omit<Wanted, 'at'>): Promise<void> {
  const list = wantedScripts();
  if (list.some((one) => one.key === item.key) || allowedScripts().some((one) => one.key === item.key) || list.length >= MOST) return;
  await setOption('scripts_wanted', [...list, { ...item, at: now() }]);
}
/** Notes a server whose script a browser has stopped. Anybody can send such a report, so only a plain address is taken from it. */
export async function noteBlocked(report: any): Promise<void> {
  const body = report?.['csp-report'] ?? report?.body ?? report;
  const address = String(body?.['blocked-uri'] ?? body?.blockedURL ?? '');
  const from = String(body?.['document-uri'] ?? body?.documentURL ?? '');
  const panel = URL.canParse(from) ? new URL(from).pathname : '';
  if (/^\/admin(\/|$)/.test(panel)) {
    if (/^script-src/.test(String(body?.['effective-directive'] ?? body?.effectiveDirective ?? ''))) await noteStopped(panel);
    return;
  }
  if (
    !(isGuarded() || option('scripts_watch')) ||
    !/^script-src/.test(String(body?.['effective-directive'] ?? body?.effectiveDirective ?? body?.['violated-directive'] ?? ''))
  )
    return;
  const page = String(body?.['document-uri'] ?? body?.documentURL ?? '');
  const place = URL.canParse(page) ? new URL(page).pathname.slice(0, 200) : '';
  if (address === 'inline') {
    if (!option('scripts_own') && !option('scripts_watch')) return;
    const sample = String(body?.['script-sample'] ?? body?.sample ?? '')
      .replace(/\s+/g, ' ')
      .slice(0, 80);
    await want({
      key: `inline:${createHash('sha256').update(`${place} ${sample}`).digest('hex').slice(0, 40)}`,
      kind: 'inline',
      about: sample,
      page: place,
    });
    return;
  }
  if (!URL.canParse(address)) return;
  const url = new URL(address);
  if (!/^https?:$/.test(url.protocol)) return;
  if (pluginServers().includes(url.origin)) return;
  await want({
    key: url.origin,
    kind: 'server',
    about: url.hostname.slice(0, 120),
    page: place,
  });
}
export const codeKey = (code: string): string => `code:${createHash('sha256').update(code).digest('hex').slice(0, 40)}`;
/** Whether code pasted in the panel may be printed. Code without scripts needs no consent. */
export async function mayPrint(code: string, about: string): Promise<boolean> {
  if (!isGuarded() || !/<script|\son\w+\s*=|javascript:/i.test(code)) return true;
  const key = codeKey(code);
  if (allowedScripts().some((item) => item.key === key)) return true;
  await want({ key, kind: 'code', about: `${about}: ${code.replace(/\s+/g, ' ').trim().slice(0, 200)}`, page: '' });
  return false;
}
export async function allowScript(key: string, by: string): Promise<void> {
  const item = wantedScripts().find((one) => one.key === key);
  if (!item) throw new Error('Tego skryptu nie ma już na liście.');
  if (item.kind === 'inline')
    throw new Error('Skryptu wpisanego w stronę nie da się dopuścić z tej listy. Musi go wypisać motyw albo wtyczka.');
  await setOption('scripts_allowed', [...allowedScripts().filter((one) => one.key !== key), { key, about: item.about, by, at: now() }]);
  await setOption(
    'scripts_wanted',
    wantedScripts().filter((one) => one.key !== key),
  );
}
export const refuseScript = (key: string): Promise<void> =>
  setOption(
    'scripts_wanted',
    wantedScripts().filter((one) => one.key !== key),
  );
export const withdrawScript = (key: string): Promise<void> =>
  setOption(
    'scripts_allowed',
    allowedScripts().filter((one) => one.key !== key),
  );
