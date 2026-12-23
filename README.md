<div align="center">

# Pressa

**A content management system built on [Astro](https://astro.build), for people who write and for people who build.**

Block editor, themes, plugins, forms, SEO, languages and backups in one package. Installs on ordinary PHP hosting. Free, under the MIT licence.

[![CI](https://github.com/Beziworld/pressa/actions/workflows/ci.yml/badge.svg)](https://github.com/Beziworld/pressa/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Beziworld/pressa)](https://github.com/Beziworld/pressa/releases/latest)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

[Install](#install) · [Features](#what-is-in-the-core) · [Documentation](#documentation) · [Roadmap](#status-and-roadmap) · [Author](#author) · [Po polsku](#po-polsku)

![The front page in the default theme](docs/images/site.webp)

</div>

## Why

WordPress made publishing easy, and then left much of the everyday work to plugins: fields, forms, SEO, languages, backups, mail that arrives. Each of them has its own settings, updates, notices and risks.

Pressa starts from the other end. What most sites need is in the core or in a plugin from this repository, tested together and updated together. The panel feels familiar to an editor who knows WordPress. The code is written from scratch in TypeScript and shares nothing with it.

Three rules decide what goes in:

1. **The words of the author come first.** No update, import or plugin may lose them.
2. **Nothing changes behind your back.** Fixes can install themselves; a new version waits for your decision.
3. **No advertising in the panel, no telemetry.** On its own, a running site contacts only GitHub, to look for updates. Everything else, such as checking passwords against known leaks, is off until you switch it on.

## What it looks like

| | |
| --- | --- |
| ![The block editor](docs/images/editor.webp) | ![The dashboard](docs/images/dashboard.webp) |
| **Editor** with blocks, a Markdown mode and SEO advice as you type | **Dashboard** with recent changes and what waits for you |
| ![The customizer](docs/images/customizer.webp) | ![The second theme](themes/studio/screenshot.webp) |
| **Customizer** with a live preview | **Studio**, a child theme for companies |

## What is in the core

### Writing

- Block editor: columns, covers, galleries with captions, tables, buttons, questions and answers, step by step instructions, sound, films, text around pictures.
- Several people in one entry at once, with coloured marks, on ordinary PHP hosting too.
- Markdown mode, keyboard shortcuts, revisions, scheduled posts, password protection and preview.
- Suggestions that wait to be accepted, remarks on selected words with answers and mentions, entries given back for changes, and a list of what waits for each person.
- Media library with folders, smaller versions of images made on your own server, and a trash.

### Being found

- Live analysis of phrases and readability in Polish, English and German.
- Structured data, breadcrumbs, site map with images, social previews, IndexNow and `llms.txt`.
- Redirects that appear by themselves when an address changes and never go in circles.
- Suggestions of related entries, orphaned entries and broken links. See [SEO](docs/seo.md).

### Many languages

- Versions of content, translated addresses, separate menus and a screen for the texts of themes and plugins.
- Automatic translation with Claude or an OpenAI compatible service, with a monthly limit and always as a draft.
- The whole panel in Polish, English and German. See [Languages](docs/languages.md).

### Contact

- Forms put together in the panel, entries kept even when mail does not work, protection against spam without outside services.
- SMTP, a mail log with retries, and a check of SPF, DKIM and DMARC.

### Structure

- Content types, taxonomies and custom fields with repeaters, flexible layouts and conditions, all defined in the panel.
- Roles with permissions for each content type, and an activity log.
- Menus, widget areas, page templates, themes and child themes.

### Safety

- Two-factor sign-in, a list of devices, limits of sign-in attempts, encrypted secrets.
- Plugins say what they need, and the core refuses mail and network connections nobody declared. This is an agreement kept by the core, not a sandbox.
- Signed updates: the signature is checked before any file changes, a backup comes first, and the previous version returns when the new one does not start.
- Daily backups, encrypted copies in a storage compatible with S3 or on another server over SFTP, and a weekly trial restore; export and removal of personal data.

### Building and running

- REST, GraphQL and an MCP server for AI assistants, limited by the role of the account that owns the key. See [API](docs/api.md).
- Typed actions and filters, and commands that create a theme or a plugin. See [Plugins](docs/plugins.md) and [Themes](docs/themes.md).
- Test copies of a site, settings kept as files, and moving entries between installations.
- Finished pages kept in memory and Core Web Vitals measured without cookies.
- SQLite, MariaDB, MySQL or PostgreSQL.

### Plugins in the box

Custom fields, forms, SMTP, webhooks, scheduled backups, sign-in limits, code snippets, duplication of entries and import from WordPress. Those you do not need stay switched off.

## Coming from WordPress

The import reads the export file of WordPress and brings content as blocks you can edit, together with categories, menus, authors, comments, files, forms of Contact Form 7 and WPForms, settings of Yoast SEO and Rank Math, and redirects from old addresses. The old site stays untouched, so you can try as many times as you like. See [Moving from WordPress](docs/wordpress.md).

Themes and plugins of WordPress do not run in Pressa. There is no shop yet.

## Install

### On a hosting account

1. Download `pressa-x.y.z.zip` from [Releases](https://github.com/Beziworld/pressa/releases/latest).
2. Unpack it into the web root, usually `public_html`, or into a subfolder.
3. Open the address in a browser and fill in the installer.

The account needs PHP 7.4 or newer with `curl` on 64-bit Linux. PHP only starts the application and passes requests to it; Node.js is downloaded and checked when the server has none. Hostings that block `proc_open` are supported too. See [Installation](docs/installation.md).

### From the repository

Node.js 24 or newer is required.

```bash
git clone https://github.com/Beziworld/pressa.git
cd pressa
npm install
npm run pressa serve
```

Open http://127.0.0.1:4321 and follow the installer. The panel is at `/admin`.

### With Docker

```bash
docker build -t pressa .
docker run -p 4321:4321 -e SITE_URL=http://localhost:4321 -v pressa:/data pressa
```

## How it is built

| Part | What it uses |
| --- | --- |
| Server and pages | Astro with the Node.js adapter, TypeScript |
| Editor | Tiptap, stored as clean HTML that stays readable without Pressa |
| Database | SQL through one small layer for four databases |
| Images | sharp |
| Hosting | a small PHP launcher in front of a long running Node.js process |

```
src/core      what the system does, without any interface
src/admin     the panel and the block editor
src/pages     addresses of the site, the panel and the APIs
plugins       features that can be switched off
themes        the look of the site
hosting       the launcher for PHP hosting
tests         run on SQLite, PostgreSQL and MariaDB with every change
docs          guides
```

## Status and roadmap

**1.0.0 is the first stable version.** Plugins, themes and programs made for it keep working in every later 1.x; [Compatibility](docs/compatibility.md) says what that covers.

It is tested automatically on SQLite, MariaDB and PostgreSQL, on Linux, ARM and Windows, and in a real browser. A running site is also killed in the middle of saving, starved of disk rights and damaged on purpose. Three things you should know before you trust it with something important:

- Pressa is young. The first public version appeared in December 2026, and it has not yet proven itself on many real sites over a long time. Keep backups outside of the server.
- Payment operators, marketplaces, accounting services, company sign-in and other outside services were tested mostly on stand-ins that answer the way their documentation says. Go through a real test order, payment and refund before you start selling.
- Nobody from outside has audited its security yet.

What each version brought is in the [changelog](CHANGELOG.md), in English, Polish and German.

### Versions and branches

| Branch | What it holds |
| --- | --- |
| `master` | always the newest stable release |
| `1.0.x`, `1.1.x` | one line of versions and its fixes |
| `dev` | work on the next version |

`1.0.4` to `1.0.5` is a fix and changes nothing in how you work. `1.0` to `1.1` is a new version, and the panel never moves to it without you. See [Releases and branches](docs/releasing.md).

## Documentation

- [Installation and updates](docs/installation.md)
- [Moving from WordPress](docs/wordpress.md)
- [Newsletter](docs/newsletter.md)
- [Statistics](docs/statistics.md)
- [Blocks](docs/blocks.md)
- [Data: fields, lists, imports and views](docs/data.md)
- [A site for a client](docs/clients.md)
- [Many sites](docs/sites.md)
- [Memberships and courses](docs/members.md)
- [Bookings and events](docs/booking.md)
- [Shop: payments, accounting, Allegro and Amazon](docs/shop.md)
- [Themes](docs/themes.md)
- [Your first plugin](docs/first-plugin.md), [examples](docs/examples.md) and [reference](docs/reference-plugins.md)
- [Plugins, hooks, blocks and tasks](docs/plugins.md)
- [For developers who know WordPress](docs/from-wordpress.md)
- [Podcasts and films](docs/podcast.md)
- [Protection](docs/protection.md)
- [Documents and working together](docs/documents.md)
- [Sites for one kind of business](docs/trades.md)
- [Newsroom: front page, live reports, series](docs/newsroom.md)
- [Help centre and customer requests](docs/support.md)
- [Donations, volunteers and membership fees](docs/giving.md)
- [Webhooks, Zapier, chats, social networks, CRM and ads](docs/automation.md)
- [Public institutions: BIP and contrast](docs/bip.md)
- [Company accounts: SSO, SCIM and the log](docs/company.md)
- [Comments, reactions and authors](docs/discussion.md)
- [Artificial intelligence and bots](docs/ai.md)
- [REST, GraphQL and MCP](docs/api.md) and [every request](docs/reference-api.md)
- [Sites made with other programs](docs/headless.md)
- [Languages and translations](docs/languages.md)
- [SEO](docs/seo.md)
- [Speed, ready pages and pictures](docs/speed.md)
- [Accessibility and what is missing](docs/accessibility.md)
- [Who decides about the project](GOVERNANCE.md) and [the roadmap](ROADMAP.md)
- [How the code is built](docs/architecture.md)
- [Releases and branches](docs/releasing.md)
- [Compatibility](docs/compatibility.md)
- Manual for people who run a site: [English](manual/en/01-start.md), [Polski](manual/pl/01-start.md), [Deutsch](manual/de/01-start.md). The panel shows it under Help
- [Health of the site](docs/health.md): errors, metrics, the database, what happens when a plugin fails

## Taking part

```bash
npm run check   # types
npm test        # tests on SQLite
npm run build
npm run pressa  # lists the commands
```

Faults and ideas are welcome in [Issues](https://github.com/Beziworld/pressa/issues). Before a larger change, open an issue first; the rules are in [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Author

Pressa is made by **Kamil Ćwiertnia**, who runs **[Beziworld](https://beziworld.eu)**, a software studio in Poland. The code is written with the help of AI tools, and every change passes automatic tests before it is merged.

### Beziworld

Beziworld designs and develops custom web systems, API integrations, automation, and shops on WooCommerce and PrestaShop, for clients in Poland, Germany and the rest of the EU. Pressa comes from that work: from sites whose owners wanted to write, not to look after twenty plugins.

- **Website:** [beziworld.eu](https://beziworld.eu)
- **Projects:** [beziworld.eu/projects](https://beziworld.eu/projects), with [Pressa](https://beziworld.eu/projects/pressa) among them
- **Modules for PrestaShop:** [beziworld.eu/prestashop-modules](https://beziworld.eu/prestashop-modules)
- **A site or a system for your company:** [ask for an estimate](https://beziworld.eu/estimate)

### Other open source from Beziworld

- [vhostel](https://github.com/Beziworld/vhostel): a local PHP environment for Windows with several PHP versions side by side.
- [laravel-shipping](https://github.com/Beziworld/laravel-shipping): one layer over many couriers for Laravel, with clients for [InPost](https://github.com/Beziworld/laravel-inpost), [DPD](https://github.com/Beziworld/laravel-dpd) and others.
- [laravel-ksef](https://github.com/Beziworld/laravel-ksef): a client of the Polish e-invoicing system KSeF.
- [All repositories](https://github.com/Beziworld?tab=repositories)

## Po polsku

Pressa to system do prowadzenia stron napisany od zera na Astro. Ma edytor blokowy, motywy, wtyczki, formularze, SEO, wiele języków i kopie zapasowe. Wgrywasz paczkę na zwykły hosting PHP, otwierasz adres i wypełniasz instalator. Cały panel jest po polsku.

Autorem jest **Kamil Ćwiertnia**, właściciel firmy **[Beziworld](https://beziworld.eu)**, która tworzy dedykowane systemy webowe, integracje i sklepy internetowe. Opis projektu po polsku: [beziworld.eu/projekty/pressa](https://beziworld.eu/projekty/pressa). Strona lub system dla Twojej firmy: [bezpłatna wycena](https://beziworld.eu/wycena).

## Licence

[MIT](LICENSE). Copyright belongs to Beziworld and the contributors. Icons come from [Lucide](https://lucide.dev), and the fonts Literata, Onest and Schibsted Grotesk are served from your own site.
