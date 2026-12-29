# Connections with other systems

Everything the site sends goes through one list, **System → Outbox**. A message leaves it only when the other side has taken it. When a system does not answer, Pressa tries for three days, less and less often, and the site works on. A refused key stops the attempts at once; correct it and send again from the list.

Messages go side by side, so two of them may arrive in another order than they happened. `sent_at` tells which was first.

## Webhooks

The plugin **Webhooki** sends events: entries published, changed and removed, comments, forms, orders, refunds, products running low, bookings and their cancellation, people joining the newsletter, new accounts and alarms.

```json
{ "event": "form.sent", "site": "https://example.com", "sent_at": "2026-01-01T10:00:00.000Z", "data": { "form": "Contact", "form_id": "contact", "page": "https://example.com/contact", "email": "ann@example.com", "fields": { "Name": "Ann" } } }
```

The header `X-Pressa-Signature` holds `sha256=` and the HMAC of the body made with the shared secret. Check it before you trust the message.

Each receiver can be narrowed to chosen types of content, forms, states of an order, or an amount from which it hears about orders and gifts. **Ostatnie wysyłki** shows what went out and has a trial for each receiver: a signed message with the event `ping`.

The event `order.refunded` comes when a whole order is given back, and for every part of one. A part has `partial` and `refunded`, the amount that went back.

The event `alarm.raised` comes when something on the site needs a person: a service from the page of services is down, a backup did not work, visits have fallen. Its data hold `source`, `title`, `text` and `url`.

**Incoming webhooks** turn data of another program into entries:

1. Make an address and give it to the other program. The address holds a key, so treat it like a password.
2. Send the first message. It is only shown, not saved.
3. Say what goes where, and which value never changes. A message with the same value corrects the entry it has made before.

Messages signed with HMAC SHA-256 are checked when you give the key.

## Zapier, Make and n8n

| Program | What is in the repository | How to start |
| --- | --- | --- |
| Zapier | `clients/zapier` | `npm install`, `zapier register`, `zapier push` |
| n8n | `clients/n8n`, a community node | install the package in **Settings → Community nodes** |
| Make | `clients/make/app.json`, parts of a custom app | copy them to a new app in the Make developer panel |

They use the [API](api.md) with a key of an account. Events come at once: the program gives its address with `POST /api/v1/hooks`, and takes it back with `DELETE`. Such an account has to be allowed to change settings, because events carry data of people.

## Chats

**Powiadomienia w komunikatorach** writes to Slack, Mattermost, Google Chat, Microsoft Teams, Discord and Telegram. Answers from forms stay in the panel, because many people read a chat. A channel can be narrowed like a webhook, and **Komunikatory** sends a trial message to each.

## Social networks

**Media społecznościowe** publishes a post when an entry goes live, also a planned one: on Facebook, Instagram, Threads, LinkedIn, X, Mastodon, Bluesky and Telegram. Choose the networks and the words beside the entry. An entry hidden and shown again is not announced twice.

One text goes everywhere, or each network gets its own. The screen **Media społecznościowe** shows how a post will look and whether it fits, and after publishing it links to the posts.

Each network needs a key of your own account or application. Keys of LinkedIn expire after 60 days, and Pressa writes to you ten days before; those of Meta when the password changes.

## CRM

**CRM** passes people from forms, and customers if you wish, to HubSpot, Pipedrive or Livespace. Choose which forms count, and whether people who book, join the newsletter or create an account go there as well. Somebody who only joins the newsletter arrives without a deal.

The name, phone and company are recognised by the names of fields; the whole message comes as a note. In **Które pole dokąd** you point other answers to a field of your own. HubSpot needs the internal name of the property and Pipedrive the API key of the field; Livespace takes standard fields only. **Wyślij próbną osobę** checks the connection.

Name this company in your privacy policy.

## Measuring ads

**Pomiar reklam** adds Google Tag Manager, Google Analytics 4 and the Meta pixel, and works only together with the plugin of consents. Nothing loads before the visitor agrees.

**Consent Mode v2.** Every page tells the tags of Google that `ad_storage`, `ad_user_data`, `ad_personalization` and `analytics_storage` are refused, and changes that only after the answer: statistics opens `analytics_storage`, marketing opens the other three. By default the tags load only after the answer. **Wczytaj bez ciasteczek** loads them at once in the refused state. Google then gets the address of the page and the IP address of a person who has not agreed, so ask a lawyer first. A container of Tag Manager starts when the visitor agrees to statistics or to marketing. Tags of other companies inside of it need their own check of consent, which you set in Tag Manager.

**Shop events.** With the shop on, the browser reports `view_item`, `add_to_cart`, `view_cart`, `begin_checkout` and `purchase` with the products and prices. Tag Manager gets them in `dataLayer` under `ecommerce`; Meta gets `ViewContent`, `AddToCart`, `InitiateCheckout` and `Purchase`. A purchase appears on the page of the order once it is paid, or at once for a transfer and payment on delivery. The secret part of the address of an order is taken out before any script of an outside company starts.

With a key of the Measurement Protocol or the Conversions API the server reports purchases and form entries instead of the browser. A purchase is reported once it is paid, only for people who had agreed when they ordered. Analytics also gets a `refund` when an order is refunded within 60 days; a refund of a part of an order is not reported. Addresses and phone numbers go to Meta as digests.

## Consents

**Zgody odwiedzających** asks only on pages that have something to ask about. The screen **Zgody** shows how many decisions agreed to each purpose in 30, 90 or 365 days and gives them out as a CSV file. People who close the page without an answer are not counted, and nothing starts for them.

- **Global Privacy Control.** A browser with this signal refuses marketing without a click, and even “I agree” leaves marketing off until the person ticks it. `/.well-known/gpc.json` says that the site keeps to it. One switch in the settings turns this off.
- **Table of cookies.** The block **Tabela ciasteczek** lists what the last check of the site has found, with the owner, the purpose and the time. The time comes from the browser that did the check, and not every browser tells it. Rows written in the settings add to the list or replace a found one of the same name.
- **Films and maps.** The visitor opens one, or chooses to always see the given site. The choice stays in the browser and is taken back under **Ustawienia prywatności**.

## Own code

**Własny kod** keeps code for every page in its settings. The screen **Fragmenty kodu** holds named pieces, each with its place, purpose, pages, audience and dates. In an address `*` stands for any text, as in `/shop/*`. A piece on trial shows only to signed-in administrators. The last 30 versions of each piece can be brought back, also after it was removed. When code meant for statistics or marketing works without the plugin of consents, the panel says so.

## Google profile

**Wizytówka Google** gives two blocks: opinions with the rating, and opening hours. A company with several branches adds them in the settings and picks one, or all, in the block. The answer comes into the page when the visitor gets to it, so it is fresh also on pages kept in memory; without scripts there is a link to Google Maps. The server asks Google at most once an hour for each branch and only when somebody looks, so browsers of visitors do not connect with it. When you leave out lower ratings, the block says so.
