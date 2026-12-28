# Speed: ready pages, pictures and weight

The screen **System → Speed** shows what slows a site down. This page says what happens behind it.

## Cached pages

A page for visitors is made once. The next people get its copy from memory, and after a restart from the folder `pages` in the data directory. People who are signed in always get a page made for them.

| Header of the answer | What it means |
| --- | --- |
| `X-Pressa-Cache: hit, memory` or `hit, disk` | A ready copy |
| `X-Pressa-Cache: miss` | Made now and kept |
| `X-Pressa-Cache: pass, cookie` | Made for this request alone; the word after the comma says why: `cookie`, `path`, `params`, `personal`, `method`, `off` |
| `X-Pressa-Made` and `Age` | When the copy was made and how many seconds ago |

**What renews a copy.** While a page is being made, Pressa notes which entries, fields and comments it has read. A change of the text of an entry renews only the pages that have read it. A change of a title, an address, a category, a menu, a setting, a theme or a plugin renews all of them, because it can show anywhere. Drafts renew nothing. A page that reads a table the core does not know is renewed by every change.

A copy is fresh for 10 minutes. For the next 50 it is still shown while a new one is made behind it. The most visited pages are made again right after a change, before somebody asks for them.

Administrators can compare: the bar on the site has **Kopia dla gości**, and an address with `?kept=1` shows the copy visitors get.

### For authors of plugins

```ts
// This address differs from person to person, so no copy is made.
api.addFilter('cache.page', (keep, url) => keep && url.pathname !== '/lucky/');

// Better: the page stays ready and only this part is asked for separately.
import { livePart } from '@/core/live-parts';
api.addLivePart('hello', ({ user }) => (user ? `Hello, ${escapeHtml(user.name)}` : 'Hello'));
api.addShortcode('hello', () => livePart('my-plugin/hello', 'Hello'));
```

`post.saved` has a fourth argument with the names of what has changed, for example `['title', 'meta:price', 'terms:category']`.

## A network in front of the site

Choose Cloudflare, Bunny or your own address in **Ustawienia → Szybkość**. Pages then leave with `s-maxage`, and each change asks the network to forget the pages it concerns. The network has to let through requests with cookies that begin with `pressa_`: they belong to people who are signed in or have a basket.

### Cloudflare

Cloudflare keeps no pages until a rule tells it to, and Pressa adds that rule itself:

1. In Cloudflare make an API token for this one zone with the permissions **Zone Read**, **Cache Purge** and **Cache Rules Edit**.
2. Choose Cloudflare in **Ustawienia → Szybkość** and paste the token. The zone ID may stay empty.
3. Press **Dodaj reguły i sprawdź** in **System → Speed → Cached pages**.

Two rules appear at the end of the list Cache Rules: one keeps pages of visitors, the other keeps the network away from people who are signed in and from the cookies in the settings. Your own rules are never changed. Pressa then tries the living site and takes its rules back when pages are not kept, would reach people who are signed in, or do not go away when told. The free plan of Cloudflare allows ten rules.

Pages carry `Cache-Tag` with what they were made of, so a change removes only the pages it concerns, on every plan. The free plan takes 5 such orders a minute after a burst of 25. When there are more, they wait and go out together, so a change may take a few minutes to be seen. Visits are reported by the browser, the same way as with LiteSpeed below. Addresses with campaign parameters have copies of their own there, because only the Enterprise plan can leave single parameters out.

### Your own address

Your own address gets a `POST` with `{ "everything": false, "urls": ["https://…"] }` and the header `X-Pressa-Signature: sha256=…`, an HMAC of the body made with the key from the settings.

The button **Sprawdź** on the screen looks for caches you did not set up, such as one of the hosting, and says whether pages and files leave compressed. Pages for visitors are compressed by Pressa. Compression of styles and scripts belongs to the server in front:

```nginx
gzip on;
gzip_types text/css application/javascript application/json image/svg+xml;
```

## The cache of a LiteSpeed server

Much shared hosting runs on LiteSpeed, which can keep finished pages itself and hand them out without starting PHP or Pressa. Turn it on in **System → Speed → Cached pages**. Pressa writes a block between `# BEGIN Pressa LiteSpeed` and `# END Pressa LiteSpeed` in `.htaccess`, tries it on the living site and takes it back when the server does not keep pages, would give them to people who are signed in, or does not forget them when told. Turning it off removes the block.

| What | How it works |
| --- | --- |
| Which pages | The same ones that have `X-Pressa-Cache`; every other answer leaves with `X-LiteSpeed-Cache-Control: no-cache` |
| How long | Up to an hour, or until a change |
| After a change | Pages carry `X-LiteSpeed-Tag` with what they were made of, and only those that the change concerns are removed |
| Who skips it | Requests with cookies that begin with `pressa_`, and with those from the settings |
| Campaign links | `utm_…`, `gclid` and similar parameters lead to the same copy |
| Statistics | The browser reports the visit, because the page may not have reached Pressa. Nothing is stored in the browser. Programs that take a ready copy are not counted |

The orders to clear go through the public address, so the server has to be able to open its own site. Languages with domains of their own are not kept by LiteSpeed. The block was tried on LiteSpeed Enterprise.

**OpenLiteSpeed** has not been tried. It reads only rewrite rules from `.htaccess`, so the block alone is not enough and the administrator of the server has to prepare its cache first:

1. In the WebAdmin Console open the virtual host of the site, then **Modules → Add → cache**, and set **Enable Module** to **Yes**.
2. Among the parameters set `checkPublicCache 1`, `ls_enabled 1` and `storagePath $VH_ROOT/lscache`. Leave `enableCache 0`: it turns on keeping of everything, while Pressa chooses pages itself.
3. Restart the server and turn the cache on in Pressa. The trial decides: when the server does not keep pages, or does not forget them when told, Pressa takes its block back and serves pages from its own memory as before.

The parameters are described in the [documentation of OpenLiteSpeed](https://docs.openlitespeed.org/config/lscache/).

## All places at once

**System → Speed → Cached pages** shows the way of a page to the visitor: the network, the server and Pressa itself, each with its state. Two buttons work on all of them.

- **Clear everything** goes from Pressa outwards, so no place takes an old page from the next one. When one of them refuses, the others are cleared anyway, the screen names the one that failed, and Pressa tries again in the background.
- **Check everything** opens the front page the way a visitor does and says who has answered, how fast and whether it came compressed. Then it tries each connected place. LiteSpeed and Cloudflare have to keep a trial page, leave out people who are signed in and forget the page when told. For Bunny and a webhook only an order to clear the front page is sent, which shows that the address and the key work. Caches nobody has connected are listed as well.

Only the copies in Pressa are counted. LiteSpeed and the networks do not say how many pages they keep.

When the last order to clear has not been accepted, the screen says so and gives the reason. **Delete cached copy** next to a page removes it from every place.

## Pictures

- Smaller versions are made in the background after an upload, in AVIF and WebP. A browser that takes AVIF gets WebP until the AVIF is ready.
- The quality is chosen for each picture: the lowest one at which it still looks like the original (SSIM of at least 0.965 on a sample 640 pixels wide).
- Versions nobody looks at go first when they take more space than the limit.
- A watermark is put on the versions visitors see. The file you have uploaded stays clean, and people who write on the site see it that way.
- Photos larger than 2560 pixels are made smaller by the browser before sending. The original stays on the phone.
- **Odchudź stare zdjęcia** works on files that are already in the library. The originals move to the folder `originals` in the data directory and can be brought back one by one. They are not a part of backups.

Films from YouTube and Vimeo and maps of Google wait behind a picture until somebody clicks. The picture comes from your server.

## Weight and emission

Once a week Pressa opens the front page, the most visited pages and the recently changed ones, the way a phone 390 points wide would, and adds up everything they download. Pictures that come only after scrolling count too and are marked. Compressed sizes are used for texts.

The estimate of emission follows the [Sustainable Web Design Model, version 4](https://sustainablewebdesign.org/estimating-digital-emissions/). Energy for a gigabyte: 0.055 kWh in data centres, 0.059 in networks and 0.080 in devices, increased by the share of making the equipment (18%, 18% and 51% of the whole). With 494 g of CO₂ for a kilowatt-hour, the world average, that gives 149 g for a gigabyte. It is a way to compare pages, not a measurement.

## Quiet time

Backups, clean-ups and other heavy tasks start when the fewest people visit the site. Pressa finds that time in the measurements of the last four weeks and uses 3:00 until it knows. You can set the hour yourself. Tasks of plugins can follow it as well: `api.schedule(name, label, run).nightly(30)` means half an hour into the quiet time.

A copy for tests that nobody has opened for two days stops its periodic tasks until the next visit.

## Large sites

`node scripts/bench.ts --posts 100000` fills a new site with entries and measures the work of the server. On a computer of a developer (Node 25, SQLite, December 2026) a front page made anew took about 30 ms, an entry 5 ms and a search in the panel 620 ms. Every change of the code is compared with the previous state in the same way, and one that makes a page slower by more than a quarter does not get through.

Queries longer than 100 ms are listed on the screen, without the data given to them. The variable `SLOW_QUERY_MS` changes the limit.

A site with more than 10,000 entries gets a list of site maps under `/sitemap.xml` instead of one file.
