# Pressa

A content management system built on [Astro](https://astro.build). It gives an editorial team what they know from WordPress: posts, pages, a block editor, media, menus, widgets, themes, plugins, roles and settings. It is written from scratch in TypeScript and shares no code with WordPress.

![The default theme](themes/one/screenshot.webp)

## What is in the core

- **Editor** with blocks, a Markdown mode, columns, patterns, tables, revisions, scheduled posts, password protection and preview.
- **Content types, taxonomies and custom fields** defined in the panel, with repeaters, flexible layouts and conditional fields.
- **Themes** with a live customizer, child themes, page templates, menus and widget areas.
- **Plugins** with typed actions and filters, blocks, shortcodes, widgets, screens, routes and tasks.
- **SEO** in the core: live analysis of search phrases and readability in Polish, English and German, previews, related phrases, link suggestions, orphaned and broken links, automatic redirects, structured data, breadcrumbs, a bulk editor, IndexNow and llms.txt. See [SEO](docs/seo.md).
- **Languages** for content, addresses, menus and interface texts, with a translation screen.
- **Editorial work**: remarks with mentions, entries given back for changes, and a list of what waits for you.
- **Speed**: cached pages and Core Web Vitals measured without cookies.
- **Roles** with permissions per content type, and an activity log.
- **REST, GraphQL and MCP**, limited by the role of the account that owns the key.
- **Two-factor sign-in**, device list, encrypted secrets, export and removal of personal data.
- **Moving from WordPress**: content as editable blocks, categories, menus, authors, comments, files, Yoast and Rank Math settings, and redirects from old addresses. See [Moving from WordPress](docs/wordpress.md).
- **Schedule** with every periodic task in one file.
- **Backups, updates** and a command line tool.
- **Test copies and settings as files**: clone a site, keep its setup in git, and bring entries back to the live site without touching comments, form entries or accounts.
- **Automatic translation** with Claude or an OpenAI compatible service, with a monthly limit and always as a draft.
- **Mail log** with retries and a check of SPF, DKIM and DMARC.
- **Folders** in the media library, a trash that empties itself, and protection against spam without outside services.
- **SQLite, MariaDB, MySQL or PostgreSQL.**

Plugins in the box: custom fields, SMTP, forms, webhooks, sign-in limits, code snippets, scheduled backups, post duplication and import from WordPress.

## Install on a hosting account

1. Download `pressa-x.y.z.zip` from [Releases](https://github.com/Beziworld/pressa/releases).
2. Unpack it into the web root of the domain, usually `public_html`.
3. Open the address of the site and fill in the installer.

The hosting needs PHP 7.4 or newer with `curl` and `proc_open`, on 64-bit Linux. PHP only starts the application and passes requests to it. When the server has no Node.js 24, the package downloads the official build and checks its checksum. See [Installation](docs/installation.md).

## Install from the repository

Node.js 24 or newer is required.

```bash
git clone https://github.com/Beziworld/pressa.git
cd pressa
npm install
npm run pressa serve
```

Open http://127.0.0.1:4321 and follow the installer. The panel is at `/admin`.

## Documentation

- [Installation and updates](docs/installation.md)
- [Themes](docs/themes.md)
- [Plugins, hooks, blocks and tasks](docs/plugins.md)
- [REST, GraphQL and MCP](docs/api.md)
- [Languages and translations](docs/languages.md)
- [SEO](docs/seo.md)

## Development

```bash
npm run check   # types
npm test        # unit tests
npm run build
npm run pressa  # lists the commands
```

Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

MIT. Made by [Beziworld Custom Development](https://beziworld.eu).
