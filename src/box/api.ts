import type { Field } from '../core/fields.ts';
import type { FindOptions } from '../core/own-tables.ts';
import type { PackageNeeds, TableDefinition } from './package.ts';

/** An entry as a packaged plugin sees it. */
export interface BoxPost {
  id: number;
  type: string;
  status: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string;
  author_id: number | null;
  parent_id: number | null;
  featured_id: number | null;
  language: string;
  published_at: string | null;
  updated_at: string;
}
export interface BoxUser {
  id: number;
  name: string;
  role: string;
}
export interface BoxRow {
  id: number;
  [column: string]: any;
}
export interface BoxTable {
  insert(values: Record<string, unknown>): Promise<number>;
  find(where?: Record<string, unknown>, options?: FindOptions): Promise<BoxRow[]>;
  count(where?: Record<string, unknown>): Promise<number>;
  update(where: Record<string, unknown>, values: Record<string, unknown>): Promise<number>;
  remove(where: Record<string, unknown>): Promise<number>;
}
type Html = string | Promise<string>;
export interface BoxScreen {
  slug: string;
  label: string;
  icon?: string;
  capability?: string;
  group?: 'content' | 'shop' | 'look' | 'reach' | 'people' | 'extend' | 'system';
  render: (context: { url: URL; params: URLSearchParams; user: BoxUser }) => Html;
  actions?: Record<
    string,
    (form: FormData, context: { url: URL; params: URLSearchParams; user: BoxUser }) => string | void | Promise<string | void>
  >;
}

/**
 * What a packaged plugin may use. Its code runs in a process of its own, so everything it asks
 * the site for is a promise, and HTML it returns loses scripts unless the owner has agreed to them.
 */
export interface BoxApi {
  site: { url: string; language: string; name: string };
  settings: () => Record<string, any>;
  saveSettings: (values: Record<string, unknown>) => Promise<void>;
  /** Pages kept for visitors are made again. After actions of a screen, tasks and jobs that changed data it happens by itself. */
  changed: () => Promise<void>;
  addAction: (name: string, run: (...args: any[]) => unknown) => void;
  addFilter: (name: string, run: (value: any, ...rest: any[]) => any, priority?: number) => void;
  addShortcode: (name: string, run: (attributes: Record<string, string>, content: string, post: BoxPost | null) => Html) => void;
  addBlock: (block: {
    name: string;
    label: string;
    icon?: string;
    category?: string;
    description?: string;
    keywords?: string;
    fields?: Field[];
    render: (attributes: Record<string, any>, post: BoxPost | null) => Html;
  }) => void;
  addScreen: (screen: BoxScreen) => void;
  /** Answers at `/pressa/<plugin>/<path>`. */
  addRoute: (
    path: string,
    run: (context: { request: Request; url: URL; user: BoxUser | null; address: string }) => Response | Promise<Response>,
    options?: { foreign?: boolean },
  ) => void;
  /** A periodic task, with the time written as in cron: `0 3 * * *`. Needs `schedule`. */
  schedule: (name: string, label: string, cron: string, run: () => unknown) => void;
  /** A long work in parts: return `{ more: true, state }` to go on, or a sentence when it is done. Needs `schedule`. */
  handleJob: (
    kind: string,
    run: (job: {
      id: number;
      data: any;
      state: Record<string, any>;
      until: number;
      report: (done: number, total: number) => Promise<void>;
    }) => unknown,
  ) => void;
  addJob: (kind: string, label: string, data?: unknown) => Promise<number>;
  addPostFields: (title: string, fields: Field[], where?: { types?: string[]; template?: string }) => void;
  addType: (type: Record<string, unknown>) => void;
  addTaxonomy: (item: Record<string, unknown>) => void;
  addCapability: (item: { name: string; label: string; help?: string }) => void;
  addPostAction: (action: { name: string; label: string; run: (post: BoxPost, user: BoxUser) => string | Promise<string> }) => void;
  posts: {
    list: (query?: {
      type?: string | string[];
      search?: string;
      term?: number;
      page?: number;
      perPage?: number;
      order?: string;
      status?: string;
    }) => Promise<{ items: BoxPost[]; total: number; pages: number }>;
    get: (id: number) => Promise<BoxPost | null>;
    /** Needs `content`. */ save: (data: Record<string, unknown>, id?: number) => Promise<BoxPost>;
  };
  records: {
    add: (kind: string, data: unknown, ref?: string) => Promise<number>;
    list: (
      kind: string,
      options?: { ref?: string; since?: string; page?: number; perPage?: number },
    ) => Promise<{ id: number; ref: string; data: any; created_at: string }[]>;
    count: (kind: string, options?: { ref?: string; since?: string }) => Promise<number>;
    remove: (id: number) => Promise<void>;
    prune: (kind: string, before: string) => Promise<void>;
  };
  table: (name: string) => BoxTable;
  /** Own files of the plugin. Needs `files`. */
  files: {
    read: (name: string) => Promise<Uint8Array | null>;
    write: (name: string, data: string | Uint8Array) => Promise<void>;
    list: () => Promise<string[]>;
    remove: (name: string) => Promise<void>;
  };
  users: () => Promise<(BoxUser & { email: string })[]>;
  sendMail: (message: { to: string; subject: string; html: string; text?: string; replyTo?: string }) => Promise<void>;
  /** The text in the language of the page, from the files `lang/xx.json` of the plugin. */
  t: (text: string, values?: Record<string, unknown>) => string;
  escape: (text: unknown) => string;
}
export interface BoxPlugin {
  slug: string;
  name: string;
  version: string;
  author: string;
  description: string;
  homepage?: string;
  license?: string;
  /** Versions of Pressa the plugin works with, such as `>=1.0 <2`. */
  pressa: string;
  needs?: PackageNeeds;
  provides?: string[];
  settings?: { title: string; help?: string; fields: Field[] }[];
  tables?: Record<string, TableDefinition>;
  register: (api: BoxApi) => void | Promise<void>;
  /** Runs once after an update from an earlier version. */
  migrate?: (from: string, api: BoxApi) => void | Promise<void>;
}
/** Gives a plugin its types and returns it as it is. */
export const definePlugin = (plugin: BoxPlugin): BoxPlugin => plugin;
