<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
  <img src="docs/images/logo.svg" alt="Pressa" width="320">
</picture>

**An open-source CMS for people who write and people who build.**

Block editor, shop, SEO, many languages, forms and backups in one package.<br>
Runs on ordinary PHP hosting. Free, under the MIT licence.

[![CI](https://github.com/Beziworld/pressa/actions/workflows/ci.yml/badge.svg)](https://github.com/Beziworld/pressa/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Beziworld/pressa)](https://github.com/Beziworld/pressa/releases/latest)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

[Website](https://pressacms.com) · [Install](#install) · [Features](#features) · [Compared with WordPress](#compared-with-wordpress) · [Documentation](#documentation) · [Support the project](#support-the-project)<br>
[English](#why-pressa) · [Polski](#po-polsku) · [Deutsch](#auf-deutsch)

![The dashboard of Pressa in dark mode](docs/images/dashboard.webp)

</div>

## Contents

- [Why Pressa](#why-pressa)
- [What it looks like](#what-it-looks-like)
- [Features](#features)
- [Plugins in the package](#plugins-in-the-package)
- [Compared with WordPress](#compared-with-wordpress)
- [Moving from another system](#moving-from-another-system)
- [Install](#install)
- [For developers](#for-developers)
- [How it is built](#how-it-is-built)
- [Status](#status)
- [Documentation](#documentation)
- [Taking part](#taking-part)
- [Support the project](#support-the-project)
- [Author](#author)
- [Po polsku](#po-polsku) · [Auf Deutsch](#auf-deutsch)

## Why Pressa

WordPress made publishing easy for millions of people. Much of the everyday work is still left to plugins by different authors: forms, SEO, languages, backups, mail that arrives. Each has its own settings, updates and risks.

Pressa starts from the other end. What most sites need is in the core or in a plugin from this repository, tested together and updated together. The panel feels familiar if you know WordPress. The code is written from scratch in TypeScript on [Astro](https://astro.build).

Three rules decide what goes in:

1. **The words of the author come first.** No update, import or plugin may lose them.
2. **Nothing changes without your knowledge.** Fixes can install themselves. A new version waits for your decision.
3. **No adverts and no telemetry.** By itself, a running site contacts only GitHub, to look for updates. Everything else stays off until you turn it on.

## What it looks like

| | |
| --- | --- |
| ![The block editor](docs/images/editor.webp) | ![The customiser](docs/images/customizer.webp) |
| **Editor** with the settings of a block next to the text | **Customiser** with a live preview |
| ![Orders in the shop](docs/images/orders.webp) | ![Statistics](docs/images/statistics.webp) |
| **Shop** with orders, stock, invoices and returns | **Statistics** counted on your own server, without cookies |
| ![The SEO overview](docs/images/seo.webp) | ![Themes](docs/images/themes.webp) |
| **SEO** for the whole site in one view | **Eight themes** for companies, shops, newsrooms, schools and more |

The panel has a light and a dark mode, works on a phone, and speaks English, Polish and German.

## Features

### Writing together

- Several people in one entry at once, with named cursors. It works on ordinary PHP hosting too.
- Notes on selected words, suggested edits to accept or reject, and approval before publication.
- Writing without a connection: your words are joined with the text of others when it returns.
- Text pasted from Word, Google Docs and LibreOffice keeps its structure.
- Scheduled posts, planned changes of published pages, versions to compare and a calendar.
- Spelling and style hints, dictation, Markdown and shortcuts you can change. See [Documents and working together](docs/documents.md).

### Design

- Build the whole site from blocks: the header, footer, lists, templates and the 404 page.
- Eight themes, child themes, more than a hundred ready sections and twenty complete pages.
- Separate settings of a block for a computer, a tablet and a phone.
- Typefaces served from your own site. See [Themes](docs/themes.md) and [Blocks](docs/blocks.md).

### Being found

- Analysis of keyphrases and readability in English, Polish and German while you write.
- Structured data, site maps, social previews, IndexNow and `llms.txt`.
- Redirects that appear when an address changes and never go in circles.
- Separate rules for AI bots that search, assist or train. See [SEO](docs/seo.md) and [AI and bots](docs/ai.md).

### Languages

- Every entry can have versions in many languages, with their own addresses and menus.
- Automatic translation with Claude or an OpenAI-compatible service, with a monthly limit and always as a draft. See [Languages](docs/languages.md).

### Shop

- Variants, bundles, downloads, subscriptions, gift cards and prices for business customers.
- Stock with lots and expiry dates, invoices, corrections and Polish e-invoices (KSeF).
- PayU, Przelewy24 and Stripe, bank transfer and cash on delivery.
- Returns, complaints, contract withdrawal and the lowest price of the last 30 days, as EU law asks. See [Shop](docs/shop.md).

### Safety

- Backups every hour, day or week, encrypted with your password here and elsewhere, and a trial restore every week. Bring back the whole site, one entry or one file.
- Signed updates. The signature is checked before any file changes, a backup comes first, and the previous version returns if the new one does not start.
- Two-factor sign-in, passkeys, a list of devices, rules for each role and a sealed activity log.
- Company accounts with OpenID Connect, SAML and SCIM. See [Company accounts](docs/company.md) and [Protection](docs/protection.md).
- Plugins say what they need, and the core refuses mail and network connections nobody declared. For plugins in the code of the site this is an agreement, not a sandbox. Those installed in the panel run in a closed process, and the server closes them in once more where it can.

### Speed

- Pages for visitors are made once and served from memory. A change renews only the pages that show it.
- LiteSpeed servers and Cloudflare can hand out finished pages themselves, set up with one button.
- Images in modern formats, made on your own server in the sizes a screen needs.
- Core Web Vitals of real visitors, measured without cookies. See [Speed](docs/speed.md).

## Plugins in the package

All 41 plugins come with Pressa and are tested with every change. Those you do not need stay switched off and add nothing to your site.

| Group | Plugins |
| --- | --- |
| Site and content | Forms, Custom fields, Podcasts and videos, Documents to download, People, Creative work, Galleries for clients, Content duplication, Custom code |
| Contact and promotion | Newsletter, Statistics, Visitor consent, Ad measurement, Social media, Google Business Profile, Chat notifications, CRM, Knowledge base and requests |
| Selling | Shop, Shop: accounting and warehouse, Shop: Allegro and Amazon, Bookings and events, Memberships and courses, Donations |
| By industry | Restaurant, Real estate, School and nursery, Public office and institution, Bulletin of Public Information, Parish, Sports club, Jobs, Company directory, Editorial team |
| Operation and safety | Backups, Sign-in protection, SMTP email, Webhooks, Sites, Import from other systems, Shop transfer |

## Compared with WordPress

WordPress has existed since 2003 and has tens of thousands of plugins and themes. Pressa has a shorter list of things, but they come in one package. The table compares both right after installation and WordPress with plugins people usually add, as of December 2026 (WordPress 7.2).

| | Pressa | WordPress without plugins | WordPress with popular plugins |
| --- | --- | --- | --- |
| Several people writing in one entry, live | Yes | No, but it has notes with reactions | Depends on the plugin |
| Forms | Included | Plugin | Yes, for example Contact Form 7 or WPForms |
| SEO | Analysis, structured data, redirects | Site map; the rest needs a plugin | Yes, for example Yoast SEO or Rank Math |
| Content in many languages | In the core | Plugin | Yes, for example Polylang or WPML (paid) |
| Shop | Included | WooCommerce, a separate plugin | Yes, WooCommerce, with a far larger choice of payments and couriers |
| Custom fields in the panel | Included | In code or with a plugin | Yes, for example ACF |
| Updates of all these parts | One, tested together | One | One for each plugin, by its own author |
| Backups with a trial restore | Included | Plugin or hosting | Backups yes, for example UpdraftPlus; a trial restore is rare |
| Two-factor sign-in and passkeys | In the core | Plugin | Yes |
| API | REST, GraphQL and MCP | REST; the rest needs a plugin | REST, GraphQL and MCP |
| Database | SQLite, MariaDB, MySQL, PostgreSQL | MariaDB, MySQL | MariaDB, MySQL |
| Plugins and themes by other authors | Only starting | Tens of thousands | Tens of thousands |
| Record on real sites | Since December 2026 | Since 2003 | Since 2003 |
| Licence | MIT | GPL | GPL; some plugins need a yearly fee |

Stay with WordPress when you depend on a particular plugin, or when you need a system proven for years. Themes and plugins of WordPress do not run in Pressa.

### What Pressa does not do

- It does not run plugins or themes made for WordPress, and its own catalogue is small.
- It does not start on hosting without PHP `curl`, on 32-bit systems, or where the company forbids long running programs.
- The shop takes payments through PayU, Przelewy24 and Stripe, and has no PayPal. It is not a marketplace with many sellers and does not drive a till with a fiscal printer.
- The panel speaks English, Polish and German only.
- There is no application for phones. The panel works in the browser of a phone.
- Nobody has checked it with a screen reader used every day, and nobody from outside has audited its security.
- Most outside services were tried on stand-ins only. [How each of them was checked](docs/services.md) says which.

## Moving from another system

Pressa imports from WordPress, Joomla, Drupal, Ghost, Squarespace and Wix, and from other sites through their site map. It shows a plan before it saves anything, and the old site stays untouched.

- Content, pictures, categories, menus, comments and authors.
- Pages made with Elementor, Divi and WPBakery, turned into blocks you can edit.
- Settings of Yoast SEO and Rank Math, fields of ACF, languages of Polylang.
- Forms of Contact Form 7, WPForms, Gravity Forms, Fluent Forms and Elementor.
- Shops from WooCommerce, PrestaShop and Shopify, with variants, orders and customers.
- Redirects from old addresses.

You can leave as easily: export to WordPress, plain HTML or a full copy of the database and files. See [Moving from WordPress](docs/wordpress.md).

## Install

### On a hosting account

1. Download `pressa-x.y.z.zip` from [Releases](https://github.com/Beziworld/pressa/releases/latest).
2. Unpack it into the web root, usually `public_html`, or into a subfolder.
3. Open the address in a browser. A wizard asks what you do and prepares the first pages.

The account needs PHP 7.4 or newer with `curl` on 64-bit Linux. PHP only starts the application and passes requests to it. Node.js is downloaded and checked when the server has none.

Not sure about your hosting? Upload the single file `pressa-setup.php` from the release and open it. It checks the server, says what is missing, and can install Pressa from a signed package. See [Installation](docs/installation.md).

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

Ready configurations for Coolify, systemd, Nginx and Caddy are in [`deploy`](deploy).

## For developers

- **Plugins** with typed actions and filters, fields, blocks, screens, tasks and tests. Start with [Your first plugin](docs/first-plugin.md).
- **Themes** as Astro components, or child themes that change only what you need. See [Themes](docs/themes.md).
- **REST, GraphQL and an MCP server** for AI assistants, limited by the role of the account that owns the key. See [API](docs/api.md).
- **Clients for JavaScript and PHP**, webhooks and a live preview for [sites made with other programs](docs/headless.md).
- **Settings as files**, test copies, deployment from git and commands for everyday work.
- **A written promise:** what works in 1.0.0 works in every later 1.x. See [Compatibility](docs/compatibility.md).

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

## Status

**1.0.0 is the first stable version.** Plugins, themes and programs made for it keep working in every later 1.x.

Every change is tested on SQLite, MariaDB and PostgreSQL, on Linux, ARM and Windows, and in a real browser. A running site is also killed in the middle of saving. In 1,000 such breaks, all 26,576 confirmed saves survived.

Know three things before you trust Pressa with something important:

- **It is young.** The first public version appeared in December 2026. It has not yet proven itself on many real sites over a long time, so keep backups outside the server.
- **Outside services were tested mostly on stand-ins** that answer the way their documentation says. This covers payments, marketplaces, accounting and company sign-in. Go through a real trial order, payment and refund before you start selling.
- **Nobody from outside has audited its security yet.**

The [changelog](CHANGELOG.md) says what each version brought, in English, Polish and German. The [roadmap](ROADMAP.md) says what comes next.

### Versions and branches

| Branch | What it holds |
| --- | --- |
| `master` | always the newest stable release |
| `1.0.x`, `1.1.x`, `1.2.x` | one line of versions and its fixes |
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
- [Podcasts and videos](docs/podcast.md)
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
- [Library, menus, widgets and people](docs/media.md)
- [Artificial intelligence and bots](docs/ai.md)
- [REST, GraphQL and MCP](docs/api.md) and [every request](docs/reference-api.md)
- [Sites made with other programs](docs/headless.md)
- [Languages and translations](docs/languages.md)
- [SEO](docs/seo.md)
- [Speed, ready pages and pictures](docs/speed.md)
- [Outside services and how each was checked](docs/services.md)
- [Accessibility and what is missing](docs/accessibility.md)
- [Who decides about the project](GOVERNANCE.md) and [the roadmap](ROADMAP.md)
- [How the code is built](docs/architecture.md)
- [Releases and branches](docs/releasing.md)
- [Compatibility](docs/compatibility.md)
- Manual for people who run a site: [English](manual/en/01-start.md), [Polski](manual/pl/01-start.md), [Deutsch](manual/de/01-start.md). The panel shows it under Help
- [Site health](docs/health.md): errors, metrics, the database, what happens when a plugin fails

## Taking part

```bash
npm run check   # types
npm test        # tests on SQLite
npm run build
npm run pressa  # lists the commands
```

- Report bugs and ideas in [Issues](https://github.com/Beziworld/pressa/issues). Open an issue before a larger change.
- The rules are in [CONTRIBUTING.md](CONTRIBUTING.md).
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).
- Texts of the panel are plain files in [`src/lang`](src/lang), so a better translation is an easy first change.

## Support the project

Pressa is free and stays free. There is no paid edition, and no feature waits behind a fee. If it saves you time, you can support its development with a voluntary bank transfer. It unlocks nothing. We are a company, not a charity, so we issue no donation receipts for tax purposes.

| | |
| --- | --- |
| Recipient | Beziworld Kamil Ćwiertnia |
| IBAN | `PL81 1020 1433 0000 1902 0168 0610` |
| SWIFT | `BPKOPLPW` |
| Transfer title | Support for Pressa |

A star on GitHub, a bug report or a corrected translation helps too.

## Author

Pressa is made by **[Beziworld Custom Development](https://beziworld.eu)**, a software house in Poland run by **Kamil Ćwiertnia**. We design, build and look after websites, shops, applications and integrations. Pressa comes from that work: from sites whose owners wanted to write, not to look after twenty plugins.

The code is written with the help of AI tools, and every change passes automatic tests before it is merged.

- **Pressa:** [pressacms.com](https://pressacms.com)
- **Website:** [beziworld.eu](https://beziworld.eu)
- **Email:** [biuro@beziworld.eu](mailto:biuro@beziworld.eu)
- **Company:** Beziworld Kamil Ćwiertnia, Mucharz 243, 34-106 Mucharz, Poland. NIP (tax number) 9452194786, EU VAT PL9452194786, REGON 364457565
- **A site, a move or a custom plugin:** [ask for an estimate](https://beziworld.eu/estimate)

### Other open source from Beziworld

- [vhostel](https://github.com/Beziworld/vhostel): a local PHP environment for Windows with several PHP versions side by side.
- [laravel-shipping](https://github.com/Beziworld/laravel-shipping): one layer over many couriers for Laravel, with clients for [InPost](https://github.com/Beziworld/laravel-inpost), [DPD](https://github.com/Beziworld/laravel-dpd) and others.
- [laravel-ksef](https://github.com/Beziworld/laravel-ksef): a client of the Polish e-invoicing system KSeF.
- [All repositories](https://github.com/Beziworld?tab=repositories)

## Po polsku

Pressa to otwartoźródłowy CMS na licencji MIT. W jednej paczce dostajesz edytor blokowy, sklep, SEO, wiele języków, formularze, newsletter, statystyki i kopie zapasowe. Działa na zwykłym hostingu PHP, a cały panel i podręcznik są po polsku.

- **Instalacja:** pobierz plik ZIP z [najnowszego wydania](https://github.com/Beziworld/pressa/releases/latest), rozpakuj go w `public_html` i otwórz adres strony. Kreator zapyta, czym się zajmujesz, i przygotuje pierwsze podstrony.
- **Wymagania:** PHP 7.4 lub nowsze z rozszerzeniem `curl` i 64-bitowy Linux.
- **Przenosiny:** import z WordPressa, Joomli, Drupala, Ghosta, Squarespace i Wixa, a sklepu z WooCommerce, PrestaShop i Shopify.
- **Polskie realia:** KSeF, BIP, InPost, ORLEN Paczka, PayU, Przelewy24, Allegro, Fakturownia i wFirma.
- **Podręcznik:** [Pierwsze kroki](manual/pl/01-start.md). Zmiany w wersji 1.0.0 opisuje [lista zmian](CHANGELOG.md).

Pressa jest młoda. Przed startem sprzedaży zrób prawdziwe próbne zamówienie, płatność i zwrot, bo usługi zewnętrzne sprawdzaliśmy głównie na środowiskach zastępczych.

Autorem jest **[Beziworld Custom Development](https://beziworld.eu)**. Stronę, przenosiny lub wtyczkę na zamówienie wycenimy bezpłatnie: [beziworld.eu/wycena](https://beziworld.eu/wycena). Rozwój możesz wesprzeć [dobrowolnym przelewem](#support-the-project), w tytule wpisz „Wsparcie rozwoju: Pressa”.

## Auf Deutsch

Pressa ist ein Open-Source-CMS unter der MIT-Lizenz. Ein Paket enthält Blockeditor, Shop, SEO, Mehrsprachigkeit, Formulare, Newsletter, Statistik und Sicherungen. Es läuft auf gewöhnlichem PHP-Hosting, Panel und Handbuch gibt es auf Deutsch.

- **Installation:** Laden Sie die ZIP-Datei der [neuesten Version](https://github.com/Beziworld/pressa/releases/latest) herunter, entpacken Sie sie im Webverzeichnis und öffnen Sie die Adresse. Der Assistent bereitet die ersten Seiten vor.
- **Voraussetzungen:** PHP 7.4 oder neuer mit der Erweiterung `curl` und 64-Bit-Linux.
- **Umzug:** Import aus WordPress, Joomla, Drupal, Ghost, Squarespace und Wix, Shops aus WooCommerce, PrestaShop und Shopify.
- **Handbuch:** [Erste Schritte](manual/de/01-start.md). Was neu ist, steht im [Änderungsprotokoll](CHANGELOG.md).

Pressa ist jung. Machen Sie vor dem Verkaufsstart eine echte Testbestellung mit Zahlung und Erstattung, denn externe Dienste haben wir überwiegend mit Ersatzsystemen getestet.

Entwickelt wird Pressa von **[Beziworld Custom Development](https://beziworld.eu)** in Polen.

## Licence

[MIT](LICENSE). Copyright belongs to Beziworld and the contributors. Icons come from [Lucide](https://lucide.dev), and the fonts Literata, Onest and Schibsted Grotesk are served from your own site. WordPress, WooCommerce and other names are trademarks of their owners.
