import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Queries that made somebody wait. Only the text of a statement is kept, never the values given to
 * it, because those may hold personal data. The list lives in memory and is written to a small file
 * from time to time, so it is there after a restart.
 */
export interface Slow {
  sql: string;
  owner: string;
  times: number;
  total: number;
  longest: number;
  last: string;
}
/** From this many milliseconds a query counts as slow. The variable SLOW_QUERY_MS of the server changes it. */
export const SLOW = Math.max(1, Number(process.env.SLOW_QUERY_MS) || 100);
const KEPT = 60;
const store = globalThis as unknown as { __pressaSlow?: { list: Map<string, Slow>; timer?: NodeJS.Timeout } };
const file = (): string => path.join(path.resolve(process.env.DATA_DIR || './data'), 'slow-queries.json');
function state(): { list: Map<string, Slow>; timer?: NodeJS.Timeout } {
  if (store.__pressaSlow) return store.__pressaSlow;
  const list = new Map<string, Slow>();
  try {
    for (const item of JSON.parse(readFileSync(file(), 'utf8')) as Slow[])
      if (typeof item.sql === 'string') list.set(`${item.owner} ${item.sql}`, item);
  } catch {
    /* there is no list yet */
  }
  return (store.__pressaSlow = { list });
}
/** Lists of placeholders differ in length only, so they are one query. */
const shape = (sql: string): string =>
  sql
    .replace(/\?(?:\s*,\s*\?)+/g, '?…')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1000);
export function noteSlow(sql: string, ms: number, owner: string): void {
  if (ms < SLOW) return;
  const current = state();
  const text = shape(sql);
  const key = `${owner} ${text}`;
  const item = current.list.get(key) ?? { sql: text, owner, times: 0, total: 0, longest: 0, last: '' };
  current.list.set(key, {
    ...item,
    times: item.times + 1,
    total: item.total + ms,
    longest: Math.max(item.longest, ms),
    last: new Date().toISOString(),
  });
  if (current.list.size > KEPT * 2)
    for (const name of [...current.list]
      .sort((a, b) => b[1].total - a[1].total)
      .slice(KEPT)
      .map(([name]) => name))
      current.list.delete(name);
  if (!process.env.VITEST)
    current.timer ??= setTimeout(() => {
      current.timer = undefined;
      writeSlow();
    }, 30_000).unref();
}
function writeSlow(): void {
  try {
    writeFileSync(file(), JSON.stringify([...state().list.values()]), { mode: 0o600 });
  } catch {
    /* a full disk must not break the site */
  }
}
/** Those that took the most time together, first. */
export const slowQueries = (): Slow[] => [...state().list.values()].sort((a, b) => b.total - a.total).slice(0, KEPT);
export function clearSlow(): void {
  state().list.clear();
  if (existsSync(file())) writeSlow();
}
