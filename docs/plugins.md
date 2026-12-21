# Plugins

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
| `addScreen`, `addPostAction` | a panel screen, an operation on the content list |
| `addRoute` | an address below `/pressa/<plugin>/` |
| `addCapability` | a permission that can be given to roles |
| `addTool` | a tool for AI assistants connected over MCP |
| `schedule` | a periodic task |
| `notice` | a short message in the panel |
| `addStrings` | texts for the translation screen |

Everything a plugin adds disappears when it is switched off.

## Hooks

An action reacts to an event. A filter receives a value and returns it, changed or not. Both may be asynchronous. A listener that throws is logged and skipped, and the site keeps working. Names and arguments are typed in [`src/core/hooks.ts`](../src/core/hooks.ts).

**Actions:** `site.ready`, `post.saved`, `post.published`, `post.trashed`, `post.deleted`, `term.saved`, `term.deleted`, `comment.created`, `comment.status`, `comment.deleted`, `media.added`, `media.deleted`, `menu.saved`, `user.created`, `user.updated`, `user.deleted`, `user.login`, `user.login_failed`, `option.saved`, `plugin.activated`, `plugin.deactivated`, `theme.switched`, `update.installed`, `personal.erase`.

**Filters:** `post.data`, `query.args`, `permalink`, `menu.items`, `block.html`, `upload`, `content`, `title`, `excerpt`, `head`, `body.start`, `footer`, `document.title`, `request`, `template`, `robots`, `sitemap`, `mail`, `mail.transport`, `login.allowed`, `comment.status`, `personal.export`, `admin.menu`, `admin.head`, `admin.footer`.

## Blocks

```ts
api.addBlock({
  name: 'price', label: 'Price', icon: 'plug', category: 'dynamic',
  fields: [{ name: 'amount', label: 'Amount', type: 'number', default: 10 }],
  render: ({ amount }) => `<p class="price">${Number(amount)} zł</p>`,
});
```

The editor builds the form from `fields` and shows the result of `render`. The page stores only the settings, so a later change of `render` applies to every page.

## Notices

```ts
api.notice({ type: 'warning', text: 'The key expires in 3 days.', link: { screen: 'settings', label: 'Change the key' } });
```

The panel is a place of work, so a plugin cannot advertise in it. A notice has a type (`error`, `warning`, `success`, `info`), a plain text of up to 200 characters and at most one link, which leads to a screen of the same plugin or to its settings. HTML and web addresses in the text are refused. A plugin has one notice at a time, only people who manage plugins see it, and whoever closes it will not see it again until the text changes. `api.notice(null)` removes it. Do not use the `admin.head` and `admin.footer` filters to work around this.

## Tasks

The tasks of the site are listed in [`schedule.ts`](../schedule.ts). A plugin adds its own:

```ts
api.schedule('report', 'Weekly report', sendReport).weeklyOn(1, '08:00');
```

One controller starts them, prevents a task from running twice at a time and records the result. **System → Schedule** shows the last and next run and can start a task by hand.
