import { createHash } from 'node:crypto';
import { format } from 'node:util';
import { all, count, get, insert, now, run } from './db.ts';
import { labels, t } from './i18n.ts';

/**
 * Faults of the site for its owner. Everything the application reports to the log of the server
 * is also kept here: the same fault once, with the number of times and the last moment.
 * Addresses of people are left out.
 */
export interface Fault {
  id: number;
  /** Its number, the same one a visitor has seen on the page with the error. */ mark: string;
  area: string;
  message: string;
  detail: string;
  total: number;
  first_at: string;
  last_at: string;
}
const AREAS: Record<string, string> = labels({
  mail: 'Poczta',
  cache: 'Gotowe strony',
  schedule: 'Zadania w tle',
  backup: 'Kopie zapasowe',
  hook: 'Wtyczka',
  plugin: 'Wtyczka',
  tile: 'Kafelek kokpitu',
  seo: 'Wyszukiwarki',
  search: 'Wyszukiwarka witryny',
  admin: 'Panel',
  api: 'API',
  sso: 'Konta firmowe',
  company: 'Konta firmowe',
  scim: 'Konta firmowe',
  indexnow: 'Wyszukiwarki',
  activity: 'Dziennik zdarzeń',
  media: 'Pliki',
  pictures: 'Obrazy',
  updates: 'Aktualizacje',
  served: 'Strona',
  page: 'Strona',
  push: 'Powiadomienia',
  jobs: 'Prace w kolejce',
  undo: 'Cofanie',
  redirect: 'Przekierowania',
  bots: 'Boty',
});
export const areaName = (area: string): string => (Object.hasOwn(AREAS, area) ? t(AREAS[area]) : area);
interface State {
  waiting: Map<string, Omit<Fault, 'id' | 'mark'>>;
  timer?: NodeJS.Timeout;
  quiet: boolean;
}
const store = globalThis as unknown as { __pressaFaults?: State };
const state = (): State => (store.__pressaFaults ??= { waiting: new Map(), quiet: false });
const DAYS = 30;
const MOST = 200;

/** Leaves out what could tell something about a person or open a door. */
export const clean = (text: string): string =>
  text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '…@…')
    .replace(/\b(\d{1,3}\.){3}\d{1,3}\b/g, '…')
    .replace(/([?&](?:token|key|code|ticket|secret|password|email)=)[^&\s"']+/gi, '$1…')
    .replace(/\bBearer\s+\S+/gi, 'Bearer …')
    .replace(/:\/\/[^/\s:@]+:[^/\s@]+@/g, '://…@');
/** Faults that differ only in numbers and quoted words are one fault. */
const shape = (text: string): string =>
  text
    .replace(/\d+/g, '#')
    .replace(/"[^"]*"|'[^']*'|„[^”]*”/g, '…')
    .slice(0, 300);

/** What a report says, without anything about people, and the key under which the same fault is counted. */
function readFault(parts: unknown[]): { area: string; message: string; detail: string; key: string } {
  const head = typeof parts[0] === 'string' ? parts[0] : '';
  const mark = /^\[([\w -]{1,30})\]\s*/.exec(head);
  const status = mark && /^\d{3}$/.test(mark[1]);
  const error = parts.find((part) => part instanceof Error) as (Error & { code?: string }) | undefined;
  const said = clean(format(...parts.map((part) => (part instanceof Error ? part.message : part))))
    .replace(/^\[[\w -]{1,30}\]\s*/, '')
    .trim();
  const area = status ? 'page' : (mark?.[1].split(/[ /]/)[0].toLowerCase() ?? 'server');
  const message = (status && error ? clean(error.message) : said).slice(0, 480) || 'Error';
  const detail = clean(
    [
      status ? said : '',
      error?.code ? `code: ${error.code}` : '',
      (error?.stack ?? '')
        .split('\n')
        .slice(1, 9)
        .map((line) => line.trim().replace(/file:\/\/\/?/, ''))
        .join('\n'),
    ]
      .filter(Boolean)
      .join('\n'),
  ).slice(0, 3000);
  const key = createHash('sha256')
    .update(`${area}:${shape(message)}`)
    .digest('base64url')
    .slice(0, 32);
  return { area, message, detail, key };
}
/** Short number of a fault, easy to read out over the telephone. */
export const numberOf = (key: string): string =>
  key
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 6)
    .toUpperCase();
export const numberOfFault = (...parts: unknown[]): string => numberOf(readFault(parts).key);
export function noteFault(parts: unknown[]): void {
  const current = state();
  if (current.quiet || !parts.length) return;
  const { area, message, detail, key } = readFault(parts);
  const known = current.waiting.get(key);
  if (known) {
    known.total++;
    known.last_at = now();
    return;
  }
  // A flood of different faults must not fill the memory.
  if (current.waiting.size >= 100) return;
  current.waiting.set(key, { area, message, detail, total: 1, first_at: now(), last_at: now() });
  current.timer ??= setTimeout(() => void flushFaults(), 5000).unref();
}
export async function flushFaults(): Promise<void> {
  const current = state();
  clearTimeout(current.timer);
  current.timer = undefined;
  const list = [...current.waiting];
  current.waiting.clear();
  // Trouble with the database itself would otherwise come back here without an end.
  current.quiet = true;
  try {
    for (const [mark, fault] of list) {
      const { changes } = await run(
        'UPDATE {faults} SET total = total + ?, last_at = ?, detail = ?, message = ? WHERE mark = ?',
        fault.total,
        fault.last_at,
        fault.detail,
        fault.message,
        mark,
      );
      if (!changes) await insert('faults', { mark, ...fault }).catch(() => undefined);
    }
    const [old] = await all('SELECT last_at FROM {faults} ORDER BY last_at DESC LIMIT 1 OFFSET ?', MOST);
    if (old) await run('DELETE FROM {faults} WHERE last_at <= ?', old.last_at);
  } catch {
    /* the log of the server has them */
  } finally {
    current.quiet = false;
  }
}
/** Words that say the same with every letter or request; the log gets them once a day. */
const repeated = new Map<string, number>();
const DAY = 864e5;
export const sayOnce = (words: string): void => {
  if (!repeated.has(words)) repeated.set(words, -DAY);
};
/** The report as it goes to the log: whole, one line without a stack for words said once, or null when they have been said. */
export function saying(parts: unknown[]): unknown[] | null {
  if (!repeated.size) return parts;
  const text = parts.map((part) => (part instanceof Error ? part.message : String(part))).join(' ');
  const words = [...repeated.keys()].find((item) => text.includes(item));
  if (!words) return parts;
  if (performance.now() - repeated.get(words)! < DAY) return null;
  repeated.set(words, performance.now());
  return [text];
}
/** Lets everything written to the log of the server through, and remembers it. */
export function watchFaults(): void {
  const own = console.error as typeof console.error & { __pressa?: boolean };
  if (own.__pressa || process.env.VITEST) return;
  console.error = Object.assign(
    (...all: unknown[]) => {
      const parts = saying(all);
      if (!parts) return;
      own(...parts);
      try {
        noteFault(parts);
      } catch {
        /* never in the way */
      }
    },
    { __pressa: true },
  );
}
export async function listFaults(limit = 200): Promise<Fault[]> {
  await flushFaults();
  return all<Fault>('SELECT id, mark, area, message, detail, total, first_at, last_at FROM {faults} ORDER BY last_at DESC LIMIT ?', limit);
}
export const freshFaults = (since: string): Promise<number> => count('SELECT COUNT(*) FROM {faults} WHERE last_at > ?', since);
export const dropFault = async (id?: number): Promise<void> => {
  if (id) await run('DELETE FROM {faults} WHERE id = ?', id);
  else await run('DELETE FROM {faults}');
};
export const pruneFaults = async (): Promise<number> =>
  (await run('DELETE FROM {faults} WHERE last_at < ?', new Date(Date.now() - DAYS * 864e5).toISOString())).changes;
export const findFault = (id: number): Promise<Fault | undefined> =>
  get<Fault>('SELECT id, mark, area, message, detail, total, first_at, last_at FROM {faults} WHERE id = ?', id);
