import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * What a page was made of. While a page for visitors is being built, every query leaves marks:
 * `post:12` for an entry whose row was read, `post:*` when the texts of entries decided about
 * something wider, such as an order by the date of the last change, and `*` for data the core
 * knows nothing about. A later change is compared with these marks, so it renews only the pages
 * it may have touched.
 */
const store = ((globalThis as unknown as { __pressaReads?: AsyncLocalStorage<Set<string>> }).__pressaReads ??= new AsyncLocalStorage());
export const notingReads = <T>(marks: Set<string>, work: () => T): T => store.run(marks, work);
/** Lets a part of the site say what its output depends on, for data that does not come from the database. */
export const noteRead = (mark: string): void => {
  store.getStore()?.add(mark);
};

const KNOWN = new Set([
  'posts',
  'post_meta',
  'terms',
  'term_meta',
  'term_links',
  'media',
  'folders',
  'comments',
  'reactions',
  'co_authors',
  'users',
  'user_meta',
  'options',
  'menus',
  'menu_items',
  'redirects',
  'field_facts',
  'fact_state',
  'two_factor',
  'identities',
  'sessions',
  'schedule',
]);
/** More rows than this are remembered as all entries. */
const MANY = 400;
/** A list of whole entries, which depends on nothing but the rows it has returned. */
const WHOLE = /^\s*SELECT\s+(?:p\.)?\*\s+FROM\s+\{posts\}(?:\s+p)?\s+(WHERE\b[\s\S]*)$/i;
/** Parts of the site come joined with their fields; each of them is an entry like any other. */
const PARTS = /^\s*SELECT p\.\*, m\.name AS meta_name, m\.value AS meta_value FROM \{posts\} p JOIN \{post_meta\} m\b/;
/** Counting published entries of a term says nothing about their texts. */
const TERMS = /^\s*SELECT t\.\*, \(SELECT COUNT\(\*\) FROM \{term_links\} l JOIN \{posts\} p\b/;
const TEXTS = /\b(content|excerpt|working|updated_at|version|editor_id)\b/i;

export function marksOf(sql: string, params: readonly unknown[], rows: readonly Record<string, unknown>[]): string[] {
  const tables = [...sql.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  if (tables.some((table) => !KNOWN.has(table))) return ['*'];
  const marks: string[] = [];
  if (TERMS.test(sql)) return [];
  if (PARTS.test(sql)) return [...rows.flatMap((row) => [`post:${row.id}`, `meta:${row.id}`])];
  if (tables.includes('posts')) {
    const rest = WHOLE.exec(sql)?.[1];
    if (rest && !TEXTS.test(rest) && rows.length <= MANY) marks.push(...rows.map((row) => `post:${row.id}`));
    else if (TEXTS.test(sql) || /SELECT\s+(?:\w+\.)?\*|,\s*(?:\w+\.)\*/i.test(sql)) marks.push('post:*');
  }
  if (tables.includes('post_meta')) marks.push(tables.length === 1 && /WHERE post_id = \?/i.test(sql) ? `meta:${params[0]}` : 'meta:*');
  if (tables.includes('field_facts')) marks.push('meta:*');
  if (tables.includes('comments'))
    marks.push(tables.length === 1 && /WHERE post_id = \?/i.test(sql) ? `comment:${params[0]}` : 'comment:*');
  if (tables.includes('reactions'))
    marks.push(tables.length === 1 && /WHERE post_id = \?/i.test(sql) ? `comment:${params[0]}` : 'comment:*');
  if (tables.includes('co_authors')) marks.push('meta:*');
  if (tables.includes('media') && !/\{media\} WHERE (id|file) (=|IN)\b/i.test(sql)) marks.push('media:*');
  return marks;
}
export function noteQuery(sql: string, params: readonly unknown[], rows: readonly Record<string, unknown>[]): void {
  const marks = store.getStore();
  if (marks && !marks.has('*')) for (const mark of marksOf(sql, params, rows)) marks.add(mark);
}
/** Whether a change that carries these marks may have touched a page that carries the others. */
export function touches(change: readonly string[], page: ReadonlySet<string>): boolean {
  if (page.has('*')) return true;
  return change.some((mark) => mark === '*' || page.has(mark) || page.has(`${mark.split(':')[0]}:*`));
}
