import { all, insert, json, now, run } from './db.ts';
import { byFact, whereFact } from './facts.ts';
import type { Field } from './fields.ts';
import { t } from './i18n.ts';
import type { QueryArgs } from './posts.ts';
import { flatFields, typeFields } from './type-fields.ts';
import { taxonomies, type ContentType } from './types.ts';

/** Ways of looking at entries of a type in the panel: chosen columns, conditions, order, a board or a calendar, all kept in the address. */
export interface Known {
  path: string;
  label: string;
  field: Field;
}
export type Sign = 'has' | 'is' | 'min' | 'max' | 'none';
export interface Condition {
  path: string;
  sign: Sign;
  value: string;
  text: string;
}
export interface View {
  look: 'table' | 'board' | 'calendar';
  columns: string[];
  sort: string;
  conditions: Condition[];
  group: string;
  date: string;
}
const NUMBERS = ['number', 'range', 'computed'];
const SIMPLE = [
  ...NUMBERS,
  'text',
  'textarea',
  'email',
  'url',
  'date',
  'time',
  'select',
  'radio',
  'checkbox',
  'toggle',
  'post',
  'relationship',
  'user',
  'term',
  'place',
  'image',
  'color',
  'link',
];
export const signs = (): Record<Sign, string> => ({ has: t('zawiera'), is: t('równe'), min: t('od'), max: t('do'), none: t('puste') });
export const knownFields = async (type: string): Promise<Known[]> =>
  flatFields(await typeFields(type))
    .filter(({ field }) => SIMPLE.includes(field.type))
    .map((item) => ({ ...item, label: t(item.label) }));

export function readView(params: URLSearchParams, known: Known[], type: ContentType): View {
  const find = (path: string): Known | undefined => known.find((item) => item.path === path);
  const groups = groupsOf(known, type);
  const dates = datesOf(known);
  const look = params.get('view');
  const conditions = params
    .getAll('w')
    .slice(0, 10)
    .flatMap((line): Condition[] => {
      const [, path = '', sign = '', value = ''] = /^([\w.:-]+)~(has|is|min|max|none)~([\s\S]*)$/.exec(line) ?? [];
      const item = find(path);
      return item && (value || sign === 'none')
        ? [
            {
              path,
              sign: sign as Sign,
              value: value.slice(0, 190),
              text: `${item.label} ${signs()[sign as Sign]}${sign === 'none' ? '' : ` ${value}`}`,
            },
          ]
        : [];
    });
  const sort = params.get('sort') ?? '';
  return {
    look: look === 'board' || look === 'calendar' ? look : 'table',
    conditions,
    columns: (params.get('cols') ?? '').split(',').filter((path) => find(path)),
    sort: ['title', '-title', 'date', '-date', 'updated', '-updated'].includes(sort) || find(sort.replace(/^-/, '')) ? sort : '',
    group: groups[params.get('group') ?? ''] ? params.get('group')! : 'status',
    date: dates[params.get('by') ?? ''] ? params.get('by')! : 'published_at',
  };
}
/** What a board can have columns for: the status, a choice, yes or no, and a taxonomy. */
export const groupsOf = (known: Known[], type: ContentType): Record<string, string> => ({
  status: t('Status'),
  ...Object.fromEntries(
    known.filter(({ field }) => ['select', 'radio', 'toggle'].includes(field.type)).map(({ path, label }) => [path, label]),
  ),
  ...Object.fromEntries(
    type.taxonomies
      .filter((name) => taxonomies().find((item) => item.name === name)?.hierarchical)
      .map((name) => [`term:${name}`, t(taxonomies().find((item) => item.name === name)!.label)]),
  ),
});
export const datesOf = (known: Known[]): Record<string, string> => ({
  published_at: t('Data publikacji'),
  ...Object.fromEntries(known.filter(({ field }) => field.type === 'date').map(({ path, label }) => [path, label])),
});

function testOf({ path, sign, value }: Condition, known: Known[]): { sql: string; params: any[] } {
  const { field } = known.find((item) => item.path === path)!;
  if (sign === 'none') return { sql: 'p.id NOT IN (SELECT post_id FROM {field_facts} WHERE name = ?)', params: [path] };
  const number = Number(value.replace(',', '.').replace(/\s/g, ''));
  const numeric = NUMBERS.includes(field.type) && Number.isFinite(number);
  if (sign === 'min' || sign === 'max')
    return whereFact(
      path,
      numeric ? (sign === 'min' ? { from: number } : { to: number }) : sign === 'min' ? { after: value } : { before: value },
    );
  if (numeric) return whereFact(path, { from: number, to: number });
  if (field.type === 'toggle') return whereFact(path, { is: [/^(1|tak|yes|ja|true)$/i.test(value) ? '1' : '0'] });
  // People type what they see, and what is stored is the short name of a choice.
  const keys = Object.entries(field.options ?? {})
    .filter(([key, label]) =>
      sign === 'is'
        ? [key, t(label)].some((text) => text.toLowerCase() === value.toLowerCase())
        : [key, t(label)].some((text) => text.toLowerCase().includes(value.toLowerCase())),
    )
    .map(([key]) => key);
  if (field.options) return whereFact(path, { is: keys });
  if (['post', 'relationship'].includes(field.type) && !/^\d+$/.test(value))
    return {
      sql: "p.id IN (SELECT f.post_id FROM {field_facts} f JOIN {posts} o ON CAST(o.id AS CHAR(20)) = f.word WHERE f.name = ? AND o.title LIKE ? ESCAPE '!')",
      params: [path, `%${value.replace(/[%_!]/g, '!$&')}%`],
    };
  return whereFact(path, sign === 'is' ? { is: [value] } : { has: value });
}
export function viewArgs(view: View, known: Known[]): Partial<QueryArgs> {
  const only = view.conditions.map((condition) => testOf(condition, known));
  const [name, down] = [view.sort.replace(/^-/, ''), view.sort.startsWith('-')];
  const field = known.find((item) => item.path === name)?.field;
  if (field) return { only, by: byFact(name, NUMBERS.includes(field.type) || field.type === 'toggle' ? 'number' : 'word', down) };
  return { only, ...(name ? { order: name as 'title', direction: down ? 'desc' : 'asc' } : {}) };
}

/** Columns of a board. An entry without a value stands in the first one, called "without". */
export interface Lane {
  key: string;
  label: string;
  test: { sql: string; params: any[] };
}
export async function lanesOf(group: string, known: Known[], type: ContentType, statuses: Record<string, string>): Promise<Lane[]> {
  if (group === 'status')
    return Object.entries(statuses).map(([key, label]) => ({ key, label, test: { sql: 'p.status = ?', params: [key] } }));
  if (group.startsWith('term:')) {
    const name = group.slice(5);
    const list = await all('SELECT id, name FROM {terms} WHERE taxonomy = ? ORDER BY name LIMIT 40', name);
    return [
      {
        key: '',
        label: t('Bez wartości'),
        test: {
          sql: 'p.id NOT IN (SELECT l.post_id FROM {term_links} l JOIN {terms} t ON t.id = l.term_id WHERE t.taxonomy = ?)',
          params: [name],
        },
      },
      ...list.map((term) => ({
        key: String(term.id),
        label: term.name as string,
        test: { sql: 'p.id IN (SELECT post_id FROM {term_links} WHERE term_id = ?)', params: [term.id] },
      })),
    ];
  }
  const { path, field } = known.find((item) => item.path === group)!;
  if (field.type === 'toggle')
    return [
      {
        key: '0',
        label: t('Nie'),
        test: { sql: "p.id NOT IN (SELECT post_id FROM {field_facts} WHERE name = ? AND word = '1')", params: [path] },
      },
      { key: '1', label: t('Tak'), test: whereFact(path, { is: ['1'] }) },
    ];
  return [
    { key: '', label: t('Bez wartości'), test: { sql: 'p.id NOT IN (SELECT post_id FROM {field_facts} WHERE name = ?)', params: [path] } },
    ...Object.entries(field.options ?? {})
      .filter(([key]) => key)
      .map(([key, label]) => ({ key, label: t(label), test: whereFact(path, { is: [key] }) })),
  ];
}

export interface SavedView {
  id: number;
  name: string;
  query: string;
  user: number;
  shared: boolean;
}
export async function savedViews(type: string, user: number): Promise<SavedView[]> {
  return (await all("SELECT id, data FROM {plugin_records} WHERE plugin = 'core' AND kind = 'view' AND ref = ? ORDER BY id", type))
    .map((row) => ({ id: row.id, ...json<Omit<SavedView, 'id'>>(row.data, { name: '', query: '', user: 0, shared: false }) }))
    .filter((view) => view.name && (view.shared || view.user === user));
}
export async function saveView(type: string, user: number, name: string, query: string, shared: boolean): Promise<void> {
  const title = name.trim().slice(0, 60);
  if (!title) throw new Error('Podaj nazwę widoku.');
  if ((await savedViews(type, user)).length >= 30) throw new Error('Widoków jest już 30. Usuń nieużywane.');
  // Only choices of this screen are kept, so a view never leads anywhere else.
  const kept = new URLSearchParams(
    [...new URLSearchParams(query)].filter(([key]) =>
      ['view', 'w', 'cols', 'sort', 'group', 'by', 'status', 'q', 'language', 'term'].includes(key),
    ),
  );
  await insert('plugin_records', {
    plugin: 'core',
    kind: 'view',
    ref: type,
    data: JSON.stringify({ name: title, query: String(kept), user, shared }),
    created_at: now(),
  });
}
export async function dropView(type: string, user: number, id: number, all_: boolean): Promise<void> {
  const view = (await savedViews(type, user)).find((item) => item.id === id);
  if (!view || (view.user !== user && !all_)) throw new Error('Ten widok należy do kogoś innego.');
  await run('DELETE FROM {plugin_records} WHERE id = ?', id);
}
