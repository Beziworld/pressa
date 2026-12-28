import { createHash } from 'node:crypto';
import { all, insert, json, run, transaction } from '@/core/db';
import { secret } from '@/core/fields';
import { decrypt, encrypt, option, setOption } from '@/core/options';
import type { SearchAsk, SearchRow } from '@/core/seo/phrases';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { askService } from '../shop/links';
import { settingsOf } from './store';

/** Reads from Google Search Console which questions lead to which page. Nothing about the site is sent there. */
interface Keys {
  refresh?: string;
  access?: string;
  until?: number;
}
const keysOf = (): Keys => json<Keys>(decrypt(option<string>('stats_google', '')) || '{}', {});
const appOf = (): { id: string; key: string } => ({
  id: String(settingsOf().google_id ?? '').trim(),
  key: secret(settingsOf().google_secret).trim(),
});
export const canJoin = (): boolean => !!(appOf().id && appOf().key);
export const isJoined = (): boolean => !!keysOf().refresh;
export const backUrl = (): string => siteUrl('/pressa/stats/joined');
export function joinUrl(): string {
  const until = Date.now() + 15 * 6e4;
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: appOf().id, redirect_uri: backUrl(), response_type: 'code', scope: 'https://www.googleapis.com/auth/webmasters.readonly', access_type: 'offline', prompt: 'consent', state: `${until}.${sign(`search-console:${until}`)}` })}`;
}
const token = (body: Record<string, string>): Promise<{ data: any }> =>
  askService('Google', 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: appOf().id, client_secret: appOf().key, ...body }),
  });
export async function finishJoin(code: string, state: string): Promise<void> {
  const [until, mark = ''] = state.split('.');
  if (!(Number(until) > Date.now()) || !signedEquals(`search-console:${until}`, mark))
    throw new Error('Ten link już nie działa. Zacznij łączenie od nowa.');
  const { data } = await token({ grant_type: 'authorization_code', code, redirect_uri: backUrl() });
  if (!data?.refresh_token) throw new Error('Google nie dał stałego dostępu. Usuń zgodę na swoim koncie i połącz jeszcze raz.');
  await setOption(
    'stats_google',
    encrypt(
      JSON.stringify({
        refresh: data.refresh_token,
        access: data.access_token,
        until: Date.now() + (Number(data.expires_in) - 120) * 1000,
      }),
    ),
  );
}
export const leave = (): Promise<void> => setOption('stats_google', '');
async function access(): Promise<string> {
  const keys = keysOf();
  if (!keys.refresh) throw new Error('Połącz konto Google.');
  if (keys.access && Date.now() < (keys.until ?? 0)) return keys.access;
  const { data } = await token({ grant_type: 'refresh_token', refresh_token: keys.refresh });
  await setOption(
    'stats_google',
    encrypt(JSON.stringify({ ...keys, access: data.access_token, until: Date.now() + (Number(data.expires_in) - 120) * 1000 })),
  );
  return data.access_token;
}
/** The property of this site: the one written in the settings, a whole domain, or the address. */
async function property(key: string): Promise<string> {
  const own = String(settingsOf().google_site ?? '').trim();
  if (own) return own;
  const { data } = await askService('Google', 'https://www.googleapis.com/webmasters/v3/sites', {
    headers: { authorization: `Bearer ${key}` },
  });
  const names = new Set<string>(
    (data?.siteEntry ?? []).filter((one: any) => one.permissionLevel !== 'siteUnverifiedUser').map((one: any) => String(one.siteUrl)),
  );
  const host = new URL(siteUrl('/')).hostname.replace(/^www\./, '');
  const found = [siteUrl('/'), `sc-domain:${host}`, `https://${host}/`, `https://www.${host}/`].find((one) => names.has(one));
  if (!found) throw new Error('Na tym koncie Google nie ma tej witryny. Wpisz jej nazwę z Search Console w ustawieniach.');
  return found;
}
/** Brings the questions of a month, the present one anew each time. */
export async function bringSearch(month: string): Promise<number> {
  const key = await access();
  const site = await property(key);
  const [year, number] = month.split('-').map(Number);
  const rows: any[] = [];
  for (let start = 0; start < 100_000; start += 25_000) {
    const { data } = await askService(
      'Google',
      `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          startDate: `${month}-01`,
          endDate: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10),
          dimensions: ['page', 'query'],
          rowLimit: 25_000,
          startRow: start,
        }),
      },
    );
    rows.push(...(data?.rows ?? []));
    if ((data?.rows ?? []).length < 25_000) break;
  }
  await transaction(async () => {
    await run('DELETE FROM {st_search} WHERE month = ?', month);
    const seen = new Set<string>();
    for (const row of rows) {
      let path = String(row.keys?.[0] ?? '');
      try {
        path = decodeURI(new URL(path).pathname);
      } catch {
        continue;
      }
      const query = String(row.keys?.[1] ?? '').slice(0, 300);
      const name = createHash('sha256').update(`${month}\u0000${path}\u0000${query}`).digest('hex').slice(0, 48);
      if (seen.has(name)) continue;
      seen.add(name);
      await insert('st_search', {
        make_key: name,
        month,
        path: path.slice(0, 300),
        query,
        clicks: Math.round(row.clicks ?? 0),
        shown: Math.round(row.impressions ?? 0),
        place: Math.round((row.position ?? 0) * 10),
      });
    }
  });
  return rows.length;
}
/** Months before the present one, brought once, so that places can be compared with the past. */
export async function bringPast(count = 15): Promise<number> {
  const had = new Set(option<string[]>('stats_search_months', []));
  const now = new Date();
  let total = 0;
  for (let back = 1; back <= count; back++) {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
    if (had.has(month)) continue;
    total += await bringSearch(month);
    had.add(month);
    await setOption('stats_search_months', [...had].sort().slice(-40));
  }
  return total;
}
/** Sums of months for the SEO screens of the application. */
export async function searchFor({ from, to, path, query, by, limit = 5000 }: SearchAsk): Promise<SearchRow[]> {
  const parts = by.map((name) => `, ${name === 'path' ? 'path' : 'query'}`).join('');
  const rows = await all(
    `SELECT month${parts}, SUM(clicks) AS clicks, SUM(shown) AS shown, SUM(place * shown) AS place FROM {st_search} WHERE month >= ? AND month <= ? ${path ? 'AND path = ?' : ''} ${query ? 'AND query = ?' : ''} GROUP BY month${parts} ORDER BY shown DESC LIMIT ?`,
    from,
    to,
    ...(path ? [path] : []),
    ...(query ? [query] : []),
    limit,
  );
  return rows.map((row) => ({
    month: row.month,
    path: row.path ?? '',
    query: row.query ?? '',
    clicks: Number(row.clicks),
    shown: Number(row.shown),
    place: Number(row.shown) ? Number(row.place) / Number(row.shown) / 10 : 0,
  }));
}
export interface Asked {
  query: string;
  path: string;
  clicks: number;
  shown: number;
  place: number;
}
export const askedFor = async (from: string, to: string, path?: string): Promise<Asked[]> =>
  (
    await all<Asked>(
      `SELECT query, ${path ? '? AS path' : "'' AS path"}, SUM(clicks) AS clicks, SUM(shown) AS shown, SUM(place * shown) AS place FROM {st_search} WHERE month >= ? AND month <= ? ${path ? 'AND path = ?' : ''} GROUP BY query ORDER BY clicks DESC, shown DESC LIMIT 50`,
      ...(path ? [path] : []),
      from.slice(0, 7),
      to.slice(0, 7),
      ...(path ? [path] : []),
    )
  ).map((row) => ({
    query: row.query,
    path: row.path,
    clicks: Number(row.clicks),
    shown: Number(row.shown),
    place: Number(row.shown) ? Math.round(Number(row.place) / Number(row.shown)) / 10 : 0,
  }));
