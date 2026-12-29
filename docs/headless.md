# Sites made with other programs

Pressa can keep the content while the site itself is made with Next.js, Nuxt, a mobile application or anything else.

## Client for JavaScript

```bash
npm install https://github.com/Beziworld/pressa/releases/latest/download/pressa-client.tgz
```

```ts
import { createClient } from 'pressa-client';

const pressa = createClient({ url: 'https://panel.example.com' });
const { items } = await pressa.list('post', { per_page: 10 });
const page = await pressa.find('page', 'about');
for await (const post of pressa.all('post')) console.log(post.title);
```

It has types, works in browsers, Node, Deno, Bun and workers, and has no dependencies. A key (`key: 'pressa_…'`) opens drafts and changes; it acts as your account, so keep it on the server. A failed request throws `PressaError` with `status`.

Beside entries it reads and changes terms, menus, comments, descriptions of files and subscriptions:

```ts
const links = await pressa.navigation('primary', { language: 'en' });
const { items } = await pressa.comments({ entry: 12 });
await pressa.comment({ entry: 12, content: 'Thank you.' });
await pressa.changeMenu(3, { items: [{ kind: 'url', label: 'Start', url: '/' }] });
```

`navigation` gives the finished links of a place in the theme, as visitors get them. `menu` gives the lines as they are edited, and needs a key.

## Client for PHP

Unpack `pressa-client-php.zip` and add it to Composer as a `path` repository. PHP 8.2 with curl is enough.

```php
$pressa = new Pressa\Client('https://panel.example.com', getenv('PRESSA_KEY'));
foreach ($pressa->all('post') as $post) {
    echo $post->title, $post->published_at->format('d.m.Y');
}
$pressa->update('post', 12, ['title' => 'New title', 'version' => $post->version]);
$links = $pressa->navigation('primary');
```

## Events

The site tells what has changed, so a front end can refresh a page at once instead of asking every minute:

```ts
const stop = pressa.onEvent(({ name, data }) => revalidate(data.url), { names: ['content.published', 'content.updated', 'content.removed'] });
```

Events: `content.published`, `content.updated`, `content.removed`, `menu.updated`, `settings.updated`, `media.replaced`. They hold only what everybody may see. After a break the client brings what it has missed, up to a week back. Where long connections are not possible, ask from time to time:

```ts
const { items, last } = await pressa.eventsAfter(previous);
```

To be called instead of listening, subscribe with `subscribe` or use the plugin **Webhooki**.

## Live preview

Enter the address of a preview page in **Settings, API**:

```
https://www.example.com/preview?type={type}&id={id}&token={token}
```

The editor then has the button **Live preview**. The page takes the pass from the address and follows the entry:

```ts
const token = new URLSearchParams(location.search).get('token')!;
const stop = pressa.onPreview(token, (entry) => show(entry), { onError: (error) => say(error.message) });
```

`show` gets the entry now and about a second after each change, with words that are not saved yet. The pass opens this one entry, for two hours, and stops working when its owner loses the right to edit it. It is not a key: it cannot change anything.

Unsaved values of plain custom fields come along. Repeated and nested fields show their last saved values.
