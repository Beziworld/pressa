# Connections with other systems

Everything the site sends goes through one list, **System → Outbox**. A message leaves it only when the other side has taken it. When a system does not answer, Pressa tries for three days, less and less often, and the site works on. A refused key stops the attempts at once; correct it and send again from the list.

Messages go side by side, so two of them may arrive in another order than they happened. `sent_at` tells which was first.

## Webhooks

The plugin **Webhooki** sends events: entries published, changed and removed, comments, forms, orders and bookings.

```json
{ "event": "form.sent", "site": "https://example.com", "sent_at": "2026-01-01T10:00:00.000Z", "data": { "form": "Contact", "email": "ann@example.com", "fields": { "Name": "Ann" } } }
```

The header `X-Pressa-Signature` holds `sha256=` and the HMAC of the body made with the shared secret. Check it before you trust the message.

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

**Powiadomienia w komunikatorach** writes to Slack, Mattermost, Google Chat, Microsoft Teams, Discord and Telegram. Answers from forms stay in the panel, because many people read a chat.

## Social networks

**Media społecznościowe** publishes a post when an entry goes live, also a planned one: on Facebook, Instagram, Threads, LinkedIn, X, Mastodon, Bluesky and Telegram. Choose the networks and the words beside the entry. An entry hidden and shown again is not announced twice.

Each network needs a key of your own account or application. Keys of LinkedIn expire after 60 days, and those of Meta when the password changes.

## CRM

**CRM** passes people from forms, and customers if you wish, to HubSpot, Pipedrive or Livespace. Fields are recognised by their names; the whole message comes as a note. Name this company in your privacy policy.

## Measuring ads

**Pomiar reklam** adds Google Tag Manager, Google Analytics 4 and the Meta pixel, and works only together with the plugin of consents. Nothing loads before the visitor agrees.

With a key of the Measurement Protocol or the Conversions API the server also reports purchases and form entries. A purchase is reported once it is paid, only for people who had agreed when they ordered. Addresses and phone numbers go to Meta as digests.

## Google profile

**Wizytówka Google** gives two blocks: opinions with the rating, and opening hours. The server asks Google at most once an hour, so browsers of visitors do not connect with it. When you leave out lower ratings, the block says so.
