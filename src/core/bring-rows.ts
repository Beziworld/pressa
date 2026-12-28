import path from 'node:path';
import { all, get } from './db.ts';
import type { Field } from './fields.ts';
import { withoutGuard } from './csv.ts';
import { isLanguage, labels, siteLanguages, t } from './i18n.ts';
import { storeFile } from './media.ts';
import { fetchOutside } from './outside.ts';
import { findPost, savePost, saveTerm, STATUS, termIds, type Post, type PostInput, type Status } from './posts.ts';
import { flatFields, typeFields } from './type-fields.ts';
import { contentType, taxonomies } from './types.ts';
import { slugify } from './util.ts';
import { whereFact } from './facts.ts';

/**
 * Turns rows of a sheet, or items of another program, into entries. The import of CSV files and
 * the sources of data share this: a mapping says which column goes where, and a key says how to
 * recognise an entry that is already here.
 */
export interface Target {
  key: string;
  label: string;
  field?: Field;
  path?: string;
}
export type Row = Record<string, unknown>;
export interface Plan {
  type: string;
  /** Column or path by the key of a target. */ map: Record<string, string>;
  key: string;
  mode: 'both' | 'new' | 'old';
  status: Status;
  userId: number | null;
  /** Values come from strangers: they are words, never HTML, blocks or short codes. */ words?: boolean;
}
const BASE = labels({
  id: 'Numer treści',
  title: 'Tytuł',
  slug: 'Adres',
  content: 'Treść',
  excerpt: 'Zajawka',
  status: 'Status',
  published_at: 'Data publikacji',
  author: 'Autor (login albo e-mail)',
  image: 'Obraz (adres albo numer)',
  language: 'Język',
  position: 'Kolejność',
  parent: 'Rodzic (numer albo adres)',
});

export async function targetsOf(type: string): Promise<Target[]> {
  const definition = contentType(type);
  if (!definition) return [];
  const { supports } = definition;
  const base = Object.entries(BASE).filter(
    ([key]) =>
      (key !== 'content' || supports.includes('editor')) &&
      (key !== 'excerpt' || supports.includes('excerpt')) &&
      (key !== 'image' || supports.includes('thumbnail')) &&
      (!['position', 'parent'].includes(key) || definition.hierarchical) &&
      (key !== 'language' || siteLanguages().length > 1),
  );
  const fields = flatFields(await typeFields(type)).filter(({ field }) => !['secret', 'computed', 'flexible'].includes(field.type));
  return [
    ...base.map(([key, label]) => ({ key, label })),
    ...definition.taxonomies.map((name) => ({
      key: `term:${name}`,
      label: t(taxonomies().find((item) => item.name === name)?.label ?? name),
    })),
    ...fields.flatMap(({ path: place, label, field }): Target[] =>
      field.type === 'place'
        ? [
            ['', ''],
            ['.lat', t('szerokość')],
            ['.lng', t('długość')],
            ['.label', t('opis miejsca')],
          ].map(([end, more]) => ({
            key: `field:${place}${end}`,
            label: more ? `${t(label)}: ${more}` : t(label),
            field,
            path: `${place}${end}`,
          }))
        : [{ key: `field:${place}`, label: t(label), field, path: place }],
    ),
  ];
}
const plainName = (text: string): string => slugify(text.replace(/\(.*?\)/g, '')).replace(/-/g, '');
const GUESSES: Record<string, string[]> = {
  id: ['id'],
  title: ['title', 'tytul', 'nazwa', 'name'],
  slug: ['slug', 'adres', 'url'],
  content: ['content', 'tresc', 'opis', 'description', 'body'],
  excerpt: ['excerpt', 'zajawka', 'skrot', 'summary'],
  status: ['status'],
  published_at: ['publishedat', 'date', 'data', 'datapublikacji'],
  author: ['author', 'autor'],
  image: ['image', 'obraz', 'zdjecie', 'photo'],
  language: ['language', 'jezyk'],
  position: ['position', 'kolejnosc'],
  parent: ['parent', 'rodzic'],
};
/** Joins columns with places of the same or a similar name. */
export function guessMap(columns: string[], targets: Target[]): Record<string, string> {
  const free = new Set(columns);
  const map: Record<string, string> = {};
  const take = (target: Target, test: (name: string) => boolean): void => {
    if (map[target.key]) return;
    const found = [...free].find((column) => test(plainName(column)));
    if (found) {
      map[target.key] = found;
      free.delete(found);
    }
  };
  for (const target of targets)
    take(
      target,
      (name) => name === plainName(target.key) || name === plainName(target.label) || (!!target.path && name === plainName(target.path)),
    );
  for (const target of targets) if (GUESSES[target.key]) take(target, (name) => GUESSES[target.key].includes(name));
  return map;
}

const YES = ['1', 'tak', 'yes', 'ja', 'true', 'prawda', 'x', 'on', 't', 'y'];
const NO = ['0', 'nie', 'no', 'nein', 'false', 'falsz', 'fałsz', 'off', 'n', '-'];
const split = (value: unknown): string[] =>
  (Array.isArray(value) ? value.map((item) => textOf(item)) : textOf(value).split(/[|\n]|,(?=\s)/))
    .map((item) => item.trim())
    .filter(Boolean);
export const textOf = (value: unknown): string =>
  value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : withoutGuard(String(value)).trim();
export function readNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let text = textOf(value)
    .replace(/[\s\u00a0\u202f']/g, '')
    .replace(/(zł|pln|eur|usd|gbp|chf|czk|€|\$|£|%)$/i, '');
  // The last of two different signs is the decimal one; one sign with exactly three digits after it could be either, and a comma is then decimal, as in Poland.
  if (text.includes(',') && text.includes('.'))
    text = text.lastIndexOf(',') > text.lastIndexOf('.') ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  else text = text.replace(',', '.');
  return /^[+-]?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
}
export function readDate(value: unknown): string | null {
  const text = textOf(value);
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ](\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d\d:?\d\d)?)?$/.exec(text);
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:,? (\d{1,2}:\d{2}(?::\d{2})?))?$/.exec(text);
  const [year, month, day, time, zone] = iso
    ? [iso[1], iso[2], iso[3], iso[4], iso[5]]
    : local
      ? [local[3], local[2], local[1], local[4], undefined]
      : [];
  if (!year) return null;
  const stamp = `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`;
  const date = new Date(`${stamp}T${(time ?? '12:00').padStart(5, '0')}${zone ?? 'Z'}`);
  // The thirtieth of February would otherwise become a day in March.
  return Number.isFinite(date.getTime()) && new Date(`${stamp}T12:00Z`).toISOString().startsWith(stamp) ? date.toISOString() : null;
}

/** What is remembered between rows, so ten thousand of them do not ask for the same category ten thousand times. */
export interface Memory {
  terms: Map<string, number>;
  users: Map<string, number | null>;
  pictures: Map<string, number>;
  targets?: Target[];
}
export const memory = (): Memory => ({ terms: new Map(), users: new Map(), pictures: new Map() });
const wrong = (label: string, value: unknown): Error =>
  new Error(t('{label}: nie rozumiem wartości „{value}”.', { label, value: textOf(value).slice(0, 60) }));

async function termOf(name: string, line: string, mind: Memory): Promise<number> {
  const steps = line
    .split('>')
    .map((item) => item.trim())
    .filter(Boolean);
  let parent: number | null = null;
  let done = '';
  for (const step of steps) {
    done += `>${step.toLowerCase()}`;
    const key = `${name}${done}`;
    let id = mind.terms.get(key);
    if (!id) {
      const found: { id: number } | undefined = parent
        ? await get<{ id: number }>('SELECT id FROM {terms} WHERE taxonomy = ? AND name = ? AND parent_id = ?', name, step, parent)
        : undefined;
      id =
        found?.id ??
        (parent ? Number(await saveTerm({ taxonomy: name, name: step, parent_id: parent })) : (await termIds(name, [step]))[0]);
      mind.terms.set(key, id);
    }
    parent = id;
  }
  return parent!;
}
async function userOf(value: string, mind: Memory): Promise<number | null> {
  if (!mind.users.has(value))
    mind.users.set(value, (await get('SELECT id FROM {users} WHERE login = ? OR email = ?', value, value))?.id ?? null);
  return mind.users.get(value)!;
}
async function pictureOf(value: string, plan: Plan, mind: Memory): Promise<number> {
  if (/^\d+$/.test(value)) return Number(value);
  const known = mind.pictures.get(value);
  if (known) return known;
  if (!/^https?:\/\//.test(value)) {
    const file = /\/uploads\/(.+?)(?:\?.*)?$/.exec(value)?.[1];
    const own = file && (await get('SELECT id FROM {media} WHERE file = ?', file));
    if (own) return own.id;
    throw new Error(t('{label}: nie rozumiem wartości „{value}”.', { label: t('Obraz'), value: value.slice(0, 60) }));
  }
  let id = (await get('SELECT id FROM {media} WHERE source_url = ? AND trashed_at IS NULL', value))?.id as number | undefined;
  if (!id) {
    const { body, headers } = await fetchOutside(value, { limit: 30 * 1048576, signal: AbortSignal.timeout(20_000) }).catch((error) => {
      throw new Error(t('Nie udało się pobrać pliku {url}.', { url: value.slice(0, 100) }), { cause: error });
    });
    const type = String(headers['content-type'] ?? '').split(';')[0];
    const name = decodeURIComponent(new URL(value).pathname.split('/').pop() || 'obraz').slice(-120);
    const end = path.extname(name)
      ? ''
      : ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif' }[type] ?? '');
    id = (await storeFile(`${name}${end}`, body, plan.userId, { source_url: value })).id;
  }
  mind.pictures.set(value, id);
  return id;
}
async function entryOf(value: string, type: string | undefined): Promise<number | null> {
  if (/^\d+$/.test(value)) return (await findPost(Number(value)))?.id ?? null;
  return (
    (
      await get(
        `SELECT id FROM {posts} WHERE (title = ? OR slug = ?) AND status != 'trash' ${type ? 'AND type = ?' : ''} ORDER BY id LIMIT 1`,
        value,
        slugify(value),
        ...(type ? [type] : []),
      )
    )?.id ?? null
  );
}
async function fieldValue(field: Field, label: string, value: unknown, plan: Plan, mind: Memory, dry: boolean): Promise<unknown> {
  const text = textOf(value);
  if (text === '')
    return ['checkbox', 'gallery', 'relationship', 'repeater'].includes(field.type)
      ? []
      : ['toggle'].includes(field.type)
        ? false
        : ['number', 'range', 'image', 'file', 'post', 'term', 'user', 'place', 'group'].includes(field.type)
          ? null
          : '';
  switch (field.type) {
    case 'number':
    case 'range': {
      const number = readNumber(value);
      if (number === null) throw wrong(label, value);
      return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, number));
    }
    case 'toggle': {
      if (typeof value === 'boolean') return value;
      const word = text.toLowerCase();
      if (YES.includes(word)) return true;
      if (NO.includes(word)) return false;
      throw wrong(label, value);
    }
    case 'date': {
      const date = readDate(value);
      if (!date) throw wrong(label, value);
      return date.slice(0, 10);
    }
    case 'select':
    case 'radio': {
      const found = choice(field, text);
      if (!found) throw wrong(label, value);
      return found;
    }
    case 'checkbox':
      return split(value).map((item) => {
        const found = choice(field, item);
        if (!found) throw wrong(label, item);
        return found;
      });
    case 'image':
    case 'file':
      return dry ? text : pictureOf(text, plan, mind);
    case 'gallery':
      return dry ? split(value) : Promise.all(split(value).map((item) => pictureOf(item, plan, mind)));
    case 'post': {
      const id = await entryOf(text, field.postType);
      if (!id) throw wrong(label, value);
      return id;
    }
    case 'relationship':
      return Promise.all(
        split(value).map(async (item) => {
          const id = await entryOf(item, field.postType);
          if (!id) throw wrong(label, item);
          return id;
        }),
      );
    case 'term':
      return dry ? text : /^\d+$/.test(text) ? Number(text) : termOf(field.taxonomy ?? 'category', text, mind);
    case 'user': {
      const id = /^\d+$/.test(text) ? Number(text) : await userOf(text, mind);
      if (!id) throw wrong(label, value);
      return id;
    }
    case 'link':
      return typeof value === 'object' && value ? value : { url: text, label: '', target: '' };
    case 'group':
    case 'repeater': {
      try {
        return typeof value === 'object' ? value : JSON.parse(text);
      } catch {
        throw wrong(label, value);
      }
    }
    case 'place': {
      const pair =
        typeof value === 'object' && value
          ? (value as { lat?: unknown; lng?: unknown; lon?: unknown; label?: string })
          : (() => {
              const [lat, lng] = text.split(/[,;\s]+/);
              return { lat, lng, label: '' };
            })();
      const [lat, lng] = [readNumber(pair.lat), readNumber(pair.lng ?? (pair as { lon?: unknown }).lon)];
      if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180)
        throw new Error(t('{label}: podaj współrzędne, na przykład 50.06, 19.94.', { label }));
      return { lat, lng, label: pair.label ?? '' };
    }
    case 'wysiwyg':
      return plan.words || !/<\w/.test(text) ? asHtml(tame(text, plan)) : text;
    default:
      return text;
  }
}
/** Square brackets could name a short code of a plugin, also of one added later. */
const tame = (text: string, { words }: Plan): string => (words ? text.replace(/\[/g, '(').replace(/\]/g, ')') : text);
const asHtml = (text: string): string =>
  text
    .split(/\n{2,}/)
    .map((part) => `<p>${part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`)
    .join('');
const choice = (field: Field, text: string): string | undefined => {
  const options = Object.entries(field.options ?? {});
  return (options.find(([key]) => key === text) ??
    options.find(([key, label]) => key.toLowerCase() === text.toLowerCase() || t(label).toLowerCase() === text.toLowerCase()))?.[0];
};
/** Puts a value under a path such as `adres.miasto`, next to what is there. */
const put = (values: Record<string, any>, place: string, value: unknown): void => {
  const [first, ...rest] = place.split('.');
  if (!rest.length) values[first] = value;
  else put((values[first] = values[first] && typeof values[first] === 'object' ? { ...values[first] } : {}), rest.join('.'), value);
};

/** The entry a row describes. `dry` reads everything and changes nothing, not even by adding a category or a picture. */
export async function readRow(
  row: Row,
  plan: Plan,
  mind: Memory,
  dry = false,
  at: (row: Row, from: string) => unknown = (one, from) => one[from],
): Promise<{ input: PostInput; key: string }> {
  const targets = (mind.targets ??= await targetsOf(plan.type));
  const input: PostInput = {};
  const values: Record<string, any> = {};
  const places = new Set<string>();
  for (const target of targets) {
    const from = plan.map[target.key];
    if (!from) continue;
    const value = at(row, from);
    if (value === undefined) continue;
    const text = textOf(value);
    if (target.field) {
      const end = target.field.type === 'place' ? /\.(lat|lng|label)$/.exec(target.path!)?.[1] : undefined;
      if (end) {
        places.add(target.path!.slice(0, -end.length - 1));
        if (text !== '') {
          const number = readNumber(value);
          if (end !== 'label' && number === null) throw wrong(target.label, value);
          put(values, target.path!, end === 'label' ? text : number);
        }
      } else put(values, target.path!, await fieldValue(target.field, target.label, value, plan, mind, dry));
    } else if (target.key.startsWith('term:')) {
      const name = target.key.slice(5);
      const list = split(value);
      if (!dry)
        (input.terms ??= {})[name] = await Promise.all(list.map((item) => item)).then(async (items) => {
          const ids: number[] = [];
          for (const item of items) ids.push(await termOf(name, item, mind));
          return ids;
        });
    } else if (target.key === 'published_at') {
      if (text) {
        const date = readDate(value);
        if (!date) throw wrong(target.label, value);
        input.published_at = date;
      }
    } else if (target.key === 'status') {
      if (text) {
        const found = (Object.keys(STATUS) as Status[]).find(
          (status) => status === text.toLowerCase() || STATUS[status].toLowerCase() === text.toLowerCase(),
        );
        if (!found || found === 'trash') throw wrong(target.label, value);
        input.status = found;
      }
    } else if (target.key === 'author') {
      if (text) {
        const id = await userOf(text, mind);
        if (!id) throw wrong(target.label, value);
        input.author_id = id;
      }
    } else if (target.key === 'image') {
      if (!text) input.featured_id = null;
      else if (!dry) input.featured_id = await pictureOf(text, plan, mind);
    } else if (target.key === 'parent') {
      input.parent_id = text ? await entryOf(text, plan.type) : null;
      if (text && !input.parent_id) throw wrong(target.label, value);
    } else if (target.key === 'language') {
      if (text) {
        if (!isLanguage(text) || !siteLanguages().includes(text)) throw wrong(target.label, value);
        input.language = text;
      }
    } else if (target.key === 'position') {
      input.position = readNumber(value) ?? 0;
    } else if (target.key !== 'id')
      (input as Record<string, unknown>)[target.key] =
        target.key === 'content' && text && (plan.words || !/<\w/.test(text)) ? asHtml(tame(text, plan)) : text;
  }
  for (const place of places) {
    const value = place.split('.').reduce<any>((one, step) => one?.[step], values);
    if (value && (value.lat === undefined || value.lng === undefined)) put(values, place, null);
  }
  if (Object.keys(values).length) input.meta = values;
  return { input, key: plan.key ? textOf(at(row, plan.map[plan.key] ?? '')) : '' };
}
/** The entry with the same key, when there is one. */
export async function sameEntry(plan: Plan, key: string): Promise<number | null> {
  if (!plan.key || !key) return null;
  if (plan.key === 'id')
    return (await get("SELECT id FROM {posts} WHERE id = ? AND type = ? AND status != 'trash'", Number(key) || 0, plan.type))?.id ?? null;
  if (plan.key === 'title' || plan.key === 'slug')
    return (
      (
        await get(
          `SELECT id FROM {posts} WHERE ${plan.key} = ? AND type = ? AND status != 'trash' ORDER BY id LIMIT 1`,
          plan.key === 'slug' ? slugify(key) : key,
          plan.type,
        )
      )?.id ?? null
    );
  const { sql, params } = whereFact(plan.key.replace(/^field:/, ''), { is: [key] });
  return (
    (
      await all(
        `SELECT p.id FROM {posts} p WHERE p.type = ? AND p.status != 'trash' AND ${sql} ORDER BY p.id LIMIT 1`,
        plan.type,
        ...params,
      )
    )[0]?.id ?? null
  );
}
export type Result = { state: 'made' | 'changed' | 'left'; post: Post | null };
/** Writes one row; `known` is given by those who recognise entries in their own way, and `mark` is kept with the entry. */
export async function writeRow(
  row: Row,
  plan: Plan,
  mind: Memory,
  { known, mark = {}, at }: { known?: number | null; mark?: Record<string, unknown>; at?: (row: Row, from: string) => unknown } = {},
): Promise<Result> {
  const { input, key } = await readRow(row, plan, mind, false, at);
  const id = known === undefined ? await sameEntry(plan, key) : known;
  if (id ? plan.mode === 'new' : plan.mode === 'old') return { state: 'left', post: null };
  if (!id && !input.title?.trim()) throw new Error(t('Brakuje tytułu.'));
  // Values of a group stand together under one name, so those not in the row are taken from the entry.
  if (id && input.meta)
    for (const [name, value] of Object.entries(input.meta))
      if (value && typeof value === 'object' && !Array.isArray(value) && !('lat' in value)) {
        const stored = await get('SELECT value FROM {post_meta} WHERE post_id = ? AND name = ?', id, name);
        try {
          input.meta[name] = { ...JSON.parse(stored?.value ?? '{}'), ...value };
        } catch {
          /* What was there cannot be read and gives way. */
        }
      }
  const post = await savePost(
    { ...(id ? {} : { status: plan.status, author_id: plan.userId }), ...input, type: plan.type, meta: { ...input.meta, ...mark } },
    id ?? undefined,
    plan.userId ?? undefined,
  );
  return { state: id ? 'changed' : 'made', post };
}
