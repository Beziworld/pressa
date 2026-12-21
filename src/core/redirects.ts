import { all, count, get, insert, now, run, transaction, update } from './db.ts';
import { option, setOption } from './options.ts';
import { safeUrl } from './util.ts';

/** `auto` rules come from changed addresses of entries; people add the others. */
export interface Redirect { id: number; source: string; target: string; code: number; auto: number; hits: number; used_at: string | null; created_at: string }
export const CODES: Record<string, string> = { 301: '301', 302: '302', 307: '307', 410: '410' };
export interface Missing { path: string; hits: number; last_at: string }
const LOG_LIMIT = 2000;

/** Address without the domain, query and final slash; a star at the end is kept. */
export const cleanPath = (address: string): string => {
  const path = address.trim().replace(/^https?:\/\/[^/]+/i, '').replace(/[?#].*$/, '').replace(/^\/+|\/+$/g, '');
  try { return `/${decodeURI(path)}`; } catch { return `/${path}`; }
};

const store = globalThis as unknown as { __pressaRedirects?: { version: string; exact: Map<string, Redirect>; wild: Redirect[] } };
/** Rules are read again only after somebody has changed them, in this or in another process. */
async function rules() {
  const version = option('redirects_version', '');
  if (store.__pressaRedirects?.version === version) return store.__pressaRedirects;
  const list = await all<Redirect>('SELECT * FROM {redirects}');
  return (store.__pressaRedirects = { version, exact: new Map(list.filter((rule) => !rule.source.endsWith('*')).map((rule) => [rule.source.toLowerCase(), rule])), wild: list.filter((rule) => rule.source.endsWith('*')).sort((a, b) => b.source.length - a.source.length) });
}
const changed = (): Promise<void> => setOption('redirects_version', `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);

export interface Answer { rule: Redirect; location: string }
/** Where an address leads, or null. A rule that leads back to the same address is skipped, because it would never end. */
export async function findRedirect(pathname: string, search = ''): Promise<Answer | null> {
  const path = cleanPath(pathname);
  const { exact, wild } = await rules();
  if (!exact.size && !wild.length) return null;
  const rule = exact.get(path.toLowerCase()) ?? wild.find((item) => { const base = cleanPath(item.source.slice(0, -1)); return base === '/' || path.toLowerCase() === base.toLowerCase() || path.toLowerCase().startsWith(`${base.toLowerCase()}/`); });
  if (!rule) return null;
  if (rule.code === 410) return { rule, location: '' };
  const rest = rule.source.endsWith('*') ? path.slice(cleanPath(rule.source.slice(0, -1)).length).replace(/^\//, '') : '';
  const target = safeUrl(rule.target.replace('*', () => encodeURI(rest)));
  if (!target || (target.startsWith('/') && cleanPath(target).toLowerCase() === path.toLowerCase())) return null;
  return { rule, location: target + (target.includes('?') ? '' : search) };
}
export const countRedirect = async (id: number): Promise<void> => { await run('UPDATE {redirects} SET hits = hits + 1, used_at = ? WHERE id = ?', now(), id); };

/** Whether following the saved rules from a new target leads back to its source. */
async function circles(source: string, target: string, id = 0): Promise<boolean> {
  const list = (await all<Redirect>('SELECT * FROM {redirects} WHERE id != ?', id)).filter((rule) => rule.code !== 410);
  const covers = (rule: string, path: string): boolean => { const base = cleanPath(rule.replace(/\*$/, '')).toLowerCase(); return rule.endsWith('*') ? base === '/' || path === base || path.startsWith(`${base}/`) : path === base; };
  let address = target.replace('*', '');
  for (let hop = 0; hop < 20 && address.startsWith('/'); hop++) {
    const path = cleanPath(address).toLowerCase();
    if (covers(source, path)) return true;
    const next = list.find((rule) => !rule.source.endsWith('*') && covers(rule.source, path)) ?? list.filter((rule) => rule.source.endsWith('*')).sort((a, b) => b.source.length - a.source.length).find((rule) => covers(rule.source, path));
    if (!next) return false;
    address = next.target.replace('*', '');
  }
  return address.startsWith('/');
}
export async function saveRedirect(input: { source: string; target: string; code?: number; auto?: boolean }, id?: number): Promise<number> {
  const code = Number(input.code ?? 301);
  const wild = input.source.trim().endsWith('*');
  const source = `${cleanPath(input.source.trim().replace(/\*$/, ''))}${wild ? (cleanPath(input.source.trim().replace(/\*$/, '')) === '/' ? '*' : '/*') : ''}`.slice(0, 190);
  const target = code === 410 ? '' : safeUrl(input.target.trim());
  if (!(code in CODES)) throw new Error('Nieznany rodzaj przekierowania.');
  if (source === '/*' || /^\/(admin|api|pressa|uploads)(\/|$)/.test(source)) throw new Error('Tego adresu nie można przekierować.');
  if (code !== 410 && !target) throw new Error('Podaj nowy adres: /strona/ albo https://…');
  if (code !== 410 && target.startsWith('/') && cleanPath(target) === source) throw new Error('Stary i nowy adres są takie same.');
  if (await get('SELECT 1 AS found FROM {redirects} WHERE source = ? AND id != ?', source, id ?? 0)) throw new Error('Ten stary adres ma już przekierowanie.');
  if (code !== 410 && (await circles(source, target, id))) throw new Error('To przekierowanie zamknęłoby koło z innymi.');
  const values = { source, target: target.slice(0, 480), code, auto: input.auto ? 1 : 0 };
  const saved = id ?? (await insert('redirects', { ...values, hits: 0, created_at: now() }));
  if (id) await update('redirects', id, values);
  await run('DELETE FROM {not_found} WHERE path = ?', source);
  await changed();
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
  return { items: await all<Redirect>(`SELECT * FROM {redirects} WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, like, like, perPage, (page - 1) * perPage), pages: Math.ceil(total / perPage), total };
}
/** Replaces every rule made by people, for settings kept in files. */
export async function replaceRedirects(list: { source: string; target: string; code: number }[]): Promise<void> {
  await transaction(async () => {
    const before = new Map((await all<Redirect>('SELECT * FROM {redirects}')).map((rule) => [rule.source, rule]));
    await run('DELETE FROM {redirects} WHERE auto = 0');
    for (const rule of list) {
      const old = before.get(rule.source);
      if (old?.auto) await run('DELETE FROM {redirects} WHERE id = ?', old.id);
      const id = await saveRedirect(rule);
      if (old) await update('redirects', id, { hits: old.hits, used_at: old.used_at });
    }
  });
  await changed();
}

/**
 * Follows changed addresses of published entries, given as pairs of the old and the new one.
 * Older rules are pointed straight at the new address, and a rule that starts at it is removed,
 * so chains and circles never form.
 */
export async function followMoves(moves: [from: string, to: string][]): Promise<void> {
  const pairs = moves.map(([from, to]) => ({ source: cleanPath(from).slice(0, 190), from, to })).filter(({ source, to }) => source !== cleanPath(to) && source !== '/');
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
  if (!changes && (await count('SELECT COUNT(*) FROM {not_found}')) < LOG_LIMIT) await insert('not_found', { path, hits: 1, last_at: now() }).catch(() => undefined);
}
export const listMissing = (limit = 200): Promise<Missing[]> => all<Missing>('SELECT * FROM {not_found} ORDER BY hits DESC, last_at DESC LIMIT ?', limit);
export const forgetMissing = async (path?: string): Promise<void> => { await (path ? run('DELETE FROM {not_found} WHERE path = ?', path) : run('DELETE FROM {not_found}')); };
export const pruneMissing = async (): Promise<number> => (await run('DELETE FROM {not_found} WHERE last_at < ?', new Date(Date.now() - 30 * 864e5).toISOString())).changes;
