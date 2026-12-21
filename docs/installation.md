# Installation and updates

## Hosting package

Unpack the zip into the web root and open the address. The first visit starts the application, then the installer asks for the database, the site and the administrator account. Finish it right after unpacking, because whoever opens the site first can install it.

Requirements:

- PHP 7.4 or newer with `curl` and `proc_open`; many cheap plans block `proc_open`, and the first visit then says so,
- 64-bit Linux, about 250 MB of disk space,
- the root of a domain or subdomain. A subfolder such as `example.com/blog` is not supported.

Files:

| Path | Purpose |
| --- | --- |
| `index.php`, `.htaccess`, `.user.ini` | start the application and pass requests to it |
| `pressa-app/` | the application, closed to visitors |
| `../pressa-data-…/` | database file, uploads, keys and backups, above the web root when it is writable |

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
npm run pressa install -- --driver mysql --title "My site" --login admin --email me@example.com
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
