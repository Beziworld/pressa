# Protection

**System → Protection** shows which addresses the site turns away, why, and until when. The check runs from memory before a session, a plugin or a page is loaded, so an attack costs the server very little.

## Rules

| Rule | What it stops | At the start |
| --- | --- | --- |
| Looking for holes | At least four requests in ten minutes for different files that nobody opens by mistake, such as `/.env`, `/wp-login.php` or a copy of a database, when the site does not have them | Blocks |
| Too many pages at once | More pages a minute than you allow (240). Pictures, files, the panel and the API do not count | On trial |
| Always block | Addresses and ranges from your list | Empty |

A block lasts an hour. For too many pages it lasts 15 minutes at most. One network of IPv6 (`/64`) counts as one address.

**On trial** a rule only takes notes. The screen says how many addresses it would have stopped and how many of them belong to people with an account. When there are none of those, switch the rule to blocking.

People who are signed in and work on the site always get in, also from a blocked address. Nobody is blocked when the site stands behind a proxy that the server has not been told about: every visitor would have the same address then. Set `TRUST_PROXY=1` behind your own proxy.

Failed sign-ins are guarded by the plugin **Limit login attempts**: it counts them for each address and, with a limit four times higher, for each login and each email address, wherever they come from. A device used before, a passkey and a new password get past the limit of the account. An address that keeps guessing within a day waits twice as long each time, up to a day. The screen shows who is blocked now and lets you unblock one login or address. Robots are guarded by the rules in **SEO → Robots**.

## When you have blocked yourself

1. **By e-mail.** The page with the block has a button that sends a link to the address of the administrator. The link works for 30 minutes and adds your address to the trusted ones.
2. **By FTP.** Make an empty file named `open-panel` in the folder with data. As long as it is there, nobody is blocked and the list of addresses allowed in the panel is not checked. Delete it afterwards.
3. **On the server.** `npm run pressa unblock 203.0.113.7` lifts one block and trusts the address. Without an address it lifts all of them. `PRESSA_OPEN_PANEL=1` works like the file.

For a lost phone with codes there is `npm run pressa user:2fa-off <login>`, and for a lost password `npm run pressa user:password <login>`.

## Scripts in the panel

The browser runs only files of Pressa on screens of the panel, and scripts with a key that is new for every page. Text that somebody managed to smuggle into a screen as a script does nothing. The rule also names servers the panel may talk to, so such a script could not send anything away.

The rule rests while a plugin that does not come with Pressa and was not installed from a package is on, unless its author says that it keeps to the rule. **Site health** names that plugin and the screens where its scripts were seen.

Places of the panel that turn text into markup go through one function, which takes scripts out. Browsers that know Trusted Types report every other place.

## Scripts on the site

**System → Scripts on the site → Protection** has four levels: off, a trial, only agreed servers, and full. With full protection a browser runs only what the site itself has written: files of Pressa, of the theme and of active plugins, servers you have agreed to, and scripts inside of a page known by their sha256 hash. New sites start with it.

On an older site start with the trial. It stops nothing and gathers for a few days what would be stopped. Agree to what you know, then switch the protection on with one button. Plugins name the servers they need, so those wait for no one.

## Checking files

**System → Updates** compares the files of the application with checksums of the release and lists what has been changed, added or removed. The comparison also runs by itself.

## What it costs

**System → Speed → Visitors** shows how many milliseconds the protection takes per request on your server.
