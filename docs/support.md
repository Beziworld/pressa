# Help centre and customer requests

The plugin **Baza wiedzy i zgłoszenia** keeps help articles, requests of customers, the state of your services and a list of product changes.

## Articles

Write **Artykuły pomocy** and put them into topics; topics may have topics inside. The block **Centrum pomocy** shows a search and the tree. Under each article a reader says whether it helped. **Oceny artykułów** lists the weakest ones first, comments, and what people searched for in vain.

An article for several versions of a product is written once for each version. Give all of them the same **Wspólna nazwa wersji** and choose a version; readers can then switch, and older ones carry a note.

## Requests

The block **Zgłoszenia** holds the form. While a customer types the subject, fitting articles appear. Each request has a number, a state and a history, and the customer opens it with a link from the message, without an account.

In **Zgłoszenia klientów** choose who looks after a request, answer, add a note only the team sees, or use a ready answer. A request that waits for a customer closes by itself after the days from the settings.

## Requests from a mailbox

Give an address and its IMAP server in the settings. Every five minutes unread letters become requests, and answers find their request by a mark in the subject. Use a separate mailbox.

- Connections are encrypted. A server without encryption or with an invalid certificate is refused.
- Letters written by programs are left out, so two machines never start talking to each other.
- The sender of a letter is easy to forge. A letter from a team address becomes a note, and never an answer to the customer.
- One address can open 20 requests a day.

## Assistant

The block **Asystent pomocy** answers questions from your articles and gives links to those it used. When they do not hold the answer, it says so and leads to the form. It uses the service from **Settings → AI**, counts towards its monthly limit, and has a limit of questions a day. It never sees articles with a password or the closed part of others.

## State of services

List your services in the settings. A service with an address is checked every five minutes and shown as down after two failures in a row. Describe problems and planned work in **Stan usług**. The block shows the last 90 days.

If this site is one of the services, remember that it cannot tell about its own failure. Keep the page on another server then.

## Product changes

**Zmiany produktu** have a version and lists of what is new, better and fixed. The block **Lista zmian produktu** puts them together, and `/pressa/support/changes` is their RSS feed.
