import { orderFacts } from './facts.ts';
import { CONFIG_FILES, ordered, type Change, type ConfigFiles } from './config-files.ts';
import { all, count, insert, run, transaction, update } from './db.ts';
import { fieldGroups, type FieldGroup } from './fields.ts';
import { holdActions } from './hooks.ts';
import { isLanguage, t } from './i18n.ts';
import { deleteMenu, menus, saveMenu, type MenuItem } from './menus.ts';
import { DEFAULTS, loadOptions, option, optionNames, setOption, type WidgetInstance } from './options.ts';
import { findPlugin, plugins, settingsFields, syncPlugins } from './plugins.ts';
import { labelLanguage } from './posts.ts';
import { replaceRedirects } from './redirects.ts';
import { seoFieldList } from './seo/settings.ts';
import { idOf, isUuid, pack, refOf, unpack, type Trail } from './references.ts';
import { checkDefaultRole, checkSettings } from './settings.ts';
import { activeTheme, findTheme, optionFields } from './themes.ts';
import { widgetType } from './widgets.ts';

/** These have files of their own. */
const ELSEWHERE = ['seo', 'roles', 'theme', 'active_plugins', 'menu_locations', 'widgets', 'content_types', 'taxonomies'];
/** These describe one installation, not the site, so a test copy cannot pass them to the live one. The service for translation goes with its key, which must not travel to another address. */
const LOCAL = [
  'spelling_url',
  'panel_addresses',
  'safe_mode',
  'update_skipped',
  'site_url',
  'admin_email',
  'environment',
  'discourage_search',
  'maintenance',
  'maintenance_text',
  'report_to',
  'scripts_guard',
  'ai_key',
  'ai_provider',
  'ai_url',
  'ai_model',
  'update_tests',
  'update_declined',
];
export const PORTABLE_OPTIONS = Object.keys(DEFAULTS)
  .filter((name) => !ELSEWHERE.includes(name) && !LOCAL.includes(name))
  .sort();
const REFS: Record<string, 'post' | 'media'> = { front_page: 'post', posts_page: 'post', site_icon: 'media', panel_logo: 'media' };

const saved = (prefix: string): string[] =>
  optionNames()
    .filter((name) => name.startsWith(prefix))
    .map((name) => name.slice(prefix.length))
    .sort();
const themeFields = (slug: string) => (findTheme(slug) ? optionFields(activeTheme(slug)) : []);
const pluginFields = (slug: string) => {
  const plugin = findPlugin(slug);
  return plugin ? settingsFields(plugin) : [];
};
const byKey = async <T>(keys: string[], read: (key: string) => Promise<T>): Promise<Record<string, T>> =>
  Object.fromEntries(await Promise.all(keys.map(async (key) => [key, await read(key)] as const)));

const packItem = async (item: MenuItem) => ({
  ...item,
  ref: item.kind === 'url' ? null : await refOf(item.kind, item.ref),
  ...(item.image ? { image: await refOf('media', item.image) } : {}),
});
const packWidget = async ({ type, settings }: WidgetInstance) => ({
  type,
  settings: {
    ...(await pack(widgetType(type)?.fields ?? [], settings)),
    ...(type === 'menu' ? { menu: await refOf('menu', settings.menu) } : {}),
  },
});

/**
 * The setup of a site as JSON files that can live in a repository: settings, menus, widgets,
 * content types, fields, roles, plugins, themes and changed texts. Secrets, accounts and content
 * are left out. A file describes its part as a whole: what it does not list is removed on import,
 * except for settings of the site, plugins and themes, where a missing name leaves the current value.
 */
export async function exportConfig(): Promise<ConfigFiles> {
  const list = await menus();
  const places = option('menu_locations');
  const files: ConfigFiles = {
    settings: await byKey(PORTABLE_OPTIONS, async (name) => (REFS[name] ? refOf(REFS[name], option(name, null)) : option(name, null))),
    content: {
      content_types: option('content_types'),
      taxonomies: option('taxonomies'),
      field_groups: await Promise.all(
        (await fieldGroups()).map(async ({ id: _, location, ...group }) => ({
          ...group,
          active: !!group.active,
          location: await Promise.all(
            location.map((rules) =>
              Promise.all(rules.map(async (rule) => (rule.param === 'page' ? { ...rule, value: await refOf('post', rule.value) } : rule))),
            ),
          ),
        })),
      ),
    },
    menus: {
      menus: await Promise.all(list.map(async ({ uuid, name, items }) => ({ uuid, name, items: await Promise.all(items.map(packItem)) }))),
      places: Object.fromEntries(
        Object.entries(places).flatMap(([place, id]) => {
          const menu = list.find((item) => item.id === id);
          return menu ? [[place, menu.uuid]] : [];
        }),
      ),
    },
    widgets: await byKey(Object.keys(option('widgets')), (area) => Promise.all(option('widgets')[area].map(packWidget))),
    roles: option('roles'),
    plugins: {
      active: option('active_plugins'),
      settings: await byKey(saved('plugin_'), (slug) => pack(pluginFields(slug), option(`plugin_${slug}`, {}))),
    },
    theme: {
      theme: option('theme'),
      options: await byKey(saved('theme_'), (slug) => pack(themeFields(slug), option(`theme_${slug}`, {}))),
    },
    texts: Object.fromEntries(saved('strings_').map((code) => [code, option(`strings_${code}`, {})])),
  };
  files.seo = await pack(seoFieldList(), option('seo'));
  // Rules made by the site itself follow its own changes of addresses, so files carry those of people.
  files.redirects = (await all('SELECT source, target, code FROM {redirects} WHERE auto = 0 ORDER BY source')).map((rule) => ({
    ...rule,
    name: rule.source,
  }));
  return Object.fromEntries(Object.entries(files).map(([name, value]) => [name, ordered(value)]));
}

/** Lists items by a name instead of a position, so one menu more does not look like a change of all the others. */
function leaves(value: any, path = '', found = new Map<string, string>(), name = ''): Map<string, string> {
  if (Array.isArray(value) && value.length) {
    const marks = value.map((item) => (item && typeof item === 'object' ? (item.uuid ?? item.name) : undefined));
    const named = marks.every((mark) => typeof mark === 'string') && new Set(marks).size === marks.length;
    const twins = new Set(value.map((item) => item?.name)).size < value.length;
    const label = (item: any): string => (twins && item.uuid ? `${item.name} ${item.uuid.slice(0, 8)}` : (item.name ?? item.uuid));
    value.forEach((item, index) => leaves(item, `${path}[${named ? label(item) : index + 1}]`, found));
    // The order means something as well, for example for custom fields.
    if (named) found.set(`${path}[]`, JSON.stringify(value.map(label)));
  } else if (value && typeof value === 'object' && Object.keys(value).length && !Object.keys(value).some((key) => key.startsWith('$'))) {
    for (const [key, item] of Object.entries(value)) leaves(item, path ? `${path}.${key}` : key, found, key);
    if (name === 'options') found.set(`${path}{}`, JSON.stringify(Object.keys(value)));
  } else found.set(path, JSON.stringify(value ?? null));
  return found;
}
const SECRET = JSON.stringify({ $secret: true });
const only = (current: Record<string, any>, given: Record<string, any>) =>
  Object.fromEntries(Object.entries(current).filter(([name]) => name in given));
/** The part of the current setup that an import may touch: settings that a file does not name stay as they are. */
function touched(file: string, current: any, given: any): any {
  if (file === 'settings') return only(current, given);
  if (file === 'plugins') return { ...current, settings: only(current.settings, given.settings) };
  return file === 'theme' ? { ...current, options: only(current.options, given.options) } : current;
}
/** What an import would change, without changing it. */
export async function compareConfig(input: ConfigFiles): Promise<Change[]> {
  const files = checkConfig(input);
  const current = await exportConfig();
  return Object.keys(files).flatMap((file) => {
    const before = leaves(touched(file, current[file], files[file]));
    const after = leaves(ordered(files[file]));
    // A secret saved here is never erased by a file.
    return [...new Set([...before.keys(), ...after.keys()])]
      .filter((path) => before.get(path) !== after.get(path) && !(before.get(path) === SECRET && after.get(path) === '""'))
      .map((path): Change => ({
        file,
        path,
        kind: !before.has(path) ? 'added' : !after.has(path) ? 'removed' : 'changed',
        before: before.get(path) ?? '',
        after: after.get(path) ?? '',
      }));
  });
}

const isMap = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const listOf = (value: unknown, check: (item: any) => boolean): boolean => Array.isArray(value) && value.every(check);
const mapOf = (value: unknown, check: (item: any) => boolean): boolean => isMap(value) && Object.values(value).every(check);
const NAME = /^[a-z][a-z0-9_-]{0,60}$/;
const SHAPES: Record<(typeof CONFIG_FILES)[number], (value: any) => boolean> = {
  settings: (value) =>
    isMap(value) &&
    Object.entries(value).every(([name, item]) => {
      if (!PORTABLE_OPTIONS.includes(name)) return false;
      if (REFS[name]) return item === null || isMap(item);
      if (name === 'checklist')
        return listOf(item, (point) => isMap(point) && isText(point.text) && isText(point.type) && typeof point.required === 'boolean');
      if (['approvals', 'guides'].includes(name)) return listOf(item, isMap);
      const sample = DEFAULTS[name as 'site_title'] as unknown;
      return Array.isArray(sample) ? listOf(item, isText) : isMap(sample) ? isMap(item) : typeof item === typeof sample;
    }) &&
    (value.language === undefined || isLanguage(value.language)),
  content: (value) =>
    isMap(value) &&
    listOf(
      value.content_types,
      (item) =>
        isMap(item) &&
        NAME.test(item.name) &&
        isText(item.label) &&
        isText(item.singular) &&
        isText(item.slug) &&
        listOf(item.supports, isText) &&
        listOf(item.taxonomies, isText),
    ) &&
    listOf(value.taxonomies, (item) => isMap(item) && NAME.test(item.name) && isText(item.label) && isText(item.slug)) &&
    listOf(
      value.field_groups,
      (item) =>
        isMap(item) && isText(item.name) && isText(item.title) && Array.isArray(item.fields) && listOf(item.location, Array.isArray),
    ),
  menus: (value) =>
    isMap(value) &&
    listOf(value.menus, (item) => isMap(item) && isUuid(item.uuid) && isText(item.name) && listOf(item.items, isMap)) &&
    new Set(value.menus.map((menu: any) => menu.uuid)).size === value.menus.length &&
    mapOf(value.places, isText),
  widgets: (value) => mapOf(value, (list) => listOf(list, (item) => isMap(item) && isText(item.type) && isMap(item.settings))),
  roles: (value) =>
    mapOf(
      value,
      (role) =>
        isMap(role) &&
        isText(role.label) &&
        !!role.label.trim() &&
        listOf(role.caps, (cap) => isText(cap) && cap !== '*' && cap.length < 120),
    ) && !('administrator' in value),
  plugins: (value) => isMap(value) && listOf(value.active, isText) && mapOf(value.settings, isMap),
  theme: (value) => isMap(value) && isText(value.theme) && mapOf(value.options, isMap),
  texts: (value) => mapOf(value, (texts) => mapOf(texts, isText)) && Object.keys(value).every(isLanguage),
  seo: isMap,
  redirects: (value) => listOf(value, (rule) => isMap(rule) && isText(rule.source) && isText(rule.target) && Number.isInteger(rule.code)),
};
/** Refuses files that would leave the site in a state the panel could not repair. */
function checkConfig(files: ConfigFiles): ConfigFiles {
  // Version 0.4 wrote these into the file; they belong to one installation and are left alone.
  if (files.settings && typeof files.settings === 'object')
    files = {
      ...files,
      settings: Object.fromEntries(
        Object.entries(files.settings).filter(([name]) => !['ai_provider', 'ai_url', 'ai_model'].includes(name)),
      ),
    };
  const names = Object.keys(files);
  if (!names.length) throw new Error('Nie znaleziono plików ustawień.');
  for (const name of names)
    if (!Object.hasOwn(SHAPES, name) || !SHAPES[name as 'settings'](files[name]))
      throw new Error(t('Plik {name}.json ma nieprawidłową zawartość.', { name: name.slice(0, 60) }));
  return files;
}

/** Applies the files as a whole or not at all. Returns remarks about what could not be matched. */
export async function importConfig(input: ConfigFiles): Promise<string[]> {
  const files = checkConfig(input);
  const trail = { lost: new Set<string>() };
  const remarks: string[] = [];
  try {
    await holdActions(() =>
      transaction(async () => {
        if (files.content) await applyContent(files.content, trail);
        if (files.menus) await applyMenus(files.menus, trail);
        if (files.settings) await applySettings(files.settings, trail);
        if (files.seo) await setOption('seo', await unpack(seoFieldList(), files.seo, option('seo'), trail));
        if (files.redirects) await replaceRedirects(files.redirects);
        if (files.widgets)
          await setOption(
            'widgets',
            await byKey(Object.keys(files.widgets), (area) =>
              Promise.all(
                files.widgets[area].map(async ({ type, settings }: WidgetInstance) => ({
                  type,
                  settings: {
                    ...(await unpack(widgetType(type)?.fields ?? [], settings, {}, trail)),
                    ...(type === 'menu' ? { menu: await idOf('menu', settings.menu, trail) } : {}),
                  },
                })),
              ),
            ),
          );
        if (files.roles) await applyRoles(files.roles, remarks);
        if (files.plugins) {
          const known = plugins().map((plugin) => plugin.slug);
          const absent = files.plugins.active.filter((slug: string) => !known.includes(slug));
          if (known.length && absent.length) remarks.push(t('Tych wtyczek nie ma w tej instalacji: {list}.', { list: absent.join(', ') }));
          await setOption('active_plugins', files.plugins.active);
          await applyGroup('plugin_', files.plugins.settings, pluginFields, trail);
        }
        if (files.theme) {
          if (!findTheme(files.theme.theme)) remarks.push(t('Motywu {name} nie ma w tej instalacji.', { name: files.theme.theme }));
          else await setOption('theme', files.theme.theme);
          await applyGroup('theme_', files.theme.options, themeFields, trail);
        }
        if (files.texts)
          for (const code of new Set([...saved('strings_'), ...Object.keys(files.texts)]))
            await setOption(`strings_${code}`, files.texts[code] ?? {});
        if (files.settings || files.roles) checkDefaultRole();
      }),
    );
  } finally {
    // After a failure the memory still holds values that the database has taken back.
    await loadOptions();
  }
  syncPlugins();
  if (trail.lost.size)
    remarks.push(
      t('Nie ma tu treści, do których prowadzą ustawienia: {count}. Przenieś najpierw treści, a potem wczytaj ustawienia ponownie.', {
        count: trail.lost.size,
      }),
    );
  return remarks;
}

async function applyGroup(
  prefix: string,
  values: Record<string, any>,
  fieldsOf: (slug: string) => ReturnType<typeof pluginFields>,
  trail: Trail,
): Promise<void> {
  for (const [slug, settings] of Object.entries(values))
    await setOption(prefix + slug, await unpack(fieldsOf(slug), settings, option(prefix + slug, {}), trail));
}
async function applySettings(values: Record<string, any>, trail: Trail): Promise<void> {
  const data = await checkSettings(
    Object.fromEntries(
      await Promise.all(
        Object.entries(values).map(async ([name, value]) => [name, REFS[name] ? await idOf(REFS[name], value, trail) : value] as const),
      ),
    ),
  );
  if (data.language && data.language !== option('language')) await labelLanguage();
  for (const [name, value] of Object.entries(data)) await setOption(name, value);
}
async function applyContent(content: any, trail: Trail): Promise<void> {
  await setOption('content_types', content.content_types);
  await setOption('taxonomies', content.taxonomies);
  const present = new Map((await all('SELECT id, name FROM {field_groups}')).map((row) => [row.name as string, row.id as number]));
  for (const group of content.field_groups as (Omit<FieldGroup, 'id' | 'active'> & { active: boolean })[]) {
    const location = await Promise.all(
      group.location.map((rules) =>
        Promise.all(
          rules.map(async (rule) =>
            rule.param === 'page' ? { ...rule, value: String((await idOf('post', rule.value, trail)) ?? '') } : rule,
          ),
        ),
      ),
    );
    const values = {
      name: group.name,
      title: group.title,
      active: group.active,
      position: Number(group.position) || 0,
      location,
      fields: JSON.stringify(group.fields),
    };
    const id = present.get(group.name);
    if (id) await update('field_groups', id, values);
    else await insert('field_groups', values);
    present.delete(group.name);
  }
  for (const id of present.values()) await run('DELETE FROM {field_groups} WHERE id = ?', id);
  await orderFacts();
}
async function applyMenus({ menus: list, places }: any, trail: Trail): Promise<void> {
  const present = new Map((await menus()).map((menu) => [menu.uuid, menu.id]));
  const ids: Record<string, number> = {};
  for (const menu of list) {
    const items = await Promise.all(
      menu.items.map(async (item: any) => ({
        ...item,
        ref: item.kind === 'post' || item.kind === 'term' ? await idOf(item.kind, item.ref, trail) : null,
        ...(item.image ? { image: await idOf('media', item.image, trail) } : {}),
      })),
    );
    const id = present.get(menu.uuid) ?? (await insert('menus', { uuid: menu.uuid, name: menu.name, items: [] }));
    ids[menu.uuid] = await saveMenu(menu.name, items, id);
    present.delete(menu.uuid);
  }
  for (const id of present.values()) await deleteMenu(id);
  await setOption(
    'menu_locations',
    Object.fromEntries(
      Object.entries(places as Record<string, string>)
        .filter(([, uuid]) => ids[uuid])
        .map(([place, uuid]) => [place, ids[uuid]]),
    ),
  );
}
/** A role that still has accounts stays, because without it they would lose the way into the panel. */
async function applyRoles(roles: Record<string, any>, remarks: string[]): Promise<void> {
  const next: Record<string, any> = Object.fromEntries(
    Object.entries(roles).map(([key, role]) => [
      key,
      {
        label: role.label.slice(0, 60),
        caps: role.caps,
        ...(Array.isArray(role.hidden)
          ? { hidden: role.hidden.filter((url: unknown) => typeof url === 'string' && /^\/admin[\w/-]*$/.test(url)) }
          : {}),
      },
    ]),
  );
  for (const [key, role] of Object.entries(option('roles'))) {
    if (key in next || !(await count('SELECT COUNT(*) FROM {users} WHERE role = ?', key))) continue;
    next[key] = role;
    remarks.push(t('Rola „{label}” zostaje, bo mają ją konta.', { label: role.label }));
  }
  await setOption('roles', next);
}
