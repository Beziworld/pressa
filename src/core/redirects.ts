import { all, count, get, insert, now, run, transaction, update } from './db.ts';
import { option, setOption, siteAddress } from './options.ts';
import { safeUrl } from './util.ts';

/** `auto` rules come from changed addresses of entries; people add the others. */
export interface Redirect {
  id: number;
  source: string;
  target: string;
  code: number;
  auto: number;
  hits: number;
  used_at: string | null;
  created_at: string;
}
export const CODES: Record<string, string> = { 301: '301', 302: '302', 307: '307', 410: '410' };
export interface Missing {
  path: string;
  hits: number;
  last_at: string;
}
const LOG_LIMIT = 2000;

/** Address without the domain, query and final slash; a star at the end is kept. */
export const cleanPath = (address: string): string => {
  const path = address
    .trim()
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/+|\/+$/g, '');
  try {
    return `/${decodeURI(path)}`;
  } catch {
    return `/${path}`;
  }
};

interface Rules {
  exact: Map<string, Redirect>;
  wild: Redirect[];
}
const arrange = (list: Redirect[]): Rules => ({
  exact: new Map(list.filter((rule) => !rule.source.endsWith('*')).map((rule) => [rule.source.toLowerCase(), rule])),
  wild: list.filter((rule) => rule.source.endsWith('*')).sort((a, b) => b.source.length - a.source.length),
});
const store = globalThis as unknown as { __pressaRedirects?: Rules & { version: string } };
/** Rules are read again only after somebody has changed them, in this or in another process. */
async function rules(): Promise<Rules> {
  const version = option('redirects_version', '');
  if (store.__pressaRedirects?.version === version) return store.__pressaRedirects;
  const list = arrange(await all<Redirect>('SELECT * FROM {redirects}'));
  store.__pressaRedirects = { version, ...list };
  return list;
}
const changed = (): Promise<void> => setOption('redirects_version', `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);

/** Address inside this site that a target seen from a path means, or null when it leads elsewhere. */
export function ownPath(target: string, from = '/'): string | null {
  const site = new URL(siteAddress());
  const folder = site.pathname.replace(/\/$/, '');
  try {
    // Dots in a path are resolved the way browsers do it.
    if (target.startsWith('/') && !target.startsWith('//')) return cleanPath(new URL(target, site.origin).pathname);
    const url = new URL(target, `${site.origin}${folder}${encodeURI(from)}`);
    if (url.host !== site.host || (folder && url.pathname !== folder && !url.pathname.startsWith(`${folder}/`))) return null;
    return cleanPath(url.pathname.slice(folder.length));
  } catch {
    return null;
  }
}

export interface Answer {
  rule: Redirect;
  location: string;
}
/** The rule for a path: an exact one first, then the longest one with a star. A rule that leads back to the same path is passed over. */
function match({ exact, wild }: Rules, path: string): Answer | null {
  const low = path.toLowerCase();
  const first = exact.get(low);
  for (const rule of first ? [first, ...wild] : wild) {
    const star = rule.source.endsWith('*');
    const base = star ? cleanPath(rule.source.slice(0, -1)) : rule.source;
    if (star && base !== '/' && low !== base.toLowerCase() && !low.startsWith(`${base.toLowerCase()}/`)) continue;
    if (rule.code === 410) return { rule, location: '' };
    const rest = star ? path.slice(base.length).replace(/^\//, '') : '';
    const location = safeUrl(rule.target.replace('*', () => encodeURI(rest)));
    if (location && ownPath(location, path)?.toLowerCase() !== low) return { rule, location };
  }
  return null;
}
/** Whether somebody who starts at a path would be sent around forever. */
function endless(list: Rules, start: string): boolean {
  const seen = new Set<string>();
  for (let path: string | null = start; path !== null;) {
    if (seen.has(path.toLowerCase()) || seen.size > 20) return true;
    seen.add(path.toLowerCase());
    const answer = match(list, path);
    if (!answer?.location) return false;
    path = ownPath(answer.location, path);
  }
  return false;
}
/** Whether the site itself, which sends visitors to the proper address of an entry, would bring them back to a rule they came from. */
async function returns(list: Rules, start: string): Promise<boolean> {
  // Loaded here, because pages are found with the help of modules that use this one.
  const [{ resolve }, { splitPath, withLanguage }] = await Promise.all([import('./query.ts'), import('./i18n.ts')]);
  const seen = new Set<string>();
  for (let path: string | null = start; path !== null;) {
    if (seen.has(path.toLowerCase()) || seen.size > 20) return true;
    seen.add(path.toLowerCase());
    const answer = match(list, path);
    if (answer && !answer.location) return false;
    if (answer) {
      path = ownPath(answer.location, path);
      continue;
    }
    if (/^\/(uploads|admin|api|pressa)(\/|$)/.test(path)) return false;
    const url = new URL(path === '/' ? '/' : `${encodeURI(path)}/`, new URL(siteAddress()).origin);
    const next = await withLanguage(splitPath(url.pathname).language, true, async () => (await resolve(url)).redirect);
    if (!next || cleanPath(next).toLowerCase() === path.toLowerCase()) return false;
    path = cleanPath(next);
  }
  return false;
}
/** Where an address leads, or null. Rules that would never end do not work, however they came to be. */
export async function findRedirect(pathname: string, search = ''): Promise<Answer | null> {
  const path = cleanPath(pathname);
  const list = await rules();
  if (!list.exact.size && !list.wild.length) return null;
  const answer = match(list, path);
  if (!answer || !answer.location) return answer;
  if (endless(list, path) || (await returns(list, path))) return null;
  return { rule: answer.rule, location: answer.location + (answer.location.includes('?') ? '' : search) };
}
export const countRedirect = async (id: number): Promise<void> => {
  await run('UPDATE {redirects} SET hits = hits + 1, used_at = ? WHERE id = ?', now(), id);
};

/** Paths that show how a rule behaves. */
const samples = (source: string): string[] =>
  source.endsWith('*') ? [cleanPath(source.slice(0, -1)), `${cleanPath(source.slice(0, -1)).replace(/\/$/, '')}/x`] : [source];
/** Refuses a set of rules in which something goes around that did not before. */
function refuseCircles(before: Redirect[], after: Redirect[]): void {
  const [old, next] = [arrange(before), arrange(after)];
  if (after.some((rule) => samples(rule.source).some((path) => endless(next, path) && !endless(old, path))))
    throw new Error('To przekierowanie zamknęłoby koło z innymi.');
}
/** `loose` is for a whole set of rules, which is checked once at its end and may include the front page. */
export async function saveRedirect(
  input: { source: string; target: string; code?: number; auto?: boolean },
  id?: number,
  loose = false,
): Promise<number> {
  const code = Number(input.code ?? 301);
  const given = input.source.trim();
  const base = cleanPath(given.replace(/\*$/, ''));
  const source = `${base}${given.endsWith('*') ? (base === '/' ? '*' : '/*') : ''}`.slice(0, 190);
  const target = code === 410 ? '' : safeUrl(input.target.trim());
  if (!(code in CODES)) throw new Error('Nieznany rodzaj przekierowania.');
  const saved = await transaction(async () => {
    const list = await all<Redirect>('SELECT * FROM {redirects}');
    // The front page may be redirected only by a rule that has come from elsewhere.
    const front = source === '/' && !!given && (loose || list.some((rule) => rule.id === id && rule.source === '/'));
    if ((source === '/' && !front) || source === '/*' || /^\/(admin|api|pressa|uploads)(\/|$)/.test(source))
      throw new Error('Tego adresu nie można przekierować.');
    if (code !== 410 && !target) throw new Error('Podaj nowy adres: /strona/ albo https://…');
    if (code !== 410 && ownPath(target, source)?.toLowerCase() === source.toLowerCase())
      throw new Error('Stary i nowy adres są takie same.');
    if (list.some((rule) => rule.id !== id && rule.source.toLowerCase() === source.toLowerCase()))
      throw new Error('Ten stary adres ma już przekierowanie.');
    const values = { source, target: target.slice(0, 480), code, auto: input.auto ? 1 : 0 };
    if (!loose)
      refuseCircles(list, [...list.filter((rule) => rule.id !== id), { ...values, id: 0, hits: 0, used_at: null, created_at: '' }]);
    const number = id ?? (await insert('redirects', { ...values, hits: 0, created_at: now() }));
    if (id) await update('redirects', id, values);
    await run('DELETE FROM {not_found} WHERE path = ?', source);
    return number;
  });
  if (!loose) await changed();
  return saved;
}
export async function deleteRedirects(ids: number[]): Promise<void> {
  for (const id of ids) await run('DELETE FROM {redirects} WHERE id = ?', id);
  await changed();
}
export async function listRedirects(search = '', page = 1, perPage = 50): Promise<{ items: Redirect[]; pages: number; total: number }> {
  const like = `%${search.replace(/[%_!]/g, '!$&')}%`;
  const where = "(source LIKE ? ESCAPE '!' OR target LIKE ? ESCAPE '!')";
  const total = await count(`SELECT COUNT(*) FROM {redirects} WHERE ${where}`, like, like);
  return {
    items: await all<Redirect>(
      `SELECT * FROM {redirects} WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      like,
      like,
      perPage,
      (page - 1) * perPage,
    ),
    pages: Math.ceil(total / perPage),
    total,
  };
}
/** Replaces every rule made by people, for settings kept in files. */
export async function replaceRedirects(list: { source: string; target: string; code: number }[]): Promise<void> {
  await transaction(async () => {
    const before = new Map((await all<Redirect>('SELECT * FROM {redirects}')).map((rule) => [rule.source, rule]));
    await run('DELETE FROM {redirects} WHERE auto = 0');
    for (const rule of list) {
      const old = before.get(rule.source);
      if (old?.auto) await run('DELETE FROM {redirects} WHERE id = ?', old.id);
      const id = await saveRedirect(rule, undefined, true);
      if (old) await update('redirects', id, { hits: old.hits, used_at: old.used_at });
    }
    refuseCircles([...before.values()], await all<Redirect>('SELECT * FROM {redirects}'));
  });
  await changed();
}

/**
 * Follows changed addresses of published entries, given as pairs of the old and the new one.
 * Older rules are pointed straight at the new address, and a rule that starts at it is removed,
 * so chains and circles never form.
 */
export async function followMoves(moves: [from: string, to: string][]): Promise<void> {
  const pairs = moves
    .map(([from, to]) => ({ source: cleanPath(from).slice(0, 190), from, to }))
    .filter(({ source, to }) => source !== cleanPath(to) && source !== '/');
  if (!pairs.length) return;
  await transaction(async () => {
    for (const { source, from, to } of pairs) {
      await run('DELETE FROM {redirects} WHERE source = ?', cleanPath(to));
      await run('UPDATE {redirects} SET target = ? WHERE target IN (?, ?)', to, from, source);
      const rule = await get<Redirect>('SELECT * FROM {redirects} WHERE source = ?', source);
      if (rule) await update('redirects', rule.id, { target: to, code: 301, auto: 1 });
      else await insert('redirects', { source, target: to, code: 301, auto: 1, hits: 0, created_at: now() });
    }
  });
  await changed();
}
/** An entry has come back at an address, so nothing may lead away from it. */
export async function freeAddress(path: string): Promise<void> {
  if ((await run('DELETE FROM {redirects} WHERE source = ?', cleanPath(path))).changes) await changed();
}

/** Remembers an address nobody found. */
export async function noteMissing(pathname: string): Promise<void> {
  const path = cleanPath(pathname).slice(0, 190);
  // Scanners ask for files of other systems all day long.
  if (/\.(php|asp|aspx|jsp|cgi|env|git|sql|bak|ini)\b|\/(wp-|\.)/i.test(path)) return;
  const { changes } = await run('UPDATE {not_found} SET hits = hits + 1, last_at = ? WHERE path = ?', now(), path);
  if (!changes && (await count('SELECT COUNT(*) FROM {not_found}')) < LOG_LIMIT)
    await insert('not_found', { path, hits: 1, last_at: now() }).catch(() => undefined);
}
export const listMissing = (limit = 200): Promise<Missing[]> =>
  all<Missing>('SELECT * FROM {not_found} ORDER BY hits DESC, last_at DESC LIMIT ?', limit);
export const forgetMissing = async (path?: string): Promise<void> => {
  await (path ? run('DELETE FROM {not_found} WHERE path = ?', path) : run('DELETE FROM {not_found}'));
};
export const pruneMissing = async (): Promise<number> =>
  (await run('DELETE FROM {not_found} WHERE last_at < ?', new Date(Date.now() - option('missing_days') * 864e5).toISOString())).changes;
