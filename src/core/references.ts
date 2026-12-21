import { get } from './db.ts';
import type { Field } from './fields.ts';

/**
 * Numbers of rows differ between installations, so links to entries, terms, files, menus and
 * accounts leave the database as `{ "$post": "uuid" }`. A secret leaves only its mark.
 */
type Kind = 'post' | 'term' | 'media' | 'menu' | 'user';
export type Ref = { [key: string]: unknown };
const TABLE: Record<Kind, [table: string, key: string]> = { post: ['posts', 'uuid'], term: ['terms', 'uuid'], media: ['media', 'uuid'], menu: ['menus', 'uuid'], user: ['users', 'login'] };
const KIND: Partial<Record<Field['type'], Kind>> = { image: 'media', file: 'media', gallery: 'media', post: 'post', relationship: 'post', term: 'term', user: 'user' };
const SECRET = { $secret: true };

const isObject = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const isSecret = (value: unknown): boolean => isObject(value) && value.$secret === true;

export async function refOf(kind: Kind, id: unknown): Promise<Ref | null> {
  const [table, key] = TABLE[kind];
  const row = Number(id) ? await get(`SELECT ${key} AS mark FROM {${table}} WHERE id = ?`, Number(id)) : undefined;
  return row ? { [`$${kind}`]: row.mark } : null;
}
/** Number of the row a reference points at here; what cannot be found is added to `lost`. */
export async function idOf(kind: Kind, ref: unknown, lost: string[]): Promise<number | null> {
  const mark = isObject(ref) ? ref[`$${kind}`] : undefined;
  if (typeof mark !== 'string' || !mark) return null;
  const [table, key] = TABLE[kind];
  const row = await get(`SELECT id FROM {${table}} WHERE ${key} = ?`, mark);
  if (!row) lost.push(`${kind} ${mark}`);
  return row?.id ?? null;
}

/** Encrypted values never leave, even from settings that no installed plugin declares. */
const hide = (value: any): any => (typeof value === 'string' && value.startsWith('enc:') ? SECRET : Array.isArray(value) ? value.map(hide) : isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, hide(item)])) : value);
const reveal = (value: any, previous: any): any => (isSecret(value) ? (typeof previous === 'string' ? previous : '') : Array.isArray(value) ? value.map((item, index) => reveal(item, previous?.[index])) : isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, reveal(item, previous?.[key])])) : value);

type Walk = (field: Field, value: any, previous: any) => Promise<any>;
async function walk(fields: Field[], values: Record<string, any>, previous: any, other: (value: any, previous: any) => any, leaf: Walk): Promise<Record<string, any>> {
  const known = new Map(fields.map((field) => [field.name, field]));
  const next: Record<string, any> = {};
  for (const [name, value] of Object.entries(values)) {
    const field = known.get(name);
    const before = previous?.[name];
    if (!field) next[name] = other(value, before);
    else if (field.type === 'group' && isObject(value)) next[name] = await walk(field.fields ?? [], value, before, other, leaf);
    else if ((field.type === 'repeater' || field.type === 'flexible') && Array.isArray(value)) next[name] = await Promise.all(value.map((row, index) => walk(field.type === 'repeater' ? field.fields ?? [] : field.layouts?.find((layout) => layout.name === row?._layout)?.fields ?? [], isObject(row) ? row : {}, before?.[index], other, leaf)));
    else next[name] = await leaf(field, value, before);
  }
  return next;
}

/** Replaces numbers and secrets in the values of declared fields. */
export const pack = (fields: Field[], values: Record<string, any>): Promise<Record<string, any>> => walk(fields, values ?? {}, undefined, hide, async (field, value) => {
  const kind = KIND[field.type];
  if (!kind) return field.type === 'secret' && value ? SECRET : hide(value);
  return Array.isArray(value) ? (await Promise.all(value.map((id) => refOf(kind, id)))).filter(Boolean) : refOf(kind, value);
});
/** The other way round. A secret keeps the value it already has here. */
export const unpack = (fields: Field[], values: Record<string, any>, previous: Record<string, any> = {}, lost: string[] = []): Promise<Record<string, any>> => walk(fields, values ?? {}, previous, reveal, async (field, value, before) => {
  const kind = KIND[field.type];
  if (!kind) return reveal(value, before);
  return Array.isArray(value) ? (await Promise.all(value.map((ref) => idOf(kind, ref, lost)))).filter((id) => id !== null) : idOf(kind, value, lost);
});
