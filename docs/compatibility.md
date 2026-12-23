# Compatibility

The promise starts with 1.0.0. Versions 0.x may change anything.

## The promise

A plugin, a theme or a connected program made for 1.0.0 works without changes in every later 1.x. A change that breaks one of the things below waits for 2.0.0.

| Covered | What it means |
| --- | --- |
| Plugins and themes | the types listed in `tests/public-api.txt`: what a plugin and a theme declare, `api`, actions, filters, fields, blocks and widgets |
| Plugins installed in the panel | everything in `definePlugin` and its `api`, the format of the package and the way of signing |
| Events and clients | names of events, the pass of a preview, functions of the clients for JavaScript and PHP |
| REST, GraphQL and MCP | addresses, names of fields, arguments and tools. New ones may appear, so ignore those you do not know |
| Webhooks | names of events, headers and the way of signing |
| Commands | names and options of `npm run pressa` |
| Backups and exports | a file made by any earlier version can be restored and imported |
| Content | saved text opens and looks the same; class names of blocks stay |
| Addresses | links of published content stay, or lead to the new place |
| Updates | every published version can be brought to the newest one, on SQLite, MariaDB, MySQL and PostgreSQL |

## Not covered

- the look and the HTML of the panel,
- tables of the database: use `api`, REST or GraphQL instead,
- functions imported from `src/core` that are not reached through `api`,
- the wording of messages.

## What may still change in 1.x

- New optional properties, arguments, actions, filters, tools and fields may appear.
- A security fix may break the promise when there is no other way. The changelog then says so in its first line.

Something that is to go away keeps working for at least 12 months and never disappears before 2.0.0. The changelog and the documentation name what replaces it.

## How it is kept

- `tests/public-api.txt` holds the covered types, commands, events, tools and the GraphQL schema. A difference stops the build until somebody confirms it on purpose.
- `tests/upgrade.test.ts` rebuilds a site as each published version kept it, updates it and checks that nothing is lost.
- A step of the database that a published version has already made can never be edited, only followed by a new one.
