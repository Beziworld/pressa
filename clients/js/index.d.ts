// Written by scripts/reference.ts from src/core/api-description.ts.
/** The site and what it holds. */
export interface Site {
  /** Name of the site. */
  title: string;
  /** Its short description. */
  tagline: string;
  /** Address of the front page. */
  url: string;
  /** Codes of languages, the main one first. */
  languages: string[];
  /** Types of content. */
  types: ContentType[];
  /** Ways of sorting content. */
  taxonomies: Taxonomy[];
}
/** A type of content. */
export interface ContentType {
  /** Name used in addresses. */
  name: string;
  /** Name for people. */
  label: string;
  /** Names of its taxonomies. */
  taxonomies: string[];
}
/** A taxonomy. */
export interface Taxonomy {
  /** Name used in addresses. */
  name: string;
  /** Name for people. */
  label: string;
}
/** A person who has published something. */
export interface Author {
  /** Number. */
  id: number;
  /** Name shown to readers. */
  name: string;
  /** Part of the address. */
  slug: string;
  /** About the person. */
  bio: string;
  /** Position or field of work. */
  job: string;
  /** Addresses of the person elsewhere. */
  links: string[];
  /** Page of the author. */
  url: string;
}
/** Author of an entry. */
export interface AuthorName {
  /** Number. */
  id: number;
  /** Name shown to readers. */
  name: string;
}
/** A category, a tag or another term. */
export interface Term {
  /** Number. */
  id: number;
  /** Name. */
  name: string;
  /** Part of the address. */
  slug: string;
  /** Description. */
  description: string;
  /** Number of the parent. */
  parent: number | null;
  /** Name of the taxonomy. */
  taxonomy: string;
  /** Code of the language. */
  language: string;
  /** Page of the term. */
  url: string;
}
/** A file of the library. */
export interface Media {
  /** Number. */
  id: number;
  /** Address of the file. */
  url: string;
  /** Title. */
  title: string;
  /** Text that stands for a picture. */
  alt: string;
  /** MIME type. */
  type: string;
  /** Width of a picture in pixels. */
  width: number | null;
  /** Height of a picture in pixels. */
  height: number | null;
  /** Number of the folder. */
  folder: number | null;
}
/** A folder of the library. */
export interface Folder {
  /** Number. */
  id: number;
  /** Name. */
  name: string;
  /** Number of the parent. */
  parent: number | null;
  /** How many files it holds. */
  files: number;
}
/** An entry: a post, a page or another type of content. */
export interface Entry {
  /** Number. */
  id: number;
  /** Type of content. */
  type: string;
  /** `publish`, `future`, `draft`, `pending`, `revise`, `private` or `trash`. */
  status: string;
  /** Title. */
  title: string;
  /** Part of the address. */
  slug: string;
  /** Code of the language. */
  language: string;
  /** Closed with a password or for some people only. */
  protected: boolean;
  /** When it was published. */
  published_at: string | null;
  /** When it goes away. */
  expires_at: string | null;
  /** Last change. */
  updated_at: string;
  /** Number of the parent. */
  parent: number | null;
  /** Raised by each save. */
  version: number;
  /** Address on the site. */
  url: string;
  /** Short description. */
  excerpt: string;
  /** Author. */
  author: AuthorName | null;
  /** Everybody who signs the entry, the author first. */
  authors: AuthorName[];
  /** Main picture. */
  image: Media | null;
  /** Terms by the name of the taxonomy. */
  terms: Record<string, Term[]>;
  /** Numbers of translations by the code of the language. */
  translations: Record<string, number>;
  /** HTML as visitors get it; null when the entry is protected. Not on lists. */
  content?: string | null;
  /** Custom fields. Not on lists. */
  fields?: Record<string, any>;
  /** Text of the editor, for accounts that may edit the entry. Not on lists. */
  source?: string | null;
  /** Whether a preview shows work that has not been saved. Only in a preview. */
  unsaved?: boolean;
  /** When the shown text was written. Only in a preview. */
  changed_at?: string;
}
/** Properties of an entry to create or change. Those left out stay as they are. */
export interface EntryInput {
  /** Title. */
  title?: string;
  /** Part of the address. */
  slug?: string;
  /** Text as HTML. */
  content?: string;
  /** Short description. */
  excerpt?: string;
  /** `publish`, `draft`, `pending`, `revise` or `private`. */
  status?: string;
  /** Password that opens the entry. */
  password?: string;
  /** Rule of who may read it. */
  closed?: string;
  /** Template of the page. */
  template?: string;
  /** Number of the main picture. */
  image?: number | null;
  /** Number of the parent. */
  parent?: number | null;
  /** Number of the author. */
  author?: number | null;
  /** Whether people may comment. */
  comments_open?: boolean;
  /** Date of publication. */
  published_at?: string;
  /** When it goes away. */
  expires_at?: string | null;
  /** Language, only for a new entry. */
  language?: string;
  /** Number of the entry it translates, only for a new one. */
  translates?: number;
  /** Numbers of terms by the name of the taxonomy. */
  terms?: Record<string, number[]>;
  /** Custom fields. */
  fields?: Record<string, any>;
  /** The version you have read. When somebody has saved a newer one, the answer is 409. */
  version?: number;
}
/** A page of a list. */
export interface EntryList {
  /** Entries without content and fields. */
  items: Entry[];
  /** This page. */
  page: number;
  /** How many pages there are. */
  pages: number;
  /** How many entries there are. */
  total: number;
}
/** A page of the library. */
export interface MediaList {
  /** Files. */
  items: Media[];
  /** This page. */
  page: number;
  /** How many pages there are. */
  pages: number;
  /** How many files there are. */
  total: number;
}
/** Terms of a taxonomy. */
export interface TermList {
  /** Terms. */
  items: Term[];
}
/** Authors. */
export interface AuthorList {
  /** Authors. */
  items: Author[];
}
/** Folders of the library. */
export interface FolderList {
  /** Folders. */
  items: Folder[];
}
/** Something that has changed. */
export interface SiteEvent {
  /** Number, always growing. */
  id: number;
  /** `content.published`, `content.updated`, `content.removed`, `menu.updated`, `settings.updated` or `media.replaced`. */
  name: string;
  /** What it was: for content the number, type, title, slug, language, url and version. */
  data: Record<string, any>;
  /** When. */
  at: string;
}
/** An address that hears about events. */
export interface Hook {
  /** Identifier. */
  id: string;
  /** Address. */
  url: string;
  /** `post.published`, `post.updated`, `post.removed`, `comment.created`, `form.sent`, `order.created`, `order.status` or `booking.made`. */
  event: string;
  /** When it was added. */
  created_at: string;
}
/** All subscriptions. */
export interface HookList {
  /** Subscriptions. */
  items: Hook[];
}
/** A new subscription. */
export interface HookInput {
  /** Address that begins with https://. */
  url: string;
  /** Name of the event. */
  event: string;
}
/** A subscription that has just been made. */
export interface HookSecret {
  /** Identifier. */
  id: string;
  /** Key of the signatures, shown once. */
  secret: string;
}
/** Events after the given one. */
export interface EventList {
  /** Events, oldest first. */
  items: SiteEvent[];
  /** Number to ask after next time. */
  last: number;
}
export interface ListQuery {
  /** Page, from 1. */
  page?: number;
  /** Items on a page, up to 100. */
  per_page?: number;
  /** Words to look for. */
  search?: string;
  /** Number of a term. */
  term?: number;
  /** Number of an author. */
  author?: number;
  /** `date`, `title`, `position` or `updated`. */
  sort?: string;
  /** `desc` or `asc`. */
  order?: string;
  /** Code of a language. */
  language?: string;
  /** Another status, with a key. */
  status?: string;
}
export interface MediaQuery {
  /** Page, from 1. */
  page?: number;
  /** Items on a page, up to 100. */
  per_page?: number;
  /** Words to look for. */
  search?: string;
  /** Number of a folder; 0 means files outside of folders. */
  folder?: number;
}
export interface ClientOptions { /** Address of the site. */ url: string; /** Key from the Security screen of an account. Never put it in a page: it acts as that account. */ key?: string; /** Milliseconds to wait for an answer. */ timeout?: number; fetch?: typeof fetch }
export interface Client {
  /** Types, taxonomies and languages of the site. */
  site(): Promise<Site>;
  /** Addresses that hear about what happens. Needs an account that may change settings. */
  hooks(): Promise<HookList>;
  /** Sends every event of a kind to an address, signed with the returned secret in `X-Pressa-Signature`. An answer `410` ends the subscription. */
  subscribe(): Promise<HookSecret>;
  /** Ends a subscription. */
  unsubscribe(): Promise<>;
  list(type: string, query?: ListQuery): Promise<EntryList>;
  /** Every entry of a list, read page by page. */
  all(type: string, query?: ListQuery): AsyncGenerator<Entry, void, void>;
  entry(type: string, id: number | string): Promise<Entry>;
  /** Like `entry`, with null when there is none. */
  find(type: string, id: number | string): Promise<Entry | null>;
  create(type: string, input: EntryInput): Promise<Entry>;
  update(type: string, id: number | string, input: EntryInput): Promise<Entry>;
  remove(type: string, id: number | string): Promise<void>;
  terms(taxonomy: string): Promise<Term[]>;
  authors(): Promise<Author[]>;
  media(query?: MediaQuery): Promise<MediaList>;
  upload(file: Blob, values?: { name?: string; title?: string; alt?: string; folder?: number }): Promise<Media>;
  folders(): Promise<Folder[]>;
  graphql<T = any>(query: string, variables?: Record<string, unknown>): Promise<T>;
  /** Events after the given number, for places without lasting connections. */
  eventsAfter(after?: number, names?: string[]): Promise<EventList>;
  /** Calls the handler for every change of the site and gives a function that ends it. */
  onEvent(handler: (event: SiteEvent) => void, options?: { names?: string[]; onError?: (error: Error) => void }): () => void;
  /** The entry with unsaved work, with the pass from the address opened by the editor. */
  preview(token: string): Promise<Entry>;
  /** Calls the handler with the entry now and after every change, and gives a function that ends it. */
  onPreview(token: string, handler: (entry: Entry) => void, options?: { onError?: (error: Error) => void }): () => void;
}
export declare class PressaError extends Error { status: number }
export declare function createClient(options: ClientOptions): Client;
