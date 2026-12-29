import type { OldField, OldGroup } from './acf';
import { isMap } from './php';

/**
 * Advanced Custom Fields read through the REST interface. It gives values without their
 * definitions, so the kinds of fields are worked out from all entries of a type together, and the
 * values are written the way an export file holds them. One import then reads both.
 */
export interface Sample {
  fields: Record<string, unknown>;
  /** Numbers of what the entry points at, from the links the plugin puts next to the values. */
  files: ReadonlySet<number>;
  posts: ReadonlySet<number>;
  terms: ReadonlyMap<number, string>;
  users: ReadonlySet<number>;
}
type Seen = { value: unknown; at: Sample }[];

const EMPTY = (value: unknown): boolean =>
  value === null || value === undefined || value === '' || value === false || (Array.isArray(value) && !value.length);
/** With the option "standard" the plugin gives a whole picture or entry instead of its number. */
const fileOf = (value: unknown): string | null =>
  isMap(value) && typeof value.url === 'string' && typeof value.mime_type === 'string' ? value.url : null;
const numberOf = (value: unknown): number | null => {
  const id = isMap(value) ? (value.ID ?? value.id ?? value.term_id) : value;
  return typeof id === 'number' || (typeof id === 'string' && /^\d+$/.test(id)) ? Number(id) : null;
};
const TEXTS: [string, RegExp][] = [
  ['date_picker', /^(19|20|21)\d\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/],
  ['date_time_picker', /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/],
  ['time_picker', /^\d\d:\d\d:\d\d$/],
  ['color_picker', /^#[0-9a-f]{3,8}$/i],
  ['email', /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i],
  ['url', /^https?:\/\/\S+$/i],
];
const wordOf = (name: string): string => {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toLocaleUpperCase() + words.slice(1);
};
const LAYOUT = 'acf_fc_layout';

function fieldOf(name: string, every: Seen, prefix: string): OldField | null {
  const make = (type: string, more: Partial<OldField> = {}): OldField => ({
    key: `${prefix}${name}`,
    name,
    label: wordOf(name),
    type,
    data: {},
    fields: [],
    layouts: [],
    ...more,
  });
  const seen = every.filter((item) => !EMPTY(item.value));
  if (!seen.length) return every.some((item) => item.value === false) ? make('true_false') : null;
  if (seen.every(({ value }) => value === true)) return make('true_false');
  const list = seen.some(({ value }) => Array.isArray(value));
  const parts: Seen = seen.flatMap(({ value, at }) => (Array.isArray(value) ? value : [value]).map((one) => ({ value: one, at })));
  const points = (at: (sample: Sample) => { has: (id: number) => boolean }): boolean =>
    parts.every((item) => {
      const id = numberOf(item.value);
      return id !== null && at(item.at).has(id);
    });
  const files = parts.map((item) => fileOf(item.value));
  if (files.every((url) => url !== null) || points((sample) => sample.files)) return make(list ? 'gallery' : 'image');
  if (points((sample) => sample.posts)) return make(list ? 'relationship' : 'post_object');
  if (points((sample) => sample.terms))
    return make('taxonomy', { data: { taxonomy: parts[0].at.terms.get(numberOf(parts[0].value)!) ?? 'category' } });
  if (points((sample) => sample.users)) return make('user');
  const maps = parts.filter((item): item is { value: Record<string, unknown>; at: Sample } => isMap(item.value));
  if (maps.length === parts.length) {
    const inside = (from: typeof maps, at: string): OldField[] =>
      fieldsOf(
        from.map(({ value, at: sample }) => ({ ...sample, fields: value })),
        `${at}_`,
      );
    if (list && maps.every((item) => typeof item.value[LAYOUT] === 'string')) {
      const layouts = [...new Set(maps.map((item) => String(item.value[LAYOUT])))];
      return make('flexible_content', {
        layouts: layouts.map((layout) => ({
          name: layout,
          label: wordOf(layout),
          fields: inside(
            maps.filter((item) => item.value[LAYOUT] === layout),
            `${prefix}${name}_${layout}`,
          ).filter((field) => field.name !== LAYOUT),
        })),
      });
    }
    if (list) return make('repeater', { fields: inside(maps, `${prefix}${name}`) });
    if (maps.every(({ value }) => 'url' in value && 'title' in value)) return make('link');
    if (maps.every(({ value }) => 'lat' in value && 'lng' in value)) return make('google_map');
    return make('group', { fields: inside(maps, `${prefix}${name}`) });
  }
  if (maps.length || parts.some((item) => Array.isArray(item.value))) return null;
  if (list) {
    const choices = [...new Set(parts.map((item) => String(item.value)))];
    return make('checkbox', { data: { choices: Object.fromEntries(choices.map((choice) => [choice, choice])) } });
  }
  if (parts.every((item) => typeof item.value === 'number')) return make('number');
  const texts = parts.map((item) => String(item.value));
  const known = TEXTS.find(([, shape]) => texts.every((text) => shape.test(text)));
  if (known) return make(known[0]);
  return make(
    texts.some((text) => /<(p|a|ul|ol|h[1-6]|strong|em|br|img|div|table)\b/i.test(text))
      ? 'wysiwyg'
      : texts.some((text) => text.includes('\n'))
        ? 'textarea'
        : 'text',
  );
}
/** Definitions that fit all given values. A name nobody has filled in anywhere is left out. */
export const fieldsOf = (samples: Sample[], prefix = ''): OldField[] =>
  [...new Set(samples.flatMap((sample) => Object.keys(sample.fields)))].flatMap(
    (name) =>
      fieldOf(
        name,
        samples.map((at) => ({ value: at.fields[name], at })),
        prefix,
      ) ?? [],
  );
/** A group of the fields one type of content has had. */
export const groupFor = (type: string, fields: OldField[]): OldGroup => ({
  key: `rest_${type}`,
  title: `${wordOf(type)}: ACF`,
  fields,
  location: [[{ param: 'post_type', operator: '==', value: type }]],
});

/** The way PHP would write a value down. */
const php = (value: unknown): string => {
  if (value === null || value === undefined) return 'N;';
  if (typeof value === 'boolean') return `b:${Number(value)};`;
  if (typeof value === 'number') return Number.isInteger(value) ? `i:${value};` : `d:${value};`;
  if (typeof value === 'string') return `s:${Buffer.byteLength(value)}:"${value}";`;
  const entries = Object.entries(value);
  return `a:${entries.length}:{${entries.map(([key, item]) => (Array.isArray(value) ? `i:${key};` : php(key)) + php(item)).join('')}}`;
};
/** Values under the names an export file gives them, such as `rows_0_title`. */
export function rawValues(
  fields: OldField[],
  values: Record<string, unknown>,
  tools: { file: (value: number | string) => string; html: (text: string) => string },
  prefix = '',
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.name];
    const place = prefix + field.name;
    const deep = (inner: OldField[], from: unknown, at: string): void =>
      void Object.assign(result, isMap(from) ? rawValues(inner, from, tools, `${at}_`) : {});
    if (field.type === 'true_false') {
      if (typeof value === 'boolean') result[place] = value ? '1' : '0';
      continue;
    }
    if (EMPTY(value)) continue;
    const list = Array.isArray(value) ? value : [value];
    if (field.type === 'group') deep(field.fields, value, place);
    else if (field.type === 'repeater') {
      result[place] = String(list.length);
      list.forEach((row, index) => deep(field.fields, row, `${place}_${index}`));
    } else if (field.type === 'flexible_content') {
      result[place] = php(list.map((row) => String(row?.[LAYOUT] ?? '')));
      list.forEach((row, index) =>
        deep(field.layouts.find((layout) => layout.name === row?.[LAYOUT])?.fields ?? [], row, `${place}_${index}`),
      );
    } else if (field.type === 'image' || field.type === 'gallery') {
      const files = list.map((item) => tools.file(fileOf(item) ?? numberOf(item) ?? 0)).filter(Boolean);
      if (files.length) result[place] = field.type === 'image' ? files[0] : php(files);
    } else if (['relationship', 'post_object', 'taxonomy', 'user'].includes(field.type)) {
      const ids = list.map((item) => String(numberOf(item) ?? '')).filter(Boolean);
      result[place] = field.type === 'relationship' || ids.length > 1 ? php(ids) : (ids[0] ?? '');
    } else if (['checkbox', 'link', 'google_map'].includes(field.type)) result[place] = php(value);
    else result[place] = field.type === 'wysiwyg' ? tools.html(String(value)) : String(value);
  }
  return result;
}
/** Pictures and files the fields point at, by their numbers in the library of the old site. */
export const filesIn = (samples: Sample[]): number[] => [...new Set(samples.flatMap((sample) => [...sample.files]))];
