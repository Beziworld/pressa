# SEO

Everything here is a part of the core and works without plugins or accounts in other services. Give the permission **SEO** to the roles that look after it.

## In the editor

The **SEO** panel below an entry shows how it will look in Google on a phone and on a computer, and when it is shared. While you write, it rates two things:

- **Search engines**: whether the focus phrase is in the title, the description, the address, the first paragraph, subheadings and image descriptions, how often it appears and whether it is spread through the text, the length of everything, links, and other entries that aim at the same phrase. Forms of words count: *pielęgnacja róż* is found in *pielęgnacji róży*. A phrase in quotes must occur exactly. Add synonyms, and up to five related phrases that are rated on their own.
- **Readability**: long sentences and paragraphs, distances between subheadings, joining words, the passive voice, sentences that start the same way, and the years of school a text asks for. Joining words and the passive voice are known in Polish, English, German, Ukrainian, Czech, French, Spanish and Italian; the rest works in every language.

**Find entries** proposes what to link to, with key content first. **Suggest a title and description** asks the service chosen in **Settings → AI translation**, within the same monthly limit.

Under **Advanced** there is key content, the primary category (used in breadcrumbs and addresses), the type of structured data, a canonical address, `noindex` and `nofollow`.

## The SEO screen

| Tab | What for |
| --- | --- |
| Overview | scores of all entries, what is missing, key content that needs links or an update |
| Bulk editor | phrases, titles and descriptions of many entries at once, also only of those without one |
| Phrases and traffic | entries that lose readers, entries that compete for one phrase, people brought by AI assistants |
| Links | entries nothing leads to, links that lead nowhere, also to other sites, and a drawing of links between texts |
| Structured data | what a page tells search engines, with errors in plain words |
| Redirects | 301, 302, 307, 410 (gone) and 451 (unavailable for legal reasons), stars for whole branches and patterns, a list in CSV, addresses that visitors did not find |
| Settings | templates of titles and descriptions, verification codes, sharing, automation |

When the address of a published entry changes, a redirect is made for it and for the pages below it. Chains are shortened and circles removed. After a published entry goes to the trash, you are asked where its address should lead.

A star at the end of the old address, `/shop/*`, covers everything below it. A star elsewhere, as in `/shop/*/item-*`, stands for a part between slashes. The new address takes these parts as `$1`, `$2`, or stars in turn: `/offer/$2/`. An address without stars goes first, then the longest pattern.

**List in a CSV file** loads and saves redirects with the columns `source`, `target` and `code`. Sheets from other programs with columns such as *Source URL* work too. A bad row is listed and the rest is saved.

## What people look for on the site

**Searches** lists questions, first those without an answer. Next to each one you can pin a result or start a draft with this title and focus phrase. In **Settings → Reading** give words that mean the same, one group in a line: `car, automobile, vehicle`. A question about one of them finds the others too, below entries with the very word.

## Feeds

`/feed` holds the newest posts. Every category, tag, author and list of a content type has a feed of its own at its address with `/feed` at the end, for example `/category/sport/feed`.

Templates use variables: `%title%`, `%site%`, `%tagline%`, `%sep%`, `%page%`, `%category%`, `%author%`, `%date%`, `%year%`, `%excerpt%`, `%description%`. A separator next to an empty value disappears. Categories and tags have a title, a description and `noindex` of their own.

## Positions and traffic

Join Google Search Console in the plugin **Statystyki**. The first night brings 15 months, and then:

- the **SEO** panel of an entry shows its place for its phrase and for the questions that bring most people, month after month;
- **Phrases and traffic** lists entries that have lost at least 30% and more than the whole site did. The last three full months are compared with the same months a year ago, or with the three before when there is no older data. Without Search Console it compares views;
- the same screen lists questions that bring two of your pages at once. Without Search Console it compares only focus phrases.

People who come from ChatGPT, Claude, Perplexity, Gemini, Copilot and others are counted, as well as pages these assistants read when somebody asks. Answers nobody clicked, and summaries in Google, cannot be measured apart, so Pressa does not guess.

## Links to other sites

The server asks every address once a month, one at a time. It is called broken after it fails on two different days. Sites that turn programs away are left out, because that says nothing about what people see.

## A company and its places

Add places in **Settings → Company and branches**: address, phone, hours, days with other hours, a point on the map. The blocks **Oddziały** and **Godziny otwarcia** show them, with a line that says whether the place is open now. Each place is described to search engines on its own page, and all of them on the front page.

## Structured data

Every page describes the organization, the site, itself and its breadcrumbs. Entries add an article, the block **Questions and answers** adds an `FAQPage`, and the block **How to** adds a `HowTo` with steps. Films add a `VideoObject`. Products, events, recipes, job offers and reviews come from the shop, bookings and their blocks.

Breadcrumbs are an option of the default theme, a block, and a component for other themes:

```astro
---
import { Breadcrumbs } from '@/theme';
---
<Breadcrumbs context={context} />
```

## For search engines and assistants

- `/sitemap-news.xml` lists entries of the last two days for Google News, when you turn it on in the settings.
- `/sitemap.xml` lists entries with their images and films, and leaves out those with `noindex` or another canonical address.
- Rules for bots of AI companies are in **Settings → Bots**. See [bots](ai.md).
- `/llms.txt` is a short guide for AI assistants: key content, pages and the newest entries with their descriptions. Each page is also available [as Markdown](ai.md).
- **IndexNow** tells Bing, Seznam, Yandex and Naver about changes at once. It is off until you turn it on, and never works in a test environment.

## Files for other programs

**Settings → Files for programs** holds two files other programs look for at a fixed address. An empty one answers `404`, and both work while the site is closed for maintenance.

| Address | What goes there |
| --- | --- |
| `/ads.txt` | who may sell advertising on the site, one line for each firm: domain, account number, `DIRECT` or `RESELLER`. A wrong line is refused with its number |
| `/.well-known/security.txt` | where to report a hole, as [RFC 9116](https://www.rfc-editor.org/rfc/rfc9116) describes. A contact and an expiry date are required; keep the date within a year |

Thirty days before `security.txt` expires, and after it has, the panel and the daily letter say so.

Programs ask for both in the root of the domain. When Pressa works in a subfolder, it serves them there only if the server passes these addresses on; otherwise put copies of the files into the root by hand. The settings show the addresses.

Plugins and themes can still change the result with the filters `document.title`, `head`, `sitemap` and `robots`. To use another SEO plugin, switch off **Add SEO tags to pages**.
