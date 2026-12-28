import type { Field, FieldGroup, FieldType, Layout, LocationRule } from '@/core/fields';
import { slugify } from '@/core/util';
import { isMap, listOf, unserialize } from './php';

/** Definitions of Advanced Custom Fields, from the export of the site or from the file of that plugin, and the values it keeps with entries. */
export interface OldField {
  key: string;
  name: string;
  label: string;
  type: string;
  data: Record<string, any>;
  fields: OldField[];
  layouts: { name: string; label: string; fields: OldField[] }[];
}
export interface OldGroup {
  key: string;
  title: string;
  fields: OldField[];
  location: Record<string, any>[][];
}

const TYPES: Record<string, FieldType> = {
  text: 'text',
  textarea: 'textarea',
  number: 'number',
  range: 'range',
  email: 'email',
  url: 'url',
  password: 'secret',
  image: 'image',
  file: 'file',
  wysiwyg: 'wysiwyg',
  oembed: 'url',
  gallery: 'gallery',
  select: 'select',
  checkbox: 'checkbox',
  radio: 'radio',
  button_group: 'radio',
  true_false: 'toggle',
  link: 'link',
  post_object: 'post',
  page_link: 'post',
  relationship: 'relationship',
  taxonomy: 'term',
  user: 'user',
  google_map: 'place',
  date_picker: 'date',
  date_time_picker: 'text',
  time_picker: 'time',
  color_picker: 'color',
  message: 'message',
  tab: 'tab',
  accordion: 'tab',
  group: 'group',
  repeater: 'repeater',
  flexible_content: 'flexible',
};
const many = (field: OldField): boolean =>
  ['1', 1, true].includes(field.data.multiple) || field.data.field_type === 'checkbox' || field.data.field_type === 'multi_select';
const typeOf = (field: OldField): FieldType | undefined =>
  field.type === 'select' && many(field) ? 'checkbox' : field.type === 'post_object' && many(field) ? 'relationship' : TYPES[field.type];
/** Names keep to letters, digits and underscores, so that the values of the old site find their fields. */
export const nameOf = (name: string): string => {
  const plain = slugify(name)
    .replace(/-/g, '_')
    .replace(/^(?=\d)/, 'f_')
    .slice(0, 60);
  return /^[a-zA-Z]\w{0,59}$/.test(name) ? name : plain;
};

export function toField(field: OldField, typeName: (old: string) => string): Field | null {
  const type = typeOf(field);
  if (!type) return null;
  const { data } = field;
  const number = (value: unknown): number | undefined =>
    value === '' || value === undefined || value === null || Number.isNaN(Number(value)) ? undefined : Number(value);
  const choices = isMap(data.choices)
    ? Object.fromEntries(Object.entries(data.choices).map(([key, label]) => [key, String(label)]))
    : Array.isArray(data.choices)
      ? Object.fromEntries(data.choices.map((label: unknown) => [String(label), String(label)]))
      : undefined;
  const kinds = listOf(data.post_type).map(String);
  return Object.fromEntries(
    Object.entries({
      name: nameOf(field.name || field.key),
      label: field.label || field.name,
      type,
      help: type === 'message' ? String(data.message ?? '') : String(data.instructions ?? '') || undefined,
      required: ['1', 1, true].includes(data.required) || undefined,
      placeholder: typeof data.placeholder === 'string' && data.placeholder ? data.placeholder : undefined,
      default:
        ['text', 'textarea', 'number', 'range', 'select', 'radio', 'color'].includes(type) &&
        !['', undefined, null].includes(data.default_value) &&
        typeof data.default_value !== 'object'
          ? ['number', 'range'].includes(type)
            ? number(data.default_value)
            : String(data.default_value)
          : undefined,
      options: ['select', 'radio', 'checkbox'].includes(type) ? (choices ?? {}) : undefined,
      min: ['number', 'range'].includes(type) ? number(data.min) : undefined,
      max: ['number', 'range'].includes(type) ? number(data.max) : undefined,
      step: number(data.step),
      postType: ['post', 'relationship'].includes(type) && kinds.length === 1 ? typeName(kinds[0]) : undefined,
      taxonomy: type === 'term' ? (({ post_tag: 'tag' } as Record<string, string>)[data.taxonomy] ?? data.taxonomy) : undefined,
      button: typeof data.button_label === 'string' && data.button_label ? data.button_label : undefined,
      fields: ['group', 'repeater'].includes(type) ? field.fields.flatMap((item) => toField(item, typeName) ?? []) : undefined,
      layouts:
        type === 'flexible'
          ? field.layouts.map((item): Layout => ({
              name: nameOf(item.name),
              label: item.label || item.name,
              fields: item.fields.flatMap((inner) => toField(inner, typeName) ?? []),
            }))
          : undefined,
    }).filter(([, value]) => value !== undefined),
  ) as unknown as Field;
}
export function toGroup(group: OldGroup, typeName: (old: string) => string): Omit<FieldGroup, 'id'> {
  const location = group.location
    .map((rules) =>
      rules.flatMap((rule): LocationRule[] => {
        const operator = rule.operator === '!=' ? '!=' : '==';
        if (rule.param === 'post_type') return [{ param: 'type', operator, value: typeName(String(rule.value)) }];
        if (rule.param === 'page_type' || rule.param === 'page_parent' || rule.param === 'page')
          return [{ param: 'type', operator: '==', value: 'page' }];
        if (rule.param === 'post_category' || rule.param === 'post' || rule.param === 'post_format')
          return [{ param: 'type', operator: '==', value: 'post' }];
        return [];
      }),
    )
    .filter((rules) => rules.length);
  return {
    name: nameOf(group.key),
    title: group.title,
    active: 1,
    position: 0,
    location: location.length ? location : [[{ param: 'type', operator: '==', value: 'page' }]],
    fields: group.fields.flatMap((field) => toField(field, typeName) ?? []),
  };
}

export interface Row {
  id: string;
  parent: string;
  type: string;
  title: string;
  key: string;
  name: string;
  order: number;
  content: string;
}
/** Groups kept as entries of the old site, with their fields as entries below them. */
export function groupsFromRows(rows: Row[]): OldGroup[] {
  const below = (id: string): Row[] =>
    rows.filter((row) => row.type === 'acf-field' && row.parent === id).sort((a, b) => a.order - b.order);
  const read = (row: Row, depth = 0): OldField => {
    const data = (() => {
      const value = unserialize(row.content);
      return isMap(value) ? value : {};
    })();
    const inside = depth > 12 ? [] : below(row.id).map((item) => read(item, depth + 1));
    return {
      key: row.key,
      name: row.name,
      label: row.title,
      type: String(data.type ?? ''),
      data,
      fields: inside,
      layouts: listOf(data.layouts)
        .filter(isMap)
        .map((layout) => ({
          name: String(layout.name),
          label: String(layout.label ?? ''),
          fields: inside.filter((item) => item.data.parent_layout === layout.key),
        })),
    };
  };
  return rows
    .filter((row) => row.type === 'acf-field-group')
    .map((row) => {
      const data = unserialize(row.content);
      return {
        key: row.key,
        title: row.title,
        fields: below(row.id).map((item) => read(item)),
        location: locations(isMap(data) ? data.location : []),
      };
    });
}
const locations = (value: unknown): Record<string, any>[][] => listOf(value).map((rules) => listOf(rules).filter(isMap));
/** The file Advanced Custom Fields gives on its own screen of tools. */
export function groupsFromFile(source: string): OldGroup[] | null {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    return null;
  }
  const list = (Array.isArray(data) ? data : [data]).filter(
    (item) => isMap(item) && typeof item.key === 'string' && item.key.startsWith('group_') && Array.isArray(item.fields),
  ) as any[];
  if (!list.length) return null;
  const read = (field: any): OldField => ({
    key: String(field.key ?? ''),
    name: String(field.name ?? ''),
    label: String(field.label ?? ''),
    type: String(field.type ?? ''),
    data: field,
    fields: listOf(field.sub_fields).map(read),
    layouts: listOf(field.layouts).map((layout) => ({
      name: String(layout.name),
      label: String(layout.label ?? ''),
      fields: listOf(layout.sub_fields).map(read),
    })),
  });
  return list.map((group) => ({
    key: group.key,
    title: String(group.title ?? group.key),
    fields: group.fields.map(read),
    location: locations(group.location),
  }));
}

/** What the new site knows under the numbers of the old one. */
export interface Lookup {
  media: (id: string) => number | undefined;
  post: (id: string) => number | undefined;
  term: (id: string) => number | undefined;
  html: (text: string) => string;
}
/** Values of the fields of one entry; rows and layouts are kept under names such as `rows_0_title`. */
export function valuesOf(fields: OldField[], meta: ReadonlyMap<string, string>, look: Lookup, prefix = ''): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = meta.get(prefix + field.name);
    const type = typeOf(field);
    if (!type || type === 'message' || type === 'tab' || (raw === undefined && type !== 'group')) continue;
    const parsed = unserialize(raw ?? '');
    const all = listOf(parsed === undefined ? raw : parsed)
      .map(String)
      .filter(Boolean);
    const numbers = (find: (id: string) => number | undefined): number[] => all.flatMap((id) => find(id) ?? []);
    let value: unknown = raw;
    if (type === 'image' || type === 'file') value = look.media(all[0] ?? '');
    else if (type === 'gallery') value = numbers(look.media);
    else if (type === 'post') value = look.post(all[0] ?? '');
    else if (type === 'relationship') value = numbers(look.post);
    else if (type === 'term') value = look.term(all[0] ?? '');
    else if (type === 'user' || type === 'secret') value = undefined;
    else if (type === 'checkbox') value = all;
    else if (type === 'toggle') value = raw === '1';
    else if (type === 'number' || type === 'range') value = raw === '' ? null : Number(raw);
    else if (type === 'date') value = /^\d{8}$/.test(raw ?? '') ? `${raw!.slice(0, 4)}-${raw!.slice(4, 6)}-${raw!.slice(6)}` : raw;
    else if (type === 'time') value = (raw ?? '').slice(0, 5);
    else if (type === 'wysiwyg') value = look.html(raw ?? '');
    else if (type === 'link')
      value = isMap(parsed)
        ? { url: String(parsed.url ?? ''), label: String(parsed.title ?? ''), target: parsed.target ? '_blank' : '' }
        : undefined;
    else if (type === 'place')
      value =
        isMap(parsed) && parsed.lat ? { lat: Number(parsed.lat), lng: Number(parsed.lng), label: String(parsed.address ?? '') } : undefined;
    else if (type === 'group') value = valuesOf(field.fields, meta, look, `${prefix}${field.name}_`);
    else if (type === 'repeater')
      value = Array.from({ length: Math.min(500, Number(raw) || 0) }, (_, index) =>
        valuesOf(field.fields, meta, look, `${prefix}${field.name}_${index}_`),
      );
    else if (type === 'flexible')
      value = all.flatMap((name, index) => {
        const layout = field.layouts.find((item) => item.name === name);
        return layout ? [{ _layout: nameOf(name), ...valuesOf(layout.fields, meta, look, `${prefix}${field.name}_${index}_`) }] : [];
      });
    if (value !== undefined && !(isMap(value) && type === 'group' && !Object.keys(value).length)) result[nameOf(field.name)] = value;
  }
  return result;
}
/** Every name under which the values of these fields may be kept, so that they do not come twice as plain values. */
export function holds(fields: OldField[], key: string, prefix = ''): boolean {
  return fields.some(
    (field) =>
      key === prefix + field.name ||
      (['repeater', 'flexible_content'].includes(field.type) && new RegExp(`^${prefix}${field.name}_\\d+_`).test(key)) ||
      (field.type === 'group' && key.startsWith(`${prefix}${field.name}_`)),
  );
}
