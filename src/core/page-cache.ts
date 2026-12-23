import { upsert } from './db.ts';
import { addAction, applyFilters, type Actions } from './hooks.ts';
import { option } from './options.ts';

/**
 * Finished pages for visitors who are not signed in, kept in the memory of the process. A change
 * of anything visitors may see gives the content a new version, which every process learns with
 * its next request, so all copies of older versions are left behind at once.
 */
interface Page { body: string; status: number; headers: [string, string][]; version: string; until: number }
const LIFE = 10 * 6e4;
const PAGES = 500;
const WEIGHT = 32 * 1048576;

const store = globalThis as unknown as { __pressaPages?: Map<string, Page>; __pressaWatching?: boolean };
const pages = (): Map<string, Page> => (store.__pressaPages ??= new Map());
export const version = (): string => option('content_version', '');

/** Options that never reach a page for visitors. */
const PRIVATE = /^(content_version|update_|files_|customize_|look_versions_|scripts_|report_|hub_|packages_told|own_tables$|data_sources$|push_keys$|prefs_|geo_service$|notices_off_|schedule_off$|publish_|store_|media_store$|plugin_use$|ai_|stats_|indexnow_|(mail_log|activity|search|missing|draft|revision|contact)_days$|backup_|trash_days$|two_factor_roles$)/;
export async function touchContent(): Promise<void> {
  const value = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await upsert('options', ['name'], { name: 'content_version', value: JSON.stringify(value) });
  pages().clear();
}
const CHANGES = ['post.saved', 'post.published', 'post.trashed', 'post.deleted', 'term.saved', 'term.deleted', 'comment.created', 'comment.status', 'comment.deleted', 'media.added', 'media.replaced', 'media.deleted', 'menu.saved', 'user.updated', 'user.deleted', 'plugin.activated', 'plugin.deactivated', 'theme.switched'] as const satisfies (keyof Actions)[];
export function watchContent(): void {
  if (store.__pressaWatching) return;
  store.__pressaWatching = true;
  for (const name of CHANGES) addAction(name, touchContent, 1000, 'cache');
  addAction('option.saved', (name) => (PRIVATE.test(name) ? undefined : touchContent()), 1000, 'cache');
}

/** Key of a page that is the same for everybody, or an empty string. */
export async function pageKey(request: Request, url: URL): Promise<string> {
  if (import.meta.env?.DEV || !option('cache_pages') || request.method !== 'GET' || url.search || /(^|;\s*)pressa_/.test(request.headers.get('cookie') ?? '') || request.headers.has('authorization')) return '';
  return (await applyFilters('cache.page', true, url)) ? `${request.headers.get('host')}${url.pathname}` : '';
}
export function cachedPage(key: string): Response | null {
  const page = key ? pages().get(key) : undefined;
  if (!page) return null;
  if (page.version !== version() || page.until < Date.now()) { pages().delete(key); return null; }
  return new Response(page.body, { status: page.status, headers: [...page.headers, ['X-Pressa-Cache', 'hit']] });
}
/** Pages, and lists for machines, such as the site map and feeds. */
const STORED = /^(text\/html|application\/(rss\+)?xml)\b/;
/** Whether a response admits that it depends on who asks. */
const varies = (response: Response): boolean => (response.headers.get('vary') ?? '').split(',').some((name) => name.trim() && !/^(accept-encoding|origin)$/i.test(name.trim()));
/**
 * Keeps a page and returns it again, because reading a response uses it up. `personal` means that
 * it set a cookie, and `started` is the version of the content from before the page was built: a
 * page built while something changed may show what is no longer public, so it is not kept.
 */
export async function keepPage(key: string, response: Response, personal: boolean, started = version()): Promise<Response> {
  if (!key || personal || response.status !== 200 || !STORED.test(response.headers.get('content-type') ?? '') || response.headers.has('set-cookie') || response.headers.has('cache-control') || varies(response)) return response;
  const body = await response.text();
  if (version() !== started) return new Response(body, { status: response.status, headers: response.headers });
  const map = pages();
  map.delete(key);
  map.set(key, { body, status: response.status, headers: [...response.headers], version: started, until: Date.now() + LIFE });
  let weight = [...map.values()].reduce((sum, page) => sum + page.body.length, 0);
  for (const [name, page] of map) { if (map.size <= PAGES && weight <= WEIGHT) break; map.delete(name); weight -= page.body.length; }
  return new Response(body, { status: response.status, headers: response.headers });
}
