# Your first plugin

In less than an hour you will have a plugin that works, has tests and can be installed from the panel. You need Node.js 24 or newer. You need neither the code of Pressa nor a site.

To try everything without installing anything, open the repository of Pressa in GitHub Codespaces: a site with sample content starts by itself, and the login with the password is in the terminal.

## 1. Begin

```bash
npx https://github.com/Beziworld/pressa/releases/latest/download/pressa-kit.tgz new my-hours
cd my-hours
npm install
npm test
```

The folder holds:

| File | What it is |
| --- | --- |
| `plugin.ts` | the plugin |
| `plugin.test.mjs` | its test |
| `.github/workflows/plugin.yml` | tests after every change, a release after every tag |
| `.pressa-key` | your key. It signs every version. **Keep a copy and never publish it**: without it you cannot release the next version |

## 2. Write

Change `plugin.ts` so that the block says whether a shop is open:

```ts
import { definePlugin } from 'pressa-kit';

export default definePlugin({
  slug: 'my-hours', name: 'Opening hours', version: '1.0.0', author: 'Me', license: 'MIT', pressa: '>=1.0 <2',
  description: 'Says whether we are open now.',
  settings: [{ title: 'Hours', fields: [
    { name: 'from', label: 'Open from', type: 'time', default: '09:00' },
    { name: 'to', label: 'Open until', type: 'time', default: '17:00' },
  ] }],
  register(api) {
    api.addBlock({
      name: 'my-hours', label: 'Opening hours', icon: 'clock', category: 'dynamic',
      render: () => {
        const { from, to } = api.settings();
        return `<p>${api.escape(api.t('We are open from {from} to {to}.', { from, to }))}</p>`;
      },
    });
  },
});
```

Fields make forms by themselves: these two appear in the settings of the plugin. Everything a person has typed goes through `api.escape` before it lands in HTML.

## 3. Test

```js
test('shows the hours from the settings', async () => {
  plugin.site.settings.to = '20:00';
  assert.equal(await plugin.block('my-hours'), '<p>We are open from 09:00 to 20:00.</p>');
});
```

`npm test` runs the plugin in the same closed process as a real site, with a small site kept in memory around it. What a site would refuse is refused here as well. `plugin.site` holds settings, entries, tables, sent mail and files, so a test can prepare and read them. `plugin` also calls screens (`screen`, `send`), addresses (`route`), tasks (`task`), filters and actions.

`npm run check` runs every part of the plugin and gives marks for security, speed and accessibility, with remarks such as a field without a label or a page that takes too long. The catalogue does the same.

## 4. Try it on a site

```bash
npm run pack
```

In the panel choose **Plugins, Add a plugin** and upload the file from `dist`. The screen says what the plugin asks for, and it starts at once. From the command line: `npm run pressa plugin:install dist/my-hours-1.0.0.pressa -- --yes`.

## 5. Publish

1. Put the folder in a repository on GitHub. The key stays out of it, because `.gitignore` names it.
2. Add the text of `.pressa-key` as the secret `PRESSA_KEY` in **Settings, Secrets and variables, Actions**.
3. `git tag v1.0.0 && git push --tags`. The workflow tests the plugin, signs it and makes a release with the file.
4. To be found by everybody, submit it to the [catalogue](../catalog/README.md).

For the next version raise `version` and push another tag. Sites with the plugin show that it waits.

## What a plugin may do

Without asking, a plugin reads published content and keeps its own data: settings, records and tables. For anything else it asks in `needs`, and the administrator sees the list before installing:

| Need | Opens |
| --- | --- |
| `network: ['api.example.com']` | `fetch` to these hosts |
| `mail` | `api.sendMail` |
| `files` | `api.files`, a folder of up to 200 MB |
| `schedule` | `api.schedule` and jobs in the background |
| `accounts` | names, roles and addresses of accounts |
| `content` | drafts, changes of entries and of categories |
| `media` | `api.media.add` and `api.media.update` |
| `comments` | comments that wait, and moderating them |
| `events: ['order.created']` | news of these events, with data of people they concern |
| `tools` | tools for AI assistants |
| `scripts` | `client.js` and `style.css` of the plugin on pages of the site |

The plugin has no disk, no environment variables, no database and no network of its own, and it cannot start programs. A version that asks for more than the last one, or is signed with another key, waits for the administrator's consent.

HTML loses scripts, styles and event handlers unless the plugin has `scripts`. A form may be sent to the page it stands on or to an address of the same plugin.

### Places to appear

| Call | Where |
| --- | --- |
| `api.addWidget` | sidebars and other areas of the theme |
| `api.addTile` | the start screen of the panel |
| `api.addLivePart(name, run)` | a part of a page that differs from person to person; put `api.livePart(name)` into the HTML of a block |
| `api.addTool` | tools of an AI assistant connected to the site |
| `api.notice` | a message for people who manage plugins |

### Categories, files and comments

`api.terms`, `api.media` and `api.comments` read what visitors can see without asking for anything. Changes need `content`, `media` or `comments`. A file may have up to 8 MB, and passes the same checks as one sent in the panel.

### Events and other systems

```ts
needs: { network: ['api.example.com'], events: ['order.created'] },
register(api) {
  api.addChannel('crm', async (order) => {
    const answer = await fetch('https://api.example.com/orders', { method: 'POST', body: JSON.stringify(order) });
    if (answer.status === 401) return { refused: 'The key is wrong.' };
    if (!answer.ok) throw new Error(`Status ${answer.status}`);
  });
  api.onEvent((event, order) => api.send('crm', `Order ${order.number}`, order));
},
```

`api.send` writes the message down, so it survives a restart, and tries again for three days. `{ refused }` ends the tries at once.

### Tables

```ts
tables: { books: { columns: { title: 'text', done: 'bool', added: 'date' }, index: ['done'] } },
```

`api.table('books')` has `insert`, `find`, `count`, `update` and `remove`. Conditions are plain objects: `{ done: false, added: { '<': '2026-01-01' } }`. A new version may add columns; they appear with the update. `migrate(from, api)` runs once after it, to fill them in.

### Work in the background

`api.schedule(name, label, '30 3 * * *', run)` repeats a task. For long work call `api.addJob(kind, label, data)` and handle it with `api.handleJob(kind, run)`: return `{ more: true, state }` to go on in a moment, or a sentence when it is done. People see the progress in **Jobs**.

### Languages

`api.t('Text')` looks for a translation in `lang/en.json`, `lang/de.json` and so on. `npm run strings` collects texts of the plugin into these files. Others can add languages in the catalogue, without a new version.

### When something fails

An error of a plugin never stops a page. A plugin that does not answer in time is stopped, and one that crashes three times goes back to its previous version when it was updated within a day; otherwise it is switched off, with a message in the panel. The previous version can also be brought back by hand on the **Plugins** screen, apart from everything else.
