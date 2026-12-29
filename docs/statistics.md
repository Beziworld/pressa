# Statistics

Visits are counted on your server when a page is given to a reader. There is no cookie and no request to another company, so programs that block outside scripts change nothing.

Two small scripts can stand on a page. One appears only when the web server or a CDN keeps whole pages, because such a page never reaches the application; see "What is not counted". The other reports that somebody has clicked a phone number or an e-mail address, and the setting "Count clicks on a phone and an e-mail" turns it off. Neither keeps anything in the browser.

## What is kept

The address, the time, the site a reader came from, the campaign of a marked link, the kind of device, and the country when the server in front of the site gives it (`CF-IPCountry` or `X-Country-Code`). IP addresses, names of browsers and the rest of a link are not kept.

Two readers are told apart by a hash of the address and the browser with a secret. The secret is replaced every day and the old one is gone, so nobody can follow a person from day to day. For the same reason somebody who comes on two days counts as two people in a month.

Details stay for 90 days (the setting takes from 7 to 400). Sums of days stay for good.

## What is not counted

People who write in the panel, pages opened by the browser ahead of a click, errors, previews, feeds and pictures. Bots are counted separately, with their names. A bot that pretends to be a browser can still get through.

A cache in front of the site, such as a CDN that keeps whole pages, answers without asking the server. When this is switched on in the settings of the site, each page says with a short signed message to `/pressa/seen` that it has been read, and the visit is counted like any other. A reader with scripts switched off is then not seen. A cache that you put in front of the site by yourself, without the setting, still hides visits.

## Goals, ways and tests

A sent form, a purchase, a booking, a confirmed newsletter address and a comment are goals without any setting. Downloads of documents, archives, recordings and films have a list of their own.

A way is a list of steps, one in a line: an address (`/cart/`), an address with any ending (`/product/*`) or a goal (`goal: Purchase`). The report shows how many people reach each step within one day.

For an A/B test put the block "A/B test" on a page and enter the same name in the settings, with the address or the goal that people should reach. A reader sees one version for the whole day. A winner is named at 95% certainty, and never below 30 people for a version. Looking at the result every day and stopping at the first good one makes mistakes more likely, so choose the length of a test before it starts.

Results of a test are added up every night and stay for good, also when the details behind them are gone. A test removed from the settings moves to the list of finished tests with its last result.

A click on a link with a phone number (`tel:`) or an address (`mailto:`) is a goal of its own. The number and the address are not kept.

## One group of readers

Click a source, a campaign, a kind of device, a country, a goal or a file, and the whole screen shows only people who have it in common, together with the period before. The address of the screen can be saved or sent to somebody else.

Sums of days do not say who did what, so such a view is counted from the details and reaches as far back as they are kept. The screen says from which day it has them. Bots, ways, tests and questions from Google are left out of it.

## Messages

In the settings you can enter an address for a summary of the week, sent on Monday, and of the month, sent on its first day.

The warning about a drop compares yesterday with the same day of the four weeks before, by the middle of those four values. You choose the drop that matters, 50% at first. The warning goes by e-mail and to messengers and webhooks that listen to the event "Alarm". It goes once, until the numbers are back. With fewer than 20 people a day it stays silent, because chance alone moves such numbers by half.

## Google Search Console

1. In Google Cloud turn on the Search Console API and create an OAuth client of the type "Web application".
2. Add the return address `https://your-site/pressa/stats/joined`.
3. Enter the ID and the secret in the settings of the plugin, then connect on the screen "Statistics".

Questions are brought once a day and shown for the whole site and for each page. Google gives them with a delay of two or three days and leaves out rare ones. They are kept by month, so a period always takes whole months.

## Data outside the panel

`GET /pressa/stats/data?from=2026-01-01&to=2026-01-31` gives JSON, and with `&as=csv` a sheet. Add `&by=source&is=Google` to get one group of readers; `by` takes `source`, `campaign`, `device`, `country`, `page`, `file` and `goal`. Send the API key of a person who may see statistics as `Authorization: Bearer …`.

## History from other programs

Load a CSV with a day in each row.

- Google Analytics 4: an exploration with the dimensions Date and Page path, and the metrics Views and Total users.
- Matomo: Visitors, Overview, export by day.

Only days before the first day counted here are taken. When rows are split by page, people are added up over pages, so their number is higher than in the other program.

## For assistants

An assistant connected over [MCP](api.md) has the tool `stats_summary`: people and views in given days, the most visited pages, sources and campaigns, next to the same length of time before. It only reads, and the account needs the right to statistics.

## For plugins

`page.served` runs after each answer of the site, also for pages kept in memory. Goals come from the actions `forms:sent`, `shop:order`, `booking:made`, `newsletter:joined` and `comment.created`.
