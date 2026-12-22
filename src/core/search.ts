import { createHash } from 'node:crypto';
import { all, count, insert, now, run, transaction } from './db.ts';
import { addAction } from './hooks.ts';
import { mainLanguage, siteLanguage } from './i18n.ts';
import { option } from './options.ts';
import { inLanguage, meta, queryPosts, type Post, type QueryResult } from './posts.ts';
import { ending, fold, meaning, sameWord, words } from './seo/words.ts';
import { contentTypes } from './types.ts';
import { plain } from './util.ts';

/**
 * Search of the site. Every published entry leaves its words in an index, with a weight that says
 * where they stand. A question finds other forms of its words and words with a slip of the
 * finger, and answers come in the order of how well they fit.
 */
const FORMAT = 1;
const WEIGHT = { title: 12, phrase: 8, term: 5, heading: 4, excerpt: 4, field: 3, text: 1 };
/** A word repeated in a text says more, but only up to a point. */
const REPEATS = 5;
const LONGEST = 60;

const fields = (): string[] => option('search_fields').split(/[\s,;]+/).filter(Boolean);
/** Entries indexed under other rules are read again. */
const rules = (): string => createHash('sha256').update(JSON.stringify([FORMAT, fields()])).digest('hex').slice(0, 16);
/** Words of a text without accents; a compound counts as a whole and as its parts. */
const split = (text: string): string[] => words(fold(text)).flatMap((word) => { const parts = word.split(/['’-]/).filter(Boolean); return parts.length > 1 ? [word, ...parts] : [word]; }).filter((word) => word.length > 1 || /[^a-z]/.test(word)).map((word) => word.slice(0, LONGEST));
const textOf = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : Array.isArray(value) ? value.map(textOf).join(' ') : value && typeof value === 'object' ? Object.values(value).map(textOf).join(' ') : '');

async function weigh(post: Post): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  const add = (text: string, weight: number, limit = weight): void => {
    const own = new Map<string, number>();
    for (const word of split(text)) own.set(word, Math.min(limit, (own.get(word) ?? 0) + weight));
    for (const [word, value] of own) found.set(word, (found.get(word) ?? 0) + value);
  };
  add(post.title, WEIGHT.title);
  // The text of a protected entry would come out word by word.
  if (post.password) return found;
  const values = await meta(post.id);
  add(String(values.seo_focus ?? ''), WEIGHT.phrase);
  add((await all<{ name: string }>('SELECT t.name FROM {terms} t JOIN {term_links} l ON l.term_id = t.id WHERE l.post_id = ?', post.id)).map((term) => term.name).join(' '), WEIGHT.term);
  add([...post.content.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi)].map((match) => plain(match[1])).join(' '), WEIGHT.heading);
  add(plain(post.excerpt), WEIGHT.excerpt);
  add(fields().map((name) => plain(textOf(values[name]))).join(' '), WEIGHT.field);
  add(plain(post.content), WEIGHT.text, REPEATS);
  return found;
}
const isSought = (post: Post): boolean => post.status === 'publish' && contentTypes().some((type) => type.name === post.type);
export async function indexPost(post: Post): Promise<void> {
  const list = isSought(post) ? [...(await weigh(post))] : [];
  await transaction(async () => {
    await run('DELETE FROM {search_words} WHERE post_id = ?', post.id);
    await run('DELETE FROM {search_state} WHERE post_id = ?', post.id);
    for (let start = 0; start < list.length; start += 200) {
      const part = list.slice(start, start + 200);
      await run(`INSERT INTO {search_words} (post_id, word, weight) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}`, ...part.flatMap(([word, weight]) => [post.id, word, weight]));
    }
    if (isSought(post)) await insert('search_state', { post_id: post.id, version: post.version, rules: rules() });
  });
  store.__pressaWords = undefined;
}
/** Reads entries that are new, changed or indexed under other rules; stops after a while and goes on the next time. */
export async function updateIndex(limit = 40_000): Promise<number> {
  const end = Date.now() + limit;
  const types = contentTypes().map((type) => type.name);
  let done = 0;
  while (Date.now() < end) {
    const posts = await all<Post>(`SELECT p.* FROM {posts} p LEFT JOIN {search_state} s ON s.post_id = p.id WHERE p.status = 'publish' AND p.type IN (${types.map(() => '?').join(', ')}) AND (s.post_id IS NULL OR s.version != p.version OR s.rules != ?) ORDER BY p.id DESC LIMIT 100`, ...types, rules());
    if (!posts.length) break;
    // An entry deleted in the meantime cannot be indexed, and the rest does not wait for it.
    for (const post of posts) await indexPost(post).catch((error) => { if (done === 0) throw error; });
    done += posts.length;
  }
  return done;
}
export function watchSearch(): void {
  if (store.__pressaSearching) return;
  store.__pressaSearching = true;
  addAction('post.saved', (post) => indexPost(post), 100, 'core');
  addAction('term.saved', (term) => run("UPDATE {search_state} SET rules = '' WHERE post_id IN (SELECT post_id FROM {term_links} WHERE term_id = ?)", term.id), 100, 'core');
}

interface Vocabulary { until: number; list: string[]; starts: Map<string, string[]> }
const store = globalThis as unknown as { __pressaWords?: Vocabulary; __pressaSearching?: boolean };
/** All words of the site by their first three letters. Another process may add words, so the list lives for a minute. */
async function vocabulary(): Promise<Vocabulary> {
  if (store.__pressaWords && store.__pressaWords.until > Date.now()) return store.__pressaWords;
  const list = (await all<{ word: string }>('SELECT DISTINCT word FROM {search_words}')).map((row) => row.word);
  const starts = new Map<string, string[]>();
  for (const word of list) { const start = word.slice(0, 3); const group = starts.get(start); if (group) group.push(word); else starts.set(start, [word]); }
  return (store.__pressaWords = { until: Date.now() + 6e4, list, starts });
}
/** Whether two words differ by one slip: a letter changed, missing, added or swapped with its neighbour. */
export function isSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return a === b;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let [i, j] = [a.length - 1, b.length - 1];
  while (i >= start && j >= start && a[i] === b[j]) { i--; j--; }
  if (i - start <= 0 && j - start <= 0) return true;
  return i - start === 1 && j - start === 1 && a[start] === b[start + 1] && a[start + 1] === b[start];
}
/** Words of the site that a word of the question may mean, with how sure that is. */
export async function matches(word: string, code: string): Promise<Map<string, number>> {
  const { list, starts } = await vocabulary();
  const found = new Map<string, number>();
  for (const other of word.length < 3 ? list.filter((item) => item === word) : starts.get(word.slice(0, 3)) ?? []) {
    const sure = other === word ? 1 : sameWord(word, other, code) ? 0.8 : other.startsWith(word) ? 0.5 : 0;
    if (sure) found.set(other, sure);
  }
  if (found.size || word.length < 4 || /\d/.test(word)) return found;
  const stems = ending(word, code);
  for (const other of list) {
    if (Math.abs(other.length - word.length) > 4 || /\d/.test(other)) continue;
    if (isSlip(word, other)) found.set(other, 0.5);
    // A slip in the stem and another ending at once, as in „ogordu” for „ogród”.
    else if (stems.some((stem) => ending(other, code).some((own) => own.length >= 4 && stem.length >= 4 && isSlip(stem, own)))) found.set(other, 0.3);
  }
  return found;
}

const EMPTY: QueryResult = { posts: [], total: 0, pages: 0, page: 1 };
export async function searchPosts(question: string, { page = 1, perPage = option('posts_per_page') }: { page?: number; perPage?: number } = {}): Promise<QueryResult> {
  const types = contentTypes().map((type) => type.name);
  // Languages without spaces between words, and parts from the middle of a word, are left to the plain search.
  const simple = (): Promise<QueryResult> => queryPosts({ type: types, search: question, page, perPage });
  const code = siteLanguage() ?? mainLanguage();
  const asked = meaning(question, code).flatMap((word) => word.split(/['’-]/)).filter(Boolean).slice(0, 8);
  const known = await count('SELECT COUNT(*) FROM {search_state}');
  if (!asked.length) return EMPTY;
  if (!known) return simple();
  const scores = new Map<number, { hits: number; score: number }>();
  const [language, codes] = siteLanguage() ? inLanguage('p.language', code) : ['1 = 1', []];
  for (const word of new Set(asked)) {
    const meant = [...(await matches(word, code))].sort((a, b) => b[1] - a[1]).slice(0, 300);
    if (!meant.length) continue;
    const sure = new Map(meant);
    const best = new Map<number, number>();
    for (const row of await all<{ post_id: number; word: string; weight: number }>(`SELECT w.post_id, w.word, w.weight FROM {search_words} w JOIN {posts} p ON p.id = w.post_id WHERE w.word IN (${meant.map(() => '?').join(', ')}) AND p.status = 'publish' AND p.type IN (${types.map(() => '?').join(', ')}) AND ${language}`, ...meant.map(([item]) => item), ...types, ...codes)) {
      const id = Number(row.post_id);
      best.set(id, (best.get(id) ?? 0) + Number(row.weight) * sure.get(row.word)!);
    }
    // A word that few entries have says more than one they all share.
    const rare = Math.log(1 + known / Math.max(1, best.size));
    for (const [id, weight] of best) { const before = scores.get(id) ?? { hits: 0, score: 0 }; scores.set(id, { hits: before.hits + 1, score: before.score + Math.sqrt(weight) * rare }); }
  }
  if (!scores.size) return simple();
  // Entries with all the words; when there are none, those with the most of them.
  const most = [...scores.values()].reduce((top, item) => Math.max(top, item.hits), 0);
  const ids = [...scores].filter(([, item]) => item.hits === most).sort((a, b) => b[1].score - a[1].score || b[0] - a[0]).map(([id]) => id);
  const { posts } = await queryPosts({ type: types, ids: ids.slice((page - 1) * perPage, page * perPage), perPage, language: null });
  return { posts, total: ids.length, pages: Math.ceil(ids.length / perPage), page };
}

export interface Asked { query: string; hits: number; found: number; last_at: string }
const KEPT = 5000;
/** Counts what people look for. Addresses and long numbers may belong to a person, so they are not kept. */
export async function recordSearch(question: string, found: number): Promise<void> {
  const query = question.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 100);
  if (query.length < 2 || /@|\d{6}/.test(query.replace(/[\s-]/g, ''))) return;
  if ((await run('UPDATE {searches} SET hits = hits + 1, found = ?, last_at = ? WHERE query = ?', found, now(), query)).changes) return;
  if ((await count('SELECT COUNT(*) FROM {searches}')) < KEPT) await insert('searches', { query, hits: 1, found, last_at: now() }).catch(() => undefined);
}
export async function listSearches(missed: boolean, page = 1, perPage = 50): Promise<{ items: Asked[]; pages: number; total: number }> {
  const where = missed ? 'WHERE found = 0' : '';
  const total = await count(`SELECT COUNT(*) FROM {searches} ${where}`);
  return { items: await all<Asked>(`SELECT * FROM {searches} ${where} ORDER BY hits DESC, last_at DESC, query LIMIT ? OFFSET ?`, perPage, (page - 1) * perPage), pages: Math.ceil(total / perPage), total };
}
export const clearSearches = async (): Promise<number> => (await run('DELETE FROM {searches}')).changes;
export const pruneSearches = async (): Promise<number> => (await run('DELETE FROM {searches} WHERE last_at < ?', new Date(Date.now() - 180 * 864e5).toISOString())).changes;
