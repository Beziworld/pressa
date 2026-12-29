# How the code is built

A map for people who want to change something, with the decisions behind it.

## Where things are

| Folder | What it holds |
| --- | --- |
| `src/core` | everything that does not depend on the panel: entries, media, accounts, languages, queries, backups, updates |
| `src/admin` | the panel: its frame, the block editor, scripts of the browser and texts of help |
| `src/pages` | addresses: the site in `[...path].astro`, the panel in `admin`, REST, GraphQL and MCP in `api` |
| `src/components` | parts themes use |
| `src/box` | the closed room in which plugins installed in the panel run, and the kit for their authors |
| `src/lang` | texts of the interface in other languages; the source is Polish, inside `t('…')` |
| `themes`, `plugins` | themes and plugins that come with Pressa |
| `hosting` | the PHP part that starts the application on an ordinary hosting account |
| `scripts` | the command line and tools for releases |
| `tests` | tests; each works on a fresh database |

## The way of a request

1. `src/middleware.ts`, with its steps in `src/steps`, checks where the request comes from, loads the options and starts plugins and the theme that are not running yet.
2. A page for a visitor comes from the store of ready pages when it can (`page-cache.ts`).
3. Otherwise `query.ts` turns the address into an entry, a list or a search, and `themes.ts` picks the most exact template.
4. `render.ts` prepares the text: patterns, blocks made on the server, shortcodes, filters of plugins, pictures.
5. The finished page is kept together with the notes about what it has read, compressed and sent.

## Decisions

**Content is plain HTML.** Blocks are recognised by names of classes, and only blocks made on the server keep settings, in one attribute. A text can be read without Pressa, and the editor can be replaced without a conversion. The price: a block can hold only what HTML can say.

**Three databases, SQL written by hand.** SQLite needs no server, MariaDB is what hosting companies give, PostgreSQL is what larger teams run. Queries keep to what all three understand; `db.ts` holds the few differences. An ORM would have hidden the slow queries we have to see.

**Steps of the database are only added.** `schema.ts` is a list. A published step is never edited, so every version can be brought to the newest one, and a test does that with each of them.

**Plugins of two kinds.** Those in `plugins/` are built together with the application and may do everything. Those installed in the panel run in a separate process without access to files or the database, reach only the addresses they have named, and get only what the owner has agreed to. That is slower, and it limits what a mistake or a greedy plugin can do. The permissions of Node are meant for code one trusts, so on servers that allow it a second wall is made by the system: a container without a network, `bwrap` or `unshare`. Pressa tries the wall before it relies on it and shows the result in the panel. Without such a wall a flaw in Node could let hostile code out, so signatures and the choice of authors stay the first line of defence.

**Events hold a transaction.** A plugin never hears about a change that has been taken back.

**One process or many.** Nothing that matters is kept only in memory. Work in the background is written in the database before it starts, and a task is handed to one process only.

**Polish in the source.** The first owners and editors of sites are Polish, and texts are written for people, not for keys. A tool collects them and shows what a language lacks.

**No framework in the browser.** The panel is HTML from the server with small scripts next to it. Every form works without them, apart from the block editor.

## Rules that tests keep

- `tests/public-api.txt`: what plugins and programs may count on.
- `tests/upgrade.test.ts`: updates from every published version.
- `scripts/apache.ts`: the signed package is installed on Apache with each supported PHP, used over HTTP, killed, updated and taken back (`--build`, then `--php 7.4,8.6`; needs Docker).
- `scripts/secrets.ts`: no key or password in any version of any file.
- `scripts/hard-times.ts`: a site outlives a database that goes away and servers that never answer, and nothing it sends goes twice.
- `scripts/bench.ts`: no page may become slower by more than a quarter.
- Texts without a translation, references out of date and changed files of a published version stop the build.
