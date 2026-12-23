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
| Bulk editor | phrases, titles and descriptions of many entries at once |
| Phrases and traffic | entries that lose readers, entries that compete for one phrase, people brought by AI assistants |
| Links | entries nothing leads to, links that lead nowhere, also to other sites, and a drawing of links between texts |
| Structured data | what a page tells search engines, with errors in plain words |
| Redirects | 301, 302, 307 and 410, a star for whole branches, addresses that visitors did not find |
| Settings | templates of titles and descriptions, verification codes, sharing, automation |

When the address of a published entry changes, a redirect is made for it and for the pages below it. Chains are shortened and circles removed. After a published entry goes to the trash, you are asked where its address should lead.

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
- `/llms.txt` is a short guide for AI assistants: key content, pages and the newest entries with their descriptions.
- **IndexNow** tells Bing, Seznam, Yandex and Naver about changes at once. It is off until you turn it on, and never works in a test environment.

Plugins and themes can still change the result with the filters `document.title`, `head`, `sitemap` and `robots`. To use another SEO plugin, switch off **Add SEO tags to pages**.
