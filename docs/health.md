# Health of the site

**System → Site health** shows the last seven days: errors by the hour, average response time and memory, with a line where the version changed. Below are the database, the disk, background tasks, mail and the programs on the server with the last day of their security fixes.

## Errors

A visitor who meets a server error sees a short **error number**. The same number stands next to the fault in **System → Error log**, where the same fault is counted once with the number of times. The log holds no e-mail and IP addresses, passwords or keys.

## After an update

For two days after an update Pressa compares the share of errors with the week before.

- More errors than before: you get a message.
- At least one answer in five fails: the previous version comes back by itself, when the database allows it. **Updates** has a switch for that.

A version that does not start at all is replaced with the previous one at once.

## Plugins and themes

- A mistake of a plugin is logged and skipped, and the page goes on.
- A page waits 10 seconds for a plugin at most (`PRESSA_PLUGIN_TIME`, in milliseconds).
- A plugin that fails at least 20 times in ten minutes, and more often than it works, is switched off. Its data stays.
- Code that never ends stops the whole process. A second thread notices it after 120 seconds (`PRESSA_WATCHDOG`, in seconds, 0 switches it off), ends the process and leaves the guilty plugin switched off. That thread takes about 13 MB, so on a server with a heap under 256 MB it runs only when a plugin that does not come with Pressa is active, or when you set `PRESSA_WATCHDOG`. Your server has to start Pressa again after it ends; the hosting package, Docker with `--restart` and systemd do.
- A theme with a fault gives way to the plain one until it is repaired.

## Database

**Check database** looks for rows that point at something deleted and for damage of an SQLite file. The repair makes a backup first and touches only what is of no use to anybody. Orders, invoices and bookings are shown, never removed.

```bash
npm run pressa db:check
npm run pressa db:check -- --fix
```

When the database cannot be reached, visitors get the pages that are kept, up to a day old, and for anything else a short page with the status 503. Pressa finds the database again by itself, without a restart. Messages and background work wait and go out once.

Two installations with different keys on the same tables send the same messages and cannot read the passwords of services that the other has stored. **Site health** then shows a warning with the address, server and folder of the other one. Servers of one site with a shared folder and `APP_KEY` are not reported.

## Mail

A server without the program `sendmail` cannot send letters by itself. **Site health** says so, and every letter stays marked as not sent in the mail log. Switch on the SMTP plugin to send through a mailbox. It can have a **spare service**: when the first one does not answer or refuses the key, letters go through the spare one, and the first is tried again after five minutes. The panel says when this happens.

## Tasks and publications that are late

The dashboard and the screen **Site health** warn when a task of the site has not run at its time, and when a scheduled entry or a planned change is more than 15 minutes late. The address from `admin_email` gets one message for each such date. The message is sent by a task as well, so when all tasks stand still only the screens can tell; then restart the application or check the cron.

Nothing counts as late while changes are frozen or in quiet time.

## Freezing changes

**System → Tools → Freeze changes** stops everything that would change what people see: saving in the panel, forms, comments and orders of visitors, REST, GraphQL, MCP, actions of plugins, scheduled publications and tasks. The site and the panel can still be read. Use it for the last copy before a move, or when content has to stay as it is. From the command line:

```bash
npm run pressa freeze on -- --note "We are moving to a new server"
npm run pressa freeze off
```

| Still works | Waits or is refused |
| --- | --- |
| signing in and out, passwords, sessions | content, comments, forms, orders, accounts, settings |
| backups, exports, reports for comparison | tasks that change content; each runs once after the end |
| statistics, consents, the log, faults | leaving a newsletter, which answers 503 like any other form |
| messages that were already in the outbox | notifications of payments: 503, so that the operator repeats them |

A refused request gets `503` with `Retry-After` and `Cache-Control: no-store`. The tables of content refuse a write as well, so a plugin that takes another way fails and changes nothing. An end is optional; after it changes work again by themselves. The switch belongs to one installation: it is not exported with the settings, and a site restored from a backup is not frozen.

## For monitoring

| Address | Who | What |
| --- | --- | --- |
| `/pressa/health` | everybody | 200 when the site works, 503 when it does not |
| `/pressa/health` with the key | you | each part on its own |
| `/pressa/metrics` with the key | you | measurements in the format of Prometheus |

Make the key on the screen **Site health** and send it as `Authorization: Bearer <key>`.

## Updating from the command line

```bash
npm run pressa update              # the newest fix of the present line
npm run pressa upgrade             # what a new version brings
npm run pressa upgrade -- --yes    # moves to it
```

Both make a backup first. An installation from the repository must have no changes that are not committed.

## status.json

The project keeps a file `status.json` in its repository. Pressa reads it when it looks for updates. It can hold a version back, let sites install it in turns, warn about a serious fault with a way around it, and name the last day of support of a line. It cannot install anything: a package is accepted only with a valid signature.
