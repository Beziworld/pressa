import { labels, t } from './i18n.ts';
import { count, run, transaction } from './db.ts';
import { option, setOption } from './options.ts';
import { allTypes } from './types.ts';
import { slugify } from './util.ts';

/**
 * A permission. Those about content carry a content type, such as `publish.page`;
 * `publish.*` covers every type, including the ones added later.
 */
export type Capability = string;
export const CONTENT_ACTIONS = labels({
  edit: 'Tworzenie i edycja',
  publish: 'Publikowanie',
  others: 'Treści innych osób',
  delete: 'Usuwanie',
  suggest: 'Tylko sugerowanie w cudzych treściach',
});
export type ContentAction = keyof typeof CONTENT_ACTIONS;
/** Permissions that plugins add; a plugin names its own here by merging declarations. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface AddedCapabilities {}
/** A permission known while the code is written. Stored roles may hold others, such as those of plugins that are gone. */
export type KnownCapability =
  | '*'
  | `${ContentAction}.${string}`
  | 'skip_approval'
  | 'manage_terms'
  | 'read_private'
  | 'upload'
  | 'edit_media'
  | 'manage_folders'
  | 'moderate'
  | 'translate'
  | 'manage_seo'
  | 'use_ai'
  | 'edit_layout'
  | 'edit_menus'
  | 'manage_themes'
  | 'use_api'
  | 'use_mcp'
  | 'use_mcp_write'
  | 'manage_users'
  | 'manage_roles'
  | 'view_activity'
  | 'manage_types'
  | 'manage_options'
  | 'manage_plugins'
  | `${string}-${string}`
  | keyof AddedCapabilities;
/** `hidden` are addresses of screens left out of the menu, which makes the panel simpler; permissions decide about access. */
export interface Role {
  label: string;
  caps: Capability[];
  builtin?: boolean;
  hidden?: string[];
}
/** A powerful permission lets its holder take over the site indirectly, so the panel warns about it. */
export interface CapabilityInfo {
  name: Capability;
  label: string;
  help?: string;
  powerful?: boolean;
}
export interface CapabilityGroup {
  title: string;
  items: CapabilityInfo[];
}

const BUILTIN: Record<string, Role> = {
  administrator: { label: 'Administrator', caps: ['*'] },
  editor: {
    label: 'Redaktor',
    caps: [
      'edit.*',
      'publish.*',
      'others.*',
      'delete.*',
      'manage_terms',
      'read_private',
      'upload',
      'edit_media',
      'manage_folders',
      'moderate',
      'edit_menus',
      'view_entries',
      'use_ai',
      'manage_seo',
    ],
  },
  author: { label: 'Autor', caps: ['edit.post', 'publish.post', 'delete.post', 'upload'] },
  contributor: { label: 'Współpracownik', caps: ['edit.post', 'delete.post'] },
  reviewer: { label: 'Recenzent', caps: ['suggest.*'] },
  subscriber: { label: 'Subskrybent', caps: [] },
};
const GROUPS: CapabilityGroup[] = [
  {
    title: 'Treść i media',
    items: [
      { name: 'skip_approval', label: 'Publikowanie bez zatwierdzania', help: 'Omija kroki ustawione w Zatwierdzaniu.' },
      { name: 'manage_terms', label: 'Kategorie i tagi' },
      { name: 'read_private', label: 'Czytanie treści prywatnych' },
      { name: 'upload', label: 'Dodawanie plików' },
      { name: 'edit_media', label: 'Edycja i usuwanie cudzych plików' },
      { name: 'manage_folders', label: 'Foldery w bibliotece mediów' },
      { name: 'moderate', label: 'Moderowanie komentarzy' },
      { name: 'translate', label: 'Tłumaczenia tekstów witryny' },
      { name: 'manage_seo', label: 'SEO: przegląd, edycja zbiorcza, przekierowania' },
      {
        name: 'use_ai',
        label: 'Automatyczne tłumaczenie',
        help: 'Każde użycie kosztuje w wybranej usłudze. Miesięczny limit jest w ustawieniach.',
      },
    ],
  },
  {
    title: 'Wygląd',
    items: [
      {
        name: 'edit_layout',
        label: 'Zmiana układu zablokowanych stron',
        help: 'Bez tego na zablokowanej stronie zmienisz tekst i zdjęcia, ale nie jej budowę.',
      },
      { name: 'edit_menus', label: 'Menu' },
      { name: 'manage_themes', label: 'Motywy, wygląd i widgety' },
    ],
  },
  {
    title: 'API i asystenci AI',
    items: [
      { name: 'use_api', label: 'Klucze API: REST i GraphQL', help: 'Aplikacja działa z uprawnieniami konta, które utworzyło klucz.' },
      { name: 'use_mcp', label: 'Asystenci AI przez MCP: odczyt' },
      {
        name: 'use_mcp_write',
        label: 'Asystenci AI przez MCP: zmiany',
        help: 'Asystent zmieni tylko to, co wolno zmieniać tej roli w panelu.',
      },
    ],
  },
  {
    title: 'System',
    items: [
      { name: 'manage_users', label: 'Użytkownicy', help: 'Tylko konta, które mają nie więcej uprawnień niż osoba zarządzająca.' },
      { name: 'manage_roles', label: 'Role i uprawnienia', help: 'Można nadać tylko te uprawnienia, które się posiada.' },
      { name: 'view_activity', label: 'Dziennik zdarzeń' },
      { name: 'manage_types', label: 'Typy treści i pola własne' },
      { name: 'manage_options', label: 'Ustawienia, narzędzia i zadania', powerful: true },
      { name: 'manage_plugins', label: 'Wtyczki i ich ustawienia', help: 'Obejmuje pocztę oraz wstawianie własnego kodu.', powerful: true },
    ],
  },
];

const store = globalThis as unknown as { __pressaCaps?: Map<string, CapabilityInfo & { owner: string }> };
const added = (): Map<string, CapabilityInfo & { owner: string }> => (store.__pressaCaps ??= new Map());
export const registerCapability = (item: CapabilityInfo, owner: string): void => void added().set(item.name, { ...item, owner });
export const removeCapabilities = (owner: string): void => {
  for (const [name, item] of added()) if (item.owner === owner) added().delete(name);
};

export const capabilityGroups = (): CapabilityGroup[] =>
  [...GROUPS, ...(added().size ? [{ title: 'Wtyczki', items: [...added().values()] }] : [])].map((group) => ({
    title: t(group.title),
    items: group.items.map((item) => ({ ...item, label: t(item.label), help: item.help && t(item.help) })),
  }));
/** Permissions that new accounts never receive on their own. */
export const isSensitive = (capability: Capability): boolean =>
  ['*', 'manage_users', 'manage_roles'].includes(capability) ||
  capabilityGroups().some((group) => group.items.some((item) => item.powerful && item.name === capability));
/** Whether a role can manage the site or its accounts. */
export const isPowerful = (role: string): boolean => (roles()[role]?.caps ?? []).some(isSensitive);
const known = (): Set<Capability> =>
  new Set([
    ...['*', ...allTypes().map((type) => type.name)].flatMap((type) => Object.keys(CONTENT_ACTIONS).map((action) => `${action}.${type}`)),
    ...capabilityGroups().flatMap((group) => group.items.map((item) => item.name)),
  ]);

/** Built-in roles with the changes made in the panel, followed by own roles. The administrator cannot be changed. */
export function roles(): Record<string, Role> {
  const saved = option('roles');
  const own = Object.entries(saved).filter(([key]) => !Object.hasOwn(BUILTIN, key));
  // Without a prototype, so a name such as constructor is no role.
  return Object.assign(
    Object.create(null) as Record<string, Role>,
    Object.fromEntries(
      Object.entries(BUILTIN).map(([key, role]) => [
        key,
        { ...role, label: t(role.label), ...(key === 'administrator' ? {} : saved[key]), builtin: true },
      ]),
    ),
    Object.fromEntries(own),
  );
}
export const roleLabel = (key: string): string => roles()[key]?.label ?? key;
export const isChanged = (key: string): boolean => Object.hasOwn(BUILTIN, key) && key in option('roles');

/** Whether a set of permissions contains the given one. */
export function covers(caps: Capability[], capability: Capability): boolean {
  if (caps.includes('*') || caps.includes(capability)) return true;
  const [action, type] = capability.split('.');
  return !!type && caps.includes(`${action}.*`);
}
/** What somebody who only looks at the panel sees. The role is not on any list and no account can have it. */
const GUEST_CAPS = [
  'edit.*',
  'publish.*',
  'others.*',
  'delete.*',
  'read_private',
  'upload',
  'edit_menus',
  'manage_themes',
  'manage_seo',
  'manage_terms',
];
export const holds = (role: string | undefined, capability: Capability): boolean =>
  covers(role === 'pressa__guest' ? GUEST_CAPS : (roles()[role ?? '']?.caps ?? []), capability);
/** Whether an account of one role may grant another role and manage the accounts that have it. */
export const outranks = (actor: string, target: string): boolean =>
  (roles()[target]?.caps ?? []).every((capability) => holds(actor, capability));

const TOO_MUCH = 'Możesz nadać i odebrać tylko te uprawnienia, które sam masz.';
/** Saves a role on behalf of an account, which can neither change its own role nor hand out more than it holds. */
export async function saveRole(actor: string, label: string, caps: Capability[], key?: string, hidden?: string[]): Promise<string> {
  const current = key ? roles()[key] : undefined;
  if (key && !current) throw new Error('Nie ma takiej roli.');
  if (key === 'administrator') throw new Error('Administrator ma zawsze wszystkie uprawnienia.');
  if (key && key === actor) throw new Error('Nie możesz zmienić własnej roli.');
  const name = label.trim().slice(0, 60);
  if (!name) throw new Error('Podaj nazwę roli.');
  const valid = known();
  // Permissions the account does not hold, and those of plugins and types that are switched off now, stay with the role.
  const next = [
    ...new Set([
      ...caps.filter((item) => valid.has(item)),
      ...(current?.caps ?? []).filter((item) => !valid.has(item) || !holds(actor, item)),
    ]),
  ];
  const changed = [
    ...next.filter((item) => !current?.caps.includes(item)),
    ...(current?.caps ?? []).filter((item) => !next.includes(item)),
  ];
  if (changed.some((item) => !holds(actor, item))) throw new Error(TOO_MUCH);
  const base = slugify(name).slice(0, 50) || 'rola';
  let id = key ?? base;
  if (!key) for (let suffix = 2; roles()[id]; suffix++) id = `${base}-${suffix}`;
  if (Object.entries(roles()).some(([other, role]) => other !== id && role.label.toLowerCase() === name.toLowerCase()))
    throw new Error('Rola o takiej nazwie już istnieje.');
  await setOption('roles', {
    ...option('roles'),
    [id]: {
      label: name,
      caps: next,
      ...((hidden ?? current?.hidden)?.length
        ? { hidden: (hidden ?? current!.hidden!).filter((url) => /^\/admin[\w/-]*$/.test(url)).slice(0, 200) }
        : {}),
    },
  });
  return id;
}
const without = (key: string): Record<string, Role> => Object.fromEntries(Object.entries(option('roles')).filter(([name]) => name !== key));
export async function resetRole(actor: string, key: string): Promise<void> {
  if (!Object.hasOwn(BUILTIN, key) || key === 'administrator' || key === actor) throw new Error('Tej roli nie można przywrócić.');
  if (![...BUILTIN[key].caps, ...roles()[key].caps].every((item) => holds(actor, item))) throw new Error(TOO_MUCH);
  await setOption('roles', without(key));
}
/** Deletes an own role and moves its accounts to another one. */
export async function deleteRole(actor: string, key: string, heir: string): Promise<void> {
  if (Object.hasOwn(BUILTIN, key) || !roles()[key]) throw new Error('Tej roli nie można usunąć.');
  if (key === actor || !outranks(actor, key)) throw new Error('Nie masz uprawnień do tej operacji.');
  if (heir === key || !roles()[heir] || !outranks(actor, heir)) throw new Error('Wskaż rolę, którą dostaną te konta.');
  await transaction(async () => {
    await run('UPDATE {users} SET role = ? WHERE role = ?', heir, key);
    await setOption('roles', without(key));
    await setOption(
      'two_factor_roles',
      option('two_factor_roles').filter((name) => name !== key),
    );
    if (option('default_role') === key) await setOption('default_role', 'subscriber');
  });
}
export const roleUsers = (key: string): Promise<number> => count('SELECT COUNT(*) FROM {users} WHERE role = ?', key);
