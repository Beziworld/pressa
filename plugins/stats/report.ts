import { createHmac } from 'node:crypto';
import { all, get } from '@/core/db';
import { ASSISTANTS } from './visit';
import { countDay, dayOf, flush, saltOf, whoIs, type Part, type Sum } from './store';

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
export async function report(from: string, to: string): Promise<Report> {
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
  for (const row of await all<{ day: string; part: Part; name: string; views: number; people: number; value: number }>(
    'SELECT day, part, name, views, people, value FROM {st_sums} WHERE day >= ? AND day <= ?',
    from,
    to,
  ))
    take(row.day, row.part, { name: row.name, views: Number(row.views), people: Number(row.people), value: Number(row.value) });
  // Days nobody has closed yet, usually only the present one.
  const open = await all<{ day: string }>(
    "SELECT DISTINCT day FROM {st_events} WHERE day >= ? AND day <= ? AND day NOT IN (SELECT day FROM {st_sums} WHERE part = 'all' AND origin = '')",
    from,
    to,
  );
  for (const { day } of open) for (const { part, sum } of await countDay(day)) take(day, part, sum);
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
  const people = await all<{ day: string; who: string }>(
    "SELECT DISTINCT day, who FROM {st_events} WHERE day >= ? AND day <= ? AND kind = 'view' AND path = ? LIMIT 5000",
    from,
    to,
    path,
  );
  const [before, after] = [new Map<string, number>(), new Map<string, number>()];
  let left = 0;
  for (const { day, who } of people) {
    const steps = (
      await all<{ path: string }>(
        "SELECT path FROM {st_events} WHERE who = ? AND day = ? AND kind = 'view' ORDER BY id LIMIT 200",
        who,
        day,
      )
    )
      .map((row) => row.path)
      .filter((one, index, list) => one !== list[index - 1]);
    const at = steps.indexOf(path);
    if (at > 0) before.set(steps[at - 1], (before.get(steps[at - 1]) ?? 0) + 1);
    const next = steps[at + 1];
    if (next) after.set(next, (after.get(next) ?? 0) + 1);
    else left++;
  }
  const list = (map: Map<string, number>): Sum[] =>
    [...map]
      .map(([name, count]) => ({ name, views: count, people: count, value: 0 }))
      .sort((a, b) => b.people - a.people)
      .slice(0, 15);
  return { before: list(before), after: list(after), people: people.length, left };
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
}
/** Compares two versions by how many of those who saw them went on to the page or the goal of the test. */
export async function testResult(name: string, aim: string): Promise<TestResult> {
  await flush();
  const versions = [
    { people: 0, done: 0, rate: 0 },
    { people: 0, done: 0, rate: 0 },
  ];
  const wanted = /^(?:cel|goal):\s*(.+)$/i.exec(aim)?.[1]?.trim();
  for (const version of [0, 1]) {
    versions[version].people = Number(
      (await get(
        "SELECT COUNT(*) AS n FROM (SELECT DISTINCT day, who FROM {st_events} WHERE kind = 'test' AND name = ? AND value = ?) x",
        name,
        version,
      ))!.n,
    );
    versions[version].done = Number(
      (await get(
        `SELECT COUNT(*) AS n FROM (SELECT DISTINCT s.day, s.who FROM {st_events} s JOIN {st_events} g ON g.who = s.who AND g.day = s.day AND g.id > s.id WHERE s.kind = 'test' AND s.name = ? AND s.value = ? AND ${wanted ? "g.kind = 'goal' AND LOWER(g.name) = ?" : "g.kind = 'view' AND (g.path = ? OR g.path = ?)"}) x`,
        name,
        version,
        ...(wanted ? [wanted.toLowerCase()] : [aim, aim.endsWith('/') ? aim.slice(0, -1) : `${aim}/`]),
      ))!.n,
    );
    versions[version].rate = versions[version].people ? versions[version].done / versions[version].people : 0;
  }
  return { name, versions, sure: certainty(versions[0], versions[1]) };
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
