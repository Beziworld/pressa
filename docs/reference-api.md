<!-- Written by `npm run reference`. Change src/core/api-description.ts instead. -->
# REST reference

Addresses begin with `/api/v1`. The same list in the OpenAPI 3.1 format is at `/api/v1/openapi.json` of every site. How keys and permissions work is in [REST, GraphQL and MCP](api.md).

A kind with `?` may be null, and one with `[]` is a list. `map<Term[]>` is an object whose values are lists of terms.

## Requests

### `GET /`

Types, taxonomies and languages of the site.

- Key: not needed.
- Answer: [Site](#site).

### `GET /content/{type}`

Entries of a type. Without a key only published ones.

- Key: not needed.
- Answer: [EntryList](#entrylist).

| Name | Kind | About |
| --- | --- | --- |
| `page` | `integer` | Page, from 1. |
| `per_page` | `integer` | Items on a page, up to 100. |
| `search` | `string` | Words to look for. |
| `term` | `integer` | Number of a term. |
| `terms` | `string` | Numbers of several terms with commas; entries that have any of them. |
| `author` | `integer` | Number of an author. |
| `sort` | `string` | `date`, `title`, `position` or `updated`. |
| `order` | `string` | `desc` or `asc`. |
| `language` | `string` | Code of a language. |
| `status` | `string` | Another status, with a key. |

### `GET /content/{type}/{key}`

One entry by its number or slug, with content and fields.

- Key: not needed.
- Answer: [Entry](#entry).

### `POST /content/{type}`

Adds an entry.

- Key: needed, with the right to write.
- Answer: [Entry](#entry), status 201.
- Body: [EntryInput](#entryinput) as JSON.

### `PATCH /content/{type}/{key}`

Changes the given properties.

- Key: needed, with the right to write.
- Answer: [Entry](#entry).
- Body: [EntryInput](#entryinput) as JSON.

### `DELETE /content/{type}/{key}`

Moves an entry to the trash.

- Key: needed, with the right to write.
- Answer: empty, status 204.

### `GET /terms/{taxonomy}`

Terms of a taxonomy.

- Key: not needed.
- Answer: [TermList](#termlist).

### `POST /terms/{taxonomy}`

Adds a term.

- Key: needed, with the right to write.
- Answer: [Term](#term), status 201.
- Body: [TermInput](#terminput) as JSON.

### `PATCH /terms/{taxonomy}/{id}`

Changes the given properties of a term.

- Key: needed, with the right to write.
- Answer: [Term](#term).
- Body: [TermInput](#terminput) as JSON.

### `DELETE /terms/{taxonomy}/{id}`

Deletes a term. Its entries stay.

- Key: needed, with the right to write.
- Answer: empty, status 204.

### `GET /authors`

People who have published something.

- Key: not needed.
- Answer: [AuthorList](#authorlist).

### `GET /media`

Files of the library.

- Key: needed.
- Answer: [MediaList](#medialist).

| Name | Kind | About |
| --- | --- | --- |
| `page` | `integer` | Page, from 1. |
| `per_page` | `integer` | Items on a page, up to 100. |
| `search` | `string` | Words to look for. |
| `folder` | `integer` | Number of a folder; 0 means files outside of folders. |

### `POST /media`

Adds a file.

- Key: needed, with the right to write.
- Answer: [Media](#media), status 201.

Fields of the form:

| Name | Kind | About |
| --- | --- | --- |
| `file` | `file` | The file. |
| `title` | `string` | Title. |
| `alt` | `string` | Text that stands for a picture. |
| `folder` | `integer` | Number of a folder. |

### `PATCH /media/{id}`

Changes what is known about a file.

- Key: needed, with the right to write.
- Answer: [Media](#media).
- Body: [MediaInput](#mediainput) as JSON.

### `DELETE /media/{id}`

Moves a file to the trash.

- Key: needed, with the right to write.
- Answer: empty, status 204.

### `GET /navigation/{place}`

Finished links of the menu that stands in a place of the theme.

- Key: not needed.
- Answer: [LinkList](#linklist).

| Name | Kind | About |
| --- | --- | --- |
| `language` | `string` | Code of a language. |

### `GET /menus`

Menus of the site, as they are edited.

- Key: needed.
- Answer: [MenuList](#menulist).

### `GET /menus/{id}`

One menu.

- Key: needed.
- Answer: [Menu](#menu).

### `POST /menus`

Adds a menu.

- Key: needed, with the right to write.
- Answer: [Menu](#menu), status 201.
- Body: [MenuInput](#menuinput) as JSON.

### `PATCH /menus/{id}`

Changes a menu.

- Key: needed, with the right to write.
- Answer: [Menu](#menu).
- Body: [MenuInput](#menuinput) as JSON.

### `DELETE /menus/{id}`

Deletes a menu.

- Key: needed, with the right to write.
- Answer: empty, status 204.

### `GET /comments`

Comments. Without a key only approved ones under the given entry.

- Key: not needed.
- Answer: [CommentList](#commentlist).

| Name | Kind | About |
| --- | --- | --- |
| `page` | `integer` | Page, from 1. |
| `per_page` | `integer` | Items on a page, up to 100. |
| `entry` | `integer` | Number of the entry. Accounts that moderate may leave it out. |
| `status` | `string` | Another status, for accounts that moderate. |

### `POST /comments`

Writes a comment as the account of the key.

- Key: needed, with the right to write.
- Answer: [Comment](#comment), status 201.
- Body: [CommentInput](#commentinput) as JSON.

### `PATCH /comments/{id}`

Changes the status or the words of a comment.

- Key: needed, with the right to write.
- Answer: [Comment](#comment).
- Body: [CommentChange](#commentchange) as JSON.

### `DELETE /comments/{id}`

Moves a comment to the trash.

- Key: needed, with the right to write.
- Answer: empty, status 204.

### `GET /folders`

Folders of the library.

- Key: needed.
- Answer: [FolderList](#folderlist).

### `GET /events`

What has changed. With `Accept: text/event-stream` the connection stays open and events come as they happen; the header `Last-Event-ID` brings those missed, up to a week back. Otherwise a list.

- Key: not needed.
- Answer: [EventList](#eventlist).

| Name | Kind | About |
| --- | --- | --- |
| `after` | `integer` | Number of the last event you have. |
| `names` | `string` | Names of events, separated by commas. |

### `GET /hooks`

Addresses that hear about what happens. Needs an account that may change settings.

- Key: needed.
- Answer: [HookList](#hooklist).

### `POST /hooks`

Sends every event of a kind to an address, signed with the returned secret in `X-Pressa-Signature`. An answer `410` ends the subscription.

- Key: needed, with the right to write.
- Answer: [HookSecret](#hooksecret), status 201.
- Body: [HookInput](#hookinput) as JSON.

### `DELETE /hooks/{id}`

Ends a subscription.

- Key: needed, with the right to write.
- Answer: empty, status 204.

### `GET /preview`

An entry with the unsaved work of the person who has opened the preview. `/preview/events` sends it again after each change, as the event `preview`.

- Key: the pass of a preview.
- Answer: [Entry](#entry).

| Name | Kind | About |
| --- | --- | --- |
| `token` | `string` | The pass from the address opened by the editor. |

## Shapes

### Site

The site and what it holds.

| Name | Kind | About |
| --- | --- | --- |
| `title` | `string` | Name of the site. |
| `tagline` | `string` | Its short description. |
| `url` | `string` | Address of the front page. |
| `languages` | `string[]` | Codes of languages, the main one first. |
| `types` | `ContentType[]` | Types of content. |
| `taxonomies` | `Taxonomy[]` | Ways of sorting content. |

### ContentType

A type of content.

| Name | Kind | About |
| --- | --- | --- |
| `name` | `string` | Name used in addresses. |
| `label` | `string` | Name for people. |
| `taxonomies` | `string[]` | Names of its taxonomies. |

### Taxonomy

A taxonomy.

| Name | Kind | About |
| --- | --- | --- |
| `name` | `string` | Name used in addresses. |
| `label` | `string` | Name for people. |

### Author

A person who has published something.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `integer` | Number. |
| `name` | `string` | Name shown to readers. |
| `slug` | `string` | Part of the address. |
| `bio` | `string` | About the person. |
| `job` | `string` | Position or field of work. |
| `links` | `string[]` | Addresses of the person elsewhere. |
| `url` | `string` | Page of the author. |

### AuthorName

Author of an entry.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `integer` | Number. |
| `name` | `string` | Name shown to readers. |

### Term

A category, a tag or another term.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `integer` | Number. |
| `name` | `string` | Name. |
| `slug` | `string` | Part of the address. |
| `description` | `string` | Description. |
| `parent` | `integer?` | Number of the parent. |
| `taxonomy` | `string` | Name of the taxonomy. |
| `language` | `string` | Code of the language. |
| `url` | `string` | Page of the term. |

### Media

A file of the library.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `integer` | Number. |
| `url` | `string` | Address of the file. |
| `title` | `string` | Title. |
| `alt` | `string` | Text that stands for a picture. |
| `type` | `string` | MIME type. |
| `width` | `integer?` | Width of a picture in pixels. |
| `height` | `integer?` | Height of a picture in pixels. |
| `folder` | `integer?` | Number of the folder. |
| `ai` | `string` | `made` when a program has made it, `changed` when it was changed with one, otherwise empty. |

### Folder

A folder of the library.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `integer` | Number. |
| `name` | `string` | Name. |
| `parent` | `integer?` | Number of the parent. |
| `files` | `integer` | How many files it holds. |

### Entry

An entry: a post, a page or another type of content.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `integer` | Number. |
| `type` | `string` | Type of content. |
| `status` | `string` | `publish`, `future`, `draft`, `pending`, `revise`, `private` or `trash`. |
| `title` | `string` | Title. |
| `slug` | `string` | Part of the address. |
| `language` | `string` | Code of the language. |
| `protected` | `boolean` | Closed with a password or for some people only. |
| `published_at` | `date?` | When it was published. |
| `expires_at` | `date?` | When it goes away. |
| `updated_at` | `date` | Last change. |
| `parent` | `integer?` | Number of the parent. |
| `version` | `integer` | Raised by each save. |
| `url` | `string` | Address on the site. |
| `excerpt` | `string` | Short description. |
| `author` | `AuthorName?` | Author. |
| `authors` | `AuthorName[]` | Everybody who signs the entry, the author first. |
| `image` | `Media?` | Main picture. |
| `terms` | `map<Term[]>` | Terms by the name of the taxonomy. |
| `translations` | `map<integer>` | Numbers of translations by the code of the language. |
| `content` | `html?` | HTML as visitors get it; null when the entry is protected. Not on lists. |
| `fields` | `map` | Custom fields. Not on lists. |
| `source` | `html?` | Text of the editor, for accounts that may edit the entry. Not on lists. |
| `unsaved` | `boolean` | Whether a preview shows work that has not been saved. Only in a preview. |
| `changed_at` | `date` | When the shown text was written. Only in a preview. |

### EntryInput

Properties of an entry to create or change. Those left out stay as they are.

| Name | Kind | About |
| --- | --- | --- |
| `title` | `string` | Title. |
| `slug` | `string` | Part of the address. |
| `content` | `html` | Text as HTML. |
| `excerpt` | `string` | Short description. |
| `status` | `string` | `publish`, `draft`, `pending`, `revise` or `private`. |
| `password` | `string` | Password that opens the entry. |
| `closed` | `string` | Rule of who may read it. |
| `template` | `string` | Template of the page. |
| `image` | `integer?` | Number of the main picture. |
| `parent` | `integer?` | Number of the parent. |
| `author` | `integer?` | Number of the author. |
| `comments_open` | `boolean` | Whether people may comment. |
| `published_at` | `date` | Date of publication. |
| `expires_at` | `date?` | When it goes away. |
| `language` | `string` | Language, only for a new entry. |
| `translates` | `integer` | Number of the entry it translates, only for a new one. |
| `terms` | `map<integer[]>` | Numbers of terms by the name of the taxonomy. |
| `fields` | `map` | Custom fields. |
| `version` | `integer` | The version you have read. When somebody has saved a newer one, the answer is 409. |

### EntryList

A page of a list.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Entry[]` | Entries without content and fields. |
| `page` | `integer` | This page. |
| `pages` | `integer` | How many pages there are. |
| `total` | `integer` | How many entries there are. |

### MediaList

A page of the library.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Media[]` | Files. |
| `page` | `integer` | This page. |
| `pages` | `integer` | How many pages there are. |
| `total` | `integer` | How many files there are. |

### TermList

Terms of a taxonomy.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Term[]` | Terms. |

### TermInput

Properties of a term to create or change. Those left out stay as they are.

| Name | Kind | About |
| --- | --- | --- |
| `name` | `string` | Name; needed for a new term. |
| `slug` | `string` | Part of the address. |
| `description` | `string` | Description. |
| `parent` | `integer?` | Number of the parent, where terms form a tree. |
| `language` | `string` | Code of the language. |
| `translates` | `integer?` | Number of the term it translates. |

### MediaInput

What is known about a file. Properties left out stay as they are.

| Name | Kind | About |
| --- | --- | --- |
| `title` | `string` | Title. |
| `alt` | `string` | Text that stands for a picture. |
| `caption` | `string` | Caption shown under it. |
| `credit` | `string` | Author. |
| `license` | `string` | Licence. |
| `source_url` | `string` | Where it comes from. |
| `folder` | `integer?` | Number of the folder; 0 takes the file out of folders. |
| `ai` | `string` | `made`, `changed` or empty. |

### MenuItem

A line of a menu. It belongs to the nearest line above with a smaller depth.

| Name | Kind | About |
| --- | --- | --- |
| `kind` | `string` | `post`, `term` or `url`. |
| `ref` | `integer?` | Number of the entry or the term. |
| `url` | `string` | Address, for the kind `url`. |
| `label` | `string` | Text; when empty, the title of the entry or the name of the term. |
| `blank` | `boolean` | Whether it opens in a new tab. |
| `depth` | `integer` | Level from 0 to 3. |
| `wide` | `boolean` | Whether lines below open as a wide panel with columns. |
| `image` | `integer?` | Number of a picture. |
| `text` | `string` | A sentence under the text. |
| `who` | `string` | `guests`, `members` or empty for everybody. It holds for the lines below as well. |

### Menu

A menu.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `integer` | Number. |
| `name` | `string` | Name. |
| `places` | `string[]` | Places of the theme where it stands; another language is written as `header@en`. |
| `items` | `MenuItem[]` | Lines from the top. |

### MenuInput

A menu to create or change. Properties left out stay; a given list of items or places replaces the whole list.

| Name | Kind | About |
| --- | --- | --- |
| `name` | `string` | Name; needed for a new menu. |
| `places` | `string[]` | Places of the theme. |
| `items` | `MenuItem[]` | Lines from the top. |

### MenuList

Menus.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Menu[]` | Menus. |

### Link

A finished link of a menu.

| Name | Kind | About |
| --- | --- | --- |
| `label` | `string` | Text. |
| `url` | `string` | Address. |
| `blank` | `boolean` | Whether it opens in a new tab. |
| `text` | `string` | A sentence under the text. |
| `children` | `Link[]` | Links below. |

### LinkList

Links of a place in the theme.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Link[]` | Links. |

### Comment

A comment.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `integer` | Number. |
| `entry` | `integer` | Number of the entry. |
| `parent` | `integer?` | Number of the comment it answers. |
| `author` | `string` | Name of the person. |
| `content` | `string` | Plain text. |
| `status` | `string` | `approved`, `pending`, `spam` or `trash`. |
| `created_at` | `date` | When it was written. |
| `edited_at` | `date?` | When it was corrected. |
| `email` | `string` | Address of the person, for accounts that moderate. |
| `url` | `string` | Site of the person, for accounts that moderate. |

### CommentInput

A new comment, signed with the account of the key.

| Name | Kind | About |
| --- | --- | --- |
| `entry` | `integer` | Number of the entry. |
| `content` | `string` | Plain text. |
| `parent` | `integer?` | Number of the comment it answers. |

### CommentChange

A change of a comment.

| Name | Kind | About |
| --- | --- | --- |
| `status` | `string` | `approved`, `pending`, `spam` or `trash`. |
| `content` | `string` | Corrected text. |

### CommentList

A page of comments.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Comment[]` | Comments, newest first. |
| `page` | `integer` | This page. |
| `pages` | `integer` | How many pages there are. |
| `total` | `integer` | How many comments there are. |

### AuthorList

Authors.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Author[]` | Authors. |

### FolderList

Folders of the library.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Folder[]` | Folders. |

### Event

Something that has changed.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `integer` | Number, always growing. |
| `name` | `string` | `content.published`, `content.updated`, `content.removed`, `menu.updated`, `settings.updated` or `media.replaced`. |
| `data` | `map` | What it was: for content the number, type, title, slug, language, url and version. |
| `at` | `date` | When. |

### Hook

An address that hears about events.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `string` | Identifier. |
| `url` | `string` | Address. |
| `event` | `string` | `post.published`, `post.updated`, `post.removed`, `comment.created`, `form.sent`, `order.created`, `order.status` or `booking.made`. |
| `created_at` | `date` | When it was added. |

### HookList

All subscriptions.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Hook[]` | Subscriptions. |

### HookInput

A new subscription.

| Name | Kind | About |
| --- | --- | --- |
| `url` | `string` | Address that begins with https://. |
| `event` | `string` | Name of the event: `post.published`, `post.updated`, `post.removed`, `comment.created`, `form.sent`, `order.created`, `order.status`, `booking.made`, `order.refunded`, `stock.low`, `booking.cancelled`, `gift.paid`, `newsletter.joined`, `user.created` or `alarm.raised`. |

### HookSecret

A subscription that has just been made.

| Name | Kind | About |
| --- | --- | --- |
| `id` | `string` | Identifier. |
| `secret` | `string` | Key of the signatures, shown once. |

### EventList

Events after the given one.

| Name | Kind | About |
| --- | --- | --- |
| `items` | `Event[]` | Events, oldest first. |
| `last` | `integer` | Number to ask after next time. |
