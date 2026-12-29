# REST, GraphQL and MCP

Every request and answer is listed in the [REST reference](reference-api.md), made from the code. Clients for JavaScript and PHP, events and live preview are in [Sites made with other programs](headless.md).

All three use the same operations and the same permissions. Each can be switched off in **Settings → API**.

## Keys

A key is created on the **Security** screen of an account and acts as this account. You choose how far it goes:

| Level | What it does |
| --- | --- |
| Read only | sees what the account sees and changes nothing |
| Read and drafts | prepares drafts, entries that wait for review, suggestions, new terms and files. A request to publish makes the entry wait for review, and anything visitors already see is refused with `403` |
| Everything this account can do | also publishes, changes and deletes |

A key can also be limited to parts of the site: content, categories and tags, files, menus, comments, notices for other programs and data of plugins. Other parts answer `403`. Keys made before this choice existed keep working everywhere.

**People → Keys and applications** shows keys of all accounts to those who manage users: whose they are, how far they go and when they were last used.

The role decides what is possible at all:

| Permission | Allows |
| --- | --- |
| API keys: REST and GraphQL | connecting applications |
| AI assistants over MCP: reading | connecting an assistant |
| AI assistants over MCP: changes | tools that change content |

Administrators have all of them. Give them to other roles in **System → Roles and permissions**. Content permissions of the role still apply, so an account that cannot publish sends its posts for review.

```
Authorization: Bearer pressa_...
```

Without a key, REST and GraphQL return published content only. MCP always needs one.

## REST

| Request | Result |
| --- | --- |
| `GET /api/v1` | types, taxonomies and languages |
| `GET /api/v1/content/{type}` | list; `page`, `per_page`, `search`, `term`, `terms` (several numbers with commas; entries that have any of them), `author`, `sort`, `order`, `language`, `status` |
| `GET /api/v1/content/{type}/{id or slug}` | one entry with content and custom fields |
| `POST /api/v1/content/{type}` | new entry |
| `PATCH /api/v1/content/{type}/{id}` | changes the given properties; with `version`, only while the entry still has it |
| `DELETE /api/v1/content/{type}/{id}` | moves the entry to the trash |
| `GET /api/v1/terms/{taxonomy}`, `GET /api/v1/authors` | terms, authors |
| `GET /api/v1/media`, `POST /api/v1/media` | library; `search`, `folder` (0 means files outside of folders); upload in the form field `file`, with an optional `folder` |
| `POST /api/v1/terms/{taxonomy}`, `PATCH` and `DELETE /api/v1/terms/{taxonomy}/{id}` | adds, changes and deletes a category, tag or another term |
| `PATCH` and `DELETE /api/v1/media/{id}` | title, alternative text, caption, author and folder of a file; moves it to the trash |
| `GET /api/v1/navigation/{place}` | finished links of the menu in a place of the theme, for example `primary`; without a key |
| `GET` and `POST /api/v1/menus`, `GET`, `PATCH` and `DELETE /api/v1/menus/{id}` | menus as they are edited. `items` and `places` replace the whole list |
| `GET` and `POST /api/v1/comments`, `PATCH` and `DELETE /api/v1/comments/{id}` | comments under an `entry`; with the right to moderate also of the whole site and in another `status` |
| `GET /api/v1/folders` | folders of the library, with a key |

```bash
curl -X POST https://example.com/api/v1/content/post \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"title": "New post", "content": "<p>Text</p>", "status": "draft"}'
```

`source` is the text of the editor, for accounts that may edit the entry. It can hold remarks (`span data-note`) and suggestions (`ins` and `del` with `data-suggest`, or blocks with that attribute); `content` never has them. A changed `content` sent without these marks removes them.

Every entry has a `version`, raised by each save. Send it back when you change an entry: if somebody saved in the meantime, the answer is `409` and nothing is stored. Without `version` the given properties replace the stored ones whatever happened in between, so leave it out only for single values that do not depend on what was there. The MCP tool `update_entry` always asks for it.

Errors have a matching status code and the body `{"error": "message"}`. While changes are frozen, everything that writes answers `503` with `Retry-After` in seconds; reading works as usual.

**People → API reference** in the panel lists every operation with its parameters and a ready `curl` command. Operations without a key can be tried there. The others are only copied, because the API takes keys and never the session of the panel.

### Sending a request again

When the connection breaks, you do not know whether an entry was made. Send `POST` and `PATCH` with the header `Idempotency-Key` and a name of your own for that piece of work, from 8 to 200 characters:

```bash
curl -X POST https://example.com/api/v1/content/post \
  -H "Authorization: Bearer pressa_..." -H "Content-Type: application/json" \
  -H "Idempotency-Key: import-2026-12-23-0001" -d '{"title":"News"}'
```

A repeat within a day gets the first answer with the header `Idempotency-Replayed: true` and makes nothing new. The same name with another content gives 422, and 409 means that the first request is still going on.

## GraphQL

`POST /api/graphql` with `{"query": "...", "variables": {}}`. Queries, not mutations, also work with `GET`. The schema can be read with introspection.

```graphql
{
  entries(type: "post", per_page: 5) {
    total
    items { title url excerpt image { url alt } author { name } terms(taxonomy: "category") { name } }
  }
}
```

```graphql
mutation ($input: EntryInput!) {
  createEntry(type: "post", input: $input) { id status url }
}
```

Terms, files, menus and comments have the same operations as in REST: `createTerm`, `updateTerm`, `deleteTerm`, `uploadMedia` (a small file in Base64), `updateMedia`, `deleteMedia`, `createMenu`, `updateMenu`, `deleteMenu`, `createComment`, `updateComment` and `deleteComment`.

Very large or deep queries are refused.

## MCP

`/api/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server over streamable HTTP. An assistant can read and search content, prepare drafts, update entries, find and describe files, arrange terms and menus, and moderate comments. It sees only the tools that the role and the key allow. Versions 2026-07-28, 2025-11-25, 2025-06-18 and 2025-03-26 of the protocol are served.

An assistant that can sign in needs only the address. It opens a screen of the panel, where you choose how far it may go; drafts are proposed at first. The assistant gets a key of its own, which works only over MCP, lasts an hour and is renewed. It stops when you remove it on the **Security** screen, or when it has not come back for 60 days.

```bash
claude mcp add --transport http my-site https://example.com/api/mcp
```

Signing in follows OAuth 2.1 with PKCE. An application introduces itself with a Client ID Metadata Document or registers at `/api/oauth/register`; the rest is described at `/.well-known/oauth-authorization-server`. On a site in a subfolder these addresses stand in the subfolder.

A key made by hand works as before:

```bash
claude mcp add --transport http my-site https://example.com/api/mcp --header "Authorization: Bearer pressa_..."
```

Every change made this way is written to the activity log.

A plugin adds a tool:

```ts
api.addTool({ name: 'stock', title: 'Stock', description: 'Returns the stock of a product.', input: { properties: { sku: { type: 'string' } }, required: ['sku'] }, run: ({ sku }) => readStock(sku) });
```

A tool that changes something has `writes: true`. A key for drafts sees it only with `drafts: true`, which promises that visitors will not see the change until a person approves it.
