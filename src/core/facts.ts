import { createHash } from 'node:crypto';
import { all, count, get, run, transaction, upsert, type Param } from './db.ts';
import { entryFields } from './entry-fields.ts';
import type { Field } from './fields.ts';
import { compute, FormulaError, isTrue } from './formula.ts';
import { t } from './i18n.ts';
import { addJob, handleJob, MORE } from './queue.ts';
import { mirrorLinks, type Post } from './posts.ts';

/**
 * Custom fields in a form a database can search: one row for each value, as a number and as a
 * text of up to 191 characters. Lists filter and sort by it, unique values are kept unique by
 * it, and relations are read backwards from it. The rows can always be made again from fields.
 */
export interface Fact {
  name: string;
  word: string | null;
  number: number | null;
  only: boolean;
}
const WORD = 191;
const SILENT = ['tab', 'message', 'secret', 'wysiwyg', 'code', 'link', 'gallery'];
const blank = (value: unknown): boolean => value === '' || value === null || value === undefined || (Array.isArray(value) && !value.length);

export function factsOf(fields: Field[], values: Record<string, any>, before = ''): Fact[] {
  return fields
    .flatMap((field): Fact[] => {
      const name = `${before}${field.name}`;
      const value = values?.[field.name];
      // Texts for search engines have their own screens, and nobody lists entries by them.
      if (SILENT.includes(field.type) || (!before && field.name.startsWith('seo_')) || (field.type !== 'toggle' && blank(value))) return [];
      if (field.type === 'group') return factsOf(field.fields ?? [], value, `${name}.`);
      if (field.type === 'repeater')
        return (Array.isArray(value) ? value : []).flatMap((row) => factsOf(field.fields ?? [], row, `${name}.`));
      if (field.type === 'flexible') return [];
      if (field.type === 'place')
        return Number.isFinite(value?.lat) && Number.isFinite(value?.lng)
          ? [
              { name: `${name}.lat`, word: null, number: value.lat, only: false },
              { name: `${name}.lng`, word: null, number: value.lng, only: false },
              ...(value.label ? [{ name, word: String(value.label).slice(0, WORD), number: null, only: false }] : []),
            ]
          : [];
      return [value]
        .flat()
        .filter((item) => typeof item !== 'object')
        .map((item) => {
          const number = typeof item === 'boolean' ? Number(item) : typeof item === 'number' ? item : NaN;
          return {
            name,
            word: typeof item === 'boolean' ? (item ? '1' : '0') : String(item).trim().slice(0, WORD),
            number: Number.isFinite(number) ? number : null,
            only: !!field.unique && !before,
          };
        });
    })
    .filter(
      (fact, index, list) =>
        fact.name.length <= 80 &&
        list.findIndex((other) => other.name === fact.name && other.word === fact.word && other.number === fact.number) === index,
    )
    .slice(0, 500);
}
/** Changes of these make the rows of older entries out of date. */
const rulesOf = (fields: Field[]): string =>
  createHash('sha1')
    .update(
      JSON.stringify(fields, (key, value) => (['label', 'help', 'placeholder', 'video', 'default'].includes(key) ? undefined : value)),
    )
    .digest('base64url')
    .slice(0, 20);
const keyOf = (type: string, fact: Fact): string =>
  createHash('sha256').update(`${type}\n${fact.name}\n${fact.word!.toLowerCase()}`).digest('base64url');
const TAKEN = ['ER_DUP_ENTRY', '23505', 'ERR_SQLITE_ERROR'];

/** Writes the rows of an entry. Belongs in the transaction of its save, so both change or neither. */
export async function writeFacts(post: Post, values: Record<string, any>, fields?: Field[], strict = false): Promise<void> {
  const known = fields ?? (await entryFields(post.type, post.id, post.template ?? ''));
  const facts = post.status === 'trash' ? [] : factsOf(known, values);
  // Rows are removed by their own numbers: removing by the entry when there is nothing yet would lock the place where others are adding theirs.
  const old = (await all('SELECT id FROM {field_facts} WHERE post_id = ? ORDER BY id', post.id)).map((row) => row.id as number);
  for (let at = 0; at < old.length; at += 200) {
    const part = old.slice(at, at + 200);
    await run(`DELETE FROM {field_facts} WHERE id IN (${part.map(() => '?').join(', ')})`, ...part);
  }
  const loose = facts.filter((fact) => !fact.only);
  for (let at = 0; at < loose.length; at += 50) {
    const part = loose.slice(at, at + 50);
    await run(
      `INSERT INTO {field_facts} (post_id, name, word, number) VALUES ${part.map(() => '(?, ?, ?, ?)').join(', ')}`,
      ...part.flatMap((fact) => [post.id, fact.name, fact.word, fact.number]),
    );
  }
  for (const fact of facts.filter((item) => item.only)) {
    const key = keyOf(post.type, fact);
    const other = await get('SELECT post_id FROM {field_facts} WHERE single = ?', key);
    if (other && strict) throw new Error(takenText(known, fact));
    // An older entry with a repeated value keeps it, and only a change has to mend it.
    try {
      await run(
        'INSERT INTO {field_facts} (post_id, name, word, number, single) VALUES (?, ?, ?, ?, ?)',
        post.id,
        fact.name,
        fact.word,
        fact.number,
        other ? null : key,
      );
    } catch (error) {
      if (TAKEN.includes((error as { code?: string }).code ?? '')) throw new Error(takenText(known, fact), { cause: error });
      throw error;
    }
  }
  await upsert('fact_state', ['post_id'], { post_id: post.id, rules: rulesOf(known) });
}
const takenText = (fields: Field[], fact: Fact): string =>
  t('{label}: „{value}” jest już w innej treści, a ma być tylko raz.', {
    label: fields.find((field) => field.name === fact.name)?.label ?? fact.name,
    value: fact.word ?? '',
  });

/** An entry in the trash gives its unique values back. */
export async function dropFacts(id: number): Promise<void> {
  await run('DELETE FROM {field_facts} WHERE post_id = ?', id);
  await run('DELETE FROM {fact_state} WHERE post_id = ?', id);
}

/** Fills computed fields in, in the order in which they stand, so one may use another above it. */
export function computed(fields: Field[], values: Record<string, any>, outer?: Record<string, any>): Record<string, any> {
  const next = { ...values };
  for (const field of fields) {
    if (field.type === 'group' && next[field.name]) next[field.name] = computed(field.fields ?? [], next[field.name], next);
    if (field.type === 'repeater' && Array.isArray(next[field.name]))
      next[field.name] = next[field.name].map((row: Record<string, any>) => computed(field.fields ?? [], row, next));
    if (field.type === 'computed')
      try {
        next[field.name] = compute(field.formula ?? '', next, outer);
      } catch (error) {
        if (!(error instanceof FormulaError)) throw error;
        next[field.name] = null;
      }
  }
  return next;
}
export const hasRules = (fields: Field[]): boolean =>
  fields.some(
    (field) => field.type === 'computed' || field.pattern || field.rule || field.unique || (field.fields && hasRules(field.fields)),
  );
const shown = (field: Field, values: Record<string, any>): boolean => {
  if (!field.when) return true;
  const value = values[field.when.field];
  const list = [value]
    .flat()
    .map((item) => (item === true ? '1' : item === false || item === null || item === undefined ? '' : String(item)));
  return field.when.is.some((item) => list.includes(item));
};
/** What is wrong with the values, in sentences for the person who fills the form in. Empty fields are a matter of `required`. */
export function wrongFields(fields: Field[], values: Record<string, any>, outer?: Record<string, any>): string[] {
  return fields.flatMap((field): string[] => {
    const value = values?.[field.name];
    if (!shown(field, values ?? {})) return [];
    const label = t(field.label);
    if (field.type === 'group') return wrongFields(field.fields ?? [], value ?? {}, values);
    if (field.type === 'repeater')
      return (Array.isArray(value) ? value : []).flatMap((row, index) =>
        wrongFields(field.fields ?? [], row, values).map((text) => `${label} ${index + 1}, ${text}`),
      );
    if (blank(value)) return [];
    const list: string[] = [];
    if (field.pattern && !matchesPattern(field.pattern, String(value)))
      list.push(`${label}: ${field.wrong ? t(field.wrong) : t('wartość ma niewłaściwą postać.')}`);
    if (field.rule)
      try {
        if (!isTrue(field.rule, values, outer))
          list.push(`${label}: ${field.wrong ? t(field.wrong) : t('wartość nie zgadza się z innymi polami.')}`);
      } catch (error) {
        if (!(error instanceof FormulaError)) throw error;
      }
    return list;
  });
}
/** Ready shapes, and own ones where 9 stands for a digit, A for a letter, X for either and * for the rest. A plain mask can never hang the server the way a regular expression can. */
export const PATTERNS: Record<string, RegExp> = {
  nip: /^\d{10}$/,
  post: /^\d{2}-\d{3}$/,
  phone: /^\+?[\d ()-]{7,20}$/,
  slug: /^[a-z0-9]+(-[a-z0-9]+)*$/,
  letters: /^[\p{L} '-]+$/u,
  digits: /^\d+$/,
};
export function matchesPattern(pattern: string, value: string): boolean {
  if (Object.hasOwn(PATTERNS, pattern)) {
    const tidy = pattern === 'nip' ? value.replace(/[\s-]/g, '') : value;
    return (
      PATTERNS[pattern].test(tidy) &&
      (pattern !== 'nip' ||
        [6, 5, 7, 2, 3, 4, 5, 6, 7].reduce((sum, weight, index) => sum + weight * Number(tidy[index]), 0) % 11 === Number(tidy[9]))
    );
  }
  const signs = [...value];
  for (const [index, mark] of [...pattern].entries()) {
    if (mark === '*') return true;
    const sign = signs[index];
    if (
      sign === undefined ||
      !(mark === '9' ? /\d/.test(sign) : mark === 'A' ? /\p{L}/u.test(sign) : mark === 'X' ? /[\p{L}\p{N}]/u.test(sign) : sign === mark)
    )
      return false;
  }
  return signs.length === [...pattern].length;
}

/** Conditions on a field, for `only` of a list. The name comes from the definition of a field, never from a visitor. */
export type FactTest =
  | { is: string[] }
  | { from?: number | null; to?: number | null }
  | { after?: string; before?: string }
  | { has: string }
  | { near: { lat: number; lng: number; km: number } };
export function whereFact(name: string, test: FactTest): { sql: string; params: Param[] } {
  const inside = (sql: string, ...params: Param[]) => ({
    sql: `p.id IN (SELECT post_id FROM {field_facts} WHERE name = ? AND ${sql})`,
    params: [name, ...params],
  });
  if ('is' in test)
    return test.is.length
      ? inside(`word IN (${test.is.map(() => '?').join(', ')})`, ...test.is.map((item) => item.slice(0, WORD)))
      : { sql: '1 = 0', params: [] };
  if ('has' in test) return inside("word LIKE ? ESCAPE '!'", `%${test.has.replace(/[%_!]/g, '!$&')}%`);
  if ('near' in test) {
    const { lat, lng, km } = test.near;
    const [high, wide] = [km / 111.2, km / (111.2 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)))];
    // The second number is computed, so it is looked up by its entry and not by its own index.
    return {
      sql: `p.id IN (SELECT a.post_id FROM {field_facts} a JOIN {field_facts} b ON b.post_id = a.post_id AND b.name = ? WHERE a.name = ? AND a.number BETWEEN ? AND ? AND b.number + 0 BETWEEN ? AND ? AND ${squared('a.number', 'b.number', lat)} <= ?)`,
      params: [`${name}.lng`, `${name}.lat`, lat - high, lat + high, lng - wide, lng + wide, lat, lat, lng, lng, km ** 2],
    };
  }
  const parts: string[] = [];
  const params: Param[] = [];
  const add = (sql: string, value: Param): void => {
    parts.push(sql);
    params.push(value);
  };
  if ('after' in test || 'before' in test) {
    if (test.after) add('word >= ?', test.after);
    if (test.before) add('word <= ?', test.before);
  } else {
    const { from, to } = test as { from?: number | null; to?: number | null };
    if (typeof from === 'number') add('number >= ?', from);
    if (typeof to === 'number') add('number <= ?', to);
  }
  return parts.length ? inside(parts.join(' AND '), ...params) : { sql: '1 = 1', params: [] };
}
/** Square of the distance in kilometres on a flat map around the point; exact enough within a country and possible in every database. */
const squared = (lat: string, lng: string, at: number): string => {
  const wide = (111.2 * Math.cos((at * Math.PI) / 180)).toFixed(4);
  return `((${lat} - ?) * (${lat} - ?) * 12365.44 + (${lng} - ?) * (${lng} - ?) * ${wide} * ${wide})`;
};
/** Order by a field; entries without it come last whichever way the list goes. */
export function byFact(name: string, how: 'number' | 'word', down = false): { sql: string; params: Param[] } {
  // Wrapped, because for a bare column a database may walk the whole index of the name for every entry instead of its few rows.
  const value = `(SELECT ${down ? 'MAX' : 'MIN'}(COALESCE(f.${how}, f.${how})) FROM {field_facts} f WHERE f.post_id = p.id AND f.name = ?)`;
  return { sql: `CASE WHEN ${value} IS NULL THEN 1 ELSE 0 END, ${value} ${down ? 'DESC' : 'ASC'}`, params: [name, name] };
}
export const byDistance = (name: string, lat: number, lng: number): { sql: string; params: Param[] } => ({
  sql: `COALESCE((SELECT ${squared('a.number', 'b.number', lat)} FROM {field_facts} a JOIN {field_facts} b ON b.post_id = a.post_id AND b.name = ? WHERE a.post_id = p.id AND a.name = ?), 1e12)`,
  params: [lat, lat, lng, lng, `${name}.lng`, `${name}.lat`],
});

/** Entries whose rows are missing or were made with other fields. */
export async function refreshFacts(until: number, report?: (done: number, total: number) => Promise<void>): Promise<boolean> {
  const total = await count("SELECT COUNT(*) FROM {posts} WHERE status != 'trash'");
  let last = 0;
  let done = 0;
  while (Date.now() < until) {
    const posts = await all<Post & { rules: string | null }>(
      "SELECT p.*, s.rules FROM {posts} p LEFT JOIN {fact_state} s ON s.post_id = p.id WHERE p.id > ? AND p.status != 'trash' ORDER BY p.id LIMIT 200",
      last,
    );
    if (!posts.length) return true;
    for (const post of posts) {
      last = post.id;
      // Groups of fields can be meant for one entry, so only the kind and the template are not enough as a key.
      const fields = await entryFields(post.type, post.id, post.template ?? '');
      const wanted = rulesOf(fields);
      if (post.rules !== wanted)
        await transaction(async () => writeFacts(post, await valuesOf(post.id), fields))
          .then(async () => {
            if (fields.some((field) => field.mirror)) await mirrorLinks(post.id, fields, {}, await valuesOf(post.id));
          })
          .catch((error) => console.error('[facts]', post.id, error));
    }
    done += posts.length;
    await report?.(done, total);
  }
  return false;
}
const valuesOf = async (id: number): Promise<Record<string, any>> =>
  Object.fromEntries(
    (await all('SELECT name, value FROM {post_meta} WHERE post_id = ?', id)).map((row) => {
      try {
        return [row.name, JSON.parse(row.value)];
      } catch {
        return [row.name, null];
      }
    }),
  );
export const orderFacts = async (): Promise<void> => {
  if (!(await get("SELECT id FROM {jobs} WHERE kind = 'facts' AND status = 'waiting'")))
    await addJob('facts', t('Porządkowanie pól do filtrowania'));
};

/** Entries that came without rows, for example from a backup, get them within a few minutes. */
export const seekFacts = async (): Promise<void> => {
  if (
    await get(
      "SELECT p.id FROM {posts} p LEFT JOIN {fact_state} s ON s.post_id = p.id WHERE s.post_id IS NULL AND p.status != 'trash' LIMIT 1",
    )
  )
    await orderFacts();
};

const watching = globalThis as unknown as { __pressaFacts?: boolean };
export function watchFacts(): void {
  if (watching.__pressaFacts) return;
  watching.__pressaFacts = true;
  handleJob('facts', async ({ until, report }) => ((await refreshFacts(until, report)) ? undefined : MORE));
}
