# Installation and updates

## Hosting package

Unpack the zip into the web root and open the address. The first visit starts the application, then the installer asks for the database, the site and the administrator account. Finish it right after unpacking, because whoever opens the site first can install it.

Requirements:

- PHP 7.4 or newer with `curl`,
- a database: SQLite needs nothing more; MariaDB, MySQL or PostgreSQL need a database and a user from the hosting panel.
- 64-bit Linux, about 250 MB of disk space,
- the main web folder (`public_html`) or any subfolder of it, such as `public_html/blog` for `example.com/blog`. In a subfolder Pressa adds the folder to its links itself and stores addresses without it, so the site can move later. When the hosting runs Node.js directly, set `BASE_PATH=/blog` for `pressa-app/server.mjs`.

Files:

| Path | Purpose |
| --- | --- |
| `index.php`, `.htaccess`, `.user.ini` | start the application and pass requests to it |
| `pressa-app/` | the application, closed to visitors |
| `../pressa-data-…/` | database file, uploads, keys and backups, above the web root when it is writable, otherwise inside `pressa-app/` and closed to visitors |

### Hostings that block starting programs

Shared hostings often disable `proc_open`. The launcher then uses the first of `popen`, `exec`, `shell_exec`, `system` and `passthru` that is allowed. When all of them are blocked, the first visit shows a cron line to add in the panel of the hosting, such as:

```
* * * * * /usr/local/bin/php -q /home/account/public_html/index.php keep-alive > /dev/null 2>&1
```

The command line version of PHP rarely has these limits. The job starts the application when it is not running and does nothing otherwise. A hosting with a Node.js screen (cPanel "Setup Node.js App", Passenger) can run `pressa-app/server.mjs` directly instead.

The data folder survives updates. Copy it together with the web root when you move the site.

Themes and plugins are compiled into the application. A hosting package contains those from this repository. To add your own, install from the repository or build a package with `npm run package`.

## Server with Node.js

```bash
npm ci
npm run build
npm start
```

Copy `env.example` to `.env` and set `SITE_URL`. Keep the process running with systemd, PM2 or Supervisor and put Nginx or Caddy in front of it. Set `TRUST_PROXY=1` only when the proxy overwrites `X-Forwarded-For`.

Without a browser:

```bash
npm run pressa install -- --driver postgres --db-host 127.0.0.1 --db-name pressa --db-user pressa --title "My site" --login admin --email me@example.com
```

## Docker

```bash
docker build -t pressa .
docker run -p 4321:4321 -e SITE_URL=http://localhost:4321 -v pressa:/data pressa
```

## Schedule

A running application performs its tasks by itself. On a site with little traffic on shared hosting, the process may be stopped. Add the address from **System → Schedule** to the cron of the hosting, or call `npm run pressa schedule:run` every minute and set `SCHEDULER=cron`.

## Updates

The **Updates** screen compares the site with the newest release of this repository. On a hosting package one button installs it:

1. the package is downloaded and its Ed25519 signature is checked,
2. a backup is made,
3. the files are swapped and the application restarts,
4. if the new version does not start, the previous one returns.

Patch releases can install themselves, which is an option on the same screen. An installation from the repository is updated with git, and the screen shows the commands.

## Backups

```bash
npm run pressa backup
npm run pressa restore data/backups/file.tar.gz -- --yes
```

The same is available in **Tools**. The archive contains the database and the files.
