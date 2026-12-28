import { createHash } from 'node:crypto';
import { memory, textOf, writeRow, type Plan, type Row } from './bring-rows.ts';
import { decodeText, parseCsv } from './csv.ts';
import { all, now } from './db.ts';
import { t } from './i18n.ts';
import { decrypt, option, setOption } from './options.ts';
import { fetchOutside } from './outside.ts';
import { savePost } from './posts.ts';
import { addJob, handleJob, JobStop, MORE } from './queue.ts';

/**
 * Data of other programs as entries: a list in JSON or CSV read from an address every so often.
 * Entries made this way are ordinary ones, so lists, filters, search and templates work with
 * them, and the site does not wait for the other program when somebody visits it.
 */
export interface Source {
  id: string;
  name: string;
  url: string;
  header: string;
  /** Kept encrypted. */ secret: string;
  list: string;
  every: 'hour' | 'day' | 'week' | 'hand';
  key: string;
  gone: 'keep' | 'draft';
  plan: Omit<Plan, 'key' | 'mode' | 'userId'>;
  last?: { at: string; text: string; ok: boolean };
}
export const sources = (): Source[] => option<Source[]>('data_sources', []);
export const findSource = (id: string): Source | undefined => sources().find((source) => source.id === id);
export async function saveSource(source: Source): Promise<void> {
  const list = sources();
  const at = list.findIndex((item) => item.id === source.id);
  await setOption('data_sources', at < 0 ? [...list, source] : list.map((item, index) => (index === at ? source : item)));
}
export const removeSource = (id: string): Promise<void> =>
  setOption(
    'data_sources',
    sources().filter((source) => source.id !== id),
  );
const note = async (id: string, last: Source['last']): Promise<void> => {
  await setOption(
    'data_sources',
    sources().map((source) => (source.id === id ? { ...source, last } : source)),
  );
};

/** A value under a path such as `address.city` or `images.0.url`. */
export const pick = (row: unknown, place: string): unknown =>
  place === ''
    ? row
    : place
        .split('.')
        .reduce<unknown>(
          (value, step) =>
            value && typeof value === 'object' && Object.hasOwn(value, step) ? (value as Record<string, unknown>)[step] : undefined,
          row,
        );
/** Paths of all values of an item, to choose from in the panel. */
export function pathsOf(rows: Row[]): string[] {
  const found = new Set<string>();
  const visit = (value: unknown, before: string, depth: number): void => {
    if (value && typeof value === 'object' && depth < 4) {
      if (before && Array.isArray(value)) found.add(before);
      for (const [key, item] of Object.entries(value).slice(0, Array.isArray(value) ? 1 : 60))
        visit(item, before ? `${before}.${key}` : key, depth + 1);
    } else if (before) found.add(before);
  };
  for (const row of rows.slice(0, 20)) visit(row, '', 0);
  return [...found].slice(0, 300);
}
const MOST = 30 * 1048576;
const PAGES = 200;
async function read(source: Source, page: number): Promise<Row[]> {
  const secret = source.secret ? decrypt(source.secret) : '';
  const { body, headers } = await fetchOutside(source.url.replaceAll('{page}', String(page)), {
    limit: MOST,
    headers: { Accept: 'application/json, text/csv;q=0.9', ...(source.header && secret ? { [source.header]: secret } : {}) },
  });
  const text = decodeText(body);
  if (/csv/.test(String(headers['content-type'] ?? '')) || !/^\s*[[{]/.test(text)) {
    const [head = [], ...rows] = parseCsv(text);
    if (head.length < 2) throw new Error(t('Pod tym adresem nie ma listy w JSON ani CSV.'));
    return rows.map((row) => Object.fromEntries(head.map((name, index) => [name.trim(), row[index] ?? ''])));
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(t('Pod tym adresem nie ma listy w JSON ani CSV.'));
  }
  // Without a path the list is taken where it stands alone, as most programs put it.
  const list = source.list
    ? pick(data, source.list)
    : Array.isArray(data)
      ? data
      : Object.values(data as object).find((value) => Array.isArray(value) && (value.length === 0 || typeof value[0] === 'object'));
  if (!Array.isArray(list)) throw new Error(t('Nie widzę listy. Podaj, gdzie się zaczyna, na przykład data.items.'));
  return list.filter((item): item is Row => !!item && typeof item === 'object');
}
export async function readSource(source: Source): Promise<Row[]> {
  const rows: Row[] = [];
  const paged = source.url.includes('{page}');
  let before = '';
  for (let page = 1; page <= (paged ? PAGES : 1); page++) {
    const part = await read(source, page).catch((error) => {
      if (page > 1 && /404/.test((error as Error).message)) return [];
      throw error;
    });
    const mark = JSON.stringify(part.slice(0, 2));
    // Some programs repeat the last page for ever.
    if (!part.length || mark === before) break;
    before = mark;
    rows.push(...part);
  }
  return rows;
}
export const sampleOf = async (source: Source): Promise<Row[]> => (await read(source, 1)).slice(0, 20);

export const ORIGIN = '_source';
interface Origin {
  source: string;
  key: string;
  mark: string;
}
export function watchSources(): void {
  handleJob('source', async ({ data, state, until, report }) => {
    const source = findSource(String(data.id));
    if (!source) throw new JobStop(t('Tego źródła już nie ma.'));
    try {
      const rows = await readSource(source);
      const known = new Map<string, { id: number; mark: string; status: string }>();
      for (const item of await all(
        'SELECT m.post_id, m.value, p.status FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id WHERE m.name = ? AND m.value LIKE ?',
        ORIGIN,
        `{"source":${JSON.stringify(source.id)},%`,
      )) {
        try {
          const origin = JSON.parse(item.value) as Origin;
          known.set(origin.key, { id: item.post_id, mark: origin.mark, status: item.status });
        } catch {
          /* Not one of these. */
        }
      }
      const plan: Plan = { ...source.plan, key: 'source', mode: 'both', userId: null };
      const mind = memory();
      const counts = (state.counts ??= { made: 0, changed: 0, same: 0, gone: 0, wrong: 0, note: '' });
      const seen = new Set<string>();
      const rules = JSON.stringify(source.plan);
      for (const [index, row] of rows.entries()) {
        const key = textOf(pick(row, source.key)).slice(0, 180);
        if (!key || seen.has(key)) {
          if (!key) {
            counts.wrong++;
            counts.note ||= t('Pozycja bez identyfikatora.');
          }
          continue;
        }
        seen.add(key);
        const mark = createHash('sha1').update(rules).update(JSON.stringify(row)).digest('base64url').slice(0, 16);
        const here = known.get(key);
        // Somebody who has put an entry in the trash does not want it back with the next reading.
        if (here && (here.mark === mark || here.status === 'trash')) {
          counts.same++;
          continue;
        }
        if (Date.now() > until) return MORE;
        try {
          counts[
            (await writeRow(row, plan, mind, { known: here?.id ?? null, at: pick, mark: { [ORIGIN]: { source: source.id, key, mark } } }))
              .state === 'made'
              ? 'made'
              : 'changed'
          ]++;
        } catch (error) {
          if ('code' in (error as object)) throw error;
          counts.wrong++;
          counts.note ||= `${key}: ${(error as Error).message}`;
        }
        if (index % 25 === 0) await report(index, rows.length);
      }
      // An empty answer is more often a fault of the other program than the end of everything.
      if (source.gone === 'draft' && rows.length)
        for (const [key, item] of known)
          if (!seen.has(key) && item.status === 'publish') {
            await savePost({ status: 'draft' }, item.id);
            counts.gone++;
          }
      const text =
        t('Nowe: {made}, zmienione: {changed}, wycofane: {gone}, z błędem: {wrong}. Wszystkich: {all}.', { ...counts, all: rows.length }) +
        (counts.note ? ` ${counts.note}` : '');
      await note(source.id, { at: now(), text, ok: !counts.wrong });
      return text;
    } catch (error) {
      await note(source.id, { at: now(), text: (error as Error).message.slice(0, 300), ok: false });
      throw error;
    }
  });
}
export const readNow = (source: Source): Promise<number> =>
  addJob('source', t('Dane z zewnątrz: {name}', { name: source.name }), { id: source.id });
const EVERY = { hour: 36e5, day: 864e5, week: 7 * 864e5, hand: Infinity };
/** Starts readings whose time has come. */
export async function readDue(): Promise<void> {
  for (const source of sources()) {
    if (source.last && Date.now() - Date.parse(source.last.at) < EVERY[source.every] - 5 * 6e4) continue;
    if (
      source.every === 'hand' ||
      (await all("SELECT id FROM {jobs} WHERE kind = 'source' AND status IN ('waiting', 'running') AND data LIKE ?", `%${source.id}%`))
        .length
    )
      continue;
    await readNow(source);
  }
}
