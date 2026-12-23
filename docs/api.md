# REST, GraphQL and MCP

Every request and answer is listed in the [REST reference](reference-api.md), made from the code. Clients for JavaScript and PHP, events and live preview are in [Sites made with other programs](headless.md).

All three use the same operations and the same permissions. Each can be switched off in **Settings → API**.

## Keys

A key is created on the **Security** screen of an account and acts as this account. It can be read-only. The role decides what is possible:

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
| `GET /api/v1/content/{type}` | list; `page`, `per_page`, `search`, `term`, `author`, `sort`, `order`, `language`, `status` |
| `GET /api/v1/content/{type}/{id or slug}` | one entry with content and custom fields |
| `POST /api/v1/content/{type}` | new entry |
| `PATCH /api/v1/content/{type}/{id}` | changes the given properties; with `version`, only while the entry still has it |
| `DELETE /api/v1/content/{type}/{id}` | moves the entry to the trash |
| `GET /api/v1/terms/{taxonomy}`, `GET /api/v1/authors` | terms, authors |
| `GET /api/v1/media`, `POST /api/v1/media` | library; `search`, `folder` (0 means files outside of folders); upload in the form field `file`, with an optional `folder` |
| `GET /api/v1/folders` | folders of the library, with a key |

```bash
curl -X POST https://example.com/api/v1/content/post \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"title": "New post", "content": "<p>Text</p>", "status": "draft"}'
```

`source` is the text of the editor, for accounts that may edit the entry. It can hold remarks (`span data-note`) and suggestions (`ins` and `del` with `data-suggest`, or blocks with that attribute); `content` never has them. A changed `content` sent without these marks removes them.

Every entry has a `version`, raised by each save. Send it back when you change an entry: if somebody saved in the meantime, the answer is `409` and nothing is stored. Without `version` the given properties replace the stored ones whatever happened in between, so leave it out only for single values that do not depend on what was there. The MCP tool `update_entry` always asks for it.

Errors have a matching status code and the body `{"error": "message"}`.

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

Very large or deep queries are refused.

## MCP

`/api/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server over streamable HTTP. An assistant can read and search content, prepare drafts, update entries, find files and moderate comments. It sees only the tools that the role and the key allow.

```bash
claude mcp add --transport http my-site https://example.com/api/mcp --header "Authorization: Bearer pressa_..."
```

Clients that support only OAuth cannot connect. Every change made this way is written to the activity log.

A plugin adds a tool:

```ts
api.addTool({ name: 'stock', title: 'Stock', description: 'Returns the stock of a product.', input: { properties: { sku: { type: 'string' } }, required: ['sku'] }, run: ({ sku }) => readStock(sku) });
```
