import { registerLivePart, removeLiveParts } from './live-parts.ts';
import type { TableDefinition } from '../box/package.ts';
import { isOutdated, isPackaged, packagedPlugins, stopBox } from './packages.ts';
import { lacksTables, syncTables, tableApi, type TableApi } from './own-tables.ts';
import { partFields } from './parts.ts';
import { registerBlock, removeBlocks, type Block } from './blocks.ts';
import { all, count, dataDir, insert, json, now, run } from './db.ts';
import { readFields, withDefaults, type Field } from './fields.ts';
import {
  addAction,
  addFilter,
  applyFilters,
  doAction,
  removeAction,
  removeFilter,
  removeOwner,
  type Actions,
  type Filters,
} from './hooks.ts';
import type { Post } from './posts.ts';
import { addStrings, inSource, ownFields, removeStrings, t } from './i18n.ts';
import { setNotice, type PluginNotice } from './notices.ts';
import { isSafe, isTest, option, setOption } from './options.ts';
import { addTask, removeTasks, type Task } from './schedule.ts';
import { onHappening, removeListener } from './happenings.ts';
import { addChannel, removeChannels, send } from './outbox.ts';
import { addJob, handleJob, removeJobs, type JobRun } from './queue.ts';
import { registerTool, removeTools, type Tool } from './mcp.ts';
import { addShortcode, removeShortcodes, type Shortcode } from './shortcodes.ts';
import { registerTaxonomy, registerType, type ContentType, type Taxonomy, PART } from './types.ts';
import { registerCapability, removeCapabilities, type Capability, type CapabilityInfo, type KnownCapability } from './roles.ts';
import { forgetOverrides } from './overrides.ts';
import { asOwner, declareNeeds, demand, forgetNeeds, guardNetwork, isMuted, noteUse, type Needs } from './permissions.ts';
export { overridden } from './overrides.ts';
import { listUsers, type User } from './users.ts';
import { registerWidget, removeWidgets, type Widget } from './widgets.ts';

export interface RequestContext {
  request: Request;
  url: URL;
  user: User | null;
  address: string;
  /** Whether the person gave the password a moment ago; `sureAddress` leads to the screen that asks for it. */
  sure: boolean;
}
export interface ScreenContext {
  url: URL;
  user: User;
  params: URLSearchParams;
}
export type ScreenGroup = 'content' | 'shop' | 'look' | 'reach' | 'people' | 'extend' | 'system';
export type ScreenAnswer = string | void | { text?: string; to?: string };
/** A panel screen of a plugin. `render` returns HTML and escapes what it prints. */
export interface Screen {
  slug: string;
  label: string;
  icon?: string;
  capability?: KnownCapability;
  /** Part of the menu where people would look for the screen; `extend` when it is left out. */
  group?: ScreenGroup;
  render: (context: ScreenContext) => string | Promise<string>;
  /** An action returns what to say, or also where to go next, such as to the thing it has just made. */
  actions?: Record<string, (form: FormData, context: ScreenContext) => ScreenAnswer | Promise<ScreenAnswer>>;
  /** Names of actions that ask for the password again. */
  guarded?: string[];
}
/** An extra operation next to an entry on the content list; returns the message to show. */
export interface PostAction {
  name: string;
  label: string;
  /** Types of entries it is offered for; every type when left out. */ types?: string[];
  run: (post: Post, user: User) => Promise<string>;
}
/** Something to do from anywhere in the panel, found by its words with Ctrl+K. It opens `url` or carries out `run`. */
export interface PluginCommand {
  name: string;
  label: string;
  /** Other words people may use for it. */ words?: string;
  icon?: string;
  capability?: KnownCapability;
  url?: string;
  run?: (user: User) => ScreenAnswer | Promise<ScreenAnswer>;
}
export interface Plugin {
  slug: string;
  name: string;
  version: string;
  author: string;
  description: string;
  /** What the plugin uses beyond the content of the site; anything else is refused. */
  needs?: Needs;
  /** Talks to other systems on behalf of the live site, so it rests in a test copy. */
  liveOnly?: boolean;
  /** Addresses of other servers whose scripts the plugin puts on the site. A function gets the saved settings. */
  scripts?: string[] | ((settings: Record<string, any>) => string[]);
  /** Says that scripts on its screens carry the key from `panelScript`, so the panel keeps its protection while the plugin runs. */
  keepsPolicy?: boolean;
  /** What the plugin takes care of: `backup`, `consent`, `mail`, `login`, `seo`, `cache`, `analytics` or a name of its own. Two active plugins with the same entry are pointed out to the owner. */
  provides?: string[];
  settings?: { title: string; help?: string; fields: Field[] }[];
  /** Tables of its own, made and extended by the site; read and write them with `api.table()`. */
  tables?: Record<string, TableDefinition>;
  /** Names of options the plugin keeps besides its settings, so that they can be removed with its data. */
  options?: string[];
  register: (api: PluginApi) => void;
}
export interface PluginRecord<T = any> {
  id: number;
  kind: string;
  ref: string;
  data: T;
  created_at: string;
}

export interface Tile {
  name: string;
  label: string;
  /** Column at the start; people can change it. */ column?: 'main' | 'side';
  capability?: KnownCapability;
  render: (context: { user: User }) => string | Promise<string>;
}
export interface PluginApi {
  slug: string;
  /** Saved settings; on the public site texts come in the language of the page. */
  settings: () => Record<string, any>;
  saveSettings: (values: Record<string, any>) => Promise<void>;
  addAction: <K extends keyof Actions & string>(name: K, run: (...args: Actions[K]) => unknown, priority?: number) => void;
  addFilter: <K extends keyof Filters & string>(
    name: K,
    run: (...args: Filters[K]) => Filters[K][0] | Promise<Filters[K][0]>,
    priority?: number,
  ) => void;
  addShortcode: (name: string, run: Shortcode) => void;
  addWidget: (widget: Omit<Widget, 'owner'>) => void;
  /** A server-rendered block in the content editor. */
  addBlock: (block: Omit<Block, 'owner'>) => void;
  addScreen: (screen: Screen) => void;
  /** A tile on the start screen, which people can move and put away. */
  addTile: (tile: Tile) => void;
  /** A small part of pages that differs from person to person. Place it with `livePart('slug/name')`; the page around it stays in the memory. */
  addLivePart: (name: string, run: import('./live-parts.ts').LivePart) => void;
  /** Tool for AI assistants; its name gets the slug of the plugin in front. */
  addTool: (tool: Tool) => void;
  removeAction: <K extends keyof Actions & string>(name: K, run?: (...args: Actions[K]) => unknown) => void;
  removeFilter: <K extends keyof Filters & string>(name: K, run?: (...args: Filters[K]) => unknown) => void;
  /** Announces an own event, named `plugin:event`, to other plugins. */
  doAction: typeof doAction;
  applyFilters: typeof applyFilters;
  /** Handles `/pressa/<plugin>/<path>` on the public site. A path such as `play/*` takes one more part of any content. */
  addRoute: (
    path: string,
    run: (context: RequestContext) => Response | Promise<Response>,
    options?: {
      /** Other servers may send data here, such as reports of a payment operator. The route has to check their signature itself, and it never learns who is signed in. */ foreign?: boolean;
      /** The route works also while changes are frozen, because it keeps only notes of the site, such as a consent or a visit. */ whenFrozen?: boolean;
    },
  ) => void;
  addType: (type: ContentType) => void;
  addTaxonomy: (item: Taxonomy) => void;
  /** Extra fields in the entry editor, stored as custom fields. */
  addPostFields: (title: string, fields: Field[], where?: { types?: string[]; template?: string }) => void;
  addPostAction: (action: PostAction) => void;
  /** A command in the search of the panel. Operations on an entry are offered there by themselves when the entry is open. */
  addCommand: (command: PluginCommand) => void;
  /** Texts from the settings that visitors see, offered on the translation screen. */
  addStrings: (source: () => string[]) => void;
  /** A permission of the plugin, offered on the role screen. */
  addCapability: (item: CapabilityInfo) => void;
  /** A short plain message for the people who manage plugins, closed for good by each of them. Null removes it. */
  notice: (notice: PluginNotice | null) => void;
  /** A periodic task; the frequency is set on the result, as in `api.schedule('prune', 'Porządki', run).dailyAt('03:00')`. */
  schedule: (name: string, label: string, run: () => unknown) => Task;
  /** Says how a kind of long work is done. The work is started with `addJob` and goes on after a restart of the server. */
  handleJob: (
    kind: string,
    run: JobRun,
    options?: { /** Goes on while changes are frozen, because it changes nothing people see. */ whenFrozen?: boolean },
  ) => void;
  addJob: (kind: string, label: string, data?: unknown, user?: number | null) => Promise<number>;
  /** Says how messages of a kind reach another system. Throw `Refused` from `@/core/outbox` when trying again cannot help. */
  addChannel: (name: string, send: import('./outbox.ts').Send) => void;
  /** Writes a message down and sends it, again and again for three days when the other side does not answer. `label` tells the owner what it is. */
  send: (channel: string, label: string, data: unknown) => Promise<number>;
  /** Hears about entries, comments, forms, orders and bookings in one form, whichever plugin they come from. */
  onEvent: (run: import('./happenings.ts').Listener) => void;
  /** Own folder for files, outside of the web root. Needs `files`. */
  dataDir: (...parts: string[]) => string;
  /** Accounts of the site, without passwords. Needs `accounts`. */
  users: () => Promise<User[]>;
  /** A table named in `tables`, without SQL. */
  table: (name: string) => TableApi;
  records: {
    add: (kind: string, data: unknown, ref?: string) => Promise<number>;
    list: <T = any>(
      kind: string,
      options?: { ref?: string; since?: string; page?: number; perPage?: number },
    ) => Promise<PluginRecord<T>[]>;
    count: (kind: string, options?: { ref?: string; since?: string }) => Promise<number>;
    remove: (id: number) => Promise<void>;
    prune: (kind: string, before: string) => Promise<void>;
  };
}

interface Registry {
  screens: Map<string, Screen & { plugin: string }>;
  tiles: Map<string, Tile & { plugin: string }>;
  routes: Map<string, (context: RequestContext) => Response | Promise<Response>>;
  boxes: { title: string; fields: Field[]; where: { types?: string[]; template?: string }; owner: string }[];
  postActions: Map<string, PostAction>;
  commands: Map<string, PluginCommand>;
  started: Set<string>;
  problems: Map<string, string>;
  foreign: Set<string>;
  steady: Set<string>;
}
const store = globalThis as unknown as { __pressaPlugins?: Registry };
const registry = (): Registry =>
  (store.__pressaPlugins ??= {
    screens: new Map(),
    tiles: new Map(),
    routes: new Map(),
    boxes: [],
    postActions: new Map(),
    commands: new Map(),
    started: new Set(),
    problems: new Map(),
    foreign: new Set(),
    steady: new Set(),
  });

// Command line tools load the core without the bundler, where there are no plugins.
const modules: Record<string, { default: Plugin }> = import.meta.env
  ? import.meta.glob<{ default: Plugin }>('/plugins/*/plugin.ts', { eager: true })
  : {};
const known = (): Plugin[] => [...Object.values(modules).map((module) => module.default), ...packagedPlugins()];
export const plugins = (): Plugin[] => known().sort((a, b) => a.name.localeCompare(b.name));
// Asked many times on every page, so it does without the order. Plugins of the application go before packages with the same slug.
export const findPlugin = (slug: string): Plugin | undefined => known().find((plugin) => plugin.slug === slug);
const rests = (slug: string): boolean => isTest() && !!findPlugin(slug)?.liveOnly;
/** Why an active plugin does not work, or an empty string. */
export const pluginProblem = (slug: string): string =>
  isActive(slug) && isSafe()
    ? t('wyłączona przez tryb awaryjny')
    : isActive(slug) && rests(slug)
      ? t('odpoczywa w środowisku testowym')
      : (registry().problems.get(slug) ?? '');
export const isActive = (slug: string): boolean => option('active_plugins').includes(slug);
export const settingsFields = (plugin: Plugin): Field[] => (plugin.settings ?? []).flatMap((section) => section.fields);
export const pluginSettings = (slug: string): Record<string, any> =>
  withDefaults(settingsFields(findPlugin(slug) ?? ({} as Plugin)), option(`plugin_${slug}`, {}));
export const savePluginSettings = (slug: string, input: Record<string, any>): Promise<void> =>
  setOption(`plugin_${slug}`, readFields(settingsFields(findPlugin(slug)!), input, option(`plugin_${slug}`, {})));

export const dashboardTiles = (): (Tile & { plugin: string })[] => [...registry().tiles.values()].filter((tile) => !isMuted(tile.plugin));
export const screens = (): (Screen & { plugin: string })[] => [...registry().screens.values()].filter((screen) => !isMuted(screen.plugin));
export const postActions = (): [string, PostAction][] => [...registry().postActions].filter(([key]) => !isMuted(key.split('/')[0]));
export const pluginCommands = (): [string, PluginCommand][] => [...registry().commands].filter(([key]) => !isMuted(key.split('/')[0]));
/** Whether a plugin takes data from other servers at an address. */
export const isForeignRoute = (path: string): boolean => path.startsWith('/pressa/') && registry().foreign.has(path.slice(8));
/** Whether a route, given without `/pressa/`, works while changes are frozen. */
export const isSteadyRoute = (key: string): boolean => registry().steady.has(key);
/** The route of an address; one registered as `play/*` answers everything below `play/`. */
export const pluginRoute = (key: string) =>
  isMuted(key.split('/')[0]) ? undefined : (registry().routes.get(key) ?? registry().routes.get(`${key.slice(0, key.lastIndexOf('/'))}/*`));
export const postBoxes = (type: string, template = '') =>
  [
    ...(type === PART ? [{ title: 'Miejsce na stronie', fields: partFields(), where: { types: [PART] }, owner: 'core' }] : []),
    ...registry().boxes,
  ].filter(
    ({ where, owner }) =>
      !isMuted(owner) && (!where.types || where.types.includes(type)) && (!where.template || where.template === template),
  );

export function apiFor(slug: string): PluginApi {
  const filter = (kind: string, { ref, since }: { ref?: string; since?: string } = {}): [string, string[]] => {
    const params = [slug, kind];
    let sql = 'plugin = ? AND kind = ?';
    if (ref !== undefined) {
      sql += ' AND ref = ?';
      params.push(ref);
    }
    if (since) {
      sql += ' AND created_at >= ?';
      params.push(since);
    }
    return [sql, params];
  };
  return {
    slug,
    settings: () => ownFields(settingsFields(findPlugin(slug) ?? ({} as Plugin)), pluginSettings(slug)),
    saveSettings: (values) => setOption(`plugin_${slug}`, { ...option(`plugin_${slug}`, {}), ...values }),
    addAction: (name, run, priority) => addAction(name, run, priority, slug),
    addFilter: (name, run, priority) => addFilter(name, run, priority, slug),
    addShortcode: (name, run) => addShortcode(name, run, slug),
    addWidget: (widget) => registerWidget({ ...widget, owner: slug }),
    addBlock: (block) => registerBlock({ ...block, owner: slug }),
    addTile: (tile) =>
      void registry().tiles.set(`${slug}/${tile.name}`, {
        ...tile,
        plugin: slug,
        render: (context) => asOwner(slug, () => tile.render(context)),
      }),
    addLivePart: (name, run) => registerLivePart(`${slug}/${name}`, run, slug),
    addScreen: (screen) =>
      void registry().screens.set(`${slug}/${screen.slug}`, {
        ...screen,
        plugin: slug,
        render: (context) => {
          noteUse(slug);
          return asOwner(slug, () => screen.render(context));
        },
        actions:
          screen.actions &&
          Object.fromEntries(
            Object.entries(screen.actions).map(([name, run]) => [name, (form, context) => asOwner(slug, () => run(form, context))]),
          ),
      }),
    addTool: (tool) => registerTool(slug, { ...tool, run: (args, access) => asOwner(slug, () => tool.run(args, access)) }),
    removeAction: (name, run) => removeAction(name, run),
    removeFilter: (name, run) => removeFilter(name, run),
    doAction,
    applyFilters,
    addRoute: (path, run, { foreign = false, whenFrozen = false } = {}) => {
      const name = `${slug}/${path}`;
      if (whenFrozen) registry().steady.add(name);
      else registry().steady.delete(name);
      if (foreign) registry().foreign.add(name);
      else registry().foreign.delete(name);
      registry().routes.set(name, (context) => {
        noteUse(slug);
        return asOwner(slug, () => run(foreign ? { ...context, user: null, sure: false } : context));
      });
    },
    addType: registerType,
    addTaxonomy: registerTaxonomy,
    addPostFields: (title, fields, where = {}) => void registry().boxes.push({ title, fields, where, owner: slug }),
    addPostAction: (action) =>
      void registry().postActions.set(`${slug}/${action.name}`, {
        ...action,
        run: (post, user) => {
          noteUse(slug);
          return asOwner(slug, () => action.run(post, user));
        },
      }),
    addCommand: (command) => {
      const { run } = command;
      registry().commands.set(`${slug}/${command.name}`, {
        ...command,
        ...(run && {
          run: (user) => {
            noteUse(slug);
            return asOwner(slug, () => run(user));
          },
        }),
      });
    },
    addStrings: (source) => addStrings(slug, source),
    addCapability: (item) => registerCapability(item, slug),
    notice: (notice) => setNotice(slug, notice),
    schedule: (name, label, run) => {
      demand('schedule', slug);
      return addTask(name, label, run, slug);
    },
    handleJob: (kind, run, { whenFrozen = false } = {}) => {
      demand('schedule', slug);
      handleJob(kind, run, slug, whenFrozen);
    },
    addChannel: (name, run) => addChannel(name, run, slug),
    send: (channel, label, data) => send(channel, label, data, slug),
    onEvent: (run) => onHappening(slug, (event, data) => (isMuted(slug) ? undefined : run(event, data))),
    addJob: (kind, label, data, user = null) => {
      demand('schedule', slug);
      return addJob(kind, label, data, { owner: slug, user });
    },
    dataDir: (...parts) => {
      demand('files', slug);
      return dataDir('plugins', slug, ...parts);
    },
    users: async () => {
      demand('accounts', slug);
      return listUsers();
    },
    table: (name) => tableApi(slug, name),
    records: {
      add: (kind, data, ref = '') =>
        insert('plugin_records', { plugin: slug, kind, ref: ref.slice(0, 190), data: JSON.stringify(data), created_at: now() }),
      list: async (kind, options = {}) => {
        const [where, params] = filter(kind, options);
        const perPage = options.perPage ?? 50;
        return (
          await all(
            `SELECT id, kind, ref, data, created_at FROM {plugin_records} WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
            ...params,
            perPage,
            ((options.page ?? 1) - 1) * perPage,
          )
        ).map((row) => ({ ...row, data: json(row.data, null) })) as any;
      },
      count: (kind, options) => {
        const [where, params] = filter(kind, options);
        // Records from the future were made before the clock was put back, and would count towards every limit until then.
        if (options?.since)
          return count(
            `SELECT COUNT(*) FROM {plugin_records} WHERE ${where} AND created_at <= ?`,
            ...params,
            new Date(Date.now() + 6e4).toISOString(),
          );
        return count(`SELECT COUNT(*) FROM {plugin_records} WHERE ${where}`, ...params);
      },
      remove: async (id) => {
        await run('DELETE FROM {plugin_records} WHERE id = ? AND plugin = ?', id, slug);
      },
      prune: async (kind, before) => {
        await run('DELETE FROM {plugin_records} WHERE plugin = ? AND kind = ? AND created_at < ?', slug, kind, before);
      },
    },
  };
}

/** Removes everything registered under a slug; a theme uses the slug `theme`. */
export function stopPlugin(slug: string): void {
  stopBox(slug);
  removeOwner(slug);
  removeShortcodes(slug);
  removeWidgets(slug);
  removeLiveParts(slug);
  removeBlocks(slug);
  removeCapabilities(slug);
  removeTasks(slug);
  removeJobs(slug);
  removeChannels(slug);
  removeListener(slug);
  removeStrings(slug);
  removeTools(slug);
  setNotice(slug, null);
  const { screens: screenMap, tiles, routes, postActions: actions, commands, started } = registry();
  for (const map of [screenMap, tiles, routes, actions, commands] as Map<string, unknown>[])
    for (const key of map.keys()) if (key.startsWith(`${slug}/`)) map.delete(key);
  registry().boxes = registry().boxes.filter((box) => box.owner !== slug);
  for (const list of [registry().foreign, registry().steady]) for (const name of list) if (name.startsWith(`${slug}/`)) list.delete(name);
  started.delete(slug);
  registry().problems.delete(slug);
  forgetNeeds(slug);
  forgetOverrides(slug);
}
const OURS = 'Beziworld Custom Development';
let asked: { list: string; foreign: string[] } = { list: '', foreign: [] };
/** Names of running plugins from elsewhere that work inside of this process and do not say that their screens keep to the rule about scripts. Packages have processes of their own. */
export function foreignPlugins(): string[] {
  const list = option('active_plugins').join();
  if (asked.list !== list)
    asked = {
      list,
      foreign: option('active_plugins').flatMap((slug) => {
        const plugin = findPlugin(slug);
        return plugin && !isPackaged(slug) && !plugin.keepsPolicy && plugin.author !== OURS ? [plugin.name] : [];
      }),
    };
  return asked.foreign;
}
export const hasForeignPlugins = (): boolean => foreignPlugins().length > 0;
/** Brings running plugins in line with the saved list; called on every request, so it must stay cheap. */
export function syncPlugins(): void {
  guardNetwork();
  const { started } = registry();
  const wanted = isSafe() ? [] : option('active_plugins').filter((slug) => !rests(slug));
  for (const slug of started) if (!wanted.includes(slug) || isOutdated(slug)) stopPlugin(slug);
  for (const slug of wanted) {
    const plugin = started.has(slug) ? undefined : findPlugin(slug);
    if (!plugin) continue;
    started.add(slug);
    try {
      declareNeeds(slug, plugin.needs);
      asOwner(slug, () => inSource(() => plugin.register(apiFor(slug))));
    } catch (error) {
      console.error(`[plugin] ${slug} failed to start`, error);
      stopPlugin(slug);
      started.add(slug);
      registry().problems.set(slug, String((error as Error)?.message ?? error).slice(0, 300));
    }
  }
}
const refused = new Set<string>();
/**
 * Makes tables that running plugins of the installation need and do not have: after an update of
 * the site nobody switches them on again, and a restored backup may come from an earlier version.
 * One that cannot be made is tried once in a process, so a fault does not slow down every page.
 */
export async function updateTables(): Promise<void> {
  if (isSafe()) return;
  for (const slug of option('active_plugins')) {
    const tables = findPlugin(slug)?.tables;
    if (!tables || isPackaged(slug) || refused.has(slug) || !lacksTables(slug, tables)) continue;
    try {
      await syncTables(slug, tables);
    } catch (error) {
      // Another process of the same site may have made them a moment ago.
      refused.add(slug);
      console.error(`[plugin] ${slug}: tables`, (error as Error).message);
    }
  }
}
export async function togglePlugin(slug: string, active: boolean): Promise<void> {
  if (!findPlugin(slug)) throw new Error('Nie ma takiej wtyczki.');
  if (active) await syncTables(slug, findPlugin(slug)!.tables);
  const rest = option('active_plugins').filter((item) => item !== slug);
  await setOption('active_plugins', active ? [...rest, slug] : rest);
  // The plugin that leaves still hears about it; the one that comes hears after it has started.
  if (!active) await doAction('plugin.deactivated', slug);
  syncPlugins();
  if (active) await doAction('plugin.activated', slug);
}

// In development a changed plugin starts again with the next request.
if (import.meta.env?.DEV) for (const slug of [...registry().started]) stopPlugin(slug);
