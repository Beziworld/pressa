# Statistics

Visits are counted on your server when a page is given to a reader. There is no script on the page, no cookie and no request to another company, so blocked scripts change nothing and pages do not get heavier.

## What is kept

The address, the time, the site a reader came from, the campaign of a marked link, the kind of device, and the country when the server in front of the site gives it (`CF-IPCountry` or `X-Country-Code`). IP addresses, names of browsers and the rest of a link are not kept.

Two readers are told apart by a hash of the address and the browser with a secret. The secret is replaced every day and the old one is gone, so nobody can follow a person from day to day. For the same reason somebody who comes on two days counts as two people in a month.

Details stay for 90 days (the setting takes from 7 to 400). Sums of days stay for good.

## What is not counted

People who write in the panel, pages opened by the browser ahead of a click, errors, previews, feeds and pictures. Bots are counted separately, with their names. A bot that pretends to be a browser can still get through.

A cache in front of the site, such as a CDN that keeps whole pages, answers without asking the server. Those visits are not seen.

## Goals, ways and tests

A sent form, a purchase, a booking, a confirmed newsletter address and a comment are goals without any setting. Downloads of documents, archives, recordings and films have a list of their own.

A way is a list of steps, one in a line: an address (`/cart/`), an address with any ending (`/product/*`) or a goal (`goal: Purchase`). The report shows how many people reach each step within one day.

For an A/B test put the block "A/B test" on a page and enter the same name in the settings, with the address or the goal that people should reach. A reader sees one version for the whole day. A winner is named at 95% certainty, and never below 30 people for a version. Looking at the result every day and stopping at the first good one makes mistakes more likely, so choose the length of a test before it starts.

## Google Search Console

1. In Google Cloud turn on the Search Console API and create an OAuth client of the type "Web application".
2. Add the return address `https://your-site/pressa/stats/joined`.
3. Enter the ID and the secret in the settings of the plugin, then connect on the screen "Statistics".

Questions are brought once a day and shown for the whole site and for each page. Google gives them with a delay of two or three days and leaves out rare ones. They are kept by month, so a period always takes whole months.

## Data outside the panel

`GET /pressa/stats/data?from=2026-01-01&to=2026-01-31` gives JSON, and with `&as=csv` a sheet. Send the API key of a person who may see statistics as `Authorization: Bearer …`.

## History from other programs

Load a CSV with a day in each row.

- Google Analytics 4: an exploration with the dimensions Date and Page path, and the metrics Views and Total users.
- Matomo: Visitors, Overview, export by day.

Only days before the first day counted here are taken. When rows are split by page, people are added up over pages, so their number is higher than in the other program.

## For plugins

`page.served` runs after each answer of the site, also for pages kept in memory. Goals come from the actions `forms:sent`, `shop:order`, `booking:made`, `newsletter:joined` and `comment.created`.
