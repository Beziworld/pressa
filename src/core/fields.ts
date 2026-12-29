import { labels } from './i18n.ts';
import { all, get, json } from './db.ts';
import type { Lines } from './field-lines.ts';
import { decrypt, encrypt } from './options.ts';
import { cleanHtml, ROW, safeUrl } from './util.ts';

export const FIELD_LABELS = labels({
  text: 'Tekst',
  textarea: 'Dłuższy tekst',
  number: 'Liczba',
  range: 'Suwak',
  email: 'E-mail',
  url: 'Adres URL',
  secret: 'Tajna wartość',
  date: 'Data',
  time: 'Godzina',
  color: 'Kolor',
  code: 'Kod',
  select: 'Lista wyboru',
  radio: 'Wybór jednej opcji',
  checkbox: 'Wybór wielu opcji',
  toggle: 'Tak / nie',
  wysiwyg: 'Edytor treści',
  image: 'Obraz',
  file: 'Plik',
  gallery: 'Galeria',
  link: 'Odnośnik',
  post: 'Wpis lub strona',
  relationship: 'Relacja (wiele wpisów)',
  term: 'Kategoria lub tag',
  user: 'Użytkownik',
  group: 'Grupa',
  repeater: 'Pole powtarzalne',
  flexible: 'Elastyczna treść',
  computed: 'Pole obliczane',
  place: 'Miejsce na mapie',
  message: 'Komunikat',
  tab: 'Nagłówek sekcji',
});
export type FieldType = keyof typeof FIELD_LABELS;

export interface Field {
  name: string;
  label: string;
  type: FieldType;
  help?: string;
  default?: any;
  required?: boolean;
  placeholder?: string;
  options?: Record<string, string>;
  min?: number;
  max?: number;
  step?: number;
  postType?: string;
  taxonomy?: string;
  fields?: Field[];
  layouts?: Layout[];
  button?: string;
  /** For a longer text with one thing in a line: the block editor shows every line as fields of its own. */
  lines?: Lines;
  /** Kind of library files, such as `audio/`, that the block editor offers next to an address. */
  pick?: string;
  /** For people who edit the entry only: the API never gives it to others. */
  inner?: boolean;
  /** Roles that may change the field; empty for everybody who edits the entry. */
  roles?: string[];
  /** Address of a short film that shows how to fill the field in. */
  video?: string;
  /** For a colour: names of fields with backgrounds it is read on, or a colour itself. The panel shows the contrast. */
  against?: string[];
  /** For a colour: it may be left empty. */
  optional?: boolean;
  /** The value may differ on a tablet and a phone; `device` marks the places for those. */
  devices?: boolean;
  device?: 'tablet' | 'phone';
  /** In a block with a list of entries: what the choices come from; they depend on the chosen type of content. */
  from?: 'filters' | 'shown' | 'sorts';
  /** Keeps a choice that is not on the list now, such as a group of a plugin that is turned off, instead of taking the first one. */
  keep?: boolean;
  /** For a computed field: a formula made of names of other fields, as in `formula.ts`. */
  formula?: string;
  /** Printed after the value. */ unit?: string;
  /** In settings of a theme: CSS variable that gets the value with its unit, for styles of the page and of the editor. */
  css?: string;
  /** In settings of a theme: the value stands on the page as `data-theme-<name>`, so styles can ask about it. */
  mark?: boolean;
  /** For a relation: name of the field on the other side, which is kept in step with this one. */
  mirror?: string;
  /** No other entry of the same type may have this value. */
  unique?: boolean;
  /** Shape of the value: a name from `PATTERNS`, or a mask where 9 is a digit, A a letter and X either. */
  pattern?: string;
  /** Formula that has to be true, such as `koniec >= poczatek`; `wrong` says what to correct. */
  rule?: string;
  wrong?: string;
  /** The field is shown only while another field of the same level has one of these values. */
  when?: { field: string; is: string[] };
}
/** Values without fields meant for editors only, also inside of groups and rows. */
export function withoutInner(fields: Field[], values: Record<string, any>): Record<string, any> {
  const known = new Map(fields.map((field) => [field.name, field]));
  return Object.fromEntries(
    Object.entries(values)
      .filter(([name]) => !known.get(name)?.inner)
      .map(([name, value]) => {
        const inside = known.get(name)?.fields;
        if (!inside || !value || typeof value !== 'object') return [name, value];
        return [
          name,
          Array.isArray(value)
            ? value.map((row) => (row && typeof row === 'object' ? withoutInner(inside, row) : row))
            : withoutInner(inside, value),
        ];
      }),
  );
}
export interface Layout {
  name: string;
  label: string;
  fields: Field[];
}
export interface LocationRule {
  param: 'type' | 'template' | 'page' | 'options';
  operator: '==' | '!=';
  value: string;
}
export interface FieldGroup {
  id: number;
  name: string;
  title: string;
  active: number;
  position: number;
  location: LocationRule[][];
  fields: Field[];
}

const hydrate = (row: any): FieldGroup => ({ ...row, location: json(row.location, []), fields: json(row.fields, []) });
export const fieldGroups = async (activeOnly = false): Promise<FieldGroup[]> =>
  (await all(`SELECT * FROM {field_groups} ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY position, title`)).map(hydrate);
export const fieldGroup = async (id: number): Promise<FieldGroup | null> => {
  const row = await get('SELECT * FROM {field_groups} WHERE id = ?', id);
  return row ? hydrate(row) : null;
};

/** Groups of rules are alternatives; the rules inside a group must all match. */
export async function groupsFor(subject: Partial<Record<LocationRule['param'], string>>): Promise<FieldGroup[]> {
  return (await fieldGroups(true)).filter((group) =>
    group.location.some(
      (rules) =>
        rules.length > 0 &&
        rules.every((rule) => rule.param in subject && (subject[rule.param] === rule.value) === (rule.operator === '==')),
    ),
  );
}

const coordinate = (value: unknown, most: number): number | null => {
  const number = value === '' || value === null || value === undefined ? NaN : Number(String(value).replace(',', '.'));
  return Number.isFinite(number) && Math.abs(number) <= most ? Math.round(number * 1e6) / 1e6 : null;
};
const text = (value: unknown): string => (typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '');
const id = (value: unknown): number | null => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};
const ids = (value: unknown): number[] =>
  (Array.isArray(value) ? value : text(value).split(',')).map(id).filter((item): item is number => item !== null);
const rows = (value: any): any[] =>
  (Array.isArray(value) ? value : value && typeof value === 'object' ? Object.values(value) : []).filter(
    (row) => row && typeof row === 'object',
  );

/** Casts submitted values to the declared types and drops everything that is not declared. */
export function readFields(fields: Field[], input: Record<string, any> = {}, previous: Record<string, any> = {}): Record<string, any> {
  return Object.fromEntries(
    fields
      .filter((field) => field.type !== 'tab' && field.type !== 'message')
      .map((field) => [field.name, readField(field, input?.[field.name], previous?.[field.name])]),
  );
}
function readField(field: Field, value: any, previous: any): any {
  switch (field.type) {
    case 'number':
    case 'range': {
      if (value === undefined || value === null || value === '' || Number.isNaN(Number(value))) return field.default ?? null;
      return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, Number(value)));
    }
    case 'toggle':
      return value === '1' || value === 'on' || value === true;
    case 'secret':
      return text(value) ? encrypt(text(value)) : (previous ?? '');
    case 'color':
      return /^#[0-9a-f]{3,8}$/i.test(text(value)) ? text(value) : field.optional ? '' : (field.default ?? '');
    case 'select':
    case 'radio':
      return field.options && !field.from && !field.keep && !(text(value) in field.options) ? (field.default ?? '') : text(value);
    case 'checkbox':
      return (Array.isArray(value) ? value : value ? [value] : []).filter((item) => !field.options || item in field.options);
    case 'wysiwyg':
      return cleanHtml(typeof value === 'string' ? value : '');
    case 'code':
      return typeof value === 'string' ? value : '';
    case 'url':
      return safeUrl(text(value));
    case 'image':
    case 'file':
    case 'post':
    case 'term':
    case 'user':
      return id(value);
    case 'gallery':
    case 'relationship':
      return ids(value);
    // Counted from the other fields when the entry is saved, never taken from a form.
    case 'computed':
      return previous ?? null;
    case 'place': {
      const [lat, lng] = [coordinate(value?.lat, 90), coordinate(value?.lng, 180)];
      return lat === null || lng === null ? null : { lat, lng, label: text(value?.label).slice(0, 300) };
    }
    case 'link':
      return { url: safeUrl(text(value?.url)), label: text(value?.label), target: value?.target ? '_blank' : '' };
    case 'group':
      return readFields(field.fields ?? [], value, previous);
    case 'repeater':
      return rows(value)
        .slice(0, field.max ?? 500)
        .map((row, index) => readFields(field.fields ?? [], row, previous?.[row[ROW] ?? index]));
    case 'flexible':
      return rows(value).flatMap((row, index) => {
        const layout = field.layouts?.find((item) => item.name === row._layout);
        return layout ? [{ _layout: layout.name, ...readFields(layout.fields, row, previous?.[row[ROW] ?? index]) }] : [];
      });
    default:
      return text(value);
  }
}

export const withDefaults = (fields: Field[], values: Record<string, any> = {}): Record<string, any> => ({
  ...Object.fromEntries(fields.filter((field) => field.default !== undefined).map((field) => [field.name, field.default])),
  ...values,
});

export const missing = (fields: Field[], values: Record<string, any>): string[] =>
  fields
    .filter((field) => {
      const value = values[field.name];
      return field.required && (value === '' || value === null || value === undefined || (Array.isArray(value) && !value.length));
    })
    .map((field) => field.label);

export const secret = (value: unknown): string => (typeof value === 'string' ? decrypt(value) : '');
