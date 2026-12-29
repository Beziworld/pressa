# Installation and updates

## Check the hosting first

Copy one file, `pressa-setup.php` from the [release](https://github.com/Beziworld/pressa/releases), to the web folder and open it in a browser. It lists what the hosting has and what is missing, and changes nothing. When everything is fine, a button fetches the package, checks its signature and opens the installer. The file then removes itself.

On a server without the internet put `pressa-…-with-node-linux-x64.tar.gz` and its `.sig` beside that file. This package includes Node.js, and Pressa itself needs no connection to work.

| Panel | How |
| --- | --- |
| DirectAdmin, cPanel | the file above, or the zip unpacked in `public_html` |
| cPanel with "Setup Node.js App", Plesk with Node.js | unpack the zip and point the application at `pressa-app/server.mjs` |
| Coolify, Portainer | `deploy/compose.yml` |
| Own server | `deploy/pressa.service` with `deploy/nginx.conf` or `deploy/Caddyfile` |

## Hosting package

Unpack the zip into the web root and open the address. The first visit starts the application, then the installer asks for the database, the site and the administrator account. Finish it right after unpacking, because whoever opens the site first can install it.

Requirements:

- PHP 7.4 or newer with `curl`; `pressa-setup.php` also needs `zlib` and `sodium`, and 128 MB of memory for PHP are enough for it. Every change of Pressa is tried on Apache with PHP 7.4 to 8.6,
- a database: SQLite needs nothing more; MariaDB, MySQL or PostgreSQL need a database and a user from the hosting panel. [Which database](speed.md#which-database) compares them.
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

Other blocked functions are passed over when Pressa can do without them. When it cannot, for example without `curl_exec`, the page names the function to ask the hosting for. `open_basedir` may stay on; the data folder then lies inside `pressa-app/`, closed to visitors.

The command line version of PHP rarely has these limits. The job starts the application when it is not running and does nothing otherwise. A hosting with a Node.js screen (cPanel "Setup Node.js App", Passenger) can run `pressa-app/server.mjs` directly instead.

The data folder survives updates. Copy it together with the web root when you move the site.

Themes and plugins kept in the code are compiled into the application, and a hosting package contains those from this repository. Signed packages (`.pressa`) with [plugins](first-plugin.md) and [themes](themes.md#themes-installed-in-the-panel) are installed in the panel and need no build. To add code of your own, install from the repository or build a package with `npm run package`.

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

`deploy/compose.yml` starts Pressa together with a second container for plugins installed in the panel. That container has no network and no data of the site.

## Plugins closed in by the system

A plugin installed in the panel always runs in a process of its own with the permission model of Node.js. A mistake in Node.js could let a hostile plugin out, so Pressa puts a second wall around it where the server allows. It tries the walls when the first plugin starts and takes the strongest one that holds:

| Wall | What it needs |
| --- | --- |
| a container of its own | `PLUGIN_HOST` and `PACKAGES_DIR`, as in `deploy/compose.yml` |
| `bwrap` | Linux with the package `bubblewrap` and user namespaces |
| `unshare` | Linux with user namespaces; closes the network only, files stay with Node.js |
| Node.js alone | nothing; the network is closed from Node.js 25 on |

The trial starts a small program that tries to open a connection, read a file of somebody else and start another program. **Plugins → Add a plugin** and **Site health** show what came out of it. On the same screen you can forbid plugins without a wall made by the system.

Ubuntu 24.04 closes user namespaces to ordinary programs. Allow them for `bwrap` with a profile of AppArmor, or use the container. Docker closes them as well, so inside of a container only the second container helps. Shared hosting usually leaves Node.js alone.

Memory and processor are limited too. On a server where systemd takes orders from the account of the site (`loginctl enable-linger pressa`) the system holds the limits. Elsewhere on Linux Pressa measures the process itself, and ends one that takes too much memory or keeps a processor busy for five minutes.

Use Node.js 24.24, 26.15 or newer. Older versions have known ways around the permission model, and **Site health** says so when a packaged plugin works on them.

## Several servers

One site can run on several servers behind a load balancer. They need:

- one PostgreSQL, MariaDB or MySQL database,
- one data folder on a shared disk, set in `DATA_DIR` on every server,
- the same `APP_KEY` and `SITE_URL`, and `TRUST_PROXY=1`,
- the same version of Pressa.

Sessions, settings, ready pages, scheduled tasks and writing together then work on all of them, and requests may go to any server. A task runs on one server at a time.

`/pressa/health` answers `200` when a server works and `503` when it cannot reach the database or is about to stop. With `PRESSA_DRAIN=10` a server that gets `SIGTERM` reports `503` and serves people for ten more seconds.

To update, stop all servers but one, update that one, and then start the others with the new version. `node scripts/servers.ts` starts two servers and checks that they behave like one.

Two separate sites may share one database only with different table prefixes. **System → Site health** warns when two installations with different keys use the same tables.

## Address, certificate and space

**System → Address and server** shows free space and when the certificate and the domain expire. The owner gets an email about each of them once. The domain is asked about at the public register rdap.org, only when you switch that on.

To change the domain or move to https, set the DNS, add the domain in the panel of the hosting and check the address on this screen. Pressa makes sure that it leads to this very installation. It then replaces the address in content, fields, menus and settings, and redirects from the old one. When `SITE_URL` is set on the server, change it there.

## Moving to another server

1. On the old site open **System → Address and server** and make a code. It works for a day.
2. Install Pressa on the new server. After the database choose **I am moving a site from another server** and paste the code.

The new server fetches content, files, accounts and settings, together with the key that protects passwords of services. The archive is encrypted with the code, so treat the code like a password. The old site is not changed. Point the domain at the new server afterwards, and set the address there.

The archive travels in pieces of 8 MB. A piece that gets lost is asked for again, so a weak connection or a hosting that ends requests early does not stop the move.

## Large files and short time limits

Files over 1.5 MB are sent in parts everywhere in the panel: pictures, films, backups to restore, exports from other systems, plugins. The limits `upload_max_filesize` and `post_max_size` of PHP do not matter, and a broken sending goes on when you choose the same file again. **System → Address and server** shows the limit of the hosting and the limit of the library, which you set yourself.

Work that takes longer than 25 seconds, such as restoring a backup, goes on in the background while the browser shows how far it is. Set `PRESSA_PATIENCE` in milliseconds when the server in front ends requests sooner.

## Small servers

Pressa fits in 256 MB of memory, also while large pictures are added. In the hosting package set `'memory' => 128` in `pressa-app/config.php`. Elsewhere start it like this:

```sh
UV_THREADPOOL_SIZE=2 MALLOC_ARENA_MAX=1 MALLOC_MMAP_THRESHOLD_=65536 MALLOC_TRIM_THRESHOLD_=65536 \
  node --max-old-space-size=128 --max-semi-space-size=2 --optimize-for-size dist/server/entry.mjs
```

`node scripts/memory.ts` measures it.

On a hosting that limits the processor switch on **Settings → Speed → Reduce processor load**. Work in the background then rests after every step.

While the application starts, visitors see a short page that opens the site by itself. Put your own in `pressa-app/starting.html`.

The package fetches Node.js when the hosting has none, and replaces that copy when a release brings a newer one. Pressa runs on Linux with x64 and ARM processors and on Windows Server; both are tested with every change.

## When something goes wrong

**System → Error log** lists faults of the site and of its background work, each of them once, with advice when Pressa knows the cause. Addresses of people are left out. The log is kept for 30 days.

## Schedule

A running application performs its tasks by itself. On a site with little traffic on shared hosting, the process may be stopped. Add the address from **System → Schedule** to the cron of the hosting, or call `npm run pressa schedule:run` every minute and set `SCHEDULER=cron`.

Without a cron or visits nothing is retried or cleaned, so one of the two is needed for the mail queue and the trash as well.

## Test copies

```bash
npm run pressa clone ../pressa-test -- --url http://127.0.0.1:4322
```

The command copies the database, the files and the encryption key into another data folder. SQLite gets its own file; MariaDB, MySQL and PostgreSQL get the table prefix `test_`, or another server given with `--db-host`, `--db-name` and `--db-user`. Start the copy with the variables it prints.

A copy is marked as a test environment: it is hidden from search engines, writes only to people who have an account in it, and has no API keys and no webhooks. On a hosting package, install Pressa in a second folder, restore a backup and use **Transfer → Mark as a test site**. A backup of the live site restored into a test one later leaves it a test.

### A copy from the panel

**System → Test copy** makes the same thing without a terminal. The copy runs beside the site on the same server and opens under `/pressa-test`, only for people who work on the site. It sleeps after an hour without visits.

- **Mask customer data** replaces names, addresses, phones and messages of customers, readers and donors with invented ones, the same person everywhere the same way. Accounts of the team stay as they are.
- **Transfer changes to the site** brings content, looks and settings of the copy. Orders, bookings, forms, comments, accounts and everything else that came in on the live site in the meantime stays. Entries written on the live site after the copy was made are replaced, so agree with others who writes where. A backup is made first.
- The copy needs as much disk as the uploads and about 200 MB of memory while it is open.

### Changes from a repository

Settings kept in git (see below) can reach the site by themselves. On the screen **Test copy** enter the address of a repository on GitHub, GitLab, Gitea or Forgejo and a branch. Pressa reads `config/*.json` and `packages/*.pressa` from it:

1. a new commit goes to the test copy, within an hour or at once when you add the webhook shown on the screen,
2. you look at the copy and at the list of differences,
3. **Approve** puts exactly that commit on the site, after a backup.

`packages/` may hold plugins and themes. A theme by an author the site knows is updated, a new one is installed and waits to be turned on.

A plugin by an author the site does not know yet, or one that asks for new permissions, is never installed this way.

### History of settings

**System → Settings history** shows for a year who changed what, with the value before and after. **Undo** returns one change and leaves later changes of other fields. Passwords and keys are never shown.

### Settings as files

```bash
npm run pressa config:export          # writes config/*.json
npm run pressa config:import          # shows the differences
npm run pressa config:import -- --yes # applies them, all or none
```

The files hold settings, menus, widgets, content types, fields, roles, SEO, redirects made by people, plugins, the theme and changed texts. Property names are sorted, so git shows real changes only. Passwords and keys are replaced with `{"$secret": true}`, and an import keeps the ones the site already has. The address of the site, the administration email, the maintenance mode and the visibility in search engines belong to one installation and are not exported. Both commands need a running server and work with the same `DATA_DIR`; the **Transfer** screen does the same in a browser.

### Content

**Transfer → Download content** packs chosen entries with their terms, fields and files. The other site shows what is new, what will change and what was changed in both places, and leaves the last group alone unless you decide otherwise. Entries are recognized by a permanent identity, not by a number or an address. Comments, form entries and accounts are never part of a package.

Content stores links to its own site without the domain, so a change of domain needs no search and replace.

## Updates

The **Updates** screen compares the site with the newest release of this repository. On a hosting package one button installs it:

1. the package is downloaded and its Ed25519 signature is checked,
2. a backup is made,
3. the files are swapped and the application restarts,
4. if the new version does not start, the previous one returns.

Patch releases can install themselves, which is an option on the same screen. An installation from the repository is updated with git, and the screen shows the commands.

## Backups

The plugin **Backups** is on in new installations. It makes a copy of the database and the files every night, and once a week it restores the newest copy for trial into a separate database in memory. The screen **Backups** shows when that last worked and warns when a copy is missing, much smaller than before or cannot be restored.

### A password for backups

A backup holds everything the site knows, and without a password anybody who gets the file can read it. Set one on the screen **Backups**, under **Backup password**. From then on every new backup is encrypted: made by hand, every night, before a big change or an update, from the command line, and sent outside of the server. It is off until you set a password.

- **Write the password down somewhere else.** A lost password means lost backups. Nobody can open them without it.
- It protects a file that got out: downloaded, left on a disk, taken from the storage. It does not protect against somebody who has taken over the server. Backups are made while nobody is there to enter the password, so it is kept on the server, encrypted with the key of the site (`.key` in the data folder or `APP_KEY`), and whoever has both can read it. The live database and the uploads are not encrypted either.
- There is one password for backups here and outside of the server. Changing it does not touch older backups: each opens with the password it was made with, so keep the earlier ones as long as you keep those backups. Backups from before stay readable; remove them when they should not lie there.
- The form **Restore a backup** takes a password. Leave it empty for the present one. On another server, or after the key of the site is lost, enter it. A wrong password, or a file that was cut or changed, stops the restore before anything on the site changes.
- When the saved password cannot be read, for example because `APP_KEY` has changed, no backup is made and the screen says so. Pressa never makes a readable backup instead. Set the password again.
- Restoring an older backup does not switch encryption off and does not bring an earlier password back.
- Archives that carry the site to a test copy or to a new server are not encrypted with this password. They are removed as soon as the copy is ready, and on the way to a new server they are sealed with the code of the move.
- Versions before 1.1.0 do not show encrypted backups of this server on the list. Their command line opens them with `BACKUP_PASSWORD`.

The file begins with the mark `PRESSA1`, which names the format and the cost of scrypt (N = 2^15, r = 8, p = 1), followed by a random salt and the start of the nonce. Then come pieces of 1 MiB, each sealed with AES-256-GCM. The nonce of a piece holds its number and says whether it is the last one, so pieces cannot be changed, swapped, left out or cut off without notice.

### Copies outside of the server

A copy on the same disk is lost together with the server. In the settings of the plugin, choose a storage that speaks the S3 protocol, another server reached over SFTP or a drive over WebDAV (Nextcloud, ownCloud, network drives), and enter its address, the access and a password for the copies.

- Copies are encrypted before they leave the server (AES-256-GCM, key from scrypt). **Write the password down somewhere else.** Nobody can open a copy without it.
- Give the key rights only to this bucket. For protection against somebody who takes over the site, leave out the right to delete, or switch on versioning or object lock in the storage. Old copies are then removed by a rule of the storage, not by Pressa.
- Over SFTP the server is recognised by its key. **Check the connection** on the Backups screen first: it shows the fingerprint of that key without sending the password. Compare it with the one from the hosting and accept it. When the key changes, nothing is sent until you accept the new one. Signing in works with a password; keys of users are not supported yet.
- Over WebDAV the folder from the address has to exist. Use `https`, and in Nextcloud a separate password for the application.
- **A second place** gets every copy as well, so a failure of one company does not leave you without any. The password for the copies is the same.
- **The database alone** can be copied every hour or every few hours. It takes little space, and restoring it leaves the files as they are. These copies have their own number to keep.
- **When something is wrong with the copies** you get an e-mail, and chats and webhooks the event "Alarm": once for each problem, not every night.
- Every site needs a folder of its own. Without one in the settings, Pressa makes a name from the domain and a random ending and shows it on the screen; write it down with the password.
- A test copy of the site never writes to the storage.
- **Block deletion for this many days** asks an S3 storage with Object Lock to refuse the removal of a copy until then, also to you and to anybody who has your key. Switch Object Lock on when you make the bucket.
- When the connection breaks, the parts that have arrived wait and the transfer goes on within an hour from where it stopped.
- **Between full backups, save only changed files** saves space with a large library: the database is whole in every copy, and unchanged files are taken from the last whole one. On a site with 2 GB of pictures such a copy took 5 seconds instead of a minute and held only the database. Its name says which whole copy it needs, and that one is never removed while it is needed.
- While a new copy is much smaller than usual, no older one is removed, and the last copy that passed the trial always stays.
- Copies are read piece by piece, so their size is limited by the disk, not by memory. A restore needs free space for the files of the copy, because nothing on the site changes until the whole copy has been read and proved. Two things are still held in memory: the data of the database, and a file sent through the form in the panel. Restore a large file from your disk with the command line, or put it into `data/backups` under its original name and choose it from the list.
- When a restored copy is older than the erasure of somebody's data on the screen **Personal data**, that data is erased again. The addresses are kept encrypted for this, for a year or as long as an older copy lies on the server. An installation begun from nothing has no such list, so erase the data there by hand.

### After a failure

1. Install Pressa on a new server, in the same version or a newer one, and finish the installer.
2. Download the newest `pressa-….tar.gz.enc` from the storage.
3. Open **Backups**, choose the file, enter the password of the copy and your own, and restore. The command line does the same:

```bash
export BACKUP_PASSWORD='password of the copies'
npm run pressa backup:check pressa-2026-12-22-02-30-00.tar.gz.enc
npm run pressa restore pressa-2026-12-22-02-30-00.tar.gz.enc -- --yes
```

4. Sign in with an account from the copy. Passwords of outside services, such as SMTP or the storage, are encrypted with the key of the old server (`.key` in the data folder or `APP_KEY`). Bring that key along, or enter those passwords again. Two-factor sign-in depends on the same key: without it, sign in with a recovery code or run `npm run pressa user:2fa-off <login>`.

When it is a copy of changes only (`…-since-…`), download the whole copy named in it as well and put both in one folder.

Practise this once before you need it. One command does the whole exercise beside the running site and measures it:

```bash
npm run pressa backup:drill pressa-2026-12-22-02-30-00.tar.gz.enc
```

Measured on a desktop computer with an SSD: a site with 10,000 entries and 4,000 pictures (2 GB) was back 2 minutes and 21 seconds after its sealed copy was at hand. The time to download the copy comes on top of that.

### One thing from a copy

**Backups → Content of the copy** brings back a single entry, a file or a setting, and leaves the rest of the site alone.

### By hand

```bash
npm run pressa backup
npm run pressa backup:check data/backups/file.tar.gz
npm run pressa restore data/backups/file.tar.gz -- --yes
```

Encrypted backups end with `.tar.gz.enc`. On the site that made them the commands know the password; for an earlier one, or on another server, give it in `BACKUP_PASSWORD`.

## A site for trying out

`PRESSA_DEMO=1` turns an installation into a public demonstration:

- `PRESSA_DEMO_LOGIN` and `PRESSA_DEMO_PASSWORD` hold an account that already exists; the sign-in screen shows them to everybody,
- visitors write content, change pictures, menus and the look, while settings, plugins, accounts and tools can only be looked at,
- no mail goes out, the application connects to no other server, and the API is closed,
- search engines are told to stay away,
- **once an hour the site goes back to the state it had when it was first started this way.** Everything changed since then is lost, so never set this on a site you care about.

Prepare the content first, then set the variables and start Pressa. To change the beginning, stop it, delete `demo/first.tar.gz` in the folder with data and start it again.
