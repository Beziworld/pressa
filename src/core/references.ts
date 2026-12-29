import { get } from './db.ts';
import type { Field } from './fields.ts';
import { dataOf, isData, type Data } from './util.ts';

/**
 * Numbers of rows differ between installations, so links to entries, terms, files, menus and
 * accounts leave the database as `{ "$post": "uuid" }`. A secret leaves only its mark.
 */
export type Kind = 'post' | 'term' | 'media' | 'menu' | 'user';
export type Ref = { [key: string]: unknown };
const TABLE: Record<Kind, [table: string, key: string]> = {
  post: ['posts', 'uuid'],
  term: ['terms', 'uuid'],
  media: ['media', 'uuid'],
  menu: ['menus', 'uuid'],
  user: ['users', 'login'],
};
const KIND: Partial<Record<Field['type'], Kind>> = {
  image: 'media',
  file: 'media',
  gallery: 'media',
  post: 'post',
  relationship: 'post',
  term: 'term',
  user: 'user',
};
const SECRET = { $secret: true };

/** Collects what references point at while values are packed, and what could not be found while they are unpacked. */
export interface Trail {
  seen?: Set<string>;
  lost?: Set<string>;
  known?: Map<string, number>;
}

export const isSecret = (value: unknown): boolean => isData(value) && value.$secret === true;
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

export async function refOf(kind: Kind, id: unknown, trail: Trail = {}): Promise<Ref | null> {
  const [table, key] = TABLE[kind];
  const row = Number(id) ? await get(`SELECT ${key} AS mark FROM {${table}} WHERE id = ?`, Number(id)) : undefined;
  if (row) trail.seen?.add(`${kind}:${row.mark}`);
  return row ? { [`$${kind}`]: row.mark } : null;
}
/** Number of the row a reference points at here. */
export async function idOf(kind: Kind, ref: unknown, trail: Trail = {}): Promise<number | null> {
  const mark = isData(ref) ? ref[`$${kind}`] : undefined;
  if (typeof mark !== 'string' || !mark) return null;
  const [table, key] = TABLE[kind];
  const id = trail.known?.get(`${kind}:${mark}`) ?? (await get(`SELECT id FROM {${table}} WHERE ${key} = ?`, mark))?.id ?? null;
  if (id === null) trail.lost?.add(`${kind}:${mark}`);
  return id;
}

/** Encrypted values never leave, even from settings that no installed plugin declares. */
const hide = (value: unknown): unknown =>
  typeof value === 'string' && value.startsWith('enc:')
    ? SECRET
    : Array.isArray(value)
      ? value.map(hide)
      : isData(value)
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, hide(item)]))
        : value;
const reveal = (value: unknown, previous: unknown): unknown => {
  if (isSecret(value)) return typeof previous === 'string' ? previous : '';
  // An empty value from a site that has no secret does not erase the one saved here.
  if (value === '' && typeof previous === 'string' && previous.startsWith('enc:')) return previous;
  if (Array.isArray(value)) return value.map((item) => reveal(item, twin(item, value, previous)));
  return isData(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, reveal(item, dataOf(previous)[key])])) : value;
};
/** The saved row that a row of a list stands for. Rows are matched by what they say and not by their place, so a secret never moves to another address. */
function twin(row: unknown, rows: unknown[], saved: unknown): unknown {
  if (!isData(row) || !Array.isArray(saved)) return undefined;
  const plain = (item: unknown): string =>
    JSON.stringify(
      Object.entries(dataOf(item))
        .filter(([, value]) => ['string', 'number'].includes(typeof value) && value !== '' && !String(value).startsWith('enc:'))
        .slice(0, 1),
    );
  const mark = plain(row);
  // Two rows that look alike could get the secret of each other, so such a row has to be filled in again.
  const found = saved.filter((item) => plain(item) === mark);
  return mark === '[]' || found.length !== 1 || rows.filter((item) => plain(item) === mark).length !== 1 ? undefined : found[0];
}

type Leaf = (field: Field, value: unknown, previous: unknown) => Promise<unknown>;
async function walk(
  fields: Field[],
  values: Data,
  previous: unknown,
  other: (value: unknown, previous: unknown) => unknown,
  leaf: Leaf,
): Promise<Data> {
  const known = new Map(fields.map((field) => [field.name, field]));
  const next: Data = {};
  for (const [name, value] of Object.entries(values)) {
    const field = known.get(name);
    const before = dataOf(previous)[name];
    if (!field) next[name] = other(value, before);
    else if (field.type === 'group' && isData(value)) next[name] = await walk(field.fields ?? [], value, before, other, leaf);
    else if ((field.type === 'repeater' || field.type === 'flexible') && Array.isArray(value))
      next[name] = await Promise.all(
        value.map((row) =>
          walk(
            field.type === 'repeater'
              ? (field.fields ?? [])
              : (field.layouts?.find((layout) => layout.name === dataOf(row)._layout)?.fields ?? []),
            dataOf(row),
            twin(row, value, before),
            other,
            leaf,
          ),
        ),
      );
    else next[name] = await leaf(field, value, before);
  }
  return next;
}

/** Gives every number of a row in the values of declared fields a new one; null takes the link away. Everything else stays. */
export const relink = (fields: Field[], values: Data, change: (kind: Kind, id: number) => number | null): Promise<Data> =>
  walk(
    fields,
    values ?? {},
    undefined,
    (value) => value,
    async (field, value) => {
      const kind = KIND[field.type];
      if (!kind) return value;
      if (Array.isArray(value)) return value.map((id) => (Number(id) ? change(kind, Number(id)) : null)).filter((id) => id !== null);
      return Number(value) ? change(kind, Number(value)) : value;
    },
  );
/** Replaces numbers and secrets in the values of declared fields. */
export const pack = (fields: Field[], values: Data, trail: Trail = {}): Promise<Data> =>
  walk(fields, values ?? {}, undefined, hide, async (field, value) => {
    const kind = KIND[field.type];
    if (!kind) return field.type === 'secret' && value ? SECRET : hide(value);
    return Array.isArray(value)
      ? (await Promise.all(value.map((id) => refOf(kind, id, trail)))).filter(Boolean)
      : refOf(kind, value, trail);
  });
/** The other way round. A secret keeps the value it already has here. */
export const unpack = (fields: Field[], values: Data, previous: Data = {}, trail: Trail = {}): Promise<Data> =>
  walk(fields, values ?? {}, previous, reveal, async (field, value, before) => {
    const kind = KIND[field.type];
    if (!kind) return reveal(value, before);
    return Array.isArray(value)
      ? (await Promise.all(value.map((ref) => idOf(kind, ref, trail)))).filter((id) => id !== null)
      : idOf(kind, value, trail);
  });
