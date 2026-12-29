import { openText } from './when.ts';
import { createHash } from 'node:crypto';
import { canEdit, editable } from './access.ts';
import { isShut } from './closed.ts';
import { all, count, insert, json, now, run, transaction } from './db.ts';
import { fieldGroups } from './fields.ts';
import { addAction } from './hooks.ts';
import { mainLanguage, own, siteLanguage, t } from './i18n.ts';
import { option } from './options.ts';
import { inLanguage, meta, queryPosts, type Post, type QueryArgs, type QueryResult, type Status } from './posts.ts';
import { forgetText, linkedTexts } from './pdf.ts';
import { ending, fold, meaning, sameWord, words } from './seo/words.ts';
import { allTypes, contentTypes, listedTypes, taxonomies } from './types.ts';
import type { User } from './users.ts';
import { isWithin, plain } from './util.ts';

/**
 * Search of the site and of the panel. Every entry leaves its words in an index, with a weight that says
 * where they stand. A question finds other forms of its words and words with a slip of the
 * finger, and answers come in the order of how well they fit.
 */
const FORMAT = 3;
const WEIGHT = { title: 12, phrase: 8, term: 5, heading: 4, excerpt: 4, field: 3, text: 1 };
/** A word repeated in a text says more, but only up to a point. */
const REPEATS = 5;
const LONGEST = 60;

const fields = (): string[] =>
  option('search_fields')
    .split(/[\s,;]+/)
    .filter(Boolean);
/** Entries indexed under other rules are read again. */
const rules = (): string =>
  createHash('sha256')
    .update(JSON.stringify([FORMAT, fields()]))
    .digest('hex')
    .slice(0, 16);
/** Words of a text without accents; a compound counts as a whole and as its parts. */
const split = (text: string): string[] =>
  words(fold(text))
    .flatMap((word) => {
      const parts = word.split(/['’-]/).filter(Boolean);
      return parts.length > 1 ? [word, ...parts] : [word];
    })
    .filter((word) => word.length > 1 || /[^a-z]/.test(word))
    .map((word) => word.slice(0, LONGEST));
const textOf = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : Array.isArray(value)
      ? value.map(textOf).join(' ')
      : value && typeof value === 'object'
        ? Object.values(value).map(textOf).join(' ')
        : '';

async function weigh(post: Post, files: string): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  const add = (text: string, weight: number, limit = weight): void => {
    const own = new Map<string, number>();
    for (const word of split(text)) own.set(word, Math.min(limit, (own.get(word) ?? 0) + weight));
    for (const [word, value] of own) found.set(word, (found.get(word) ?? 0) + value);
  };
  add(post.title, WEIGHT.title);
  // The text of a protected entry would come out word by word.
  if (isShut(post)) return found;
  const values = await meta(post.id);
  add(String(values.seo_focus ?? ''), WEIGHT.phrase);
  add(
    (await all<{ name: string }>('SELECT t.name FROM {terms} t JOIN {term_links} l ON l.term_id = t.id WHERE l.post_id = ?', post.id))
      .map((term) => term.name)
      .join(' '),
    WEIGHT.term,
  );
  const content = openText(post.content);
  add([...content.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi)].map((match) => plain(match[1])).join(' '), WEIGHT.heading);
  add(plain(post.excerpt), WEIGHT.excerpt);
  add(
    fields()
      .map((name) => plain(textOf(values[name])))
      .join(' '),
    WEIGHT.field,
  );
  add(plain(content), WEIGHT.text, REPEATS);
  add(files, WEIGHT.text, REPEATS);
  return found;
}
/** Drafts are there for the search of the panel; visitors get published entries only. */
const isSought = (post: Post): boolean => post.status !== 'trash' && allTypes().some((type) => type.name === post.type);
/** `read` opens linked files that were not read yet; without it the task of the index comes back for them. */
export async function indexPost(post: Post, read = false): Promise<void> {
  const files = isSought(post) && !isShut(post) ? await linkedTexts(openText(post.content), read) : { text: '', complete: true };
  const list = isSought(post) ? [...(await weigh(post, files.text))] : [];
  await transaction(async () => {
    await run('DELETE FROM {search_words} WHERE post_id = ?', post.id);
    await run('DELETE FROM {search_state} WHERE post_id = ?', post.id);
    for (let start = 0; start < list.length; start += 200) {
      const part = list.slice(start, start + 200);
      await run(
        `INSERT INTO {search_words} (post_id, word, weight) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}`,
        ...part.flatMap(([word, weight]) => [post.id, word, weight]),
      );
    }
    if (isSought(post)) await insert('search_state', { post_id: post.id, version: post.version, rules: files.complete ? rules() : '' });
  });
  store.__pressaWords = undefined;
}
/** Reads entries that are new, changed or indexed under other rules; stops after a while and goes on the next time. */
export async function updateIndex(limit = 40_000): Promise<number> {
  const end = Date.now() + limit;
  const types = allTypes().map((type) => type.name);
  let done = 0;
  while (Date.now() < end) {
    const posts = await all<Post>(
      `SELECT p.* FROM {posts} p LEFT JOIN {search_state} s ON s.post_id = p.id WHERE p.status != 'trash' AND p.type IN (${types.map(() => '?').join(', ')}) AND (s.post_id IS NULL OR s.version != p.version OR s.rules != ?) ORDER BY p.id DESC LIMIT 100`,
      ...types,
      rules(),
    );
    if (!posts.length) break;
    // An entry deleted in the meantime cannot be indexed, and the rest does not wait for it.
    for (const post of posts)
      await indexPost(post, true).catch((error) => {
        if (done === 0) throw error;
      });
    done += posts.length;
  }
  return done;
}
export function watchSearch(): void {
  if (store.__pressaSearching) return;
  store.__pressaSearching = true;
  addAction('post.saved', (post) => indexPost(post), 100, 'core');
  addAction('media.replaced', forgetText, 100, 'core');
  addAction(
    'term.saved',
    (term) => run("UPDATE {search_state} SET rules = '' WHERE post_id IN (SELECT post_id FROM {term_links} WHERE term_id = ?)", term.id),
    100,
    'core',
  );
}

/** `complete` says whether every entry is in the index, so that a list may rely on it. */
interface Vocabulary {
  at: number;
  list: string[];
  starts: Map<string, string[]>;
  complete: boolean;
}
const store = globalThis as unknown as { __pressaWords?: Vocabulary; __pressaSearching?: boolean };
/** All words of the site by their first three letters. Another process may add words, so the list lives for a minute. */
async function vocabulary(): Promise<Vocabulary> {
  if (store.__pressaWords && isWithin(store.__pressaWords.at, 6e4)) return store.__pressaWords;
  const list = (await all<{ word: string }>('SELECT DISTINCT word FROM {search_words}')).map((row) => row.word);
  const starts = new Map<string, string[]>();
  for (const word of list) {
    const start = word.slice(0, 3);
    const group = starts.get(start);
    if (group) group.push(word);
    else starts.set(start, [word]);
  }
  const types = allTypes().map((type) => type.name);
  const missing = await all(
    `SELECT p.id FROM {posts} p LEFT JOIN {search_state} s ON s.post_id = p.id WHERE s.post_id IS NULL AND p.status != 'trash' AND p.type IN (${types.map(() => '?').join(', ')}) LIMIT 1`,
    ...types,
  );
  return (store.__pressaWords = { at: Date.now(), list, starts, complete: !missing.length });
}
/** Whether two words differ by one slip: a letter changed, missing, added or swapped with its neighbour. */
export function isSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return a === b;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let [i, j] = [a.length - 1, b.length - 1];
  while (i >= start && j >= start && a[i] === b[j]) {
    i--;
    j--;
  }
  if (i - start <= 0 && j - start <= 0) return true;
  return i - start === 1 && j - start === 1 && a[start] === b[start + 1] && a[start + 1] === b[start];
}
/** Words of the site that a word of the question may mean, with how sure that is. */
export async function matches(word: string, code: string): Promise<Map<string, number>> {
  const { list, starts } = await vocabulary();
  const found = new Map<string, number>();
  for (const other of word.length < 3 ? list.filter((item) => item === word) : (starts.get(word.slice(0, 3)) ?? [])) {
    const sure = other === word ? 1 : sameWord(word, other, code) ? 0.8 : other.startsWith(word) ? 0.5 : 0;
    if (sure) found.set(other, sure);
  }
  if (found.size || word.length < 4 || /\d/.test(word)) return found;
  const stems = ending(word, code);
  for (const other of list) {
    if (Math.abs(other.length - word.length) > 4 || /\d/.test(other)) continue;
    if (isSlip(word, other)) found.set(other, 0.5);
    // A slip in the stem and another ending at once, as in „ogordu” for „ogród”.
    else if (stems.some((stem) => ending(other, code).some((own) => own.length >= 4 && stem.length >= 4 && isSlip(stem, own))))
      found.set(other, 0.3);
  }
  return found;
}

const EMPTY: QueryResult = { posts: [], total: 0, pages: 0, page: 1 };
interface Found {
  id: number;
  type: string;
  year: string;
  hits: number;
  score: number;
}
/** Words of a question that carry its meaning. */
const asking = (question: string, code: string): string[] =>
  [
    ...new Set(
      meaning(question, code)
        .flatMap((word) => word.split(/['’-]/))
        .filter(Boolean),
    ),
  ].slice(0, 8);
/** Groups of words that mean the same, each word or phrase as a list of its words. */
const synonyms = (): string[][][] =>
  option('search_synonyms')
    .split('\n')
    .slice(0, 500)
    .map((line) =>
      line
        .split(',')
        .map((text) => split(text))
        .filter((phrase) => phrase.length > 0)
        .slice(0, 20),
    )
    .filter((group) => group.length > 1);
/** What a question asks for, one thing after another. Each has the ways to say it, the words of the question first. */
export function waysToAsk(asked: string[], code: string): string[][][] {
  const groups = synonyms();
  const things: string[][][] = [];
  for (let at = 0; at < asked.length;) {
    let taken = 1;
    const ways: string[][] = [];
    for (const group of groups) {
      const said = group
        .filter((phrase) => phrase.every((word, index) => at + index < asked.length && sameWord(word, asked[at + index], code)))
        .sort((a, b) => b.length - a.length)[0];
      if (!said || said.length < taken) continue;
      if (said.length > taken) ways.length = 0;
      taken = said.length;
      ways.push(...group.filter((phrase) => phrase !== said));
    }
    things.push([asked.slice(at, at + taken), ...ways]);
    at += taken;
  }
  return things;
}
/** Entries that answer a question, the best first; null when only the plain search can help. `where` is a condition for entries, named `p`. */
async function rank(question: string, code: string, where: string, params: (string | number)[]): Promise<Found[] | null> {
  const known = await count('SELECT COUNT(*) FROM {search_state}');
  if (!known) return null;
  const found = new Map<number, Found>();
  type Best = Map<number, { weight: number; type: string; year: string }>;
  const withWord = async (word: string): Promise<Best> => {
    const meant = [...(await matches(word, code))].sort((a, b) => b[1] - a[1]).slice(0, 300);
    const best: Best = new Map();
    if (!meant.length) return best;
    const sure = new Map(meant);
    for (const row of await all<{ post_id: number; word: string; weight: number; type: string; published_at: string | null }>(
      `SELECT w.post_id, w.word, w.weight, p.type, p.published_at FROM {search_words} w JOIN {posts} p ON p.id = w.post_id WHERE w.word IN (${meant.map(() => '?').join(', ')}) AND ${where}`,
      ...meant.map(([item]) => item),
      ...params,
    )) {
      const id = Number(row.post_id);
      best.set(id, {
        weight: (best.get(id)?.weight ?? 0) + Number(row.weight) * sure.get(row.word)!,
        type: row.type,
        year: (row.published_at ?? '').slice(0, 4),
      });
    }
    return best;
  };
  /** Entries with every word of a phrase. */
  const withPhrase = async (phrase: string[]): Promise<Best> => {
    const [first, ...rest] = await Promise.all(phrase.map(withWord));
    for (const [id, item] of first) {
      const others = rest.map((best) => best.get(id));
      if (others.every(Boolean)) item.weight = Math.min(item.weight, ...others.map((other) => other!.weight));
      else first.delete(id);
    }
    return first;
  };
  const things = waysToAsk(asking(question, code), code).flatMap(([own, ...ways]) =>
    // Without another way to say it, each word of a phrase counts for itself.
    ways.length ? [[own, ...ways]] : own.map((word) => [[word]]),
  );
  for (const ways of things) {
    const best = await withPhrase(ways[0]);
    for (const way of ways.slice(1))
      for (const [id, item] of await withPhrase(way)) {
        // The very word somebody has used is a better answer than another one with the same meaning.
        const weight = item.weight * 0.7;
        if (weight > (best.get(id)?.weight ?? 0)) best.set(id, { ...item, weight });
      }
    if (!best.size) continue;
    // A word that few entries have says more than one they all share.
    const rare = Math.log(1 + known / Math.max(1, best.size));
    for (const [id, { weight, type, year }] of best) {
      const before = found.get(id);
      found.set(id, { id, type, year, hits: (before?.hits ?? 0) + 1, score: (before?.score ?? 0) + Math.sqrt(weight) * rare });
    }
  }
  if (!found.size) return null;
  // Entries with all the words; when there are none, those with the most of them.
  const most = [...found.values()].reduce((top, item) => Math.max(top, item.hits), 0);
  return [...found.values()].filter((item) => item.hits === most).sort((a, b) => b.score - a.score || b.id - a.id);
}

/** What narrows the results: a type of content, a term, a year, or values of the fields chosen in the settings. */
export interface SearchFilters {
  type?: string;
  term?: number;
  year?: string;
  fields?: Record<string, string>;
}
export interface Choice {
  value: string;
  label: string;
  count: number;
}
export interface Facet {
  name: string;
  label: string;
  choices: Choice[];
}
export interface SearchResult extends QueryResult {
  facets: Facet[];
}
export const filterFields = (): string[] =>
  option('search_filters')
    .split(/[\s,;]+/)
    .filter((name) => /^[\w-]+$/.test(name))
    .slice(0, 6);
/** Reads filters from an address; unknown values are dropped. */
export function readFilters(params: URLSearchParams): SearchFilters {
  const type = params.get('type') ?? '';
  const year = params.get('year') ?? '';
  const chosen = filterFields()
    .map((name) => [name, (params.get(`f_${name}`) ?? '').slice(0, 190)])
    .filter(([, value]) => value);
  return {
    ...(contentTypes().some((item) => item.name === type) ? { type } : {}),
    ...(Number(params.get('term')) > 0 ? { term: Math.floor(Number(params.get('term'))) } : {}),
    ...(/^\d{4}$/.test(year) ? { year } : {}),
    ...(chosen.length ? { fields: Object.fromEntries(chosen) } : {}),
  };
}
export const hasFilters = (filters: SearchFilters): boolean => Object.keys(filters).length > 0;
/** The filters as a part of an address, in a fixed order. */
export const filterParams = ({ type, term, year, fields: values = {} }: SearchFilters): [string, string][] =>
  (
    [
      ['type', type ?? ''],
      ['term', term ? String(term) : ''],
      ['year', year ?? ''],
      ...Object.entries(values).map(([name, value]) => [`f_${name}`, value]),
    ] as [string, string][]
  ).filter(([, value]) => value);

/** Facets come from the best results, which is enough to choose from and does not depend on the size of the site. */
const SEEN = 500;
const inIds = (ids: number[]): string => ids.map(() => '?').join(', ');
async function facetsOf(list: Found[], code: string): Promise<Facet[]> {
  const ids = list.slice(0, SEEN).map((item) => item.id);
  if (ids.length < 2) return [];
  const tally = (values: string[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    return counts;
  };
  const facet = (name: string, label: string, counts: Map<string, number>, title: (value: string) => string = (value) => value): Facet => ({
    name,
    label,
    choices: [...counts].map(([value, count]) => ({ value, label: title(value), count })),
  });
  const seen = list.slice(0, SEEN);
  const facets = [
    facet('type', t('Rodzaj'), tally(seen.map((item) => item.type)), (value) =>
      own(contentTypes().find((type) => type.name === value)?.label ?? value),
    ),
  ];
  const terms = await all<{ id: number; name: string; posts: number }>(
    `SELECT t.id, t.name, COUNT(*) AS posts FROM {terms} t JOIN {term_links} l ON l.term_id = t.id WHERE l.post_id IN (${inIds(ids)}) AND t.taxonomy IN (${
      taxonomies()
        .filter((item) => item.hierarchical)
        .map(() => '?')
        .join(', ') || "''"
    }) GROUP BY t.id, t.name ORDER BY t.name`,
    ...ids,
    ...taxonomies()
      .filter((item) => item.hierarchical)
      .map((item) => item.name),
  );
  facets.push({
    name: 'term',
    label: t('Kategoria'),
    choices: terms.map((term) => ({ value: String(term.id), label: term.name, count: Number(term.posts) })),
  });
  const years = facet('year', t('Rok'), tally(seen.map((item) => item.year)));
  years.choices.sort((a, b) => b.value.localeCompare(a.value));
  facets.push(years);
  const names = filterFields();
  if (names.length) {
    const rows = await all<{ name: string; value: string }>(
      `SELECT m.name, m.value FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id WHERE m.post_id IN (${inIds(ids)}) AND m.name IN (${names.map(() => '?').join(', ')}) AND COALESCE(p.password, '') = '' AND p.closed = ''`,
      ...ids,
      ...names,
    );
    const fieldLabels = new Map((await fieldGroups(true)).flatMap((group) => group.fields).map((item) => [item.name, item]));
    for (const name of names) {
      const known = fieldLabels.get(name);
      const counts = tally(
        rows
          .filter((row) => row.name === name)
          .flatMap((row) => [json<unknown>(row.value, '')].flat())
          .filter((value) => typeof value === 'string' || typeof value === 'number')
          .map(String)
          .filter((value) => value.length <= 60),
      );
      const found = facet(`f_${name}`, own(known?.label ?? name), counts, (value) => own(known?.options?.[value] ?? value));
      found.choices.sort((a, b) => a.label.localeCompare(b.label, code, { numeric: true }));
      facets.push({ ...found, choices: found.choices.slice(0, 40) });
    }
  }
  // One value is no choice.
  return facets.filter((item) => item.choices.length > 1);
}
async function narrow(list: Found[], { type, term, year, fields: values = {} }: SearchFilters): Promise<Found[]> {
  let left = list.filter((item) => (!type || item.type === type) && (!year || item.year === year));
  if (term) {
    const rows = await all<{ post_id: number }>(
      'WITH RECURSIVE tree AS (SELECT id FROM {terms} WHERE id = ? UNION SELECT t.id FROM {terms} t JOIN tree ON t.parent_id = tree.id) SELECT post_id FROM {term_links} WHERE term_id IN (SELECT id FROM tree)',
      term,
    );
    const under = new Set(rows.map((row) => Number(row.post_id)));
    left = left.filter((item) => under.has(item.id));
  }
  for (const [name, value] of Object.entries(values)) {
    // A protected entry does not give its fields away.
    const rows = await all<{ post_id: number; value: string }>(
      "SELECT m.post_id, m.value FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id WHERE m.name = ? AND COALESCE(p.password, '') = '' AND p.closed = ''",
      name,
    );
    const fits = new Set(
      rows.filter((row) => [json<unknown>(row.value, '')].flat().map(String).includes(value)).map((row) => Number(row.post_id)),
    );
    left = left.filter((item) => fits.has(item.id));
  }
  return left;
}

export interface Pin {
  query: string;
  post: number | null;
}
/** Entries the owner has put first for a question, in any form of its words. */
async function pinned(question: string, code: string, language: string, codes: string[]): Promise<number[]> {
  const asked = asking(question, code);
  const ids = option('search_pins')
    .filter(
      (pin) =>
        pin.post &&
        String(pin.query ?? '')
          .split(',')
          .some((text) => {
            const words = asking(text, code);
            return (
              words.length > 0 && words.length === asked.length && words.every((word) => asked.some((other) => sameWord(word, other, code)))
            );
          }),
    )
    .map((pin) => Number(pin.post));
  if (!ids.length) return [];
  const live = new Set(
    (await all(`SELECT p.id FROM {posts} p WHERE p.id IN (${inIds(ids)}) AND p.status = 'publish' AND ${language}`, ...ids, ...codes)).map(
      (row) => Number(row.id),
    ),
  );
  return [...new Set(ids)].filter((id) => live.has(id));
}

export async function searchPosts(
  question: string,
  {
    page = 1,
    perPage = option('posts_per_page'),
    filters = {},
    facets = false,
  }: { page?: number; perPage?: number; filters?: SearchFilters; facets?: boolean } = {},
): Promise<SearchResult> {
  const types = listedTypes().map((type) => type.name);
  const code = siteLanguage() ?? mainLanguage();
  if (!asking(question, code).length) return { ...EMPTY, facets: [] };
  const [language, codes] = siteLanguage() ? inLanguage('p.language', code) : ['1 = 1', []];
  const ranked = await rank(question, code, `p.status = 'publish' AND p.type IN (${types.map(() => '?').join(', ')}) AND ${language}`, [
    ...types,
    ...codes,
  ]);
  const first = hasFilters(filters) ? [] : await pinned(question, code, language, codes);
  // Languages without spaces between words, and parts from the middle of a word, are left to the plain search.
  if (!ranked && !first.length)
    return filters.fields
      ? { ...EMPTY, facets: [] }
      : {
          ...(await queryPosts({
            type: filters.type ?? types,
            search: question,
            page,
            perPage,
            ...(filters.term ? { term: filters.term, language: siteLanguage() } : {}),
            ...(filters.year ? { year: Number(filters.year) } : {}),
          })),
          facets: [],
        };
  const list = ranked ?? [];
  const ids = [...first, ...(await narrow(list, filters)).map((item) => item.id).filter((id) => !first.includes(id))];
  const { posts } = await queryPosts({
    total: false,
    type: types,
    ids: ids.slice((page - 1) * perPage, page * perPage),
    perPage,
    language: null,
  });
  return { posts, total: ids.length, pages: Math.ceil(ids.length / perPage), page, facets: facets ? await facetsOf(list, code) : [] };
}
/** The same search for the panel: entries of every status that the account may open. */
export async function searchOwn(question: string, user: User, limit = 8): Promise<Post[]> {
  const { sql, values } = editable(user, 'p');
  const ranked = await rank(question, mainLanguage(), `p.status != 'trash' AND ${sql}`, values);
  const statuses: Status[] = ['revise', 'publish', 'draft', 'pending', 'future', 'private'];
  const types = allTypes().map((type) => type.name);
  if (ranked)
    return (
      await queryPosts({
        total: false,
        type: types,
        status: statuses,
        ids: ranked.slice(0, limit).map((item) => item.id),
        perPage: limit,
        language: null,
      })
    ).posts;
  return (
    await queryPosts({ total: false, type: types, status: statuses, search: question, perPage: 50, order: 'updated', language: null })
  ).posts
    .filter((post) => canEdit(user, post))
    .slice(0, limit);
}

/** Writing without spaces between words; a part of such a text is found only by reading the text. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** More forms of one word than this are not worth sending to the database. */
const FORMS = 2000;
/** A word that so many entries have is checked entry by entry instead of being listed. */
const COMMON = 3000;
/**
 * Turns the text a list is searched for into conditions on the index of words, so the list keeps its
 * order and its filters without reading the texts of all entries. The question comes back unchanged
 * when the index cannot answer it: it is not complete yet, or the text is a part from the middle of a word.
 */
export async function byWords(args: QueryArgs): Promise<QueryArgs> {
  const question = args.search?.trim() ?? '';
  const asked = [...new Set(split(question))].slice(0, 8);
  if (!asked.length || UNSPACED.test(question)) return args;
  const { list, starts, complete } = await vocabulary();
  if (!complete) return args;
  const code = mainLanguage();
  const only = [...(args.only ?? [])];
  for (const word of asked) {
    const forms =
      word.length < 3
        ? list.filter((other) => other.startsWith(word))
        : (starts.get(word.slice(0, 3)) ?? []).filter((other) => other.startsWith(word) || sameWord(word, other, code));
    if (!forms.length || forms.length > FORMS) return args;
    const among = `word IN (${forms.map(() => '?').join(', ')})`;
    const common =
      (await count(`SELECT COUNT(*) FROM (SELECT 1 AS found FROM {search_words} WHERE ${among} LIMIT ${COMMON}) f`, ...forms)) === COMMON;
    only.push({
      sql: common
        ? `EXISTS (SELECT 1 FROM {search_words} w WHERE w.post_id = p.id AND w.${among})`
        : `p.id IN (SELECT post_id FROM {search_words} WHERE ${among})`,
      params: forms,
    });
  }
  const quick = { ...args, search: '', only };
  return (await queryPosts({ ...quick, page: 1, perPage: 1, total: false })).posts.length ? quick : args;
}

export interface Asked {
  query: string;
  hits: number;
  found: number;
  last_at: string;
}
const KEPT = 5000;
/** Counts what people look for. Addresses and long numbers may belong to a person, so they are not kept. */
export async function recordSearch(question: string, found: number): Promise<void> {
  const query = question.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 100);
  if (query.length < 2 || /@|\d{6}/.test(query.replace(/[\s-]/g, ''))) return;
  if ((await run('UPDATE {searches} SET hits = hits + 1, found = ?, last_at = ? WHERE query = ?', found, now(), query)).changes) return;
  if ((await count('SELECT COUNT(*) FROM {searches}')) < KEPT)
    await insert('searches', { query, hits: 1, found, last_at: now() }).catch(() => undefined);
}
export async function listSearches(missed: boolean, page = 1, perPage = 50): Promise<{ items: Asked[]; pages: number; total: number }> {
  const where = missed ? 'WHERE found = 0' : '';
  const total = await count(`SELECT COUNT(*) FROM {searches} ${where}`);
  return {
    items: await all<Asked>(
      `SELECT * FROM {searches} ${where} ORDER BY hits DESC, last_at DESC, query LIMIT ? OFFSET ?`,
      perPage,
      (page - 1) * perPage,
    ),
    pages: Math.ceil(total / perPage),
    total,
  };
}
export const clearSearches = async (): Promise<number> => (await run('DELETE FROM {searches}')).changes;
export const pruneSearches = async (): Promise<number> =>
  (await run('DELETE FROM {searches} WHERE last_at < ?', new Date(Date.now() - option('search_days') * 864e5).toISOString())).changes;
