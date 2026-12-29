import { AsyncLocalStorage } from 'node:async_hooks';
import { inTime, noteCall } from './plugin-guard.ts';
import type { Comment } from './comments.ts';
import type { MailLook } from './mail-look.ts';
import type { Message, Transport } from './mail.ts';
import type { Post } from './posts.ts';
import type { Media } from './media.ts';
import type { MenuNode } from './menus.ts';
import type { PostInput, QueryArgs, Term } from './posts.ts';
import type { NavGroup } from '../admin/nav.ts';
import type { SiteQuery } from './query.ts';
import type { User } from './users.ts';
import { isMuted, noteUse, timed } from './permissions.ts';
import { measured } from './profile.ts';
import { noteGrowth } from './weight-notes.ts';

export interface PageContext {
  url: URL;
  query: SiteQuery;
}

/** Events a plugin or theme can react to. Custom names use the `plugin:event` form. */
export interface Actions {
  /** Plugins and the theme have started; runs once in a process and after a change of theme. */
  'site.ready': [];
  /** `address` is where a published entry was before this save. `changed` names the columns, `meta:` fields and `terms:` groups that are different now, or `*` for a new entry. */
  'post.saved': [post: Post, previous: Post | null, address?: string, changed?: string[]];
  'post.published': [post: Post];
  /** The entry as it was before it went to the trash. */
  'post.trashed': [post: Post];
  'post.deleted': [post: Post];
  'term.saved': [term: Term, previous: Term | null];
  'term.deleted': [term: Term];
  'comment.created': [comment: Comment];
  'comment.status': [comment: Comment, previous: Comment['status']];
  'comment.deleted': [comment: Comment];
  'media.added': [media: Media];
  /** The file has new content under the same address. */
  'media.replaced': [media: Media];
  'media.deleted': [media: Media];
  'menu.saved': [id: number];
  'user.created': [user: User];
  'user.updated': [user: User, previous: User];
  'user.deleted': [user: User];
  /** A visitor has got an answer of the site, also one kept in memory. Not called for the panel. */
  'page.served': [visit: { request: Request; url: URL; user: User | null; address: string; status: number; type: string }];
  'option.saved': [name: string, value: unknown, before?: unknown];
  'plugin.activated': [slug: string];
  'plugin.deactivated': [slug: string];
  'user.login': [user: User, address: string];
  'user.login_failed': [login: string, address: string];
  'theme.switched': [slug: string];
  /** A type of content or a taxonomy made in the panel has another technical name; everything the core keeps has followed. */
  'type.renamed': [kind: 'type' | 'taxonomy', from: string, to: string];
  'update.installed': [version: string, previous: string];
  /** Removes what a plugin keeps about a person and reports how many items were removed. */
  'personal.erase': [email: string, removed: (count: number) => void];
  [custom: `${string}:${string}`]: any[];
}

/** Values a plugin or theme can change; the first element is the filtered value. */
export interface Filters {
  /** Input of an entry before it is checked, cleaned and saved. */
  'post.data': [value: PostInput, previous: Post | null];
  /** Conditions of every list of entries, on the site and in the panel. */
  'query.args': [value: QueryArgs];
  permalink: [value: string, post: Post];
  'menu.items': [value: MenuNode[], location: string];
  'block.html': [value: string, name: string, post: Post | null];
  /** File before it is checked and stored. */
  upload: [value: { name: string; bytes: Buffer }];
  'admin.menu': [value: NavGroup[], user: User];
  'admin.head': [value: string, user: User];
  'admin.footer': [value: string, user: User];
  content: [value: string, post: Post | null];
  'ai.note': [html: string, post: Post];
  /** HTML of an entry on lists; empty means the card of the theme. */
  'entry.card': [value: string, post: Post];
  /** Lines of the monthly report for the owner of the site. */
  'report.rows': [rows: import('./client-report.ts').ReportRow[], period: { from: string; to: string }];
  /** Questions asked in a search engine and the pages that answered them; null when nobody knows. */
  'seo.search': [rows: import('./seo/phrases.ts').SearchRow[] | null, ask: import('./seo/phrases.ts').SearchAsk];
  /** Views of pages between two months, for a site without data of a search engine. */
  'seo.visits': [rows: { path: string; views: number }[] | null, span: { from: string; to: string }];
  /** People brought by each assistant, month after month. */
  'seo.assistants': [
    rows: { month: string; name: string; people: number; pages: { path: string; people: number }[] }[] | null,
    span: { from: string; to: string },
  ];
  /** What an address shows, decided by a plugin before the site looks for it; null leaves the decision to the site. */
  'page.query': [value: SiteQuery | null, url: URL];
  /** HTML between the heading of a list and its entries. */
  'list.before': [value: string, query: SiteQuery];
  /** Parts of the address that links to other pages of a list keep. */
  'list.params': [value: [string, string][], query: SiteQuery];
  title: [value: string, post: Post];
  excerpt: [value: string, post: Post];
  head: [value: string, context: PageContext];
  'body.start': [value: string, context: PageContext];
  footer: [value: string, context: PageContext];
  'document.title': [value: string, context: PageContext];
  request: [value: Response | null, url: URL];
  template: [value: string[], context: PageContext];
  mail: [value: Message];
  /** Logo, colour and footer of the frame around every message. */
  'mail.look': [value: MailLook];
  'mail.transport': [value: Transport | null];
  'login.allowed': [value: string | null, login: string, address: string];
  'comment.status': [value: Comment['status'], comment: { author: string; email: string; content: string }];
  robots: [value: string];
  /** Whether a finished page may be kept for other visitors; return false when it differs from visit to visit. */
  'cache.page': [value: boolean, url: URL];
  /** Structured data of a page for search engines; `post` is the entry it shows, when there is one. */
  'seo.graph': [value: Record<string, unknown>[], post: Post | undefined, image: string];
  /** Address of a mailbox the site reads, so that people can answer remarks by an ordinary letter. */
  'mail.answers': [value: string];
  /** Fields of an entry about to be written into its copy. A plugin takes out what must not repeat, such as a stock number. */
  'post.copy': [meta: Record<string, any>, post: Post];
  /** Rules offered in the editor for entries meant for some people. */
  'access.rules': [value: { value: string; label: string }[]];
  /** Whether a person meets a rule of a closed entry that the core does not know. */
  'access.open': [value: boolean, post: Post, user: User | null];
  /** What people without access see in place of the closed part. */
  'access.wall': [value: string, post: Post, user: User | null];
  'personal.export': [value: Record<string, unknown>, email: string];
  sitemap: [value: { path: string; modified?: string; images?: string[] }[]];
  [custom: `${string}:${string}`]: [value: any, ...rest: any[]];
}
type Rest<T> = T extends [any, ...infer R] ? R : never;

interface Listener {
  run: (...args: any[]) => any;
  priority: number;
  owner: string;
}
const store = globalThis as unknown as { __pressaHooks?: Map<string, Listener[]> };
const listeners = (): Map<string, Listener[]> => (store.__pressaHooks ??= new Map());

/** Lower priority runs first; equal priorities run in the order of registration. */
function add(name: string, run: Listener['run'], priority: number, owner: string): void {
  const list = [...(listeners().get(name) ?? []), { run, priority, owner }];
  listeners().set(
    name,
    list.sort((a, b) => a.priority - b.priority),
  );
}

export const addAction = <K extends keyof Actions & string>(
  name: K,
  run: (...args: Actions[K]) => unknown,
  priority = 10,
  owner = 'core',
): void => add(`a:${name}`, run as Listener['run'], priority, owner);
export const addFilter = <K extends keyof Filters & string>(
  name: K,
  run: (...args: Filters[K]) => Filters[K][0] | Promise<Filters[K][0]>,
  priority = 10,
  owner = 'core',
): void => add(`f:${name}`, run as Listener['run'], priority, owner);

const held = ((globalThis as unknown as { __pressaHeld?: AsyncLocalStorage<(() => Promise<void>)[]> }).__pressaHeld ??=
  new AsyncLocalStorage());
/**
 * Holds events back until the work is done, so nobody hears about changes of a transaction that is
 * taken back in the end. After a failure the events are forgotten.
 */
export async function holdActions<T>(work: () => Promise<T>): Promise<T> {
  if (held.getStore()) return work();
  const queue: (() => Promise<void>)[] = [];
  const result = await held.run(queue, work);
  for (const announce of queue) await announce();
  return result;
}

/** Protection of the sign-in holds also for somebody who has switched a plugin off for themselves, or a stolen session could guess the password without end. */
const GUARDS = ['login.allowed', 'user.login_failed', 'user.login'];
/** A failing listener is logged and skipped, so one plugin cannot take the site down. */
export async function doAction<K extends keyof Actions & string>(name: K, ...args: Actions[K]): Promise<void> {
  const queue = held.getStore();
  if (queue) {
    queue.push(() => held.exit(() => doAction(name, ...args)));
    return;
  }
  for (const listener of listeners().get(`a:${name}`) ?? []) {
    if (isMuted(listener.owner) && !GUARDS.includes(name)) continue;
    try {
      // Every start and every change of any option reach those who listen, which says nothing about being useful.
      if (name !== 'option.saved' && name !== 'site.ready') noteUse(listener.owner);
      await measured('hook', name, listener.owner, () => timed(listener.owner, () => listener.run(...(args as any[]))));
      noteCall(listener.owner, false);
    } catch (error) {
      noteCall(listener.owner, true);
      console.error(`[hook] ${listener.owner} failed on ${name}`, error);
    }
  }
}

export async function applyFilters<K extends keyof Filters & string>(
  name: K,
  value: Filters[K][0],
  ...rest: Rest<Filters[K]>
): Promise<Filters[K][0]> {
  let current = value;
  for (const listener of listeners().get(`f:${name}`) ?? []) {
    if (isMuted(listener.owner) && !GUARDS.includes(name)) continue;
    try {
      const value = current;
      current = await measured('hook', name, listener.owner, () =>
        timed(listener.owner, () => inTime(listener.owner, listener.run(value, ...(rest as any[])))),
      );
      noteCall(listener.owner, false);
      if (current !== value) noteUse(listener.owner);
      if (typeof current === 'string' && typeof value === 'string') noteGrowth(listener.owner, value, current);
    } catch (error) {
      noteCall(listener.owner, true);
      console.error(`[hook] ${listener.owner} failed on ${name}`, error);
    }
  }
  return current;
}

const remove = (name: string, run?: unknown): void =>
  void listeners().set(name, run ? (listeners().get(name) ?? []).filter((listener) => listener.run !== run) : []);
/** Removes one listener, or all of them when none is given. */
export const removeAction = <K extends keyof Actions & string>(name: K, run?: (...args: Actions[K]) => unknown): void =>
  remove(`a:${name}`, run);
export const removeFilter = <K extends keyof Filters & string>(name: K, run?: (...args: Filters[K]) => unknown): void =>
  remove(`f:${name}`, run);
/** Whether anything listens, to skip preparing data for nobody. */
export const hasAction = (name: keyof Actions & string): boolean => !!listeners().get(`a:${name}`)?.length;
export const hasFilter = (name: keyof Filters & string): boolean => !!listeners().get(`f:${name}`)?.length;

export function removeOwner(owner: string): void {
  for (const [name, list] of listeners())
    listeners().set(
      name,
      list.filter((listener) => listener.owner !== owner),
    );
}
/** Owners of the listeners of an event, named with `a:` for actions and `f:` for filters. */
export const hookNames = (name: string): string[] => (listeners().get(name) ?? []).map((listener) => listener.owner);
