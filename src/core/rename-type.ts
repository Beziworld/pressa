import { blockTypes, decode } from './blocks.ts';
import { all, json, run, transaction } from './db.ts';
import type { Field, FieldGroup } from './fields.ts';
import { doAction, holdActions } from './hooks.ts';
import { baseSlug, localPath, siteLanguages, t } from './i18n.ts';
import { loadOptions, option, optionNames, setOption } from './options.ts';
import { plugins, settingsFields } from './plugins.ts';
import { followMoves } from './redirects.ts';
import { allTypes, contentTypes, taxonomies, type ContentType, type Taxonomy } from './types.ts';
import { escapeHtml, slugify } from './util.ts';
import { widgetFields } from './widgets.ts';

export type Named = 'type' | 'taxonomy';
/** A name of a type or a taxonomy that is being replaced. */
export interface Rename {
  kind: Named;
  from: string;
  to: string;
}
type Values = Record<string, any>;

const listOf = (kind: Named): (ContentType | Taxonomy)[] => option(kind === 'type' ? 'content_types' : 'taxonomies');
/** Whether the choices of a field are all the types, or all the taxonomies, of this site. */
function holds(field: Field, { kind, from }: Rename): boolean {
  if (!['select', 'radio', 'checkbox'].includes(field.type) || !field.options || !Object.hasOwn(field.options, from)) return false;
  const [own, other] = kind === 'type' ? [contentTypes(), taxonomies()] : [taxonomies(), contentTypes()];
  const options = field.options;
  const count = (items: { name: string }[]): number => items.filter((item) => Object.hasOwn(options, item.name)).length;
  // Two of the names are enough: a list may leave some of the types out, and one name alone could be a coincidence.
  return count(own) > 1 && count(own) >= count(other);
}
/** Values of a form with the new name wherever its fields hold names of types. The same object comes back when nothing has changed. */
export function renameIn(fields: Field[], values: Values, rename: Rename): Values {
  if (!values || typeof values !== 'object') return values;
  const { kind, from, to } = rename;
  const next: Values = { ...values };
  let changed = false;
  const put = (name: string, value: unknown): void => {
    if (value === next[name]) return;
    next[name] = value;
    changed = true;
  };
  for (const field of fields) {
    const value = values[field.name];
    if (value === undefined || value === null) continue;
    if (field.fields && typeof value === 'object') put(field.name, renameRows(field.fields, value, rename));
    else if (field.type === 'flexible' && Array.isArray(value)) {
      const rows = value.map((row) => {
        const layout = field.layouts?.find((item) => item.name === row?._layout);
        return layout ? renameIn(layout.fields, row, rename) : row;
      });
      if (rows.some((row, index) => row !== value[index])) put(field.name, rows);
    } else if (holds(field, rename)) {
      if (value === from) put(field.name, to);
      else if (Array.isArray(value) && value.includes(from))
        put(
          field.name,
          value.map((item) => (item === from ? to : item)),
        );
    } else if (field.from && kind === 'taxonomy') {
      const swap = (item: unknown): unknown => (item === `term:${from}` ? `term:${to}` : item);
      if (Array.isArray(value) && value.includes(`term:${from}`)) put(field.name, value.map(swap));
      else put(field.name, swap(value));
    }
  }
  return changed ? next : values;
}
function renameRows(fields: Field[], value: any, rename: Rename): any {
  if (!Array.isArray(value)) return renameIn(fields, value, rename);
  const rows = value.map((row) => renameIn(fields, row, rename));
  return rows.some((row, index) => row !== value[index]) ? rows : value;
}
/** Text of an entry with the new name in the settings of its blocks. */
export function renameInText(html: string, rename: Rename): string {
  if (!html.includes('data-block=') || !html.includes(rename.from)) return html;
  const fields = new Map(blockTypes().map((block) => [block.name, block.fields]));
  return html.replace(/<div(?:[^>"]|"[^"]*")*?\sdata-block="([\w-]+)"(?:[^>"]|"[^"]*")*>/g, (tag, name: string) =>
    tag.replace(/data-attrs="([^"]*)"/, (whole, text: string) => {
      const attributes = json<Values | null>(decode(text), null);
      if (!attributes) return whole;
      const next = renameIn(fields.get(name) ?? [], attributes, rename);
      return next === attributes ? whole : `data-attrs="${escapeHtml(JSON.stringify(next))}"`;
    }),
  );
}
/** Definitions of fields that point at a type or a taxonomy. */
const renameFields = (fields: Field[], rename: Rename): Field[] =>
  fields.map((field) => ({
    ...field,
    ...(rename.kind === 'type' && field.postType === rename.from ? { postType: rename.to } : {}),
    ...(rename.kind === 'taxonomy' && field.taxonomy === rename.from ? { taxonomy: rename.to } : {}),
    ...(field.fields ? { fields: renameFields(field.fields, rename) } : {}),
    ...(field.layouts ? { layouts: field.layouts.map((layout) => ({ ...layout, fields: renameFields(layout.fields, rename) })) } : {}),
  }));

async function renameTexts(rename: Rename): Promise<void> {
  const like = `%${rename.from.replace(/[!%_]/g, '!$&')}%`;
  for (const [table, column] of [
    ['posts', 'content'],
    ['revisions', 'content'],
  ] as const) {
    for (let last = 0; ;) {
      const rows = await all<{ id: number; text: string }>(
        `SELECT id, ${column} AS text FROM {${table}} WHERE id > ? AND ${column} LIKE '%data-block=%' AND ${column} LIKE ? ESCAPE '!' ORDER BY id LIMIT 100`,
        last,
        like,
      );
      for (const row of rows) {
        const text = renameInText(row.text, rename);
        if (text !== row.text) await run(`UPDATE {${table}} SET ${column} = ? WHERE id = ?`, text, row.id);
      }
      if (rows.length < 100) break;
      last = rows.at(-1)!.id;
    }
  }
}
async function renameOptions(rename: Rename): Promise<void> {
  const { kind, from, to } = rename;
  const swap = (name: string): string => (name === from ? to : name);
  const put = async (name: string, value: unknown): Promise<void> => {
    if (JSON.stringify(value) !== JSON.stringify(option(name, null))) await setOption(name, value);
  };
  if (kind === 'type') {
    await put(
      'roles',
      Object.fromEntries(
        Object.entries(option('roles')).map(([key, role]) => [
          key,
          { ...role, caps: role.caps.map((cap) => (cap.split('.')[1] === from ? `${cap.split('.')[0]}.${to}` : cap)) },
        ]),
      ),
    );
    await put(
      'approvals',
      option('approvals').map((item) => ({ ...item, type: swap(item.type) })),
    );
    await put(
      'checklist',
      option('checklist').map((item) => ({ ...item, type: swap(item.type) })),
    );
    await put('layout_lock', option<string[]>('layout_lock', []).map(swap));
    await put('starters', Object.fromEntries(Object.entries(option<Values>('starters', {})).map(([name, value]) => [swap(name), value])));
  }
  const mark = kind === 'type' ? '' : 'tax_';
  const seo = option<Values>('seo', {});
  await put(
    'seo',
    Object.fromEntries(
      Object.entries(seo).map(([name, value]) => [
        name === `title_${mark}${from}` ? `title_${mark}${to}` : name === `description_${mark}${from}` ? `description_${mark}${to}` : name,
        value,
      ]),
    ),
  );
  await put(
    'widgets',
    Object.fromEntries(
      Object.entries(option('widgets')).map(([area, list]) => [
        area,
        list.map((item) => ({ ...item, settings: renameIn(widgetFields(item.type), item.settings, rename) })),
      ]),
    ),
  );
  for (const plugin of plugins()) {
    const name = `plugin_${plugin.slug}`;
    if (optionNames().includes(name)) await put(name, renameIn(settingsFields(plugin), option<Values>(name, {}), rename));
  }
  // Addresses of screens, for instance those that people have pinned to the menu.
  const screen = kind === 'type' ? '/admin/content/' : '/admin/terms/';
  const address = new RegExp(`${screen}${from}(?![\\w-])`, 'g');
  for (const name of optionNames()) {
    const text = JSON.stringify(option(name, null));
    if (text.includes(screen + from)) await put(name, JSON.parse(text.replace(address, screen + to)));
  }
}

const optionOf = (kind: Named): 'content_types' | 'taxonomies' => (kind === 'type' ? 'content_types' : 'taxonomies');
const formerNames = (item: { name: string; was?: string[] }, to: string): string[] =>
  [...new Set([...(item.was ?? []), item.name])].filter((name) => name !== to).slice(-10);
/**
 * Gives a type or a taxonomy made in the panel another technical name, together with everything that
 * refers to it: entries, terms, fields, roles, settings, blocks inside of texts and saved views.
 * The former name stays in the definition, so files with settings can carry the change to another
 * copy of the site.
 */
export async function renameType(kind: Named, from: string, wanted: string): Promise<string> {
  const to = slugify(wanted).replace(/-/g, '_').slice(0, 40);
  if (!listOf(kind).some((item) => item.name === from)) throw new Error('Zmienisz tylko nazwę typu albo taksonomii dodanej w panelu.');
  if (!/^[a-z][a-z0-9_]*$/.test(to)) throw new Error('Nazwa techniczna zaczyna się literą i ma tylko małe litery, cyfry i podkreślenia.');
  if (to === from) return to;
  if ([...allTypes(), ...taxonomies()].some((item) => item.name === to))
    throw new Error(t('Nazwa techniczna „{name}” jest już zajęta.', { name: to }));
  await moveNames({ kind, from, to }, (item) => ({ ...item, name: to, was: formerNames(item, to) }));
  await doAction('type.renamed', kind, from, to);
  return to;
}

/** Names that differ between the definitions a site has and the ones a person has just sent. */
async function changesOf(kind: Named, sent: (ContentType | Taxonomy)[]): Promise<Rename[]> {
  const before = listOf(kind);
  const gone = before.filter((item) => !sent.some((other) => other.name === item.name));
  const fresh = sent.filter((item) => !before.some((other) => other.name === item.name));
  // The rest of the definition tells a new name from a new type.
  const same = (a: { slug: string; label: string }, b: { slug: string; label: string }): boolean =>
    a.slug === b.slug || a.label === b.label;
  for (const item of sent) {
    const old = before.find((other) => other.slug === item.slug && other.label === item.label);
    if (old && old.name !== item.name && !gone.includes(old))
      throw new Error(t('Nazwa techniczna „{name}” jest już zajęta.', { name: item.name }));
  }
  const kept = gone.length && fresh.length ? await keptUnder(kind) : new Map<string, number>();
  return gone.flatMap((old) => {
    const next = fresh.filter((item) => same(old, item));
    if (next.length === 1 && gone.filter((other) => same(other, next[0])).length === 1) return [{ kind, from: old.name, to: next[0].name }];
    if (!next.length && !(fresh.length && kept.get(old.name))) return [];
    throw new Error(
      t('Nie wiemy, czy „{name}” ma nową nazwę techniczną, czy znika. Zmień nazwę techniczną osobno, a resztę po zapisaniu.', {
        name: old.label,
      }),
    );
  });
}
/** Saves the types and taxonomies of the panel. A changed technical name moves everything that uses it, and a changed address leads on from the old one. */
export async function saveTypes(types: ContentType[], kinds: Taxonomy[]): Promise<Rename[]> {
  const changes = [...(await changesOf('taxonomy', kinds)), ...(await changesOf('type', types))];
  const before = { type: option('content_types'), taxonomy: option('taxonomies') };
  const moves = (['type', 'taxonomy'] as const).flatMap((kind) =>
    before[kind].flatMap((old) => {
      const name = changes.find((change) => change.kind === kind && change.from === old.name)?.to ?? old.name;
      const next = (kind === 'type' ? types : kinds).find((item) => item.name === name);
      return next && old.slug && next.slug !== old.slug ? [{ from: basesOf(old.slug), slug: next.slug }] : [];
    }),
  );
  for (const { kind, from, to } of changes) await renameType(kind, from, to);
  // Choices of the form may still name a taxonomy the way it was called when the form was opened.
  const current = (name: string): string => changes.find((change) => change.kind === 'taxonomy' && change.from === name)?.to ?? name;
  const former = (kind: Named, item: { name: string }): { was?: string[] } => {
    const was = listOf(kind).find((own) => own.name === item.name)?.was;
    return was ? { was } : {};
  };
  await setOption(
    'content_types',
    types.map((item) => ({ ...item, taxonomies: item.taxonomies.map(current), ...former('type', item) })),
  );
  await setOption(
    'taxonomies',
    kinds.map((item) => ({ ...item, ...former('taxonomy', item) })),
  );
  if (option<Values>('seo', {}).auto_redirects !== false) for (const { from, slug } of moves) await followBases(from, basesOf(slug));
  return changes;
}

/** Changes the name everywhere, as a whole or not at all. The definition comes last, because the old name says what belongs to it. */
async function moveNames(rename: Rename, define: <T extends ContentType | Taxonomy>(item: T) => T): Promise<void> {
  const { kind, from, to } = rename;
  try {
    await holdActions(() =>
      transaction(async () => {
        if (kind === 'type') {
          await run('UPDATE {posts} SET type = ? WHERE type = ?', to, from);
          await run("UPDATE {plugin_records} SET ref = ? WHERE plugin = 'core' AND kind = 'view' AND ref = ?", to, from);
        } else {
          await run('UPDATE {terms} SET taxonomy = ? WHERE taxonomy = ?', to, from);
          await setOption(
            'content_types',
            option('content_types').map((type) => ({ ...type, taxonomies: type.taxonomies.map((name) => (name === from ? to : name)) })),
          );
          const views = await all<{ id: number; data: string }>(
            "SELECT id, data FROM {plugin_records} WHERE plugin = 'core' AND kind = 'view'",
          );
          for (const view of views) {
            const data = view.data.replace(new RegExp(`term(:|%3A)${from}(?![\\w-])`, 'g'), `term$1${to}`);
            if (data !== view.data) await run('UPDATE {plugin_records} SET data = ? WHERE id = ?', data, view.id);
          }
        }
        for (const row of await all<{ id: number; location: string; fields: string }>('SELECT id, location, fields FROM {field_groups}')) {
          const location = json<FieldGroup['location']>(row.location, []).map((rules) =>
            rules.map((rule) => (kind === 'type' && rule.param === 'type' && rule.value === from ? { ...rule, value: to } : rule)),
          );
          const values = [JSON.stringify(location), JSON.stringify(renameFields(json<Field[]>(row.fields, []), rename))];
          if (values[0] !== row.location || values[1] !== row.fields)
            await run('UPDATE {field_groups} SET location = ?, fields = ? WHERE id = ?', ...values, row.id);
        }
        await renameTexts(rename);
        await renameOptions(rename);
        const definitions: (ContentType | Taxonomy)[] = listOf(kind).map((item) => (item.name === from ? define(item) : item));
        await setOption(optionOf(kind), definitions);
      }),
    );
  } catch (error) {
    // The memory may hold values that the database has taken back.
    await loadOptions();
    throw error;
  }
}

/** Moves names that have changed on the copy of the site a set of definitions comes from. */
export async function followNames(types: ContentType[], kinds: Taxonomy[]): Promise<void> {
  for (const [kind, incoming] of [
    ['taxonomy', kinds],
    ['type', types],
  ] as const)
    for (const item of incoming) {
      const here = listOf(kind);
      const former = here.find((own) => item.was?.includes(own.name) && !incoming.some((other) => other.name === own.name));
      if (!former || here.some((own) => own.name === item.name)) continue;
      await moveNames({ kind, from: former.name, to: item.name }, (own) => ({ ...own, name: item.name }));
      await doAction('type.renamed', kind, former.name, item.name);
    }
}

/** Beginnings of addresses of a type or a taxonomy in every language of the site. */
export const basesOf = (slug: string): string[] => siteLanguages().map((code) => localPath(`/${baseSlug(slug, code)}`, code));
/** Sends visitors from the former beginnings of addresses to the new ones, together with everything below. */
export async function followBases(before: string[], after: string[]): Promise<void> {
  const clean = (path: string): string => path.replace(/\/+$/, '');
  await followMoves(before.map((from, index): [string, string] => [`${clean(from)}/*`, `${clean(after[index])}/*`]));
}
/** How many entries or terms a name keeps. */
export async function keptUnder(kind: Named): Promise<Map<string, number>> {
  const rows =
    kind === 'type'
      ? await all("SELECT type AS name, COUNT(*) AS total FROM {posts} WHERE status != 'trash' GROUP BY type")
      : await all('SELECT taxonomy AS name, COUNT(*) AS total FROM {terms} GROUP BY taxonomy');
  return new Map(rows.map((row) => [String(row.name), Number(row.total)]));
}
