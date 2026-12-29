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
  /** `made` when a program has made it, `changed` when it was changed with one, otherwise empty. */
  ai: string;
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
/** Properties of a term to create or change. Those left out stay as they are. */
export interface TermInput {
  /** Name; needed for a new term. */
  name?: string;
  /** Part of the address. */
  slug?: string;
  /** Description. */
  description?: string;
  /** Number of the parent, where terms form a tree. */
  parent?: number | null;
  /** Code of the language. */
  language?: string;
  /** Number of the term it translates. */
  translates?: number | null;
}
/** What is known about a file. Properties left out stay as they are. */
export interface MediaInput {
  /** Title. */
  title?: string;
  /** Text that stands for a picture. */
  alt?: string;
  /** Caption shown under it. */
  caption?: string;
  /** Author. */
  credit?: string;
  /** Licence. */
  license?: string;
  /** Where it comes from. */
  source_url?: string;
  /** Number of the folder; 0 takes the file out of folders. */
  folder?: number | null;
  /** `made`, `changed` or empty. */
  ai?: string;
}
/** A line of a menu. It belongs to the nearest line above with a smaller depth. */
export interface MenuItem {
  /** `post`, `term` or `url`. */
  kind: string;
  /** Number of the entry or the term. */
  ref?: number | null;
  /** Address, for the kind `url`. */
  url?: string;
  /** Text; when empty, the title of the entry or the name of the term. */
  label?: string;
  /** Whether it opens in a new tab. */
  blank?: boolean;
  /** Level from 0 to 3. */
  depth?: number;
  /** Whether lines below open as a wide panel with columns. */
  wide?: boolean;
  /** Number of a picture. */
  image?: number | null;
  /** A sentence under the text. */
  text?: string;
  /** `guests`, `members` or empty for everybody. It holds for the lines below as well. */
  who?: string;
}
/** A menu. */
export interface Menu {
  /** Number. */
  id: number;
  /** Name. */
  name: string;
  /** Places of the theme where it stands; another language is written as `header@en`. */
  places: string[];
  /** Lines from the top. */
  items: MenuItem[];
}
/** A menu to create or change. Properties left out stay; a given list of items or places replaces the whole list. */
export interface MenuInput {
  /** Name; needed for a new menu. */
  name?: string;
  /** Places of the theme. */
  places?: string[];
  /** Lines from the top. */
  items?: MenuItem[];
}
/** Menus. */
export interface MenuList {
  /** Menus. */
  items: Menu[];
}
/** A finished link of a menu. */
export interface Link {
  /** Text. */
  label: string;
  /** Address. */
  url: string;
  /** Whether it opens in a new tab. */
  blank: boolean;
  /** A sentence under the text. */
  text: string;
  /** Links below. */
  children: Link[];
}
/** Links of a place in the theme. */
export interface LinkList {
  /** Links. */
  items: Link[];
}
/** A comment. */
export interface Comment {
  /** Number. */
  id: number;
  /** Number of the entry. */
  entry: number;
  /** Number of the comment it answers. */
  parent: number | null;
  /** Name of the person. */
  author: string;
  /** Plain text. */
  content: string;
  /** `approved`, `pending`, `spam` or `trash`. */
  status: string;
  /** When it was written. */
  created_at: string;
  /** When it was corrected. */
  edited_at: string | null;
  /** Address of the person, for accounts that moderate. */
  email?: string;
  /** Site of the person, for accounts that moderate. */
  url?: string;
}
/** A new comment, signed with the account of the key. */
export interface CommentInput {
  /** Number of the entry. */
  entry: number;
  /** Plain text. */
  content: string;
  /** Number of the comment it answers. */
  parent?: number | null;
}
/** A change of a comment. */
export interface CommentChange {
  /** `approved`, `pending`, `spam` or `trash`. */
  status?: string;
  /** Corrected text. */
  content?: string;
}
/** A page of comments. */
export interface CommentList {
  /** Comments, newest first. */
  items: Comment[];
  /** This page. */
  page: number;
  /** How many pages there are. */
  pages: number;
  /** How many comments there are. */
  total: number;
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
  /** Name of the event: `post.published`, `post.updated`, `post.removed`, `comment.created`, `form.sent`, `order.created`, `order.status`, `booking.made`, `order.refunded`, `stock.low`, `booking.cancelled`, `gift.paid`, `newsletter.joined`, `user.created` or `alarm.raised`. */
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
  /** Numbers of several terms with commas; entries that have any of them. */
  terms?: string;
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
  /** Adds a term. */
  addTerm(taxonomy: string, input: TermInput): Promise<Term>;
  /** Changes the given properties of a term. */
  changeTerm(taxonomy: string, id: number | string, input: TermInput): Promise<Term>;
  /** Deletes a term. Its entries stay. */
  removeTerm(taxonomy: string, id: number | string): Promise<void>;
  /** Changes what is known about a file. */
  describeMedia(id: number | string, input: MediaInput): Promise<Media>;
  /** Moves a file to the trash. */
  removeMedia(id: number | string): Promise<void>;
  /** Finished links of the menu that stands in a place of the theme. */
  navigation(place: string, query?: { language?: string }): Promise<Link[]>;
  /** Menus of the site, as they are edited. */
  menus(): Promise<Menu[]>;
  /** One menu. */
  menu(id: number | string): Promise<Menu>;
  /** Adds a menu. */
  addMenu(input: MenuInput): Promise<Menu>;
  /** Changes a menu. */
  changeMenu(id: number | string, input: MenuInput): Promise<Menu>;
  /** Deletes a menu. */
  removeMenu(id: number | string): Promise<void>;
  /** Comments. Without a key only approved ones under the given entry. */
  comments(query?: { page?: number; per_page?: number; entry?: number; status?: string }): Promise<CommentList>;
  /** Writes a comment as the account of the key. */
  comment(input: CommentInput): Promise<Comment>;
  /** Changes the status or the words of a comment. */
  changeComment(id: number | string, input: CommentChange): Promise<Comment>;
  /** Moves a comment to the trash. */
  removeComment(id: number | string): Promise<void>;
  /** Addresses that hear about what happens. Needs an account that may change settings. */
  hooks(): Promise<Hook[]>;
  /** Sends every event of a kind to an address, signed with the returned secret in `X-Pressa-Signature`. An answer `410` ends the subscription. */
  subscribe(input: HookInput): Promise<HookSecret>;
  /** Ends a subscription. */
  unsubscribe(id: number | string): Promise<void>;
  /** Entries of a type, newest first unless asked otherwise. */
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
