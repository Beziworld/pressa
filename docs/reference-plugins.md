<!-- Written by `npm run reference` from the types in the code. -->
# Reference for plugins and themes

How to begin is in [Plugins](plugins.md) and [Themes](themes.md). What stays the same in every 1.x is in [Compatibility](compatibility.md).

## Plugins installed in the panel

`definePlugin` takes:

| Name | Kind | About |
| --- | --- | --- |
| `slug` | `string` |  |
| `name` | `string` |  |
| `version` | `string` |  |
| `author` | `string` |  |
| `description` | `string` |  |
| `homepage` | `string` |  |
| `license` | `string` |  |
| `pressa` | `string` | Versions of Pressa the plugin works with, such as `>=1.0 <2`. |
| `needs` | `PackageNeeds` |  |
| `provides` | `string[]` |  |
| `settings` | `{ title: string; help?: string; fields: Field[]; }[]` |  |
| `tables` | `Record<string, TableDefinition>` |  |
| `register` | `(api: BoxApi) => void \| Promise<void>` |  |
| `migrate` | `(from: string, api: BoxApi) => void \| Promise<void>` | Runs once after an update from an earlier version. |

`register` gets `api`:

| Name | Kind | About |
| --- | --- | --- |
| `site` | `{ url: string; language: string; name: string; }` |  |
| `settings` | `() => Record<string, any>` |  |
| `saveSettings` | `(values: Record<string, unknown>) => Promise<void>` |  |
| `changed` | `() => Promise<void>` | Pages kept for visitors are made again. After actions of a screen, tasks and jobs that changed data it happens by itself. |
| `addAction` | `(name: string, run: (...args: any[]) => unknown) => void` |  |
| `addFilter` | `(name: string, run: (value: any, ...rest: any[]) => any, priority?: number) => void` |  |
| `addShortcode` | `(name: string, run: (attributes: Record<string, string>, content: string, post: BoxPost \| null) => Html) => void` |  |
| `addBlock` | `(block: { name: string; label: string; icon?: string; category?: string; description?: string; keywords?: string; fields?: Field[]; render: (attributes: Record<string, any>, post: BoxPost \| null) => Html; }) => void` |  |
| `addScreen` | `(screen: BoxScreen) => void` |  |
| `addRoute` | `(path: string, run: (context: { request: Request; url: URL; user: BoxUser \| null; address: string; }) => Response \| Promise<Response>, options?: { foreign?: boolean; }) => void` | Answers at `/pressa/<plugin>/<path>`. |
| `schedule` | `(name: string, label: string, cron: string, run: () => unknown) => void` | A periodic task, with the time written as in cron: `0 3 * * *`. Needs `schedule`. |
| `handleJob` | `(kind: string, run: (job: { id: number; data: any; state: Record<string, any>; until: number; report: (done: number, total: number) => Promise<void>; }) => unknown) => void` | A long work in parts: return `{ more: true, state }` to go on, or a sentence when it is done. Needs `schedule`. |
| `addJob` | `(kind: string, label: string, data?: unknown) => Promise<number>` |  |
| `addPostFields` | `(title: string, fields: Field[], where?: { types?: string[]; template?: string; }) => void` |  |
| `addType` | `(type: Record<string, unknown>) => void` |  |
| `addTaxonomy` | `(item: Record<string, unknown>) => void` |  |
| `addCapability` | `(item: { name: string; label: string; help?: string; }) => void` |  |
| `addPostAction` | `(action: { name: string; label: string; run: (post: BoxPost, user: BoxUser) => string \| Promise<string>; }) => void` |  |
| `addCommand` | `(command: { name: string; label: string; words?: string; icon?: string; capability?: string; url?: string; run?: (user: BoxUser) => string \| Promise<string>; }) => void` | A command in the search of the panel (Ctrl+K). It opens `url` or carries out `run`, which returns what to say. |
| `addWidget` | `(widget: { type: string; label: string; fields?: Field[]; render: (settings: Record<string, any>, path: string) => Html; }) => void` |  |
| `addTile` | `(tile: { name: string; label: string; column?: 'main' \| 'side'; capability?: string; render: (context: { user: BoxUser; }) => Html; }) => void` | A tile on the start screen of the panel. |
| `addLivePart` | `(name: string, run: (visit: { user: BoxUser \| null; path: string; }, argument: string) => Html) => void` | A small part of pages that differs from person to person. The page around it stays in the memory. |
| `livePart` | `(name: string, before?: string, argument?: string) => string` | The place of such a part, for HTML of blocks and shortcodes. `before` is shown until the part comes. |
| `addTool` | `(tool: { name: string; title: string; description: string; input?: { properties: Record<string, unknown>; required?: string[]; }; writes?: boolean; destructive?: boolean; capability?: string; run: (args: Record<string, any>, context: { user: BoxUser \| null; }) => unknown; }) => void` | A tool for AI assistants. Its name gets the slug of the plugin in front. Needs `tools`. |
| `notice` | `(notice: { type: 'error' \| 'warning' \| 'success' \| 'info'; text: string; link?: { screen: string; label: string; }; } \| null) => Promise<void>` | A short message for people who manage plugins. Null removes it. |
| `onEvent` | `(run: (event: string, data: Record<string, any>) => unknown) => void` | Hears of events named in `needs.events`, whichever plugin they come from. |
| `addChannel` | `(name: string, run: (data: any) => unknown) => void` | Says how messages of a kind reach another system. An error means another try later; return `{ refused: 'why' }` when trying again cannot help. |
| `send` | `(channel: string, label: string, data: unknown) => Promise<number>` | Writes a message down and sends it, again and again for three days when the other side does not answer. |
| `terms` | `{ list: (taxonomy: string, language?: string) => Promise<BoxTerm[]>; of: (post: number) => Promise<BoxTerm[]>; save: (data: Partial<BoxTerm>, id?: number) => Promise<BoxTerm>; assign: (post: number, taxonomy: string, ids: number[]) => Promise<void>; remove: (id: number) => Promise<void>; }` |  |
| `media` | `{ list: (query?: { search?: string; kind?: string; page?: number; perPage?: number; }) => Promise<{ items: BoxMedia[]; total: number; pages: number; }>; get: (id: number) => Promise<BoxMedia \| null>; add: (name: string, data: string \| Uint8Array, about?: { alt?: string; title?: string; caption?: string; }) => Promise<BoxMedia>; update: (id: number, data: { alt?: string; title?: string; caption?: string; }) => Promise<BoxMedia>; }` |  |
| `comments` | `{ list: (query?: { post?: number; status?: BoxComment['status']; page?: number; perPage?: number; }) => Promise<{ items: BoxComment[]; total: number; pages: number; }>; add: (data: { post_id: number; author: string; email: string; content: string; parent_id?: number; }) => Promise<BoxComment>; setStatus: (id: number, status: BoxComment['status']) => Promise<void>; remove: (id: number) => Promise<void>; }` |  |
| `posts` | `{ list: (query?: { type?: string \| string[]; search?: string; term?: number; page?: number; perPage?: number; order?: string; status?: string; }) => Promise<{ items: BoxPost[]; total: number; pages: number; }>; get: (id: number) => Promise<BoxPost \| null>; save: (data: Record<string, unknown>, id?: number) => Promise<BoxPost>; }` |  |
| `records` | `{ add: (kind: string, data: unknown, ref?: string) => Promise<number>; list: (kind: string, options?: { ref?: string; since?: string; page?: number; perPage?: number; }) => Promise<{ id: number; ref: string; data: any; created_at: string; }[]>; count: (kind: string, options?: { ref?: string; since?: string; }) => Promise<number>; remove: (id: number) => Promise<void>; prune: (kind: string, before: string) => Promise<void>; }` |  |
| `table` | `(name: string) => BoxTable` |  |
| `files` | `{ read: (name: string) => Promise<Uint8Array \| null>; write: (name: string, data: string \| Uint8Array) => Promise<void>; list: () => Promise<string[]>; remove: (name: string) => Promise<void>; }` | Own files of the plugin. Needs `files`. |
| `users` | `() => Promise<(BoxUser & { email: string; })[]>` |  |
| `sendMail` | `(message: { to: string; subject: string; html: string; text?: string; replyTo?: string; }) => Promise<void>` |  |
| `t` | `(text: string, values?: Record<string, unknown>) => string` | The text in the language of the page, from the files `lang/xx.json` of the plugin. |
| `escape` | `(text: unknown) => string` |  |

Actions it can hear: `post.saved`, `post.published`, `post.trashed`, `post.deleted`, `term.saved`, `term.deleted`, `comment.created`, `comment.status`, `comment.deleted`, `media.added`, `media.replaced`, `media.deleted`, `menu.saved`, `theme.switched`, `update.installed`, `user.created`, `user.updated`, `user.login`, `user.deleted`, `plugin.activated`, `plugin.deactivated`, and those of other plugins named `plugin:event`.

Filters it can take part in: `content`, `title`, `block.html`, `entry.card`, `list.before`, `excerpt`, `document.title`, `robots`, `sitemap`, `comment.status`, `menu.items`, `list.params`, `seo.graph`, `cache.page`, `post.data`, `report.rows`, `head` (with `scripts`), `body.start` (with `scripts`), `footer` (with `scripts`).

What such a plugin may ask for in `needs`:

| Name | Kind | About |
| --- | --- | --- |
| `network` | `string[]` |  |
| `mail` | `boolean` |  |
| `files` | `boolean` |  |
| `schedule` | `boolean` |  |
| `accounts` | `boolean` |  |
| `content` | `boolean` | Reading drafts, writing entries and categories. |
| `media` | `boolean` | Adding files to the library and changing their descriptions. |
| `comments` | `boolean` | Reading comments that wait and moderating them. |
| `events` | `string[]` | Events the plugin hears of, such as `order.created`. They carry data of people. |
| `tools` | `boolean` | Tools for AI assistants. |
| `scripts` | `boolean` | Scripts and styles of its own on the pages of the site. |

## Plugins in the code of the site

| Name | Kind | About |
| --- | --- | --- |
| `slug` | `string` |  |
| `name` | `string` |  |
| `version` | `string` |  |
| `author` | `string` |  |
| `description` | `string` |  |
| `needs` | `Needs` | What the plugin uses beyond the content of the site; anything else is refused. |
| `liveOnly` | `boolean` | Talks to other systems on behalf of the live site, so it rests in a test copy. |
| `scripts` | `string[] \| ((settings: Record<string, any>) => string[])` | Addresses of other servers whose scripts the plugin puts on the site. A function gets the saved settings. |
| `keepsPolicy` | `boolean` | Says that scripts on its screens carry the key from `panelScript`, so the panel keeps its protection while the plugin runs. |
| `provides` | `string[]` | What the plugin takes care of: `backup`, `consent`, `mail`, `login`, `seo`, `cache`, `analytics` or a name of its own. Two active plugins with the same entry are pointed out to the owner. |
| `settings` | `{ title: string; help?: string; fields: Field[]; }[]` |  |
| `tables` | `Record<string, TableDefinition>` | Tables of its own, made and extended by the site; read and write them with `api.table()`. |
| `options` | `string[]` | Names of options the plugin keeps besides its settings, so that they can be removed with its data. |
| `register` | `(api: PluginApi) => void` |  |

`register` and `setup` of a theme get `api`:

| Name | Kind | About |
| --- | --- | --- |
| `slug` | `string` |  |
| `settings` | `() => Record<string, any>` | Saved settings; on the public site texts come in the language of the page. |
| `saveSettings` | `(values: Record<string, any>) => Promise<void>` |  |
| `addAction` | `<K extends keyof Actions & string>(name: K, run: (...args: Actions[K]) => unknown, priority?: number) => void` |  |
| `addFilter` | `<K extends keyof Filters & string>(name: K, run: (...args: Filters[K]) => Filters[K][0] \| Promise<Filters[K][0]>, priority?: number) => void` |  |
| `addShortcode` | `(name: string, run: Shortcode) => void` |  |
| `addWidget` | `(widget: Omit<Widget, 'owner'>) => void` |  |
| `addBlock` | `(block: Omit<Block, 'owner'>) => void` | A server-rendered block in the content editor. |
| `addScreen` | `(screen: Screen) => void` |  |
| `addTile` | `(tile: Tile) => void` | A tile on the start screen, which people can move and put away. |
| `addLivePart` | `(name: string, run: import('./live-parts.ts').LivePart) => void` | A small part of pages that differs from person to person. Place it with `livePart('slug/name')`; the page around it stays in the memory. |
| `addTool` | `(tool: Tool) => void` | Tool for AI assistants; its name gets the slug of the plugin in front. |
| `removeAction` | `<K extends keyof Actions & string>(name: K, run?: (...args: Actions[K]) => unknown) => void` |  |
| `removeFilter` | `<K extends keyof Filters & string>(name: K, run?: (...args: Filters[K]) => unknown) => void` |  |
| `doAction` | `typeof doAction` | Announces an own event, named `plugin:event`, to other plugins. |
| `applyFilters` | `typeof applyFilters` |  |
| `addRoute` | `(path: string, run: (context: RequestContext) => Response \| Promise<Response>, options?: { foreign?: boolean; whenFrozen?: boolean; }) => void` | Handles `/pressa/<plugin>/<path>` on the public site. A path such as `play/*` takes one more part of any content. |
| `addType` | `(type: ContentType) => void` |  |
| `addTaxonomy` | `(item: Taxonomy) => void` |  |
| `addPostFields` | `(title: string, fields: Field[], where?: { types?: string[]; template?: string; }) => void` | Extra fields in the entry editor, stored as custom fields. |
| `addPostAction` | `(action: PostAction) => void` |  |
| `addCommand` | `(command: PluginCommand) => void` | A command in the search of the panel. Operations on an entry are offered there by themselves when the entry is open. |
| `addStrings` | `(source: () => string[]) => void` | Texts from the settings that visitors see, offered on the translation screen. |
| `addCapability` | `(item: CapabilityInfo) => void` | A permission of the plugin, offered on the role screen. |
| `notice` | `(notice: PluginNotice \| null) => void` | A short plain message for the people who manage plugins, closed for good by each of them. Null removes it. |
| `schedule` | `(name: string, label: string, run: () => unknown) => Task` | A periodic task; the frequency is set on the result, as in `api.schedule('prune', 'Porządki', run).dailyAt('03:00')`. |
| `handleJob` | `(kind: string, run: JobRun, options?: { whenFrozen?: boolean; }) => void` | Says how a kind of long work is done. The work is started with `addJob` and goes on after a restart of the server. |
| `addJob` | `(kind: string, label: string, data?: unknown, user?: number \| null) => Promise<number>` |  |
| `addChannel` | `(name: string, send: import('./outbox.ts').Send) => void` | Says how messages of a kind reach another system. Throw `Refused` from `@/core/outbox` when trying again cannot help. |
| `send` | `(channel: string, label: string, data: unknown) => Promise<number>` | Writes a message down and sends it, again and again for three days when the other side does not answer. `label` tells the owner what it is. |
| `onEvent` | `(run: import('./happenings.ts').Listener) => void` | Hears about entries, comments, forms, orders and bookings in one form, whichever plugin they come from. |
| `dataDir` | `(...parts: string[]) => string` | Own folder for files, outside of the web root. Needs `files`. |
| `users` | `() => Promise<User[]>` | Accounts of the site, without passwords. Needs `accounts`. |
| `table` | `(name: string) => TableApi` | A table named in `tables`, without SQL. |
| `records` | `{ add: (kind: string, data: unknown, ref?: string) => Promise<number>; list: <T = any>(kind: string, options?: { ref?: string; since?: string; page?: number; perPage?: number; }) => Promise<PluginRecord<T>[]>; count: (kind: string, options?: { ref?: string; since?: string; }) => Promise<number>; remove: (id: number) => Promise<void>; prune: (kind: string, before: string) => Promise<void>; }` |  |

## Fields

Kinds: `text`, `textarea`, `number`, `range`, `email`, `url`, `secret`, `date`, `time`, `color`, `code`, `select`, `radio`, `checkbox`, `toggle`, `wysiwyg`, `image`, `file`, `gallery`, `link`, `post`, `relationship`, `term`, `user`, `group`, `repeater`, `flexible`, `computed`, `place`, `message`, `tab`.

| Name | Kind | About |
| --- | --- | --- |
| `name` | `string` |  |
| `label` | `string` |  |
| `type` | `FieldType` |  |
| `help` | `string` |  |
| `default` | `any` |  |
| `required` | `boolean` |  |
| `placeholder` | `string` |  |
| `options` | `Record<string, string>` |  |
| `min` | `number` |  |
| `max` | `number` |  |
| `step` | `number` |  |
| `postType` | `string` |  |
| `taxonomy` | `string` |  |
| `fields` | `Field[]` |  |
| `layouts` | `Layout[]` |  |
| `button` | `string` |  |
| `lines` | `Lines` | For a longer text with one thing in a line: the block editor shows every line as fields of its own. |
| `pick` | `string` | Kind of library files, such as `audio/`, that the block editor offers next to an address. |
| `inner` | `boolean` | For people who edit the entry only: the API never gives it to others. |
| `roles` | `string[]` | Roles that may change the field; empty for everybody who edits the entry. |
| `video` | `string` | Address of a short film that shows how to fill the field in. |
| `against` | `string[]` | For a colour: names of fields with backgrounds it is read on, or a colour itself. The panel shows the contrast. |
| `optional` | `boolean` | For a colour: it may be left empty. |
| `devices` | `boolean` | The value may differ on a tablet and a phone; `device` marks the places for those. |
| `device` | `'tablet' \| 'phone'` |  |
| `from` | `'filters' \| 'shown' \| 'sorts'` | In a block with a list of entries: what the choices come from; they depend on the chosen type of content. |
| `keep` | `boolean` | Keeps a choice that is not on the list now, such as a group of a plugin that is turned off, instead of taking the first one. |
| `formula` | `string` | For a computed field: a formula made of names of other fields, as in `formula.ts`. |
| `unit` | `string` | Printed after the value. |
| `css` | `string` | In settings of a theme: CSS variable that gets the value with its unit, for styles of the page and of the editor. |
| `mark` | `boolean` | In settings of a theme: the value stands on the page as `data-theme-<name>`, so styles can ask about it. |
| `mirror` | `string` | For a relation: name of the field on the other side, which is kept in step with this one. |
| `unique` | `boolean` | No other entry of the same type may have this value. |
| `pattern` | `string` | Shape of the value: a name from `PATTERNS`, or a mask where 9 is a digit, A a letter and X either. |
| `rule` | `string` | Formula that has to be true, such as `koniec >= poczatek`; `wrong` says what to correct. |
| `wrong` | `string` |  |
| `when` | `{ field: string; is: string[]; }` | The field is shown only while another field of the same level has one of these values. |

## Actions

An action tells that something has happened.

| Name | What it gives | About |
| --- | --- | --- |
| `site.ready` | `[ ]` | Plugins and the theme have started; runs once in a process and after a change of theme. |
| `post.saved` | `[ post: Post, previous: Post \| null, address?: string, changed?: string[] ]` | `address` is where a published entry was before this save. `changed` names the columns, `meta:` fields and `terms:` groups that are different now, or `*` for a new entry. |
| `post.published` | `[ post: Post ]` |  |
| `post.trashed` | `[ post: Post ]` | The entry as it was before it went to the trash. |
| `post.deleted` | `[ post: Post ]` |  |
| `term.saved` | `[ term: Term, previous: Term \| null ]` |  |
| `term.deleted` | `[ term: Term ]` |  |
| `comment.created` | `[ comment: Comment ]` |  |
| `comment.status` | `[ comment: Comment, previous: Comment['status'] ]` |  |
| `comment.deleted` | `[ comment: Comment ]` |  |
| `media.added` | `[ media: Media ]` |  |
| `media.replaced` | `[ media: Media ]` | The file has new content under the same address. |
| `media.deleted` | `[ media: Media ]` |  |
| `menu.saved` | `[ id: number ]` |  |
| `user.created` | `[ user: User ]` |  |
| `user.updated` | `[ user: User, previous: User ]` |  |
| `user.deleted` | `[ user: User ]` |  |
| `page.served` | `[ visit: { request: Request; url: URL; user: User \| null; address: string; status: number; type: string; } ]` | A visitor has got an answer of the site, also one kept in memory. Not called for the panel. |
| `option.saved` | `[ name: string, value: unknown, before?: unknown ]` |  |
| `plugin.activated` | `[ slug: string ]` |  |
| `plugin.deactivated` | `[ slug: string ]` |  |
| `user.login` | `[ user: User, address: string ]` |  |
| `user.login_failed` | `[ login: string, address: string ]` |  |
| `theme.switched` | `[ slug: string ]` |  |
| `type.renamed` | `[ kind: 'type' \| 'taxonomy', from: string, to: string ]` | A type of content or a taxonomy made in the panel has another technical name; everything the core keeps has followed. |
| `update.installed` | `[ version: string, previous: string ]` |  |
| `personal.erase` | `[ email: string, removed: (count: number) => void ]` | Removes what a plugin keeps about a person and reports how many items were removed. |

## Filters

A filter gets a value and returns it, changed or not.

| Name | What it gets | About |
| --- | --- | --- |
| `post.data` | `[ value: PostInput, previous: Post \| null ]` | Input of an entry before it is checked, cleaned and saved. |
| `query.args` | `[ value: QueryArgs ]` | Conditions of every list of entries, on the site and in the panel. |
| `permalink` | `[ value: string, post: Post ]` |  |
| `menu.items` | `[ value: MenuNode[], location: string ]` |  |
| `block.html` | `[ value: string, name: string, post: Post \| null ]` |  |
| `upload` | `[ value: { name: string; bytes: Buffer; } ]` | File before it is checked and stored. |
| `admin.menu` | `[ value: NavGroup[], user: User ]` |  |
| `admin.head` | `[ value: string, user: User ]` |  |
| `admin.footer` | `[ value: string, user: User ]` |  |
| `content` | `[ value: string, post: Post \| null ]` |  |
| `ai.note` | `[ html: string, post: Post ]` |  |
| `entry.card` | `[ value: string, post: Post ]` | HTML of an entry on lists; empty means the card of the theme. |
| `report.rows` | `[ rows: import('./client-report.ts').ReportRow[], period: { from: string; to: string; } ]` | Lines of the monthly report for the owner of the site. |
| `seo.search` | `[ rows: import('./seo/phrases.ts').SearchRow[] \| null, ask: import('./seo/phrases.ts').SearchAsk ]` | Questions asked in a search engine and the pages that answered them; null when nobody knows. |
| `seo.visits` | `[ rows: { path: string; views: number; }[] \| null, span: { from: string; to: string; } ]` | Views of pages between two months, for a site without data of a search engine. |
| `seo.assistants` | `[ rows: { month: string; name: string; people: number; pages: { path: string; people: number; }[]; }[] \| null, span: { from: string; to: string; } ]` | People brought by each assistant, month after month. |
| `page.query` | `[ value: SiteQuery \| null, url: URL ]` | What an address shows, decided by a plugin before the site looks for it; null leaves the decision to the site. |
| `list.before` | `[ value: string, query: SiteQuery ]` | HTML between the heading of a list and its entries. |
| `list.params` | `[ value: [ string, string ][], query: SiteQuery ]` | Parts of the address that links to other pages of a list keep. |
| `title` | `[ value: string, post: Post ]` |  |
| `excerpt` | `[ value: string, post: Post ]` |  |
| `head` | `[ value: string, context: PageContext ]` |  |
| `body.start` | `[ value: string, context: PageContext ]` |  |
| `footer` | `[ value: string, context: PageContext ]` |  |
| `document.title` | `[ value: string, context: PageContext ]` |  |
| `request` | `[ value: Response \| null, url: URL ]` |  |
| `template` | `[ value: string[], context: PageContext ]` |  |
| `mail` | `[ value: Message ]` |  |
| `mail.look` | `[ value: MailLook ]` | Logo, colour and footer of the frame around every message. |
| `mail.transport` | `[ value: Transport \| null ]` |  |
| `login.allowed` | `[ value: string \| null, login: string, address: string ]` |  |
| `comment.status` | `[ value: Comment['status'], comment: { author: string; email: string; content: string; } ]` |  |
| `robots` | `[ value: string ]` |  |
| `cache.page` | `[ value: boolean, url: URL ]` | Whether a finished page may be kept for other visitors; return false when it differs from visit to visit. |
| `seo.graph` | `[ value: Record<string, unknown>[], post: Post \| undefined, image: string ]` | Structured data of a page for search engines; `post` is the entry it shows, when there is one. |
| `mail.answers` | `[ value: string ]` | Address of a mailbox the site reads, so that people can answer remarks by an ordinary letter. |
| `post.copy` | `[ meta: Record<string, any>, post: Post ]` | Fields of an entry about to be written into its copy. A plugin takes out what must not repeat, such as a stock number. |
| `access.rules` | `[ value: { value: string; label: string; }[] ]` | Rules offered in the editor for entries meant for some people. |
| `access.open` | `[ value: boolean, post: Post, user: User \| null ]` | Whether a person meets a rule of a closed entry that the core does not know. |
| `access.wall` | `[ value: string, post: Post, user: User \| null ]` | What people without access see in place of the closed part. |
| `personal.export` | `[ value: Record<string, unknown>, email: string ]` |  |
| `sitemap` | `[ value: { path: string; modified?: string; images?: string[]; }[] ]` |  |

## Theme

| Name | Kind | About |
| --- | --- | --- |
| `slug` | `string` |  |
| `name` | `string` |  |
| `version` | `string` |  |
| `author` | `string` |  |
| `description` | `string` |  |
| `parent` | `string` | A theme without its own template falls back to the one of its parent. |
| `menus` | `Record<string, string>` |  |
| `areas` | `Record<string, string>` |  |
| `pageTemplates` | `Record<string, string>` |  |
| `options` | `{ title: string; fields: Field[]; }[]` | Customizer sections. Values are available through `themeOptions()`. |
| `palette` | `{ light?: Partial<Palette>; dark?: Partial<Palette>; }` | Starting colours of a page in both modes; the owner changes them in the customizer. |
| `look` | `Record<string, any>` | Starting values of the settings of appearance that every theme has. |
| `defaults` | `Record<string, any>` | Starting values of any settings, also of those of the parent. |
| `layouts` | `ThemeLayout[]` | Layouts made of blocks that stand in places where the owner has not made a part. |
| `frame` | `string` | Theme whose templates are used by one without a parent and without templates. Its styles are left out. |
| `editor` | `(options: Record<string, any>) => Record<string, string>` | CSS variables for the editor canvas; `editor.css` of the theme is loaded there as well. |
| `setup` | `(api: PluginApi) => void` |  |
