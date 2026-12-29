# Plugins

There are two ways to add one:

| | Installed in the panel | In the code of the site |
| --- | --- | --- |
| File | a signed `.pressa` package | a folder in `plugins/` |
| Build of the site | not needed, also on ordinary hosting | needed |
| Where it runs | in a closed process of its own, with only what the administrator has agreed to | inside of the application, so it can do everything |
| For whom | plugins for other people | a site you look after |

The first kind is described in [Your first plugin](first-plugin.md), with examples in [Examples](examples.md). The rest of this page is about the second kind. All names are in the [Reference](reference-plugins.md).

## In the code of the site

```bash
npm run pressa make:plugin hello
```

A plugin is `plugins/<slug>/plugin.ts`. It is found when the project is built and switched on in the panel.

```ts
import type { Plugin } from '@/core/plugins';
import { escapeHtml } from '@/core/util';

export default {
  slug: 'hello', name: 'Hello', version: '1.0.0', author: 'Me',
  description: 'Shown on the plugin list.',
  settings: [{ title: 'Settings', fields: [{ name: 'text', label: 'Text', type: 'text', default: 'Hello' }] }],
  register(api) {
    api.addFilter('content', (html) => `${html}<p>${escapeHtml(api.settings().text)}</p>`);
    api.addAction('post.published', (post) => console.log(post.title));
  },
} satisfies Plugin as Plugin;
```

| Method | Adds |
| --- | --- |
| `addAction`, `addFilter` | listeners, with an optional priority (10 by default, lower runs first) |
| `removeAction`, `removeFilter` | removes one listener, or all of a hook |
| `doAction`, `applyFilters` | own hooks for other plugins, named `plugin:event` |
| `addBlock`, `addShortcode`, `addWidget` | elements for content and widget areas |
| `addType`, `addTaxonomy`, `addPostFields` | content types, taxonomies and extra fields |
| `addScreen`, `addPostAction` | a panel screen, an operation on the content list; `group` of a screen puts it in a part of the menu: `content`, `look`, `reach`, `people`, `extend` (default) or `system`, and `guarded` names actions that ask for the password again |
| `addRoute` | an address below `/pressa/<plugin>/`; `sure` says whether the person gave the password in the last 15 minutes |
| `addCapability` | a permission that can be given to roles |
| `addTool` | a tool for AI assistants connected over MCP; `drafts` says that it only prepares something visitors do not see, so a key for drafts may use it too |
| `addCommand` | a command in the search under Ctrl+K: it leads to an address or does something and says what has come of it |
| `schedule` | a periodic task |
| `notice` | a short message in the panel |
| `addStrings` | texts for the translation screen |

Everything a plugin adds disappears when it is switched off. Its settings, records and files stay until somebody presses **Remove data** on the Plugins screen. A plugin that saves other options lists their names in `options`, so that they go away too.

## Scripts for visitors

A file `client.ts` next to `plugin.ts` is a script for the site. A page downloads it only when it holds an element with `data-plugin="slug"`, so other pages stay light. Keep the page working without it.

## Scripts on screens of the panel

The browser runs only files of Pressa and scripts that carry the key of the page being shown. A script inside a screen gets the key from `panelScript`:

```ts
import { panelScript } from '@/core/panel-scripts';

render: () => `<button data-count="3">Count</button>${panelScript(`document.querySelector('[data-count]').addEventListener('click', count);`)}`,
```

Never put values into the code; pass them in `data-` attributes and escape them. Attributes such as `onclick` do not work. As long as a plugin that does not come with Pressa runs inside of its process, the rule rests, so older plugins keep working. When all scripts of your screens come from files or from `panelScript`, say so with `keepsPolicy: true` and the rule stays on. Screens of plugins installed from packages cannot hold scripts at all.

## Scripts from other servers

A plugin that puts a script from another server on the site names that server, so the protection against foreign scripts lets it through while the plugin works:

```ts
scripts: (settings) => (settings.map ? ['https://maps.example.com'] : []),
```

A script written into a page needs `siteScript(code)` from `@/core/site-scripts`, which gives a ready `<script>` and tells the browser its hash.

## Needs

A plugin declares what it uses beyond the content of the site. The **Plugins** screen shows the list before anybody switches it on.

```ts
needs: { network: ['api.example.com', '*.cdn.example.com'], mail: true, files: true, schedule: true, accounts: true },
```

| Need | Opens |
| --- | --- |
| `network` | `fetch` to the listed hosts; `['*']` when the owner enters the address in the settings |
| `mail` | `sendMail` |
| `files` | `api.dataDir()`, an own folder in the data directory |
| `schedule` | `api.schedule()`, `api.handleJob()`, `api.addJob()` |
| `accounts` | `api.users()` |

Anything else throws an error that names the plugin, also when a core function such as `fetch` or `sendMail` is called from a listener, a block, a screen or a task. A plugin that asks for something undeclared while it starts does not start, and the screen says why. This is a declaration and a safety net, not a sandbox: a plugin is code that runs inside of the application, so install only those you trust.

## Hooks

An action reacts to an event. A filter receives a value and returns it, changed or not. Both may be asynchronous. A listener that throws is logged and skipped, and the site keeps working. Names and arguments are typed in [`src/core/hooks.ts`](../src/core/hooks.ts).

**Actions:** `site.ready`, `post.saved`, `post.published`, `post.trashed`, `post.deleted`, `term.saved`, `term.deleted`, `comment.created`, `comment.status`, `comment.deleted`, `media.added`, `media.deleted`, `menu.saved`, `user.created`, `user.updated`, `user.deleted`, `user.login`, `user.login_failed`, `option.saved`, `plugin.activated`, `plugin.deactivated`, `theme.switched`, `type.renamed`, `update.installed`, `personal.erase`.

**Filters:** `post.data`, `post.copy`, `query.args`, `permalink`, `menu.items`, `block.html`, `upload`, `content`, `entry.card`, `title`, `excerpt`, `head`, `body.start`, `footer`, `document.title`, `request`, `template`, `robots`, `cache.page`, `sitemap`, `mail`, `mail.look`, `mail.transport`, `login.allowed`, `comment.status`, `personal.export`, `admin.menu`, `admin.head`, `admin.footer`.

In `admin.menu`, look for a group by its `name` (`content`, `look`, `reach`, `people`, `extend`, `system`), which does not change with the language; labels may. A screen of a plugin needs no filter, its `group` is enough.

`type.renamed` tells that a type of content or a taxonomy made in the panel has another technical name. The core has already changed everything it keeps, together with settings of plugins that choose types from a list. A plugin that keeps names of types elsewhere, for example in its own option or in a text field, changes them there.

`post.copy` receives the fields of an entry about to be written into its copy. Take out what must not repeat, such as a stock number.

## Cached pages

Finished pages are kept for visitors who are not signed in until anything in the content or the settings changes, or for ten minutes. A plugin whose output differs from visit to visit switches this off for its pages:

```ts
api.addFilter('cache.page', (keep, url) => keep && !url.pathname.startsWith('/lottery/'));
```

## Blocks

```ts
api.addBlock({
  name: 'price', label: 'Price', icon: 'plug', category: 'dynamic',
  fields: [{ name: 'amount', label: 'Amount', type: 'number', default: 10 }],
  render: ({ amount }) => `<p class="price">${Number(amount)} zł</p>`,
});
```

The editor builds the form from `fields` and shows the result of `render`. The page stores only the settings, so a later change of `render` applies to every page.

A list kept as text, one thing in a line, is edited as real fields when it has `lines`:

```ts
{ name: 'hours', label: 'Opening hours', type: 'textarea',
  lines: { button: 'Add a day', fields: [{ name: 'day', label: 'Day', type: 'text' }, { name: 'time', label: 'Hours', type: 'text' }] } }
```

`render` still gets the text, `Monday | 9-17` in each line, so contents saved earlier keep working. `format: 'space'` ends the first part at the first space. `keep: true` on a `select` keeps a saved value that is not among the options now.

## Notices

```ts
api.notice({ type: 'warning', text: 'The key expires in 3 days.', link: { screen: 'settings', label: 'Change the key' } });
```

The panel is a place of work, so a plugin cannot advertise in it. A notice has a type (`error`, `warning`, `success`, `info`), a plain text of up to 200 characters and at most one link, which leads to a screen of the same plugin or to its settings. HTML and web addresses in the text are refused. Put what changes into `values`: `{ text: 'The key expires in {days} days.', values: { days: 3 } }`. Each reader then sees the notice in their own language, and unsafe characters in values are taken out. A plugin has one notice at a time, only people who manage plugins see it, and whoever closes it will not see it again until the text changes. `api.notice(null)` removes it. Do not use the `admin.head` and `admin.footer` filters to work around this.

### What holds in every 1.x version

These rules do not change before Pressa 2.0, neither for plugins nor for Pressa itself:

1. A plugin has one notice at a time, in plain text, about the work of the site. It never advertises, asks for a review or sells a higher plan in the panel.
2. Every notice can be closed, and a closed one does not come back until its text changes.
3. Links in notices lead to screens of the same plugin.
4. A plugin says in its manifest which servers it connects to. Pressa sends no telemetry, and a plugin sends none without the consent of the owner.
5. Switching a plugin off removes its screens, notices and tasks at once. Its data stays until somebody deletes it.

A plugin that breaks them is removed from the catalogue.

### Waiting with fresh versions

When somebody takes over the account of an author, a harmful version is usually found out within days. **Plugins → Add a plugin → Fresh versions** sets how many days a new version waits, 3 at first and 0 for no waiting. The same number holds for themes. A fresh version is announced at once, but it is not offered with one click: the screen says until when it should wait, and installing it earlier needs a tick.

- The age is the number of days this very file has been in the catalogue signed by Pressa. The date an author writes into a package means nothing, and another file under the same number starts from the beginning.
- A version nobody trustworthy knows counts as new. This is the case for a file from a disk and for a catalogue of your own.
- A version marked as a security fix does not wait, nor does any version when the one you have is on the list of bad ones.
- Installing from the command line and with a deployment is a decision already made, so it does not wait.

### Messages to the team

Letters sent with `sendMail()` to people who work on the site also appear under the bell in the panel, where each person chooses what comes by e-mail. A link to a screen of your plugin (`/admin/x/<plugin>/…`) is enough for Pressa to know what the message is about.

## Tasks

The tasks of the site are listed in [`schedule.ts`](../schedule.ts). A plugin adds its own:

```ts
api.schedule('report', 'Weekly report', sendReport).weeklyOn(1, '08:00');
```

Work that takes longer than a page may, such as an import, goes to the queue. It survives a restart of the server, is tried again after an error, and people see its progress in **Zadania**:

```ts
import { MORE } from '@/core/queue';

api.handleJob('sync', async ({ data, state, until, report }) => {
  state.page ??= 1;
  while (Date.now() < until) {
    const { total, last } = await fetchPage(data.source, state.page);
    await report(state.page++, total);
    if (last) return 'All products are up to date.';
  }
  return MORE;
});
await api.addJob('sync', 'Product synchronisation', { source: 'erp' });
```

`state` is kept between parts. Throw `JobStop` instead of a plain error when another attempt makes no sense.

While changes are frozen ([how it works](health.md#freezing-changes)) tasks, long work and routes of plugins wait or answer 503. Mark those that change nothing people see, such as a backup or a count of visits:

```ts
api.schedule('copy', 'Copy to the archive', copy).dailyAt('03:00').whenFrozen();
api.handleJob('copy', copyInParts, { whenFrozen: true });
api.addRoute('visit', countVisit, { whenFrozen: true });
```

A route for payments should not be marked. The operator gets 503 and sends the notification again.

One controller starts them, prevents a task from running twice at a time and records the result. **System → Schedule** shows the last and next run and can start a task by hand.
