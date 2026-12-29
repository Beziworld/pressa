# Comments, reactions and authors

Settings are in **Settings → Discussion**. Comments work on every type of content that supports them.

## Comments

- **Answers by email.** A person ticks a box under the form and gets one message for each answer to their comment, once it is visible. A link in the message, and the button some mail programs show, stop all such messages at once.
- **Corrections.** For ten minutes, or as long as you set, people can correct their own comment. The browser keeps one cookie for that time. Corrected words pass the same checks as new ones, and the comment is marked as corrected.
- **Complaints.** Every comment has **Report**. After three complaints from different addresses it is hidden and waits in **Comments → Reported**. Once you approve it, later complaints do not hide it again.
- **Only for people with an account.** Others see the discussion and a link to sign in.

- **A second opinion.** A model of your choice may point at comments worth a look, or hide them until you decide. It is off at first. See [artificial intelligence](ai.md#a-second-opinion-about-comments).

In **Comments** the team can search, correct the text of a comment, see the comments of one entry and block an author with one button: later comments from that address go to spam.

## Reactions

Choose which signs to show under the text. A click adds one, a second click takes it back. Nothing is stored in the browser. A mark made of the address stops a second reaction and is deleted after 30 days; the count stays.

People behind one address, for example in one office, count as one person.

## Authors

A profile holds a photo, a position, a few words and addresses elsewhere. They appear under entries and on the page of the author, and search engines get them as `ProfilePage` and `Person`.

An entry may have several authors: choose them in the editor under **Co-authors**. All of them sign it, in lists, in the feed and in the structured data, and it stands on the page of each. A co-author gets no right to change the entry; roles decide about that.

### Authors without an account

**People → Users → Add an author without an account** is for somebody who signs texts and never works in the panel: a guest writer, a columnist, an author from the past. They have a name, a picture, a few words, links and a page of their own, and you choose them as the author or a co-author like everybody else.

There is no way to sign in as such a person: no password, link, passkey, key or company account. They get no letters and do not count as members of the team. When they should join it, open their profile and use **Create an account for this person**: they get an invitation, and everything they have written stays theirs. If they already have another account, delete the person and hand the texts over to that account.

In a theme:

```astro
---
import { authorsOf, linksOf } from '@/theme';
const authors = await authorsOf(post);
---
{authors.map((author) => <a href={linksOf(author)[0]?.url}>{author.name}</a>)}
```
