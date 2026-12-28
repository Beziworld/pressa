import { randomUUID } from 'node:crypto';
import { all, get, json, now, run, upsert, type Row } from './db.ts';
import type { Field } from './fields.ts';
import { LANGUAGES, t } from './i18n.ts';
import { findMedia } from './media.ts';
import { compareText, mergeFields, mergeText, type Choice, type Clash } from './merge.ts';
import {
  findPost,
  formatDate,
  meta,
  revision,
  revisions,
  SETTINGS,
  settingsOf,
  STATUS,
  workingText,
  type Post,
  type PostInput,
  type Status,
} from './posts.ts';
import { option, siteAddress } from './options.ts';
import { contentType, taxonomy } from './types.ts';
import { findUser, type User } from './users.ts';
import { cleanHtml, localLinks, plain, forVisitors } from './util.ts';

const NAMES = (): Record<string, string> => ({
  title: t('Tytuł'),
  excerpt: t('Zajawka'),
  slug: t('Adres'),
  status: t('Status'),
  published_at: t('Data publikacji'),
  expires_at: t('Data wycofania'),
  featured_id: t('Obraz wyróżniający'),
  template: t('Szablon'),
  closed: t('Kto może czytać'),
  password: t('Hasło do treści'),
  parent_id: t('Strona nadrzędna'),
  position: t('Kolejność'),
  comments_open: t('Komentarze'),
  sticky: t('Przypięcie na górze listy'),
  author_id: t('Autor'),
  language: t('Język'),
});
/** Name of a changed part, as people see it in the editor. */
function nameOf(key: string, fields: Field[]): string {
  if (key.startsWith('content:')) return t('Fragment treści');
  if (key === 'fields._checklist') return t('Lista przed publikacją');
  if (key.startsWith('fields.')) {
    const field = fields.find((item) => item.name === key.slice(7));
    return field ? t(field.label) : key.slice(7);
  }
  if (key.startsWith('terms.')) return taxonomy(key.slice(6))?.label ?? key.slice(6);
  return NAMES()[key] ?? key;
}
/** A stored value in words. Secrets are never shown, not even in their encrypted form. */
async function describe(key: string, value: unknown, fields: Field[]): Promise<string> {
  const field = key.startsWith('fields.') ? fields.find((item) => item.name === key.slice(7)) : undefined;
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return t('(puste)');
  if (field?.type === 'secret' || sealed(value)) return '••••••';
  if (key.startsWith('terms.')) {
    const list = (value as number[]).map(Number);
    return (await all(`SELECT name FROM {terms} WHERE id IN (${list.map(() => '?').join(', ')}) ORDER BY name`, ...list))
      .map((row) => row.name)
      .join(', ');
  }
  if (key === 'status') return STATUS[value as Status] ?? String(value);
  if (key === 'published_at' || key === 'expires_at') return formatDate(String(value), { dateStyle: 'medium', timeStyle: 'short' });
  if (key === 'language') return LANGUAGES[value as keyof typeof LANGUAGES] ?? String(value);
  if (key === 'author_id' || field?.type === 'user') return (await findUser(Number(value)))?.name ?? String(value);
  if (key === 'parent_id' || field?.type === 'post') return (await findPost(Number(value)))?.title ?? String(value);
  if (key === 'featured_id' || field?.type === 'image' || field?.type === 'file') {
    const file = await findMedia(Number(value));
    return file ? file.title || file.name : String(value);
  }
  if (key === 'comments_open' || key === 'sticky' || typeof value === 'boolean') return value ? t('tak') : t('nie');
  if (field?.type === 'wysiwyg') return plain(String(value));
  return typeof value === 'object'
    ? words(value, field?.fields ?? field?.layouts?.flatMap((layout) => layout.fields) ?? [])
    : String(value);
}
/** Encrypted values stay hidden also when the field that held them is gone or has changed its type. */
const sealed = (value: unknown): boolean => typeof value === 'string' && value.startsWith('enc:');
/** Text of a value made of many parts, without the secrets among them. */
function words(value: unknown, fields: Field[]): string {
  if (sealed(value)) return '';
  if (Array.isArray(value))
    return value
      .map((item) => words(item, fields))
      .filter(Boolean)
      .join('; ');
  if (value && typeof value === 'object')
    return Object.entries(value)
      .filter(([name]) => !name.startsWith('_'))
      .map(([name, item]) => {
        const field = fields.find((entry) => entry.name === name);
        return field?.type === 'secret' || sealed(item)
          ? ''
          : words(item, field?.fields ?? field?.layouts?.flatMap((layout) => layout.fields) ?? []);
      })
      .filter(Boolean)
      .join(', ');
  return typeof value === 'string' ? plain(value) : value === null || value === undefined || value === false ? '' : String(value);
}

export interface Difference {
  key: string;
  name: string;
  mine: string;
  theirs: string;
  text: boolean;
}
/** Both sides changed the same part, so a person has to choose. Nothing has been saved. */
export class EditConflict extends Error {
  readonly version: number;
  readonly by: string;
  readonly at: string;
  readonly items: Difference[];
  constructor(version: number, by: string, at: string, items: Difference[]) {
    super(t('Ktoś zmienił w międzyczasie te same fragmenty. Wybierz, co zostaje.'));
    this.version = version;
    this.by = by;
    this.at = at;
    this.items = items;
  }
}

const flat = (settings: Row): Row => {
  const { terms = {}, saved_at: _, ...rest } = settings;
  return {
    ...rest,
    ...Object.fromEntries(Object.entries(terms as Record<string, number[]>).map(([name, list]) => [`terms.${name}`, list])),
  };
};
const sorted = (list: number[]): number[] => [...new Set(list.map(Number))].sort((a, b) => a - b);
/**
 * Fits a change that started from version `seen` to what is stored now. Parts changed by one side
 * only are joined. `text` is the version the text started from when it differs from the other parts,
 * as it does when people write together. For parts changed by both, `choices` decide, as long as they were made against the stored version.
 */
export async function reconcile(
  data: PostInput,
  post: Post,
  seen: number,
  {
    choices = {},
    against = 0,
    fields = [],
    text: textSeen = seen,
    taken,
  }: { choices?: Record<string, Choice>; against?: number; fields?: Field[]; text?: number; taken?: string[] } = {},
): Promise<PostInput> {
  if (seen === post.version && textSeen === post.version) return data;
  const at = async (version: number): Promise<Row | undefined> =>
    version === post.version
      ? { ...post, content: workingText(post), settings: JSON.stringify(await settingsOf(post)), meta: JSON.stringify(await meta(post.id)) }
      : get('SELECT * FROM {revisions} WHERE post_id = ? AND version = ? ORDER BY id DESC LIMIT 1', post.id, version);
  const row = await at(seen);
  const begun = textSeen === seen ? row : await at(textSeen);
  // Without the common beginning every difference is left to the person, so nothing disappears unnoticed.
  const old = row ? ({ title: row.title, excerpt: row.excerpt, ...flat(json<Row>(row.settings, {})) } as Row) : {};
  const stored: Row = { title: post.title, excerpt: post.excerpt, ...flat(await settingsOf(post)) };
  let chosen: Record<string, Choice> = against === post.version ? choices : {};
  const own: Row = {};
  for (const name of ['title', 'excerpt', ...SETTINGS] as const)
    if (data[name] !== undefined) own[name] = typeof data[name] === 'string' ? data[name].trim() : data[name];
  for (const [name, list] of Object.entries(data.terms ?? {})) {
    own[`terms.${name}`] = sorted(list);
    old[`terms.${name}`] ??= [];
    stored[`terms.${name}`] ??= [];
  }
  // The form knows minutes only, and an empty address means the one made from the title.
  for (const name of ['published_at', 'expires_at'])
    for (const side of [old, stored])
      if (own[name] && side[name] && own[name].slice(0, 16) === side[name].slice(0, 16)) own[name] = side[name];
  if (own.slug === '' && own.title === old.title) own.slug = old.slug;
  for (const side of [own, old, stored]) if (side.status === 'future') side.status = 'publish';
  // The title belongs to the text, so it is compared with the version the text began from.
  const { title, ...others } = own;
  const settings = mergeFields(row ? old : null, others, stored, chosen);
  const heading = mergeFields(begun ? { title: begun.title } : null, title === undefined ? {} : { title }, stored, chosen);
  Object.assign(settings.value, heading.value);
  settings.clashes.unshift(...heading.clashes);
  // Points of the list are ticked one by one, so ticks of several people add up.
  const mine = data.meta?._checklist as string[] | undefined;
  if (mine && row) {
    const [before, now] = [json<Row>(row.meta, {})._checklist ?? [], (await meta(post.id))._checklist ?? []] as [string[], string[]];
    data = {
      ...data,
      meta: {
        ...data.meta,
        _checklist: [
          ...new Set([
            ...now.filter((item) => mine.includes(item) || !before.includes(item)),
            ...mine.filter((item) => !before.includes(item)),
          ]),
        ],
      },
    };
    chosen = { ...chosen, 'fields._checklist': 'mine' };
  }
  const values = mergeFields(row ? json<Row>(row.meta, {}) : null, data.meta ?? {}, await meta(post.id), chosen, 'fields.');
  const text =
    data.content === undefined
      ? null
      : mergeText(begun ? begun.content : null, localLinks(cleanHtml(data.content), siteAddress()), workingText(post), chosen);
  taken?.push(...(settings.taken ?? []), ...(heading.taken ?? []), ...(values.taken ?? []));
  const clashes: Clash[] = [...settings.clashes, ...values.clashes, ...(text?.clashes ?? [])];
  if (clashes.length) {
    const raw = (side: 'own' | 'stored', key: string, value: string): unknown =>
      key.startsWith('fields.')
        ? side === 'own'
          ? data.meta?.[key.slice(7)]
          : storedMeta[key.slice(7)]
        : key.startsWith('content:')
          ? value
          : (side === 'own' ? own : stored)[key];
    const storedMeta = await meta(post.id);
    const items = await Promise.all(
      clashes.map(async ({ key, mine, theirs }) => {
        const content = key.startsWith('content:');
        const show = async (side: 'own' | 'stored', value: string): Promise<string> =>
          content ? textOf(value) : describe(key, raw(side, key, value), fields);
        return { key, name: nameOf(key, fields), mine: await show('own', mine), theirs: await show('stored', theirs), text: content };
      }),
    );
    throw new EditConflict(post.version, (await findUser(post.editor_id))?.name ?? '', post.updated_at, items);
  }
  const terms = Object.fromEntries(Object.keys(data.terms ?? {}).map((name) => [name, settings.value[`terms.${name}`] as number[]]));
  const rest = Object.fromEntries(Object.entries(settings.value).filter(([name]) => !name.startsWith('terms.')));
  return {
    ...data,
    ...rest,
    ...(data.meta ? { meta: values.value } : {}),
    ...(data.terms ? { terms } : {}),
    ...(text ? { content: text.value } : {}),
  } as PostInput;
}
/** Words of a block, or the addresses of its files when it has none. */
const textOf = (html: string): string =>
  plain(html).trim() ||
  [...html.matchAll(/\s(?:src|href)="([^"]*)"/g)].map((match) => match[1]).join(', ') ||
  (html.trim() ? t('Blok bez tekstu') : t('(usunięte)'));

export interface Version {
  id: number;
  version: number;
  author: string;
  at: string;
  current: boolean;
}
export async function versionsOf(post: Post): Promise<Version[]> {
  const old = (await revisions(post.id)).map((row) => ({
    id: Number(row.id),
    version: Number(row.version),
    author: row.author as string,
    at: row.saved_at as string,
    current: false,
  }));
  return [
    {
      id: 0,
      version: post.version,
      author: (await findUser(post.editor_id ?? post.author_id))?.name ?? '',
      at: post.updated_at,
      current: true,
    },
    ...old,
  ];
}
/** What changed between two versions of an entry; 0 stands for the present one. */
export async function compareVersions(
  post: Post,
  from: number,
  to: number,
  fields: Field[],
): Promise<{ html: string; changes: number; settings: { name: string; before: string; after: string }[] } | null> {
  const read = async (id: number): Promise<{ content: string; values: Row } | null> => {
    if (!id)
      return {
        content: post.content,
        values: { title: post.title, excerpt: post.excerpt, ...flat(await settingsOf(post)), ...prefixed(await meta(post.id)) },
      };
    const row = await revision(post.id, id);
    return row
      ? {
          content: row.content,
          values: {
            title: row.title,
            excerpt: row.excerpt,
            ...flat(json<Row>(row.settings, {})),
            ...prefixed(json<Row>(row.meta, {})),
            ...(row.settings ? {} : { '?': true }),
          },
        }
      : null;
  };
  const [before, after] = [await read(from), await read(to)];
  if (!before || !after) return null;
  // Versions kept before settings were part of the history say nothing about them.
  const partial = '?' in before.values || '?' in after.values;
  const settings: { name: string; before: string; after: string }[] = [];
  for (const key of new Set([...Object.keys(before.values), ...Object.keys(after.values)])) {
    if (key === '?' || key.startsWith('fields._') || (partial && !key.startsWith('fields.') && key !== 'title' && key !== 'excerpt'))
      continue;
    const [a, b] = [before.values[key], after.values[key]];
    if (JSON.stringify(a ?? '') === JSON.stringify(b ?? '')) continue;
    const [was, is] =
      key === 'password'
        ? [a ? '••••••' : t('(puste)'), b ? '••••••' : t('(puste)')]
        : [await describe(key, a, fields), await describe(key, b, fields)];
    if (was !== is || key === 'password' || fields.some((field) => `fields.${field.name}` === key && field.type === 'secret'))
      settings.push({ name: nameOf(key, fields), before: was, after: is });
  }
  return { ...compareText(forVisitors(before.content), forVisitors(after.content)), settings };
}
const prefixed = (values: Row): Row => Object.fromEntries(Object.entries(values).map(([name, value]) => [`fields.${name}`, value]));

/** Work of one person that has not been saved yet. Nobody else sees it. */
export interface Draft {
  id: number;
  place: string;
  post_id: number | null;
  version: number;
  updated_at: string;
  form: [string, string][];
}
const LARGEST = 5_000_000;
/** Where unsaved work belongs. A key of each window follows it, so two windows never replace each other's work. */
export const placeOf = (type: string, post: Post | undefined, source: number, language: string): string =>
  `${type}/${post?.id ?? `new-${source}-${language}`}`;
export const windowKey = (): string => randomUUID().replace(/-/g, '').slice(0, 10);
export const isPlace = (place: string): boolean =>
  /^[\w-]{1,60}\/(\d+|new-\d+-[a-z-]{2,12})\/[a-f0-9]{10}$/i.test(place) && !!contentType(place.split('/')[0]);
export async function keepDraft(user: User, place: string, post: Post | undefined, version: number, form: unknown): Promise<string> {
  if (
    !Array.isArray(form) ||
    !form.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((part) => typeof part === 'string'))
  )
    throw new Error('Nieprawidłowe dane.');
  // The password of an entry is not copied; after a return to the draft the stored one stays.
  const data = JSON.stringify(
    form.filter(([name]) => !['password', 'version', 'choices', 'against', 'place'].includes(name) && !name.startsWith('_')),
  );
  if (data.length > LARGEST) throw new Error('Treść jest za duża, żeby zapisać kopię roboczą.');
  const updated_at = now();
  await upsert('drafts', ['user_id', 'place'], { user_id: user.id, place, post_id: post?.id ?? null, version, data, updated_at });
  return updated_at;
}
const hydrate = (row: Row | undefined): Draft | null =>
  row
    ? { id: row.id, place: row.place, post_id: row.post_id, version: row.version, updated_at: row.updated_at, form: json(row.data, []) }
    : null;
/** The newest unsaved work of a person in a place, from any window. */
export const findDraft = async (user: User, place: string): Promise<Draft | null> =>
  hydrate(
    await get(
      'SELECT * FROM {drafts} WHERE user_id = ? AND SUBSTR(place, 1, ?) = ? ORDER BY updated_at DESC, id DESC LIMIT 1',
      user.id,
      place.length + 1,
      `${place}/`,
    ),
  );
export const dropDraft = async (user: User, place: string): Promise<void> => {
  await run('DELETE FROM {drafts} WHERE user_id = ? AND place = ?', user.id, place);
};
/** Removes drafts nobody came back to for 90 days and signs of presence that no longer mean anything. */
export async function pruneEditing(): Promise<number> {
  await run('DELETE FROM {presence} WHERE seen_at < ?', new Date(Date.now() - 864e5).toISOString());
  await run('DELETE FROM {live_people} WHERE seen_at < ?', new Date(Date.now() - 864e5).toISOString());
  return (await run('DELETE FROM {drafts} WHERE updated_at < ?', new Date(Date.now() - option('draft_days') * 864e5).toISOString()))
    .changes;
}

/** Somebody who closed the lid of a laptop disappears after this many seconds. */
const PRESENT = 45;
export interface Presence {
  people: { name: string; changed: string | null }[];
  version: number;
  by: string;
  at: string;
}
/** Notes that a person has the entry open and tells who else does, and which version is stored. */
export async function beHere(user: User, post: Post, changed: boolean): Promise<Presence> {
  await upsert('presence', ['post_id', 'user_id'], {
    post_id: post.id,
    user_id: user.id,
    seen_at: now(),
    ...(changed ? { changed_at: now() } : {}),
  });
  return whoIsHere(user, post);
}
export async function whoIsHere(user: User, post: Post): Promise<Presence> {
  const rows = await all(
    'SELECT u.name, p.changed_at FROM {presence} p JOIN {users} u ON u.id = p.user_id WHERE p.post_id = ? AND p.user_id != ? AND p.seen_at > ? ORDER BY u.name',
    post.id,
    user.id,
    new Date(Date.now() - PRESENT * 1000).toISOString(),
  );
  return {
    people: rows.map((row) => ({ name: row.name, changed: row.changed_at })),
    version: post.version,
    by: post.editor_id === user.id ? '' : ((await findUser(post.editor_id))?.name ?? ''),
    at: post.updated_at,
  };
}
export const leave = async (user: User, postId: number): Promise<void> => {
  await run('DELETE FROM {presence} WHERE post_id = ? AND user_id = ?', postId, user.id);
};
