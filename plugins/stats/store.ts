import { createHash, createHmac, randomBytes } from 'node:crypto';
import { all, count, get, insert, now, run, transaction } from '@/core/db';
import { isWriter } from '@/core/access';
import { option, setOption } from '@/core/options';
import type { User } from '@/core/users';
import { botName, campaignOf, deviceOf, isAhead, sourceOf } from './visit';

export type Kind = 'view' | 'bot' | 'goal' | 'test' | 'file';
export interface Event {
  day: string;
  at: string;
  who: string;
  kind: Kind;
  path: string;
  post_id: number | null;
  source: string;
  campaign: string;
  device: string;
  country: string;
  name: string;
  value: number;
}
type Settings = Record<string, any>;
export const settingsOf = (): Settings => option('plugin_stats', {});
export const dayOf = (at = Date.now()): string => new Date(at).toLocaleDateString('sv-SE', { timeZone: option('timezone') });

interface Memory {
  salt: { day: string; value: string } | null;
  rows: Event[];
  timer?: NodeJS.Timeout;
  posts: Map<string, number | null>;
}
const memory = globalThis as unknown as { __pressaStats?: Memory };
const state = (): Memory => (memory.__pressaStats ??= { salt: null, rows: [], posts: new Map() });
/**
 * The secret of a day. It tells two visitors apart while the day lasts and is replaced on the next
 * one, so nobody, the owner included, can follow a person from day to day or come back to an address.
 */
export async function saltOf(day: string): Promise<string> {
  const current = state();
  if (current.salt?.day === day) return current.salt.value;
  const saved = option<{ day: string; value: string } | null>('stats_salt', null);
  if (saved?.day !== day) await setOption('stats_salt', { day, value: randomBytes(32).toString('hex') });
  current.salt = option<{ day: string; value: string }>('stats_salt', { day, value: '' });
  return current.salt.value;
}
export async function whoIs(address: string, agent: string, day = dayOf()): Promise<string> {
  return createHmac('sha256', await saltOf(day))
    .update(`${address}|${agent}`)
    .digest('base64url')
    .slice(0, 16);
}

export interface Served {
  request: Request;
  url: URL;
  user: User | null;
  address: string;
  status: number;
  type: string;
}
const FILES = /\.(pdf|docx?|odt|xlsx?|ods|csv|pptx?|odp|zip|rar|7z|epub|mobi|mp3|m4a|wav|mp4|mov|apk|exe|dmg|msi|ics|gpx|dwg|psd|ai)$/i;
/** Counts one answer of the site, if a person or a program has read a page or taken a file. */
export async function note({ request, url, user, address, status, type }: Served): Promise<void> {
  if (request.method !== 'GET' || (status !== 200 && status !== 206 && status !== 304) || isAhead(request.headers)) return;
  const file = url.pathname.startsWith('/uploads/') && FILES.test(url.pathname);
  if (!file && (!type.startsWith('text/html') || /^\/(pressa|api|uploads)\//.test(url.pathname))) return;
  // The rest of a film or a book asked for in pieces is not another download.
  if (file && request.headers.has('range') && !/^bytes=0-/.test(request.headers.get('range')!)) return;
  if (url.searchParams.has('preview') || url.searchParams.has('customize') || url.searchParams.has('shared')) return;
  if (user && settingsOf().staff !== true && isWriter(user)) return;
  const agent = request.headers.get('user-agent') ?? '';
  const bot = botName(request.headers);
  const day = dayOf();
  const { source, campaign } = campaignOf(url.searchParams);
  const country = (request.headers.get('cf-ipcountry') ?? request.headers.get('x-country-code') ?? '').toUpperCase();
  let path = url.pathname;
  try {
    path = decodeURI(path);
  } catch {
    /* An address that makes no sense stays as it came. */
  }
  add({
    day,
    at: now(),
    who: bot ? '' : await whoIs(address, agent, day),
    kind: bot ? 'bot' : file ? 'file' : 'view',
    path: path.slice(0, 300),
    post_id: null,
    source: source || sourceOf(request.headers.get('referer') ?? '', url.hostname),
    campaign,
    device: bot ? '' : deviceOf(agent),
    country: /^[A-Z]{2}$/.test(country) && country !== 'XX' ? country : '',
    name: bot,
    value: 0,
  });
}
/** Counts something people came for: a form, a purchase, a sign-up. */
export async function goal(
  name: string,
  visit: { request: Request; url: URL; user: User | null; address: string } | undefined,
  value = 0,
): Promise<void> {
  if (!visit || (visit.user && settingsOf().staff !== true && isWriter(visit.user))) return;
  const agent = visit.request.headers.get('user-agent') ?? '';
  const from = visit.request.headers.get('referer') ?? '';
  const day = dayOf();
  add({
    day,
    at: now(),
    who: await whoIs(visit.address, agent, day),
    kind: 'goal',
    path: URL.canParse(from) ? decodeURI(new URL(from).pathname).slice(0, 300) : visit.url.pathname,
    post_id: null,
    source: '',
    campaign: '',
    device: deviceOf(agent),
    country: '',
    name: name.slice(0, 200),
    value,
  });
}
export function add(event: Event): void {
  const current = state();
  // A flood would only fill the memory; what is above this is lost and nothing else suffers.
  if (current.rows.length < 20_000) current.rows.push(event);
  if (current.rows.length >= 500) void flush();
  else current.timer ??= setTimeout(() => void flush(), 3000).unref();
}
let writing: Promise<void> = Promise.resolve();
/** Writes down what has gathered, many rows at a time, so that no visitor waits for it. */
export function flush(): Promise<void> {
  const current = state();
  clearTimeout(current.timer);
  current.timer = undefined;
  const rows = current.rows.splice(0);
  if (rows.length) writing = writing.then(() => write(rows)).catch((error) => console.error('[stats]', error.message));
  return writing;
}
async function write(rows: Event[]): Promise<void> {
  const { posts } = state();
  const slugs = [...new Set(rows.filter((row) => row.kind === 'view' && !posts.has(row.path)).map((row) => row.path))];
  if (posts.size > 5000) posts.clear();
  for (const path of slugs) posts.set(path, await postAt(path));
  for (let at = 0; at < rows.length; at += 60) {
    const part = rows.slice(at, at + 60);
    await run(
      `INSERT INTO {st_events} (day, at, who, kind, path, post_id, source, campaign, device, country, name, value) VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      ...part.flatMap((row) => [
        row.day,
        row.at,
        row.who,
        row.kind,
        row.path,
        row.kind === 'view' ? (posts.get(row.path) ?? null) : row.post_id,
        row.source,
        row.campaign,
        row.device,
        row.country,
        row.name,
        row.value,
      ]),
    );
  }
}
/** The entry at an address, found by its last part. */
async function postAt(path: string): Promise<number | null> {
  const slug = path.split('/').filter(Boolean).at(-1);
  if (!slug) return null;
  const rows = await all<{ id: number }>("SELECT id FROM {posts} WHERE slug = ? AND status = 'publish' LIMIT 2", slug);
  return rows.length === 1 ? Number(rows[0].id) : null;
}
export const forgetPosts = (): void => state().posts.clear();

export type Part =
  'all' | 'page' | 'post' | 'source' | 'campaign' | 'device' | 'country' | 'goal' | 'file' | 'bot' | 'entry' | 'exit' | 'single';
export interface Sum {
  name: string;
  views: number;
  people: number;
  value: number;
}
/** Narrows numbers down to people with something in common, for one screen at a time. */
export interface Filter {
  by: 'source' | 'campaign' | 'device' | 'country' | 'page' | 'file' | 'goal';
  value: string;
}
const COLUMN: Record<Exclude<Filter['by'], 'source'>, [column: string, kind: Kind]> = {
  campaign: ['campaign', 'view'],
  device: ['device', 'view'],
  country: ['country', 'view'],
  page: ['path', 'view'],
  file: ['path', 'file'],
  goal: ['name', 'goal'],
};
/** First pages of people on a day; the first one says where a person came from. */
const FIRST = "SELECT MIN(id) AS id FROM {st_events} WHERE day = ? AND kind = 'view' GROUP BY who";
const LAST = "SELECT MAX(id) AS id FROM {st_events} WHERE day = ? AND kind = 'view' GROUP BY who";
/** Condition for people of a day who fit the filter, with its values. */
function peopleOf(day: string, filter?: Filter): { where: string; values: string[] } {
  if (!filter) return { where: '', values: [] };
  if (filter.by === 'source')
    return {
      where: `AND who IN (SELECT o.who FROM {st_events} o JOIN (${FIRST}) f ON f.id = o.id WHERE o.source = ?)`,
      values: [day, filter.value],
    };
  const [column, kind] = COLUMN[filter.by];
  return {
    where: `AND who IN (SELECT o.who FROM {st_events} o WHERE o.day = ? AND o.kind = ? AND o.${column} = ?)`,
    values: [day, kind, filter.value],
  };
}
/** Every way of looking at a day, counted from its events. */
export async function countDay(day: string, filter?: Filter): Promise<{ part: Part; sum: Sum }[]> {
  const people = peopleOf(day, filter);
  const found: { part: Part; sum: Sum }[] = [];
  const group = async (part: Part, column: string, kind: Kind, more = ''): Promise<void> => {
    for (const row of await all<{ name: string; views: number; people: number; value: number | null }>(
      `SELECT ${column} AS name, COUNT(*) AS views, COUNT(DISTINCT who) AS people, SUM(value) AS value FROM {st_events} WHERE day = ? AND kind = ? ${more} ${people.where} GROUP BY ${column}`,
      day,
      kind,
      ...people.values,
    ))
      found.push({
        part,
        sum: { name: String(row.name ?? ''), views: Number(row.views), people: Number(row.people), value: Number(row.value ?? 0) },
      });
  };
  await group('page', 'path', 'view');
  await group('post', 'post_id', 'view', 'AND post_id IS NOT NULL');
  await group('device', 'device', 'view');
  await group('country', 'country', 'view', "AND country <> ''");
  await group('campaign', 'campaign', 'view', "AND campaign <> ''");
  await group('goal', 'name', 'goal');
  await group('file', 'path', 'file');
  // Programs are not people, so a filter that picks people leaves them out.
  if (!filter) await group('bot', 'name', 'bot');
  const whole = await get<{ views: number; people: number }>(
    `SELECT COUNT(*) AS views, COUNT(DISTINCT who) AS people FROM {st_events} WHERE day = ? AND kind = 'view' ${people.where}`,
    day,
    ...people.values,
  );
  found.push({ part: 'all', sum: { name: '', views: Number(whole!.views), people: Number(whole!.people), value: 0 } });
  // The first page of a person says where they came from, the last one where they left.
  for (const [part, column, edge] of [
    ['entry', 'path', FIRST],
    ['exit', 'path', LAST],
    ['source', 'source', FIRST],
  ] as const)
    for (const row of await all<{ name: string; people: number }>(
      `SELECT v.${column} AS name, COUNT(*) AS people FROM {st_events} v JOIN (${edge}) f ON f.id = v.id WHERE 1 = 1 ${people.where} GROUP BY v.${column}`,
      day,
      ...people.values,
    ))
      found.push({ part, sum: { name: String(row.name), views: Number(row.people), people: Number(row.people), value: 0 } });
  const single = await count(
    `SELECT COUNT(*) FROM (SELECT who FROM {st_events} WHERE day = ? AND kind = 'view' ${people.where} GROUP BY who HAVING COUNT(*) = 1) x`,
    day,
    ...people.values,
  );
  found.push({ part: 'single', sum: { name: '', views: single, people: single, value: 0 } });
  return found;
}
const keyOf = (day: string, part: string, name: string, origin: string): string =>
  createHash('sha256').update([day, part, name, origin].join('\u0000')).digest('hex').slice(0, 48);
export async function putSums(day: string, sums: { part: Part; sum: Sum }[], origin = ''): Promise<void> {
  await transaction(async () => {
    await run('DELETE FROM {st_sums} WHERE day = ? AND origin = ?', day, origin);
    for (const { part, sum } of sums)
      await insert('st_sums', {
        make_key: keyOf(day, part, sum.name, origin),
        day,
        part,
        name: sum.name.slice(0, 480),
        views: sum.views,
        people: sum.people,
        value: sum.value,
        origin,
      });
  });
}
export interface Test {
  name: string;
  aim: string;
}
export const testsOf = (): Test[] =>
  (Array.isArray(settingsOf().tests) ? settingsOf().tests : [])
    .filter((row: any) => row?.name && row?.aim)
    .map((row: any) => ({ name: String(row.name).trim(), aim: String(row.aim).trim() }));
/** People who saw a version of a test on a day, and those of them who then reached its aim. */
export async function countTest({ name, aim }: Test, version: number, day: string): Promise<{ people: number; done: number }> {
  const wanted = /^(?:cel|goal):\s*(.+)$/i.exec(aim)?.[1]?.trim();
  return {
    people: await count(
      "SELECT COUNT(DISTINCT who) FROM {st_events} WHERE day = ? AND kind = 'test' AND name = ? AND value = ?",
      day,
      name,
      version,
    ),
    done: await count(
      `SELECT COUNT(DISTINCT s.who) FROM {st_events} s JOIN {st_events} g ON g.who = s.who AND g.day = s.day AND g.id > s.id WHERE s.day = ? AND s.kind = 'test' AND s.name = ? AND s.value = ? AND ${wanted ? "g.kind = 'goal' AND LOWER(g.name) = ?" : "g.kind = 'view' AND (g.path = ? OR g.path = ?)"}`,
      day,
      name,
      version,
      ...(wanted ? [wanted.toLowerCase()] : [aim, aim.endsWith('/') ? aim.slice(0, -1) : `${aim}/`]),
    ),
  };
}
/** Days with a test that have not been summed up yet. Details go away after a time, and a result must not go with them. */
export const testDays = async (name: string): Promise<string[]> =>
  (
    await all<{ day: string }>(
      "SELECT DISTINCT day FROM {st_events} WHERE kind = 'test' AND name = ? AND day NOT IN (SELECT day FROM {st_sums} WHERE part = 'test' AND name = ?)",
      name,
      `0:${name}`,
    )
  ).map((row) => row.day);
async function keepTests(today: string): Promise<void> {
  for (const test of testsOf())
    for (const day of (await testDays(test.name)).filter((one) => one < today))
      await transaction(async () => {
        for (const version of [0, 1]) {
          const { people, done } = await countTest(test, version, day);
          const name = `${version}:${test.name}`;
          await insert('st_sums', {
            make_key: keyOf(day, 'test', name, 'test'),
            day,
            part: 'test',
            name,
            views: done,
            people,
            value: 0,
            origin: 'test',
          });
        }
      });
}
/** Turns finished days into sums and drops events older than the settings allow. */
export async function closeDays(): Promise<number> {
  await flush();
  const today = dayOf();
  const days = await all<{ day: string }>(
    "SELECT DISTINCT day FROM {st_events} WHERE day < ? AND day NOT IN (SELECT day FROM {st_sums} WHERE part = 'all' AND origin = '') ORDER BY day",
    today,
  );
  for (const { day } of days) await putSums(day, await countDay(day));
  await keepTests(today);
  await run(
    'DELETE FROM {st_events} WHERE day < ?',
    dayOf(Date.now() - Math.min(400, Math.max(7, Number(settingsOf().keep) || 90)) * 864e5),
  );
  return days.length;
}
export const liveCount = async (): Promise<{
  people: number;
  pages: { path: string; people: number }[];
  sources: { name: string; people: number }[];
}> => {
  await flush();
  const since = new Date(Date.now() - 5 * 6e4).toISOString();
  const pages = await all<{ path: string; people: number }>(
    "SELECT path, COUNT(DISTINCT who) AS people FROM {st_events} WHERE at >= ? AND kind = 'view' GROUP BY path ORDER BY people DESC, path LIMIT 20",
    since,
  );
  const sources = await all<{ name: string; people: number }>(
    "SELECT source AS name, COUNT(DISTINCT who) AS people FROM {st_events} WHERE at >= ? AND kind = 'view' AND source <> '' GROUP BY source ORDER BY people DESC LIMIT 10",
    since,
  );
  return {
    people: await count("SELECT COUNT(DISTINCT who) FROM {st_events} WHERE at >= ? AND kind = 'view'", since),
    pages: pages.map((row) => ({ path: row.path, people: Number(row.people) })),
    sources: sources.map((row) => ({ name: row.name, people: Number(row.people) })),
  };
};
