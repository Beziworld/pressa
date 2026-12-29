# Many sites

There are two ways, and they can be used together:

- **one panel for separate installations**, each on its own hosting,
- **several sites from one copy of the application** on one server.

## One panel for many installations

Turn on the plugin "Witryny" (Sites) on the installation that is to look after the others. On each site open System, Connection to a panel, make a code and paste it on the screen "Sites". The code holds a secret that signs every call; each call works once and for a minute. Withdraw it on the site and the panel loses access at once.

The panel sees the version, updates, known flaws, the last backup, mail, late tasks and changes in files. It never reads content or accounts.

**Updates** go one after another. Without a choice each site gets the newest fix of its own line; in the list you may choose a higher version that the sites offer. A site that already has that version or a newer one is passed over, and one that does not offer it is named at the end. The next site starts only when the present one runs the new version and opens its front page. The first failure stops the round, and the rest stay as they were. Each site makes a backup before its files change. Sites installed with Git do not update themselves, so the round stops there too.

```bash
npm run pressa sites:status
npm run pressa sites:update -- --group clients
```

**Common settings**: choose sites, the site to take from, and parts: the theme, plugins, roles, content types, SEO or other settings. The name, menus, languages and content of each site stay. Passwords and keys do not travel. The chosen parts replace those a site has now, so the panel asks first, and each site makes a backup before the change. Updating, giving settings and taking a site out ask for your password again.

**Failures**: every five minutes the panel opens the front page of each site. After two failures in a row it writes to the addresses from the settings, to Slack and to Teams, and again when the site is back. The page of a site keeps the history: when each break began and ended and what was wrong. Breaks are kept for three years.

**Speed and certificates**: with each look the panel measures how long the front page takes to answer, counted from the server of the panel, and shows the average and the longest time of a day, a week and a month. Once a day it reads the certificate of each site and writes when it is close to its end: fourteen days before, or in the last quarter of its life when it is a short one.

## Several sites from one copy

Each site has its own folder with data, its own database, its own domain and its own process. A fault or a plugin of one does not reach another. One small server passes visits on by the name of the host.

```bash
npm run build
npm run pressa sites:add -- pattern --domain pattern.example.com --title "Pattern" --email me@example.com
npm run pressa sites:add -- bakery --domain bakery.example.com,www.bakery.example.com --from pattern --title "Bakery"
npm run pressa sites:serve -- --port 8080
```

`--from` makes the new site from another one: its theme, settings, pages and accounts. Change the passwords afterwards. Sites live in the folder `sites`, or in the one from `SITES_DIR`; the list is in `sites.json`. A running server notices changes of the list by itself.

Put Nginx or Caddy with certificates in front of it and set `TRUST_PROXY=1`, so that addresses of visitors are right. A site takes about 100 MB of memory. With `"sleep": 30` in `sites.json` a site without visits for 30 minutes is put to sleep; it wakes with the next visit, and every 15 minutes for its tasks.

**Taking a site out** of the group is one command. The copy is a complete installation of its own, and the old folder stays until you remove it:

```bash
npm run pressa sites:out -- bakery /srv/bakery
```
