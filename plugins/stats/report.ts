import { createHmac } from 'node:crypto';
import { all, get } from '@/core/db';
import { ASSISTANTS } from './visit';
import { countDay, countTest, dayOf, flush, saltOf, testDays, whoIs, type Filter, type Part, type Sum } from './store';

export const nextDay = (day: string, count = 1): string =>
  new Date(Date.parse(`${day}T12:00:00Z`) + count * 864e5).toISOString().slice(0, 10);
export const daysIn = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
export interface Report {
  days: { day: string; views: number; people: number }[];
  views: number;
  people: number;
  single: number;
  parts: Record<Part, Sum[]>;
}
const PARTS: Part[] = ['all', 'page', 'post', 'source', 'campaign', 'device', 'country', 'goal', 'file', 'bot', 'entry', 'exit', 'single'];
/**
 * Numbers of a stretch of days. Finished days come from sums, and today is counted anew. People of
 * different days are added up, because nothing here can tell that somebody has come back.
 */
export async function report(from: string, to: string, filter?: Filter): Promise<Report> {
  await flush();
  const today = dayOf();
  const parts = Object.fromEntries(PARTS.map((part) => [part, new Map<string, Sum>()])) as Record<Part, Map<string, Sum>>;
  const days = new Map<string, { views: number; people: number }>();
  const take = (day: string, part: Part, sum: Sum): void => {
    if (part === 'all') {
      const known = days.get(day) ?? { views: 0, people: 0 };
      days.set(day, { views: known.views + sum.views, people: known.people + sum.people });
    }
    const known = parts[part].get(sum.name);
    if (known) {
      known.views += sum.views;
      known.people += sum.people;
      known.value += sum.value;
    } else parts[part].set(sum.name, { ...sum });
  };
  // Sums do not know who did what, so a filter counts from the details, as far back as they reach.
  if (!filter) {
    for (const row of await all<{ day: string; views: number; people: number }>(
      "SELECT day, SUM(views) AS views, SUM(people) AS people FROM {st_sums} WHERE part = 'all' AND day >= ? AND day <= ? GROUP BY day",
      from,
      to,
    ))
      take(row.day, 'all', { name: '', views: Number(row.views), people: Number(row.people), value: 0 });
    for (const row of await all<{ part: Part; name: string; views: number; people: number; value: number }>(
      "SELECT part, name, SUM(views) AS views, SUM(people) AS people, SUM(value) AS value FROM {st_sums} WHERE part NOT IN ('all', 'test') AND day >= ? AND day <= ? GROUP BY part, name",
      from,
      to,
    ))
      take('', row.part, { name: row.name, views: Number(row.views), people: Number(row.people), value: Number(row.value) });
  }
  // Days nobody has closed yet, usually only the present one.
  const open = await all<{ day: string }>(
    `SELECT DISTINCT day FROM {st_events} WHERE day >= ? AND day <= ?${filter ? '' : " AND day NOT IN (SELECT day FROM {st_sums} WHERE part = 'all' AND origin = '')"}`,
    from,
    to,
  );
  for (const { day } of open) for (const { part, sum } of await countDay(day, filter)) take(day, part, sum);
  const sorted = (part: Part): Sum[] =>
    [...parts[part].values()].sort((a, b) => b.people - a.people || b.views - a.views || a.name.localeCompare(b.name));
  const list = Array.from({ length: Math.min(4000, daysIn(from, to)) }, (_, index) => nextDay(from, index))
    .filter((day) => day <= today || day === from)
    .map((day) => ({ day, ...(days.get(day) ?? { views: 0, people: 0 }) }));
  return {
    days: list,
    views: list.reduce((sum, one) => sum + one.views, 0),
    people: list.reduce((sum, one) => sum + one.people, 0),
    single: parts.single.get('')?.people ?? 0,
    parts: Object.fromEntries(PARTS.map((part) => [part, sorted(part)])) as Record<Part, Sum[]>,
  };
}

/** People brought by assistants. Pages are known only as long as details of visits are kept. */
export async function assistants(
  from: string,
  to: string,
): Promise<{ month: string; name: string; people: number; pages: { path: string; people: number }[] }[]> {
  await flush();
  const marks = ASSISTANTS.map(() => '?').join(', ');
  const sums = new Map<string, { month: string; name: string; people: number; pages: { path: string; people: number }[] }>();
  const add = (month: string, name: string, people: number): void => {
    const key = `${month}|${name}`;
    const known = sums.get(key) ?? { month, name, people: 0, pages: [] };
    known.people += people;
    sums.set(key, known);
  };
  for (const row of await all(
    `SELECT SUBSTR(day, 1, 7) AS month, name, SUM(people) AS people FROM {st_sums} WHERE part = 'source' AND name IN (${marks}) AND day >= ? AND day <= ? GROUP BY SUBSTR(day, 1, 7), name`,
    ...ASSISTANTS,
    `${from}-01`,
    `${to}-31`,
  ))
    add(row.month, row.name, Number(row.people));
  if (to >= dayOf().slice(0, 7))
    for (const { part, sum } of await countDay(dayOf()))
      if (part === 'source' && ASSISTANTS.includes(sum.name)) add(dayOf().slice(0, 7), sum.name, sum.people);
  for (const row of await all(
    `SELECT SUBSTR(day, 1, 7) AS month, source, path, COUNT(DISTINCT who) AS people FROM {st_events} WHERE kind = 'view' AND source IN (${marks}) AND day >= ? AND day <= ? GROUP BY SUBSTR(day, 1, 7), source, path ORDER BY people DESC LIMIT 500`,
    ...ASSISTANTS,
    `${from}-01`,
    `${to}-31`,
  ))
    sums.get(`${row.month}|${row.source}`)?.pages.push({ path: row.path, people: Number(row.people) });
  return [...sums.values()];
}

/** Where people go from a page and where they come to it from, counted by visits of one day. */
export async function pathsAround(
  path: string,
  from: string,
  to: string,
): Promise<{ before: Sum[]; after: Sum[]; people: number; left: number }> {
  await flush();
  const [before, after] = [new Map<string, number>(), new Map<string, number>()];
  let [people, left, key] = [0, 0, ''];
  let steps: string[] = [];
  const count_ = (map: Map<string, number>, name: string): void => void map.set(name, (map.get(name) ?? 0) + 1);
  const close = (): void => {
    const at = steps.indexOf(path);
    if (at < 0) return;
    people++;
    if (at > 0) count_(before, steps[at - 1]);
    if (steps[at + 1]) count_(after, steps[at + 1]);
    else left++;
  };
  // Read in pieces and in order, so one question to the database is enough for thousands of people.
  for (let offset = 0; ; offset += 20_000) {
    const rows = await all<{ day: string; who: string; path: string }>(
      "SELECT day, who, path FROM {st_events} WHERE day >= ? AND day <= ? AND kind = 'view' AND who IN (SELECT who FROM {st_events} WHERE day >= ? AND day <= ? AND kind = 'view' AND path = ?) ORDER BY day, who, id LIMIT 20000 OFFSET ?",
      from,
      to,
      from,
      to,
      path,
      offset,
    );
    for (const row of rows) {
      const own = `${row.day}|${row.who}`;
      if (own !== key) {
        close();
        [key, steps] = [own, []];
      }
      if (row.path !== steps.at(-1)) steps.push(row.path);
    }
    if (rows.length < 20_000) break;
  }
  close();
  const list = (map: Map<string, number>): Sum[] =>
    [...map]
      .map(([name, count]) => ({ name, views: count, people: count, value: 0 }))
      .sort((a, b) => b.people - a.people)
      .slice(0, 15);
  return { before: list(before), after: list(after), people, left };
}
/** How many people pass each step of a way, in its order. A step is an address, with a star for any ending, or `goal: name`. */
export async function funnel(steps: string[], from: string, to: string): Promise<{ step: string; people: number }[]> {
  await flush();
  const reached = steps.map(() => 0);
  const fits = (step: string, row: { kind: string; path: string; name: string }): boolean => {
    const aim = /^(?:cel|goal):\s*(.+)$/i.exec(step)?.[1];
    if (aim) return row.kind === 'goal' && row.name.toLowerCase() === aim.trim().toLowerCase();
    if (row.kind !== 'view') return false;
    return step.endsWith('*') ? row.path.startsWith(step.slice(0, -1)) : row.path.replace(/\/+$/, '') === step.replace(/\/+$/, '');
  };
  let last = '';
  let at = 0;
  // Read by person and in order, a piece at a time, so a busy month does not have to fit in the memory.
  for (let offset = 0; ; offset += 20_000) {
    const rows = await all<{ who: string; day: string; kind: string; path: string; name: string }>(
      "SELECT who, day, kind, path, name FROM {st_events} WHERE day >= ? AND day <= ? AND kind IN ('view', 'goal') ORDER BY day, who, id LIMIT 20000 OFFSET ?",
      from,
      to,
      offset,
    );
    for (const row of rows) {
      const key = `${row.day}|${row.who}`;
      if (key !== last) {
        last = key;
        at = 0;
      }
      if (at < steps.length && fits(steps[at], row)) reached[at++]++;
    }
    if (rows.length < 20_000) break;
  }
  return steps.map((step, index) => ({ step, people: reached[index] }));
}

/** Which of two versions a person sees. The same one for the whole day, with nothing kept in the browser. */
export async function versionFor(test: string, address: string, agent: string): Promise<{ version: 0 | 1; who: string }> {
  const day = dayOf();
  const who = await whoIs(address, agent, day);
  return {
    version: (createHmac('sha256', await saltOf(day))
      .update(`${test}|${who}`)
      .digest()[0] % 2) as 0 | 1,
    who,
  };
}
export interface TestResult {
  name: string;
  versions: { people: number; done: number; rate: number }[];
  /** How sure the difference is, from 0 to 1. */ sure: number;
  from: string;
  to: string;
}
/** Compares two versions by how many of those who saw them went on to the page or the goal of the test. */
export async function testResult(name: string, aim: string): Promise<TestResult> {
  await flush();
  const kept = await get<{ first: string | null; last: string | null }>(
    "SELECT MIN(day) AS first, MAX(day) AS last FROM {st_sums} WHERE part = 'test' AND name = ?",
    `0:${name}`,
  );
  // Without an aim the test is over, and only its kept days speak.
  const open = aim ? await testDays(name) : [];
  const days = [kept?.first, kept?.last, ...open].filter((day): day is string => !!day).sort();
  const versions = await Promise.all(
    [0, 1].map(async (version) => {
      const sum = await get<{ people: number | null; done: number | null }>(
        "SELECT SUM(people) AS people, SUM(views) AS done FROM {st_sums} WHERE part = 'test' AND name = ?",
        `${version}:${name}`,
      );
      let [people, done] = [Number(sum?.people ?? 0), Number(sum?.done ?? 0)];
      for (const day of open) {
        const fresh = await countTest({ name, aim }, version, day);
        people += fresh.people;
        done += fresh.done;
      }
      return { people, done, rate: people ? done / people : 0 };
    }),
  );
  return { name, versions, sure: certainty(versions[0], versions[1]), from: days[0] ?? '', to: days.at(-1) ?? '' };
}
/** Results of tests that are no longer in the settings. */
export async function pastTests(current: string[]): Promise<TestResult[]> {
  const names = (await all<{ name: string }>("SELECT DISTINCT name FROM {st_sums} WHERE part = 'test'"))
    .map((row) => row.name)
    .filter((name) => name.startsWith('0:'))
    .map((name) => name.slice(2))
    .filter((name) => !current.includes(name));
  return Promise.all(names.slice(0, 100).map((name) => testResult(name, '')));
}
/** Certainty that two rates differ, by the usual test of two proportions. */
export function certainty(a: { people: number; done: number }, b: { people: number; done: number }): number {
  if (a.people < 30 || b.people < 30) return 0;
  const both = (a.done + b.done) / (a.people + b.people);
  const spread = Math.sqrt(both * (1 - both) * (1 / a.people + 1 / b.people));
  if (!spread) return 0;
  const z = Math.abs(a.done / a.people - b.done / b.people) / spread;
  // Approximation of the normal distribution, right to six places.
  const k = 1 / (1 + 0.2316419 * z);
  const tail =
    Math.exp((-z * z) / 2) *
    0.3989422804 *
    k *
    (0.31938153 + k * (-0.356563782 + k * (1.781477937 + k * (-1.821255978 + k * 1.330274429))));
  return Math.max(0, 1 - 2 * tail);
}
