import { all, json } from '../db.ts';
import { applyFilters } from '../hooks.ts';
import { option } from '../options.ts';
import { fold } from './words.ts';

/** What people type into a search engine and which page answers it. `place` is the average position. */
export interface SearchRow {
  month: string;
  path: string;
  query: string;
  clicks: number;
  shown: number;
  place: number;
}
/** Asked of a plugin that knows the numbers. Rows are sums of a month; parts not asked for are empty. */
export interface SearchAsk {
  from: string;
  to: string;
  path?: string;
  query?: string;
  /** What to keep apart within a month. */ by: ('path' | 'query')[];
  limit?: number;
}
/** Months in order, so the last one comes at the end. The present one is not complete. */
export const monthsBack = (count: number, end = 0, now = new Date()): string[] =>
  Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - end - count + 1 + index, 1)).toISOString().slice(0, 7),
  );
/** Null when no plugin has the data. */
export const searchRows = (ask: SearchAsk): Promise<SearchRow[] | null> => applyFilters('seo.search', null, ask);

interface Entry {
  id: number;
  type: string;
  title: string;
  path: string;
}
/** Every published entry by its address. */
async function entries(): Promise<Map<string, Entry>> {
  const { contentTypes } = await import('../types.ts');
  const { permalink } = await import('../posts.ts');
  const types = contentTypes().map((type) => type.name);
  const rows = await all(
    `SELECT id, type, title, slug, status, language, parent_id, published_at, created_at, author_id FROM {posts} WHERE status = 'publish' AND type IN (${types.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT 20000`,
    ...types,
  );
  const map = new Map<string, Entry>();
  for (const row of rows) {
    const path = decodeURI(await permalink(row as never));
    map.set(path, { id: row.id, type: row.type, title: row.title, path });
  }
  return map;
}
export interface Conflict {
  phrase: string;
  /** Told by the numbers of a search engine, or only by the phrases of entries. */ seen: boolean;
  pages: { entry: Entry; clicks: number; shown: number; place: number }[];
}
/**
 * Pages that stand in each other's way. Two entries with one phrase are a guess; the same question
 * bringing two pages into the results is a fact, provided that both of them really appear there.
 */
export async function conflicts(limit = 100): Promise<Conflict[]> {
  const known = await entries();
  const found: Conflict[] = [];
  const [from, , to] = monthsBack(3);
  const rows = await searchRows({ from, to, by: ['path', 'query'], limit: 50_000 });
  const questions = new Map<string, Map<string, { clicks: number; shown: number; sum: number }>>();
  for (const row of rows ?? []) {
    if (!row.query || !known.has(row.path)) continue;
    const pages = questions.get(row.query) ?? new Map();
    const page = pages.get(row.path) ?? { clicks: 0, shown: 0, sum: 0 };
    pages.set(row.path, { clicks: page.clicks + row.clicks, shown: page.shown + row.shown, sum: page.sum + row.place * row.shown });
    questions.set(row.query, pages);
  }
  const site = fold(String(option('site_title') ?? ''));
  for (const [phrase, pages] of questions) {
    const total = [...pages.values()].reduce((sum, page) => sum + page.shown, 0);
    // A name of the site brings many of its pages at once, and that is how it should be.
    if (site && fold(phrase).includes(site)) continue;
    const strong = [...pages].filter(([, page]) => page.shown >= 10 && page.shown / total >= 0.2);
    if (strong.length > 1)
      found.push({
        phrase,
        seen: true,
        pages: strong
          .map(([path, page]) => ({
            entry: known.get(path)!,
            clicks: page.clicks,
            shown: page.shown,
            place: page.sum / Math.max(1, page.shown),
          }))
          .sort((a, b) => b.clicks - a.clicks || b.shown - a.shown),
      });
  }
  found.sort((a, b) => b.pages.reduce((sum, page) => sum + page.shown, 0) - a.pages.reduce((sum, page) => sum + page.shown, 0));
  const phrases = new Map<string, { phrase: string; list: Entry[] }>();
  const byId = new Map([...known.values()].map((entry) => [entry.id, entry]));
  const languages = new Map(
    (await all("SELECT id, language FROM {posts} WHERE status = 'publish'")).map((row) => [row.id as number, String(row.language ?? '')]),
  );
  for (const row of await all("SELECT post_id, value FROM {post_meta} WHERE name = 'seo_focus'")) {
    const [entry, phrase] = [byId.get(row.post_id), String(json<unknown>(row.value, '') ?? '').trim()];
    if (!entry || !phrase) continue;
    // The same phrase in two languages is a translation and not a rival.
    const key = `${languages.get(entry.id)}|${fold(phrase)}`;
    phrases.set(key, { phrase, list: [...(phrases.get(key)?.list ?? []), entry] });
  }
  for (const { phrase, list } of phrases.values())
    if (list.length > 1 && !found.some((one) => fold(one.phrase) === fold(phrase)))
      found.push({ phrase, seen: false, pages: list.map((entry) => ({ entry, clicks: 0, shown: 0, place: 0 })) });
  return found.slice(0, limit);
}

export interface Fading {
  entry: Entry;
  before: number;
  now: number;
  /** Position in results, when it is known. */ places?: [number, number];
  /** Days since the last change. */ age: number;
}
export interface Fade {
  source: 'search' | 'visits' | null;
  /** Whether the same months of the year before are compared, which leaves seasons out. */ yearly: boolean;
  /** Change of the whole site, from -1 up. */ site: number;
  list: Fading[];
}
/** Entries that lose readers faster than the whole site does. */
export async function fading(limit = 50): Promise<Fade> {
  const known = await entries();
  const [recent, year, before] = [monthsBack(3, 1), monthsBack(3, 13), monthsBack(3, 4)];
  const sums = (
    rows: { path: string; value: number; shown?: number; place?: number }[],
  ): Map<string, { value: number; shown: number; sum: number }> => {
    const map = new Map<string, { value: number; shown: number; sum: number }>();
    for (const row of rows) {
      const old = map.get(row.path) ?? { value: 0, shown: 0, sum: 0 };
      map.set(row.path, {
        value: old.value + row.value,
        shown: old.shown + (row.shown ?? 0),
        sum: old.sum + (row.place ?? 0) * (row.shown ?? 0),
      });
    }
    return map;
  };
  const search = async (months: string[]) => {
    const rows = await searchRows({ from: months[0], to: months.at(-1)!, by: ['path'], limit: 50_000 });
    return rows && sums(rows.map((row) => ({ path: row.path, value: row.clicks, shown: row.shown, place: row.place })));
  };
  const visits = async (months: string[]) => {
    const rows = await applyFilters('seo.visits', null, { from: months[0], to: months.at(-1)! });
    return rows && sums(rows.map((row) => ({ path: row.path, value: row.views })));
  };
  let source: Fade['source'] = null;
  let [now, then, yearly] = [
    new Map<string, { value: number; shown: number; sum: number }>(),
    new Map<string, { value: number; shown: number; sum: number }>(),
    false,
  ];
  for (const [name, read, least] of [
    ['search', search, 30],
    ['visits', visits, 60],
  ] as const) {
    const current = await read(recent);
    if (!current?.size) continue;
    const old = await read(year);
    const enough = [...(old?.values() ?? [])].reduce((sum, item) => sum + item.value, 0) >= least;
    const past = enough ? old! : ((await read(before)) ?? new Map());
    if ([...past.values()].reduce((sum, item) => sum + item.value, 0) < least) continue;
    [source, now, then, yearly] = [name, current, past, enough];
    break;
  }
  if (!source) return { source, yearly, site: 0, list: [] };
  const total = (map: typeof now): number => [...map.values()].reduce((sum, item) => sum + item.value, 0);
  const site = total(now) / Math.max(1, total(then)) - 1;
  const changed = new Map(
    (await all("SELECT id, updated_at FROM {posts} WHERE status = 'publish'")).map((row) => [row.id as number, Date.parse(row.updated_at)]),
  );
  const list: Fading[] = [];
  for (const [path, old] of then) {
    const entry = known.get(path);
    if (!entry) continue;
    const current = now.get(path) ?? { value: 0, shown: 0, sum: 0 };
    const change = current.value / Math.max(1, old.value) - 1;
    // Small numbers jump by themselves, and a fall shared by the whole site says nothing about one text.
    if (old.value - current.value < (source === 'search' ? 10 : 20) || change > -0.3 || change > site - 0.1) continue;
    list.push({
      entry,
      before: old.value,
      now: current.value,
      ...(source === 'search' && old.shown && current.shown ? { places: [old.sum / old.shown, current.sum / current.shown] } : {}),
      age: Math.floor((Date.now() - (changed.get(entry.id) ?? Date.now())) / 864e5),
    });
  }
  return { source, yearly, site, list: list.sort((a, b) => b.before - b.now - (a.before - a.now)).slice(0, limit) };
}
export interface Position {
  query: string;
  focus: boolean;
  months: { month: string; clicks: number; shown: number; place: number | null }[];
}
/** Where one page has stood, month after month: its own phrase first, then the questions that bring most people. */
export async function positions(path: string, focus: string, count = 6): Promise<Position[] | null> {
  const months = monthsBack(count);
  const rows = await searchRows({ from: months[0], to: months.at(-1)!, path: decodeURI(path), by: ['query'], limit: 5000 });
  if (!rows) return null;
  const wanted = fold(focus.replace(/["„”]/g, '').trim());
  const map = new Map<string, SearchRow[]>();
  for (const row of rows) map.set(row.query, [...(map.get(row.query) ?? []), row]);
  return [...map]
    .map(([query, list]) => ({
      query,
      focus: !!wanted && fold(query) === wanted,
      weight: list.reduce((sum, row) => sum + row.clicks * 1000 + row.shown, 0),
      months: months.map((month) => {
        const row = list.find((one) => one.month === month);
        return { month, clicks: row?.clicks ?? 0, shown: row?.shown ?? 0, place: row ? row.place : null };
      }),
    }))
    .sort((a, b) => Number(b.focus) - Number(a.focus) || b.weight - a.weight)
    .slice(0, 10)
    .map(({ query, focus: own, months: list }) => ({ query, focus: own, months: list }));
}
