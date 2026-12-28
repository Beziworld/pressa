import { readSheet } from '../newsletter/people';
import { putSums, type Part, type Sum } from './store';

const pick = (row: Record<string, string>, names: RegExp): string => {
  const key = Object.keys(row).find((name) => names.test(name));
  return key ? row[key] : '';
};
const number = (text: string): number =>
  Math.max(
    0,
    Math.round(
      Number(
        text
          .replace(/[\s\u00a0]/g, '')
          .replace(/,(?=\d{3}\b)/g, '')
          .replace(',', '.'),
      ) || 0,
    ),
  );
/** Days as other programs write them: `20240131`, `2024-01-31`, `31.01.2024` or `1/31/24`. */
export function readDay(text: string): string {
  const value = text.trim().slice(0, 40);
  const parts = /^(\d{4})[-./]?(\d\d)[-./]?(\d\d)/.exec(value) ?? undefined;
  const local = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(value);
  const american = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(value);
  const [year, month, day] = parts
    ? parts.slice(1)
    : local
      ? [local[3], local[2], local[1]]
      : american
        ? [american[3].length === 2 ? `20${american[3]}` : american[3], american[1], american[2]]
        : [];
  if (!year) return '';
  const made = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(made)) || new Date(made).toISOString().slice(0, 10) !== made ? '' : made;
}
const GOOGLE = {
  day: /^(date|data|dzie|day|nth day)/i,
  path: /page path|page location|ścieżka|landing page|^page$|strona/i,
  views: /views|wyświetle|pageviews|odsłon/i,
  people: /users|użytkown|visitors|sessions|sesj|visits/i,
  source: /source|źródł/i,
};
const MATOMO = {
  day: /^(date|data)/i,
  path: /^(label|url|page url|etykieta)/i,
  views: /nb_hits|pageviews|nb_actions|actions|odsłon/i,
  people: /nb_uniq_visitors|unique visitors|nb_visits|visits|wizyt|odwiedz/i,
  source: /referrer|source/i,
};
/**
 * Brings the history of a site from a sheet of Google Analytics or Matomo with a day in each row.
 * Such days stand beside those counted here and are replaced when the same sheet comes again.
 */
export async function importHistory(text: string, from: 'google' | 'matomo', before: string): Promise<{ days: number; views: number }> {
  // Google puts a few lines about the report before the table.
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const start = lines.findIndex((line) => !line.startsWith('#') && /[,;\t]/.test(line));
  const rows = readSheet(
    lines
      .slice(Math.max(0, start))
      .filter((line) => !line.startsWith('#'))
      .join('\n'),
  );
  const names = from === 'google' ? GOOGLE : MATOMO;
  const days = new Map<string, Map<string, { part: Part; sum: Sum }>>();
  const put = (day: string, part: Part, name: string, views: number, people: number): void => {
    const map = days.get(day) ?? new Map();
    const key = `${part}|${name}`;
    const known = map.get(key);
    if (known) {
      known.sum.views += views;
      known.sum.people += people;
    } else map.set(key, { part, sum: { name, views, people, value: 0 } });
    days.set(day, map);
  };
  let hasPages = false;
  for (const row of rows) {
    const day = readDay(pick(row, names.day));
    // Days counted here are right, so the old numbers end where these begin.
    if (!day || day >= before) continue;
    const [views, people] = [number(pick(row, names.views)), number(pick(row, names.people))];
    let path = pick(row, names.path);
    if (/^https?:\/\//.test(path))
      try {
        path = new URL(path).pathname;
      } catch {
        path = '';
      }
    const source = pick(row, names.source);
    if (path) {
      hasPages = true;
      put(day, 'page', path.split('?')[0].slice(0, 300), views, people);
    } else if (source) put(day, 'source', source.slice(0, 200), people, people);
    if (!path && source) {
      put(day, 'all', '', views, people);
      continue;
    }
    put(day, 'all', '', views, people);
  }
  if (!days.size) throw new Error('W pliku nie ma dni z odwiedzinami. Wyeksportuj raport z datą w każdym wierszu.');
  let total = 0;
  for (const [day, sums] of days) {
    const list = [...sums.values()];
    total += list.find((one) => one.part === 'all')!.sum.views;
    await putSums(day, list, `${from}${hasPages ? '' : '-all'}`.slice(0, 12));
  }
  return { days: days.size, views: total };
}
