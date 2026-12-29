import { siteUrl } from './render.ts';
import { VERSION } from './updates.ts';

/**
 * The REST API written down once. The answer of `/api/v1/openapi.json`, the types of both
 * clients and the reference in the documentation come from this list, and tests compare it with
 * real answers. Kinds: string, integer, boolean, date, html, any, map (values of any kind), the
 * name of a shape, `[]` for a list and `?` for a value that may be null.
 */
export interface Property {
  kind: string;
  about: string;
  /** Not always in the answer. */ rare?: true;
}
export interface Route {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  name: string;
  about: string;
  key: 'none' | 'read' | 'write' | 'preview';
  query?: Record<string, Property>;
  body?: string;
  form?: Record<string, Property>;
  answer: string;
  status?: number;
}
const p = (kind: string, about: string, rare?: true): Property => ({ kind, about, ...(rare ? { rare } : {}) });

export const SHAPES: Record<string, { about: string; properties: Record<string, Property> }> = {
  Site: {
    about: 'The site and what it holds.',
    properties: {
      title: p('string', 'Name of the site.'),
      tagline: p('string', 'Its short description.'),
      url: p('string', 'Address of the front page.'),
      languages: p('string[]', 'Codes of languages, the main one first.'),
      types: p('ContentType[]', 'Types of content.'),
      taxonomies: p('Taxonomy[]', 'Ways of sorting content.'),
    },
  },
  ContentType: {
    about: 'A type of content.',
    properties: {
      name: p('string', 'Name used in addresses.'),
      label: p('string', 'Name for people.'),
      taxonomies: p('string[]', 'Names of its taxonomies.'),
    },
  },
  Taxonomy: { about: 'A taxonomy.', properties: { name: p('string', 'Name used in addresses.'), label: p('string', 'Name for people.') } },
  Author: {
    about: 'A person who has published something.',
    properties: {
      id: p('integer', 'Number.'),
      name: p('string', 'Name shown to readers.'),
      slug: p('string', 'Part of the address.'),
      bio: p('string', 'About the person.'),
      job: p('string', 'Position or field of work.'),
      links: p('string[]', 'Addresses of the person elsewhere.'),
      url: p('string', 'Page of the author.'),
    },
  },
  AuthorName: { about: 'Author of an entry.', properties: { id: p('integer', 'Number.'), name: p('string', 'Name shown to readers.') } },
  Term: {
    about: 'A category, a tag or another term.',
    properties: {
      id: p('integer', 'Number.'),
      name: p('string', 'Name.'),
      slug: p('string', 'Part of the address.'),
      description: p('string', 'Description.'),
      parent: p('integer?', 'Number of the parent.'),
      taxonomy: p('string', 'Name of the taxonomy.'),
      language: p('string', 'Code of the language.'),
      url: p('string', 'Page of the term.'),
    },
  },
  Media: {
    about: 'A file of the library.',
    properties: {
      id: p('integer', 'Number.'),
      url: p('string', 'Address of the file.'),
      title: p('string', 'Title.'),
      alt: p('string', 'Text that stands for a picture.'),
      type: p('string', 'MIME type.'),
      width: p('integer?', 'Width of a picture in pixels.'),
      height: p('integer?', 'Height of a picture in pixels.'),
      folder: p('integer?', 'Number of the folder.'),
      ai: p('string', '`made` when a program has made it, `changed` when it was changed with one, otherwise empty.'),
    },
  },
  Folder: {
    about: 'A folder of the library.',
    properties: {
      id: p('integer', 'Number.'),
      name: p('string', 'Name.'),
      parent: p('integer?', 'Number of the parent.'),
      files: p('integer', 'How many files it holds.'),
    },
  },
  Entry: {
    about: 'An entry: a post, a page or another type of content.',
    properties: {
      id: p('integer', 'Number.'),
      type: p('string', 'Type of content.'),
      status: p('string', '`publish`, `future`, `draft`, `pending`, `revise`, `private` or `trash`.'),
      title: p('string', 'Title.'),
      slug: p('string', 'Part of the address.'),
      language: p('string', 'Code of the language.'),
      protected: p('boolean', 'Closed with a password or for some people only.'),
      published_at: p('date?', 'When it was published.'),
      expires_at: p('date?', 'When it goes away.'),
      updated_at: p('date', 'Last change.'),
      parent: p('integer?', 'Number of the parent.'),
      version: p('integer', 'Raised by each save.'),
      url: p('string', 'Address on the site.'),
      excerpt: p('string', 'Short description.'),
      author: p('AuthorName?', 'Author.'),
      authors: p('AuthorName[]', 'Everybody who signs the entry, the author first.'),
      image: p('Media?', 'Main picture.'),
      terms: p('map<Term[]>', 'Terms by the name of the taxonomy.'),
      translations: p('map<integer>', 'Numbers of translations by the code of the language.'),
      content: p('html?', 'HTML as visitors get it; null when the entry is protected. Not on lists.', true),
      fields: p('map', 'Custom fields. Not on lists.', true),
      source: p('html?', 'Text of the editor, for accounts that may edit the entry. Not on lists.', true),
      unsaved: p('boolean', 'Whether a preview shows work that has not been saved. Only in a preview.', true),
      changed_at: p('date', 'When the shown text was written. Only in a preview.', true),
    },
  },
  EntryInput: {
    about: 'Properties of an entry to create or change. Those left out stay as they are.',
    properties: {
      title: p('string', 'Title.', true),
      slug: p('string', 'Part of the address.', true),
      content: p('html', 'Text as HTML.', true),
      excerpt: p('string', 'Short description.', true),
      status: p('string', '`publish`, `draft`, `pending`, `revise` or `private`.', true),
      password: p('string', 'Password that opens the entry.', true),
      closed: p('string', 'Rule of who may read it.', true),
      template: p('string', 'Template of the page.', true),
      image: p('integer?', 'Number of the main picture.', true),
      parent: p('integer?', 'Number of the parent.', true),
      author: p('integer?', 'Number of the author.', true),
      comments_open: p('boolean', 'Whether people may comment.', true),
      published_at: p('date', 'Date of publication.', true),
      expires_at: p('date?', 'When it goes away.', true),
      language: p('string', 'Language, only for a new entry.', true),
      translates: p('integer', 'Number of the entry it translates, only for a new one.', true),
      terms: p('map<integer[]>', 'Numbers of terms by the name of the taxonomy.', true),
      fields: p('map', 'Custom fields.', true),
      version: p('integer', 'The version you have read. When somebody has saved a newer one, the answer is 409.', true),
    },
  },
  EntryList: {
    about: 'A page of a list.',
    properties: {
      items: p('Entry[]', 'Entries without content and fields.'),
      page: p('integer', 'This page.'),
      pages: p('integer', 'How many pages there are.'),
      total: p('integer', 'How many entries there are.'),
    },
  },
  MediaList: {
    about: 'A page of the library.',
    properties: {
      items: p('Media[]', 'Files.'),
      page: p('integer', 'This page.'),
      pages: p('integer', 'How many pages there are.'),
      total: p('integer', 'How many files there are.'),
    },
  },
  TermList: { about: 'Terms of a taxonomy.', properties: { items: p('Term[]', 'Terms.') } },
  TermInput: {
    about: 'Properties of a term to create or change. Those left out stay as they are.',
    properties: {
      name: p('string', 'Name; needed for a new term.', true),
      slug: p('string', 'Part of the address.', true),
      description: p('string', 'Description.', true),
      parent: p('integer?', 'Number of the parent, where terms form a tree.', true),
      language: p('string', 'Code of the language.', true),
      translates: p('integer?', 'Number of the term it translates.', true),
    },
  },
  MediaInput: {
    about: 'What is known about a file. Properties left out stay as they are.',
    properties: {
      title: p('string', 'Title.', true),
      alt: p('string', 'Text that stands for a picture.', true),
      caption: p('string', 'Caption shown under it.', true),
      credit: p('string', 'Author.', true),
      license: p('string', 'Licence.', true),
      source_url: p('string', 'Where it comes from.', true),
      folder: p('integer?', 'Number of the folder; 0 takes the file out of folders.', true),
      ai: p('string', '`made`, `changed` or empty.', true),
    },
  },
  MenuItem: {
    about: 'A line of a menu. It belongs to the nearest line above with a smaller depth.',
    properties: {
      kind: p('string', '`post`, `term` or `url`.'),
      ref: p('integer?', 'Number of the entry or the term.', true),
      url: p('string', 'Address, for the kind `url`.', true),
      label: p('string', 'Text; when empty, the title of the entry or the name of the term.', true),
      blank: p('boolean', 'Whether it opens in a new tab.', true),
      depth: p('integer', 'Level from 0 to 3.', true),
      wide: p('boolean', 'Whether lines below open as a wide panel with columns.', true),
      image: p('integer?', 'Number of a picture.', true),
      text: p('string', 'A sentence under the text.', true),
      who: p('string', '`guests`, `members` or empty for everybody. It holds for the lines below as well.', true),
    },
  },
  Menu: {
    about: 'A menu.',
    properties: {
      id: p('integer', 'Number.'),
      name: p('string', 'Name.'),
      places: p('string[]', 'Places of the theme where it stands; another language is written as `header@en`.'),
      items: p('MenuItem[]', 'Lines from the top.'),
    },
  },
  MenuInput: {
    about: 'A menu to create or change. Properties left out stay; a given list of items or places replaces the whole list.',
    properties: {
      name: p('string', 'Name; needed for a new menu.', true),
      places: p('string[]', 'Places of the theme.', true),
      items: p('MenuItem[]', 'Lines from the top.', true),
    },
  },
  MenuList: { about: 'Menus.', properties: { items: p('Menu[]', 'Menus.') } },
  Link: {
    about: 'A finished link of a menu.',
    properties: {
      label: p('string', 'Text.'),
      url: p('string', 'Address.'),
      blank: p('boolean', 'Whether it opens in a new tab.'),
      text: p('string', 'A sentence under the text.'),
      children: p('Link[]', 'Links below.'),
    },
  },
  LinkList: { about: 'Links of a place in the theme.', properties: { items: p('Link[]', 'Links.') } },
  Comment: {
    about: 'A comment.',
    properties: {
      id: p('integer', 'Number.'),
      entry: p('integer', 'Number of the entry.'),
      parent: p('integer?', 'Number of the comment it answers.'),
      author: p('string', 'Name of the person.'),
      content: p('string', 'Plain text.'),
      status: p('string', '`approved`, `pending`, `spam` or `trash`.'),
      created_at: p('date', 'When it was written.'),
      edited_at: p('date?', 'When it was corrected.'),
      email: p('string', 'Address of the person, for accounts that moderate.', true),
      url: p('string', 'Site of the person, for accounts that moderate.', true),
    },
  },
  CommentInput: {
    about: 'A new comment, signed with the account of the key.',
    properties: {
      entry: p('integer', 'Number of the entry.'),
      content: p('string', 'Plain text.'),
      parent: p('integer?', 'Number of the comment it answers.', true),
    },
  },
  CommentChange: {
    about: 'A change of a comment.',
    properties: {
      status: p('string', '`approved`, `pending`, `spam` or `trash`.', true),
      content: p('string', 'Corrected text.', true),
    },
  },
  CommentList: {
    about: 'A page of comments.',
    properties: {
      items: p('Comment[]', 'Comments, newest first.'),
      page: p('integer', 'This page.'),
      pages: p('integer', 'How many pages there are.'),
      total: p('integer', 'How many comments there are.'),
    },
  },
  AuthorList: { about: 'Authors.', properties: { items: p('Author[]', 'Authors.') } },
  FolderList: { about: 'Folders of the library.', properties: { items: p('Folder[]', 'Folders.') } },
  Event: {
    about: 'Something that has changed.',
    properties: {
      id: p('integer', 'Number, always growing.'),
      name: p(
        'string',
        '`content.published`, `content.updated`, `content.removed`, `menu.updated`, `settings.updated` or `media.replaced`.',
      ),
      data: p('map', 'What it was: for content the number, type, title, slug, language, url and version.'),
      at: p('date', 'When.'),
    },
  },
  Hook: {
    about: 'An address that hears about events.',
    properties: {
      id: p('string', 'Identifier.'),
      url: p('string', 'Address.'),
      event: p(
        'string',
        '`post.published`, `post.updated`, `post.removed`, `comment.created`, `form.sent`, `order.created`, `order.status` or `booking.made`.',
      ),
      created_at: p('date', 'When it was added.'),
    },
  },
  HookList: { about: 'All subscriptions.', properties: { items: p('Hook[]', 'Subscriptions.') } },
  HookInput: {
    about: 'A new subscription.',
    properties: {
      url: p('string', 'Address that begins with https://.'),
      event: p(
        'string',
        'Name of the event: `post.published`, `post.updated`, `post.removed`, `comment.created`, `form.sent`, `order.created`, `order.status`, `booking.made`, `order.refunded`, `stock.low`, `booking.cancelled`, `gift.paid`, `newsletter.joined`, `user.created` or `alarm.raised`.',
      ),
    },
  },
  HookSecret: {
    about: 'A subscription that has just been made.',
    properties: { id: p('string', 'Identifier.'), secret: p('string', 'Key of the signatures, shown once.') },
  },
  EventList: {
    about: 'Events after the given one.',
    properties: { items: p('Event[]', 'Events, oldest first.'), last: p('integer', 'Number to ask after next time.') },
  },
};
const paging = { page: p('integer', 'Page, from 1.'), per_page: p('integer', 'Items on a page, up to 100.') };
export const ROUTES: Route[] = [
  { method: 'GET', path: '/', name: 'site', about: 'Types, taxonomies and languages of the site.', key: 'none', answer: 'Site' },
  {
    method: 'GET',
    path: '/content/{type}',
    name: 'list',
    about: 'Entries of a type. Without a key only published ones.',
    key: 'none',
    query: {
      ...paging,
      search: p('string', 'Words to look for.'),
      term: p('integer', 'Number of a term.'),
      terms: p('string', 'Numbers of several terms with commas; entries that have any of them.'),
      author: p('integer', 'Number of an author.'),
      sort: p('string', '`date`, `title`, `position` or `updated`.'),
      order: p('string', '`desc` or `asc`.'),
      language: p('string', 'Code of a language.'),
      status: p('string', 'Another status, with a key.'),
    },
    answer: 'EntryList',
  },
  {
    method: 'GET',
    path: '/content/{type}/{key}',
    name: 'entry',
    about: 'One entry by its number or slug, with content and fields.',
    key: 'none',
    answer: 'Entry',
  },
  {
    method: 'POST',
    path: '/content/{type}',
    name: 'create',
    about: 'Adds an entry.',
    key: 'write',
    body: 'EntryInput',
    answer: 'Entry',
    status: 201,
  },
  {
    method: 'PATCH',
    path: '/content/{type}/{key}',
    name: 'update',
    about: 'Changes the given properties.',
    key: 'write',
    body: 'EntryInput',
    answer: 'Entry',
  },
  {
    method: 'DELETE',
    path: '/content/{type}/{key}',
    name: 'remove',
    about: 'Moves an entry to the trash.',
    key: 'write',
    answer: '',
    status: 204,
  },
  { method: 'GET', path: '/terms/{taxonomy}', name: 'terms', about: 'Terms of a taxonomy.', key: 'none', answer: 'TermList' },
  {
    method: 'POST',
    path: '/terms/{taxonomy}',
    name: 'addTerm',
    about: 'Adds a term.',
    key: 'write',
    body: 'TermInput',
    answer: 'Term',
    status: 201,
  },
  {
    method: 'PATCH',
    path: '/terms/{taxonomy}/{id}',
    name: 'changeTerm',
    about: 'Changes the given properties of a term.',
    key: 'write',
    body: 'TermInput',
    answer: 'Term',
  },
  {
    method: 'DELETE',
    path: '/terms/{taxonomy}/{id}',
    name: 'removeTerm',
    about: 'Deletes a term. Its entries stay.',
    key: 'write',
    answer: '',
    status: 204,
  },
  { method: 'GET', path: '/authors', name: 'authors', about: 'People who have published something.', key: 'none', answer: 'AuthorList' },
  {
    method: 'GET',
    path: '/media',
    name: 'media',
    about: 'Files of the library.',
    key: 'read',
    query: {
      ...paging,
      search: p('string', 'Words to look for.'),
      folder: p('integer', 'Number of a folder; 0 means files outside of folders.'),
    },
    answer: 'MediaList',
  },
  {
    method: 'POST',
    path: '/media',
    name: 'upload',
    about: 'Adds a file.',
    key: 'write',
    form: {
      file: p('file', 'The file.'),
      title: p('string', 'Title.', true),
      alt: p('string', 'Text that stands for a picture.', true),
      folder: p('integer', 'Number of a folder.', true),
    },
    answer: 'Media',
    status: 201,
  },
  {
    method: 'PATCH',
    path: '/media/{id}',
    name: 'describeMedia',
    about: 'Changes what is known about a file.',
    key: 'write',
    body: 'MediaInput',
    answer: 'Media',
  },
  {
    method: 'DELETE',
    path: '/media/{id}',
    name: 'removeMedia',
    about: 'Moves a file to the trash.',
    key: 'write',
    answer: '',
    status: 204,
  },
  {
    method: 'GET',
    path: '/navigation/{place}',
    name: 'navigation',
    about: 'Finished links of the menu that stands in a place of the theme.',
    key: 'none',
    query: { language: p('string', 'Code of a language.') },
    answer: 'LinkList',
  },
  { method: 'GET', path: '/menus', name: 'menus', about: 'Menus of the site, as they are edited.', key: 'read', answer: 'MenuList' },
  { method: 'GET', path: '/menus/{id}', name: 'menu', about: 'One menu.', key: 'read', answer: 'Menu' },
  {
    method: 'POST',
    path: '/menus',
    name: 'addMenu',
    about: 'Adds a menu.',
    key: 'write',
    body: 'MenuInput',
    answer: 'Menu',
    status: 201,
  },
  {
    method: 'PATCH',
    path: '/menus/{id}',
    name: 'changeMenu',
    about: 'Changes a menu.',
    key: 'write',
    body: 'MenuInput',
    answer: 'Menu',
  },
  { method: 'DELETE', path: '/menus/{id}', name: 'removeMenu', about: 'Deletes a menu.', key: 'write', answer: '', status: 204 },
  {
    method: 'GET',
    path: '/comments',
    name: 'comments',
    about: 'Comments. Without a key only approved ones under the given entry.',
    key: 'none',
    query: {
      ...paging,
      entry: p('integer', 'Number of the entry. Accounts that moderate may leave it out.'),
      status: p('string', 'Another status, for accounts that moderate.'),
    },
    answer: 'CommentList',
  },
  {
    method: 'POST',
    path: '/comments',
    name: 'comment',
    about: 'Writes a comment as the account of the key.',
    key: 'write',
    body: 'CommentInput',
    answer: 'Comment',
    status: 201,
  },
  {
    method: 'PATCH',
    path: '/comments/{id}',
    name: 'changeComment',
    about: 'Changes the status or the words of a comment.',
    key: 'write',
    body: 'CommentChange',
    answer: 'Comment',
  },
  {
    method: 'DELETE',
    path: '/comments/{id}',
    name: 'removeComment',
    about: 'Moves a comment to the trash.',
    key: 'write',
    answer: '',
    status: 204,
  },
  { method: 'GET', path: '/folders', name: 'folders', about: 'Folders of the library.', key: 'read', answer: 'FolderList' },
  {
    method: 'GET',
    path: '/events',
    name: 'events',
    about:
      'What has changed. With `Accept: text/event-stream` the connection stays open and events come as they happen; the header `Last-Event-ID` brings those missed, up to a week back. Otherwise a list.',
    key: 'none',
    query: { after: p('integer', 'Number of the last event you have.'), names: p('string', 'Names of events, separated by commas.') },
    answer: 'EventList',
  },
  {
    method: 'GET',
    path: '/hooks',
    name: 'hooks',
    about: 'Addresses that hear about what happens. Needs an account that may change settings.',
    key: 'read',
    answer: 'HookList',
  },
  {
    method: 'POST',
    path: '/hooks',
    name: 'subscribe',
    about:
      'Sends every event of a kind to an address, signed with the returned secret in `X-Pressa-Signature`. An answer `410` ends the subscription.',
    key: 'write',
    body: 'HookInput',
    answer: 'HookSecret',
    status: 201,
  },
  { method: 'DELETE', path: '/hooks/{id}', name: 'unsubscribe', about: 'Ends a subscription.', key: 'write', answer: '', status: 204 },
  {
    method: 'GET',
    path: '/preview',
    name: 'preview',
    about:
      'An entry with the unsaved work of the person who has opened the preview. `/preview/events` sends it again after each change, as the event `preview`.',
    key: 'preview',
    query: { token: p('string', 'The pass from the address opened by the editor.') },
    answer: 'Entry',
  },
];

type Json = Record<string, unknown>;
export function schemaOf(kind: string): Json {
  if (kind.endsWith('?')) return { anyOf: [schemaOf(kind.slice(0, -1)), { type: 'null' }] };
  if (kind.endsWith('[]')) return { type: 'array', items: schemaOf(kind.slice(0, -2)) };
  const map = /^map<(.+)>$/.exec(kind)?.[1];
  if (map) return { type: 'object', additionalProperties: schemaOf(map) };
  if (SHAPES[kind]) return { $ref: `#/components/schemas/${kind}` };
  return kind === 'date'
    ? { type: 'string', format: 'date-time' }
    : kind === 'html'
      ? { type: 'string' }
      : kind === 'file'
        ? { type: 'string', format: 'binary' }
        : kind === 'map'
          ? { type: 'object', additionalProperties: true }
          : kind === 'any'
            ? {}
            : { type: kind };
}
const objectOf = (properties: Record<string, Property>): Json => ({
  type: 'object',
  properties: Object.fromEntries(
    Object.entries(properties).map(([name, { kind, about }]) => {
      const schema = schemaOf(kind);
      return [name, '$ref' in schema ? schema : { ...schema, description: about }];
    }),
  ),
  required: Object.entries(properties)
    .filter(([, property]) => !property.rare)
    .map(([name]) => name),
});
/** The API in the OpenAPI 3.1 format, for tools that make clients and try requests. */
export function openapi(address = siteUrl('/api/v1')): Json {
  const paths: Record<string, Json> = {};
  for (const route of ROUTES) {
    const inPath = [...route.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
      name,
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    const inQuery = Object.entries(route.query ?? {}).map(([name, { kind, about }]) => ({
      name,
      in: 'query',
      required: false,
      description: about,
      schema: schemaOf(kind),
    }));
    const content = route.body
      ? { 'application/json': { schema: schemaOf(route.body) } }
      : route.form
        ? { 'multipart/form-data': { schema: objectOf(route.form) } }
        : null;
    (paths[route.path] ??= {})[route.method.toLowerCase()] = {
      operationId: route.name,
      summary: route.about,
      parameters: [...inPath, ...inQuery],
      ...(content ? { requestBody: { required: true, content } } : {}),
      security: route.key === 'none' ? [{}, { key: [] }] : [{ key: [] }],
      responses: {
        [route.status ?? 200]: {
          description: route.answer ? SHAPES[route.answer].about : 'Done.',
          ...(route.answer
            ? {
                content: {
                  'application/json': { schema: schemaOf(route.answer) },
                  ...(route.name === 'events' ? { 'text/event-stream': { schema: { type: 'string' } } } : {}),
                },
              }
            : {}),
        },
        default: { description: 'An error.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Pressa', version: VERSION, description: 'Without a key only published content is given.' },
    servers: [{ url: address }],
    paths,
    components: {
      securitySchemes: { key: { type: 'http', scheme: 'bearer', description: 'A key from the Security screen of an account.' } },
      schemas: {
        ...Object.fromEntries(
          Object.entries(SHAPES).map(([name, { about, properties }]) => [name, { description: about, ...objectOf(properties) }]),
        ),
        Error: { type: 'object', properties: { error: { type: 'string' } }, required: ['error'] },
      },
    },
  };
}
