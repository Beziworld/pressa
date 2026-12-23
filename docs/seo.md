# SEO

Everything here is a part of the core and works without plugins or accounts in other services. Give the permission **SEO** to the roles that look after it.

## In the editor

The **SEO** panel below an entry shows how it will look in Google on a phone and on a computer, and when it is shared. While you write, it rates two things:

- **Search engines**: whether the focus phrase is in the title, the description, the address, the first paragraph, subheadings and image descriptions, how often it appears and whether it is spread through the text, the length of everything, links, and other entries that aim at the same phrase. Forms of words count: *pielęgnacja róż* is found in *pielęgnacji róży*. A phrase in quotes must occur exactly. Add synonyms, and up to five related phrases that are rated on their own.
- **Readability**: long sentences and paragraphs, distances between subheadings, joining words, the passive voice, sentences that start the same way, and the years of school a text asks for. Joining words and the passive voice are known in Polish, English and German; the rest works in every language.

**Find entries** proposes what to link to, with key content first. **Propose a title and description** asks the service chosen in **Settings → AI translation**, within the same monthly limit.

Under **Advanced** there is key content, the primary category (used in breadcrumbs and addresses), the type of structured data, a canonical address, `noindex` and `nofollow`.

## The SEO screen

| Tab | What for |
| --- | --- |
| Overview | scores of all entries, what is missing, key content that needs links or an update |
| Bulk editor | phrases, titles and descriptions of many entries at once |
| Links | entries nothing leads to, and links that lead nowhere |
| Redirects | 301, 302, 307 and 410, a star for whole branches, addresses that visitors did not find |
| Settings | templates of titles and descriptions, verification codes, sharing, automation |

When the address of a published entry changes, a redirect is made for it and for the pages below it. Chains are shortened and circles removed. After a published entry goes to the trash, you are asked where its address should lead.

Templates use variables: `%title%`, `%site%`, `%tagline%`, `%sep%`, `%page%`, `%category%`, `%author%`, `%date%`, `%year%`, `%excerpt%`, `%description%`. A separator next to an empty value disappears. Categories and tags have a title, a description and `noindex` of their own.

## Structured data

Every page describes the organization, the site, itself and its breadcrumbs. Entries add an article, the block **Questions and answers** adds an `FAQPage`, and the block **How to** adds a `HowTo` with steps.

Breadcrumbs are an option of the default theme, a block, and a component for other themes:

```astro
---
import { Breadcrumbs } from '@/theme';
---
<Breadcrumbs context={context} />
```

## For search engines and assistants

- `/sitemap.xml` lists entries with their images and leaves out those with `noindex` or another canonical address.
- Rules for bots of AI companies are in **Settings → Bots**. See [bots](ai.md).
- `/llms.txt` is a short guide for AI assistants: key content, pages and the newest entries with their descriptions.
- **IndexNow** tells Bing, Seznam, Yandex and Naver about changes at once. It is off until you turn it on, and never works in a test environment.

Plugins and themes can still change the result with the filters `document.title`, `head`, `sitemap` and `robots`. To use another SEO plugin, switch off **Add SEO tags to pages**.
