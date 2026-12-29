import { csvLine, decodeText, parseCsv, withoutGuard } from './csv.ts';
import { all } from './db.ts';
import { t } from './i18n.ts';
import { cleanPath, CODES, isEnd, saveRedirect, type Redirect } from './redirects.ts';

/** Redirects as a sheet: for a list prepared outside of the panel, and for a copy of the present ones. */
const HEAD = ['source', 'target', 'code'];
export async function redirectsCsv(): Promise<string> {
  const rules = await all<Redirect>('SELECT * FROM {redirects} ORDER BY source');
  return `\uFEFF${csvLine([...HEAD, 'hits', 'auto'])}${rules
    .map((rule) => csvLine([rule.source, rule.target, String(rule.code), String(rule.hits), rule.auto ? '1' : '0']))
    .join('')}`;
}
/** Names under which other programs keep the same columns. */
const NAMES: [RegExp, number][] = [
  [/^(source|source url|from|old|old url|stary adres|alte adresse|url)$/i, 0],
  [/^(target|target url|to|new|new url|destination|nowy adres|neue adresse|redirect to)$/i, 1],
  [/^(code|type|http code|status|status code|rodzaj|art)$/i, 2],
];
const MOST = 10_000;
export interface Brought {
  made: number;
  changed: number;
  same: number;
  refused: string[];
}
/** Rules already here are changed to what the sheet says, and nothing is removed. A bad row is listed and the rest goes on. */
export async function bringRedirects(bytes: Buffer): Promise<Brought> {
  const text = decodeText(bytes);
  if (text.includes('\u0000')) throw new Error('To nie jest plik CSV. W arkuszu wybierz zapis jako CSV.');
  const rows = parseCsv(text).map((row) => row.map((cell) => withoutGuard(cell).trim()));
  const places = [0, 1, 2];
  const head = (rows[0] ?? []).map((cell) => NAMES.find(([name]) => name.test(cell))?.[1]);
  if (head.includes(0)) {
    for (const place of places) places[place] = head.indexOf(place);
    rows.shift();
  }
  if (!rows.length) throw new Error('Plik nie ma wierszy z danymi. Pierwszy wiersz to nazwy kolumn.');
  if (rows.length > MOST) throw new Error('W jednym pliku może być najwyżej 10 000 przekierowań.');
  const report: Brought = { made: 0, changed: 0, same: 0, refused: [] };
  const known = new Map((await all<Redirect>('SELECT * FROM {redirects}')).map((rule) => [rule.source.toLowerCase(), rule]));
  for (const row of rows) {
    const [source, target, given] = places.map((place) => (place < 0 ? '' : (row[place] ?? '')));
    const code = Number(given || 301);
    try {
      if (!source) throw new Error('Podaj stary adres.');
      const old = known.get(cleanPath(source).toLowerCase());
      if (old && old.target === (isEnd(code) ? '' : target) && Number(old.code) === code) {
        report.same++;
        continue;
      }
      if (!(code in CODES)) throw new Error('Nieznany rodzaj przekierowania.');
      const id = await saveRedirect({ source, target, code }, old?.id);
      known.set(cleanPath(source).toLowerCase(), { id, source, target, code } as Redirect);
      report[old ? 'changed' : 'made']++;
    } catch (error) {
      report.refused.push(`${source || '?'}: ${t((error as Error).message)}`);
    }
  }
  return report;
}
