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
import { followNames } from './rename-type.ts';
import { replaceRedirects } from './redirects.ts';
import { seoFieldList } from './seo/settings.ts';
import { idOf, isUuid, pack, refOf, unpack, type Trail } from './references.ts';
import { checkDefaultRole, checkSettings } from './settings.ts';
import { activeTheme, findTheme, optionFields } from './themes.ts';
import type { Role } from './roles.ts';
import type { ContentType, Taxonomy } from './types.ts';
import { dataOf, isData, type Data } from './util.ts';
import { widgetFields } from './widgets.ts';

/** What the files hold once `checkConfig` has looked at them. */
interface Setup {
  settings: Data;
  content: { content_types: ContentType[]; taxonomies: Taxonomy[]; field_groups: Omit<FieldGroup, 'id'>[] };
  menus: { menus: { uuid: string; name: string; items: Data[] }[]; places: Record<string, string> };
  widgets: Record<string, WidgetInstance[]>;
  roles: Record<string, Role>;
  plugins: { active: string[]; settings: Record<string, Data> };
  theme: { theme: string; options: Record<string, Data> };
  texts: Record<string, Record<string, string>>;
  seo: Data;
  redirects: { source: string; target: string; code: number }[];
}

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
  'read_only',
  'read_only_note',
  'read_only_until',
  'read_only_over',
  'report_to',
  'scripts_guard',
  'scripts_own',
  'packages_closed',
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
    ...(await pack(widgetFields(type), settings)),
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
function leaves(value: unknown, path = '', found = new Map<string, string>(), name = ''): Map<string, string> {
  if (Array.isArray(value) && value.length) {
    const marks = value.map((item) => dataOf(item).uuid ?? dataOf(item).name);
    const named = marks.every((mark) => typeof mark === 'string') && new Set(marks).size === marks.length;
    const twins = new Set(value.map((item) => dataOf(item).name)).size < value.length;
    const label = (item: unknown): string => {
      const { uuid, name: own } = dataOf(item);
      return twins && uuid ? `${own} ${String(uuid).slice(0, 8)}` : String(own ?? uuid);
    };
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
const only = (current: unknown, given: unknown): Data =>
  Object.fromEntries(Object.entries(dataOf(current)).filter(([name]) => name in dataOf(given)));
/** The part of the current setup that an import may touch: settings that a file does not name stay as they are. */
function touched(file: string, current: unknown, given: unknown): unknown {
  if (file === 'settings') return only(current, given);
  if (file === 'plugins') return { ...dataOf(current), settings: only(dataOf(current).settings, dataOf(given).settings) };
  return file === 'theme' ? { ...dataOf(current), options: only(dataOf(current).options, dataOf(given).options) } : current;
}
/** What an import would change, without changing it. */
export async function compareConfig(input: ConfigFiles): Promise<Change[]> {
  const files = checkConfig(input);
  const current = await exportConfig();
  return Object.keys(files).flatMap((file) => {
    const given = files[file as keyof Setup];
    const before = leaves(touched(file, current[file], given));
    const after = leaves(ordered(given));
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

const isText = (value: unknown): value is string => typeof value === 'string';
const listOf = (value: unknown, check: (item: unknown) => boolean): boolean => Array.isArray(value) && value.every(check);
const mapOf = (value: unknown, check: (item: unknown) => boolean): boolean => isData(value) && Object.values(value).every(check);
const isName = (value: unknown): boolean => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,60}$/.test(value);
const SHAPES: Record<(typeof CONFIG_FILES)[number], (value: unknown) => boolean> = {
  settings: (value) =>
    isData(value) &&
    Object.entries(value).every(([name, item]) => {
      if (!PORTABLE_OPTIONS.includes(name)) return false;
      if (REFS[name]) return item === null || isData(item);
      if (name === 'checklist')
        return listOf(item, (point) => isData(point) && isText(point.text) && isText(point.type) && typeof point.required === 'boolean');
      if (['approvals', 'guides'].includes(name)) return listOf(item, isData);
      const sample = DEFAULTS[name as 'site_title'] as unknown;
      return Array.isArray(sample) ? listOf(item, isText) : isData(sample) ? isData(item) : typeof item === typeof sample;
    }) &&
    (value.language === undefined || (isText(value.language) && isLanguage(value.language))),
  content: (value) =>
    isData(value) &&
    listOf(
      value.content_types,
      (item) =>
        isData(item) &&
        isName(item.name) &&
        isText(item.label) &&
        isText(item.singular) &&
        isText(item.slug) &&
        listOf(item.supports, isText) &&
        listOf(item.taxonomies, isText),
    ) &&
    listOf(value.taxonomies, (item) => isData(item) && isName(item.name) && isText(item.label) && isText(item.slug)) &&
    listOf(
      value.field_groups,
      (item) =>
        isData(item) && isText(item.name) && isText(item.title) && Array.isArray(item.fields) && listOf(item.location, Array.isArray),
    ),
  menus: (value) =>
    isData(value) &&
    listOf(value.menus, (item) => isData(item) && isUuid(item.uuid) && isText(item.name) && listOf(item.items, isData)) &&
    new Set((value.menus as Data[]).map((menu) => menu.uuid)).size === (value.menus as Data[]).length &&
    mapOf(value.places, isText),
  widgets: (value) => mapOf(value, (list) => listOf(list, (item) => isData(item) && isText(item.type) && isData(item.settings))),
  roles: (value) =>
    mapOf(
      value,
      (role) =>
        isData(role) &&
        isText(role.label) &&
        !!role.label.trim() &&
        listOf(role.caps, (cap) => isText(cap) && cap !== '*' && cap.length < 120),
    ) && !('administrator' in dataOf(value)),
  plugins: (value) => isData(value) && listOf(value.active, isText) && mapOf(value.settings, isData),
  theme: (value) => isData(value) && isText(value.theme) && mapOf(value.options, isData),
  texts: (value) => mapOf(value, (texts) => mapOf(texts, isText)) && Object.keys(dataOf(value)).every(isLanguage),
  seo: isData,
  redirects: (value) => listOf(value, (rule) => isData(rule) && isText(rule.source) && isText(rule.target) && Number.isInteger(rule.code)),
};
/** Refuses files that would leave the site in a state the panel could not repair. */
function checkConfig(files: ConfigFiles): Partial<Setup> {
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
  return files as Partial<Setup>;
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
        const { widgets } = files;
        if (widgets)
          await setOption(
            'widgets',
            await byKey(Object.keys(widgets), (area) =>
              Promise.all(
                widgets[area].map(async ({ type, settings }) => ({
                  type,
                  settings: {
                    ...(await unpack(widgetFields(type), settings, {}, trail)),
                    ...(type === 'menu' ? { menu: await idOf('menu', settings.menu, trail) } : {}),
                  },
                })),
              ),
            ),
          );
        if (files.roles) await applyRoles(files.roles, remarks);
        if (files.plugins) {
          const known = plugins().map((plugin) => plugin.slug);
          const absent = files.plugins.active.filter((slug) => !known.includes(slug));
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
  values: Record<string, Data>,
  fieldsOf: (slug: string) => ReturnType<typeof pluginFields>,
  trail: Trail,
): Promise<void> {
  for (const [slug, settings] of Object.entries(values))
    await setOption(prefix + slug, await unpack(fieldsOf(slug), settings, option(prefix + slug, {}), trail));
}
async function applySettings(values: Data, trail: Trail): Promise<void> {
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
async function applyContent(content: Setup['content'], trail: Trail): Promise<void> {
  await followNames(content.content_types, content.taxonomies);
  await setOption('content_types', content.content_types);
  await setOption('taxonomies', content.taxonomies);
  const present = new Map((await all('SELECT id, name FROM {field_groups}')).map((row) => [row.name as string, row.id as number]));
  for (const group of content.field_groups) {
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
async function applyMenus({ menus: list, places }: Setup['menus'], trail: Trail): Promise<void> {
  const present = new Map((await menus()).map((menu) => [menu.uuid, menu.id]));
  const ids: Record<string, number> = {};
  for (const menu of list) {
    const items = await Promise.all(
      menu.items.map(async (item) => ({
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
      Object.entries(places)
        .filter(([, uuid]) => ids[uuid])
        .map(([place, uuid]) => [place, ids[uuid]]),
    ),
  );
}
/** A role that still has accounts stays, because without it they would lose the way into the panel. */
async function applyRoles(roles: Setup['roles'], remarks: string[]): Promise<void> {
  const next: Setup['roles'] = Object.fromEntries(
    Object.entries(roles).map(([key, role]) => [
      key,
      {
        label: role.label.slice(0, 60),
        caps: role.caps,
        ...(Array.isArray(role.hidden)
          ? { hidden: role.hidden.filter((url) => typeof url === 'string' && /^\/admin[\w/-]*$/.test(url)) }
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
