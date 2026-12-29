import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { dataDir, run, upsert } from './db.ts';
import { clearCopies, hasCopies, purgeEdge } from './edge.ts';
import { addAction, applyFilters } from './hooks.ts';
import { cloudflareHeaders, hasCloudflare } from './cloudflare.ts';
import { hasLiteSpeed, sharedHeaders } from './litespeed.ts';
import { option, optionMap, rememberOption, setOption } from './options.ts';
import { touches } from './reads.ts';
import { seenScript } from './seen.ts';
import { admitScript } from './site-scripts.ts';
import { PART } from './types.ts';

/**
 * Finished pages for visitors who are not signed in, kept in the memory of the process and on the
 * disk. A change that may show anywhere gives the content a new version, which leaves every copy
 * behind. A change of one entry is written down on its own, and leaves behind only the pages that
 * have read that entry. Every process learns about both with its next request.
 */
export interface Page {
  key: string;
  path: string;
  body: string;
  status: number;
  headers: [string, string][];
  version: string;
  seen: string[];
  marks: Set<string>;
  made: number;
}
/** After this time a copy is still shown, and a new one is made at once behind it. */
const FRESH = 10 * 6e4;
/** After this time a copy is not shown at all. */
const STALE = 60 * 6e4;
/** While the database is away an older copy is better than none. */
const TROUBLE = 864e5;
/** Servers that share the folder may differ a little; a copy from further in the future was made by a clock that has been set back. */
const SKEW = 6e4;
const PAGES = 500;
const WEIGHT = 32 * 1048576;
const DISK_PAGES = 5000;
const DISK_WEIGHT = 256 * 1048576;
/** More changes than this become one change of everything, because each of them costs a little with every request. */
const CHANGES_KEPT = 40;
const CHANGE = 'content_change_';

interface State {
  pages: Map<string, Page>;
  hits: Map<string, { host: string; path: string; count: number }>;
  making: Set<string>;
  warming?: NodeJS.Timeout;
}
const store = globalThis as unknown as { __pressaPages?: State; __pressaWatching?: boolean };
const state = (): State => (store.__pressaPages ??= { pages: new Map(), hits: new Map(), making: new Set() });
export const version = (): string => option('content_version', '');

/** Options that never reach a page for visitors. */
const PRIVATE =
  /^(content_version|content_change_|cache_|edge_|update_|files_|customize_|look_versions_|scripts_|report_|hub_|own_theme_key$|before_theme$|packages_told|packages_bad|own_tables$|data_sources$|push_keys$|prefs_|geo_service$|notices_off_|schedule_off$|quiet_|weight_|a11y_|publish_|store_|media_store$|plugin_use$|ai_(?!label)|bots_|expiry_|faults_|move_|watch_|calm$|sso_|scim_|activity_|role_rules$|api_hooks$|webhook_inboxes$|nr_rates$|pc_salt$|deploy$|metrics_|test_copy$|shield_|stats_|when_|indexnow_|(mail_log|activity|search|missing|draft|revision|contact)_days$|backup_|trash_days$|two_factor_roles$)/;

/** Changes of single entries since the last change of everything, worked out once per request. */
const known = new WeakMap<object, Map<string, string[]>>();
function changes(): Map<string, string[]> {
  const map = optionMap();
  let list = known.get(map);
  if (!list) {
    list = new Map();
    for (const [name, value] of map)
      if (name.startsWith(CHANGE) && Array.isArray(value)) list.set(name.slice(CHANGE.length), value.map(String));
    known.set(map, list);
  }
  return list;
}
const mark = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** Leaves every kept page behind. `tell` is false when the places outside are cleared by the caller. */
export async function touchContent(tell = true): Promise<void> {
  const value = mark();
  await upsert('options', ['name'], { name: 'content_version', value: JSON.stringify(value) });
  // Only the changes this process knows of, which are older than the new version; one written a moment ago by another process stays.
  const names = [...changes().keys()].map((name) => CHANGE + name);
  if (names.length) {
    await run(`DELETE FROM {options} WHERE name IN (${names.map(() => '?').join(', ')})`, ...names);
    for (const name of names) rememberOption(name, undefined);
    known.delete(optionMap());
  }
  rememberOption('content_version', value);
  state().pages.clear();
  if (tell) purgeEdge(null);
  warmSoon();
}
/** Leaves behind only the pages that carry one of the marks. */
export async function touchPages(marks: string[]): Promise<void> {
  if (!option('cache_exact') || changes().size >= CHANGES_KEPT) return touchContent();
  const name = mark();
  await upsert('options', ['name'], { name: CHANGE + name, value: JSON.stringify(marks) });
  rememberOption(CHANGE + name, marks);
  known.delete(optionMap());
  const gone = [...state().pages.values()].filter((page) => touches(marks, page.marks));
  for (const page of gone) state().pages.delete(page.key);
  // Copies on the disk made by other processes may be more, and they are not read here only to be named.
  purgeEdge(gone.length >= PAGES / 2 ? null : [...new Set(gone.map((page) => page.path))], marks);
  warmSoon();
}

/** Columns that nothing but the text of an entry depends on. */
const TEXT = new Set(['content', 'working', 'excerpt', 'updated_at', 'version', 'editor_id']);
const shown = (status: string | undefined): boolean => status === 'publish' || status === 'private';
export function watchContent(): void {
  if (store.__pressaWatching) return;
  store.__pressaWatching = true;
  const all = (): Promise<void> => touchContent();
  addAction(
    'post.saved',
    (post, previous, _, changed = ['*']) => {
      // What visitors could not see before and cannot see now changes nothing for them.
      if (!shown(post.status) && !shown(previous?.status)) return undefined;
      // A part of the site may start to show on pages that have never read it.
      if (!previous || post.type === PART || changed.some((name) => !TEXT.has(name) && !name.startsWith('meta:'))) return touchContent();
      return changed.length
        ? touchPages([`post:${post.id}`, ...(changed.some((name) => name.startsWith('meta:')) ? [`meta:${post.id}`] : [])])
        : undefined;
    },
    1000,
    'cache',
  );
  addAction('post.published', (post) => (shown(post.status) ? touchContent() : undefined), 1000, 'cache');
  addAction('post.trashed', (post) => (shown(post.status) ? touchContent() : undefined), 1000, 'cache');
  addAction('post.deleted', (post) => (shown(post.status) ? touchContent() : undefined), 1000, 'cache');
  addAction(
    'comment.created',
    (comment) => (comment.status === 'approved' ? touchPages([`comment:${comment.post_id}`]) : undefined),
    1000,
    'cache',
  );
  addAction('comment.status', (comment) => touchPages([`comment:${comment.post_id}`]), 1000, 'cache');
  addAction(
    'comment.deleted',
    (comment) => (comment.status === 'approved' ? touchPages([`comment:${comment.post_id}`]) : undefined),
    1000,
    'cache',
  );
  addAction('media.added', () => touchPages(['media:*']), 1000, 'cache');
  for (const name of [
    'term.saved',
    'term.deleted',
    'media.replaced',
    'media.deleted',
    'menu.saved',
    'user.updated',
    'user.deleted',
    'plugin.activated',
    'plugin.deactivated',
    'theme.switched',
  ] as const)
    addAction(name, all, 1000, 'cache');
  addAction(
    'option.saved',
    (name) => (name === 'content_version' ? purgeEdge(null) : PRIVATE.test(name) ? undefined : touchContent()),
    1000,
    'cache',
  );
}

const lines = (text: string): string[] =>
  text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean);
/** Whether an address fits a rule such as `/news/*`. */
export const fits = (rule: string, address: string): boolean =>
  new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}/?$`, 'i').test(address);
/** Parameters that tell where somebody has come from and do not change the page. */
const TRACKING = /^(utm_\w+|fbclid|gclid|gbraid|wbraid|msclkid|dclid|yclid|twclid|ttclid|igshid|mc_cid|mc_eid|_ga|_gl|ref_src)$/i;

/** Why a request gets a page made for it alone, or the key of the page it shares with others. */
export interface Place {
  key: string;
  reason: string;
  /** A page made for an address with tracking parameters may repeat them, so it is not kept for others. */ keep: boolean;
}
export async function pagePlace(request: Request, url: URL): Promise<Place> {
  const no = (reason: string): Place => ({ key: '', reason, keep: false });
  if (import.meta.env?.DEV) return no('dev');
  if (!option('cache_pages')) return no('off');
  if (request.method !== 'GET' || request.headers.has('authorization')) return no('method');
  // The same address may be asked for as Markdown, and one copy cannot serve both.
  if (/\btext\/markdown\b/i.test(request.headers.get('accept') ?? '')) return no('markdown');
  const names = [...(request.headers.get('cookie') ?? '').matchAll(/(?:^|;\s*)([^=;]+)=/g)].map((match) => match[1]);
  const cookies = lines(option('cache_skip_cookies'));
  if (names.some((name) => name.startsWith('pressa_') || cookies.some((rule) => fits(rule, name)))) return no('cookie');
  if (lines(option('cache_skip_paths')).some((rule) => fits(rule, decodeURI(url.pathname)))) return no('path');
  const separate = new Set(lines(option('cache_params')));
  const params = [...url.searchParams].filter(([name]) => !TRACKING.test(name));
  if (params.some(([name]) => !separate.has(name))) return no('params');
  if (!(await applyFilters('cache.page', true, url))) return no('personal');
  const query = params.length ? `?${new URLSearchParams(params.sort((a, b) => a[0].localeCompare(b[0])))}` : '';
  return { key: `${request.headers.get('host')}${url.pathname}${query}`, reason: '', keep: params.length === url.searchParams.size };
}
export const pageKey = async (request: Request, url: URL): Promise<string> => (await pagePlace(request, url)).key;

const folder = (): string => dataDir('pages');
const fileOf = (key: string): string => path.join(folder(), `${createHash('sha256').update(key).digest('hex').slice(0, 40)}.page`);
const asideOf = (key: string): string => fileOf(key).replace(/page$/, 'late');
function readPage(file: string): Page | null {
  try {
    const text = readFileSync(file, 'utf8');
    const end = text.indexOf('\n');
    const { marks, ...page } = JSON.parse(text.slice(0, end));
    return { ...page, marks: new Set(marks), body: text.slice(end + 1) };
  } catch {
    return null;
  }
}
function writePage(page: Page): void {
  const { body, marks, ...rest } = page;
  const file = fileOf(page.key);
  const draft = `${file}.${randomBytes(4).toString('hex')}`;
  try {
    writeFileSync(draft, `${JSON.stringify({ ...rest, marks: [...marks] })}\n${body}`, { mode: 0o600 });
    renameSync(draft, file);
  } catch (error) {
    rmSync(draft, { force: true });
    console.error('[cache]', (error as Error).message);
  }
}
const isCurrent = (page: Page, longest = STALE): boolean => {
  const age = Date.now() - page.made;
  if (page.version !== version() || age > longest || age < -SKEW) return false;
  for (const [name, marks] of changes()) if (!page.seen.includes(name) && touches(marks, page.marks)) return false;
  return true;
};
/** Mark of the page itself, by which it can be removed alone from the places outside. */
const pageMark = (address: string): string => `page:${createHash('sha256').update(address).digest('hex').slice(0, 12)}`;
const labels = (page: Page): string[] => [pageMark(page.path), ...page.marks];
export interface Kept {
  response: Response;
  /** The copy is old enough to be made again. */ old: boolean;
}
export function keptPage(key: string): Kept | null {
  if (!key) return null;
  const { pages } = state();
  let page = pages.get(key) ?? null;
  let from = 'memory';
  if (!page) {
    page = readPage(fileOf(key));
    from = 'disk';
    if (page && page.key !== key) page = null;
  }
  if (!page) return null;
  if (!isCurrent(page)) {
    pages.delete(key);
    // One that is merely old is put aside for an outage.
    try {
      if (isCurrent(page, TROUBLE)) renameSync(fileOf(key), asideOf(key));
      else for (const file of [fileOf(key), asideOf(key)]) rmSync(file, { force: true });
    } catch {
      rmSync(fileOf(key), { force: true });
    }
    return null;
  }
  if (from === 'disk') remember(page);
  const old = page.made + FRESH < Date.now();
  return {
    response: new Response(page.body, {
      status: page.status,
      headers: [
        ...page.headers,
        ['X-Pressa-Cache', `hit, ${from}`],
        ['X-Pressa-Made', new Date(page.made).toISOString()],
        ['Age', String(Math.max(0, Math.round((Date.now() - page.made) / 1000)))],
        ...sharedHeaders(page.key, labels(page), page.made),
        ...cloudflareHeaders(labels(page)),
      ],
    }),
    old,
  };
}
/** The copy of a page for a time when no other can be made. Nothing is removed, because the changes known here may be out of date. */
export function keptInTrouble(key: string): Response | null {
  const page = key ? (state().pages.get(key) ?? readPage(fileOf(key)) ?? readPage(asideOf(key))) : null;
  return page?.key === key && isCurrent(page, TROUBLE)
    ? new Response(page.body, {
        status: page.status,
        headers: [...page.headers, ['X-Pressa-Cache', 'hit, outage'], ['X-Pressa-Made', new Date(page.made).toISOString()]],
      })
    : null;
}
export const cachedPage = (key: string): Response | null => keptPage(key)?.response ?? null;
/** Takes the right to make a page again; one request does it for all the others. */
export function mayMake(key: string): boolean {
  const { making } = state();
  if (making.has(key)) return false;
  making.add(key);
  return true;
}
export const madeAgain = (key: string): void => void state().making.delete(key);
export function countHit(host: string, address: string): void {
  const { hits } = state();
  const item = hits.get(host + address) ?? { host, path: address, count: 0 };
  item.count++;
  hits.set(host + address, item);
  if (hits.size > 2000)
    for (const [name, other] of hits) {
      other.count >>= 1;
      if (!other.count) hits.delete(name);
    }
}

/** Pages, and lists for machines, such as the site map and feeds. */
const STORED = /^(text\/html|application\/(rss\+)?xml)\b/;
/** Whether a response admits that it depends on who asks. */
const varies = (response: Response): boolean =>
  (response.headers.get('vary') ?? '').split(',').some((name) => name.trim() && !/^(accept-encoding|origin)$/i.test(name.trim()));
function remember(page: Page): void {
  const { pages } = state();
  pages.delete(page.key);
  pages.set(page.key, page);
  let weight = [...pages.values()].reduce((sum, item) => sum + item.body.length, 0);
  for (const [name, item] of pages) {
    if (pages.size <= PAGES && weight <= WEIGHT) break;
    pages.delete(name);
    weight -= item.body.length;
  }
}
/** What was already changed when the making of a page began. */
export interface Start {
  version: string;
  seen: string[];
  marks: Set<string>;
}
export const startPage = (): Start => ({ version: version(), seen: [...changes().keys()], marks: new Set() });
/**
 * Keeps a page and returns it again, because reading a response uses it up. `personal` means that
 * it set a cookie, and `start` comes from before the page was built: a page built while something
 * changed may show what is no longer public, so the next request compares it with every change
 * that came after its beginning.
 */
export async function keepPage(
  key: string,
  response: Response,
  personal: boolean,
  start: Start = { ...startPage(), marks: new Set(['*']) },
  address = '',
): Promise<Response> {
  if (
    !key ||
    personal ||
    response.status !== 200 ||
    !STORED.test(response.headers.get('content-type') ?? '') ||
    response.headers.has('set-cookie') ||
    response.headers.has('cache-control') ||
    varies(response)
  )
    return response;
  const text = await response.text();
  const place = address || key.replace(/^[^/]*/, '');
  const end =
    (hasLiteSpeed() || hasCloudflare()) && response.headers.get('content-type')!.startsWith('text/html') ? text.lastIndexOf('</body>') : -1;
  const seen = end < 0 ? '' : seenScript(place);
  const headers = admitScript([...response.headers] as [string, string][], seen.slice(8, -9));
  const body = end < 0 ? text : `${text.slice(0, end)}${seen}${text.slice(end)}`;
  const page: Page = {
    key,
    path: place,
    body,
    status: response.status,
    headers,
    version: start.version,
    seen: start.seen,
    marks: start.marks,
    made: Date.now(),
  };
  const current = isCurrent(page);
  if (current) {
    remember(page);
    writePage(page);
  }
  return new Response(body, {
    status: response.status,
    headers: [
      ...headers,
      ['X-Pressa-Made', new Date(page.made).toISOString()],
      ...(current ? [...sharedHeaders(key, labels(page), page.made), ...cloudflareHeaders(labels(page))] : []),
    ],
  });
}
/** Pages name the styles and scripts of the version that made them, so after an update all of them are made again. */
export async function renewAfterUpdate(version: string): Promise<void> {
  if (option('cache_made_by') === version) return;
  await setOption('cache_made_by', version);
  await touchContent();
}

export interface KeptPage {
  key: string;
  path: string;
  host: string;
  made: string;
  bytes: number;
  from: 'memory' | 'disk';
  hits: number;
  marks: string[];
  current: boolean;
}
/** Pages kept now, the most visited first. */
export function listPages(limit = 200): KeptPage[] {
  const { pages, hits } = state();
  const found = new Map<string, KeptPage>();
  const add = (page: Page, from: KeptPage['from']): void => {
    const host = page.key.slice(0, page.key.indexOf('/'));
    found.set(page.key, {
      key: page.key,
      path: page.path,
      host,
      made: new Date(page.made).toISOString(),
      bytes: Buffer.byteLength(page.body),
      from,
      hits: hits.get(host + page.path)?.count ?? 0,
      marks: [...page.marks],
      current: isCurrent(page),
    });
  };
  for (const page of pages.values()) add(page, 'memory');
  for (const name of readdirSync(folder())) {
    if (found.size >= limit) break;
    if (!name.endsWith('.page')) continue;
    const page = readPage(path.join(folder(), name));
    if (page && !found.has(page.key)) add(page, 'disk');
  }
  return [...found.values()]
    .filter((page) => page.current)
    .sort((a, b) => b.hits - a.hits || a.path.localeCompare(b.path))
    .slice(0, limit);
}
/** Removes one page, also from the places outside. */
export async function dropPage(key: string): Promise<void> {
  const address = state().pages.get(key)?.path ?? readPage(fileOf(key))?.path;
  state().pages.delete(key);
  for (const file of [fileOf(key), asideOf(key)]) rmSync(file, { force: true });
  if (address && hasCopies()) await clearCopies([address], [pageMark(address)]);
}
export function clearPages(): void {
  state().pages.clear();
  for (const name of readdirSync(folder())) rmSync(path.join(folder(), name), { force: true });
}
/** Removes copies nobody will see again, and the oldest ones when there are too many. */
export function sweepPages(): number {
  const list = readdirSync(folder())
    .map((name) => {
      const file = path.join(folder(), name);
      const info = statSync(file, { throwIfNoEntry: false });
      return { file, time: info?.mtimeMs ?? 0, size: info?.size ?? 0 };
    })
    .sort((a, b) => b.time - a.time);
  let [size, gone] = [0, 0];
  for (const [index, item] of list.entries()) {
    size += item.size;
    if (index < DISK_PAGES && size <= DISK_WEIGHT && item.time + TROUBLE > Date.now()) continue;
    rmSync(item.file, { force: true });
    gone++;
  }
  return gone;
}
export const keptWeight = (): { pages: number; bytes: number } => {
  const files = existsSync(folder()) ? readdirSync(folder()).filter((name) => name.endsWith('.page')) : [];
  return {
    pages: files.length,
    bytes: files.reduce((sum, name) => sum + (statSync(path.join(folder(), name), { throwIfNoEntry: false })?.size ?? 0), 0),
  };
};

/** How many of the most visited pages are made again after a change, before somebody asks for them. */
const WARM = 12;
export const popularPages = (limit = WARM): { host: string; path: string }[] =>
  [...state().hits.values()].sort((a, b) => b.count - a.count).slice(0, limit);
function warmSoon(): void {
  if (process.env.VITEST || !option('cache_warm') || !option('cache_pages') || !state().hits.size) return;
  clearTimeout(state().warming);
  // Several changes made in a row are one change for the visitors.
  state().warming = setTimeout(() => void warmPages().catch((error) => console.error('[cache]', error.message)), 3000).unref();
}
/** Asks the site for its most visited pages, one after another, so the first visitor after a change does not wait. */
export async function warmPages(): Promise<number> {
  const { askSelf } = await import('./self.ts');
  let made = 0;
  for (const page of popularPages()) if ((await askSelf(page.path, { host: page.host }).catch(() => null))?.status === 200) made++;
  return made;
}
