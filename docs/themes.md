# Themes

A theme is a folder in `themes/` with `theme.ts`, `style.css`, `editor.css` and `templates/`. Start with a copy or a child theme:

```bash
npm run pressa make:theme my-theme
```

Themes are found when the project is built, so run `npm run build` after adding one. The development server sees it at once.

## Definition

```ts
import type { Theme } from '@/core/themes';

export default {
  slug: 'my-theme', name: 'My theme', version: '1.0.0', author: 'Me',
  description: 'Shown on the Themes screen.',
  parent: 'one',
  menus: { primary: 'Main menu' },
  areas: { sidebar: 'Sidebar' },
  pageTemplates: { landing: 'Without title' },
  options: [
    { title: 'Colours', fields: [{ name: 'accent', label: 'Main colour', type: 'color', default: '#0a6b4d' }] },
  ],
  setup: (api) => api.addFilter('excerpt', (text) => text.slice(0, 140)),
} satisfies Theme as Theme;
```

`options` make the customizer. Values reach every template as `options`. `setup` receives the same API as a plugin.

## Child themes

A child names its `parent` and contains only what differs:

- a missing template is taken from the parent,
- its `style.css` is loaded after the one of the parent,
- an option with the same name replaces the one of the parent, and new ones are added.

`themes/studio` is a complete example.

## Templates

The first existing file wins:

| View | Files |
| --- | --- |
| Newest posts | `home`, `index` |
| Page set as the front page | `front-page`, then as for a page |
| Post | `single-{type}-{slug}`, `single-{type}`, `single`, `index` |
| Page | the chosen page template, `page-{slug}`, `page`, `index` |
| List of a content type | `archive-{type}`, `archive`, `index` |
| Category or term | `{taxonomy}-{slug}`, `{taxonomy}`, `taxonomy`, `archive`, `index` |
| Author | `author-{slug}`, `author`, `archive`, `index` |
| Search, date | `search` or `date`, `archive`, `index` |
| Missing address | `404`, `index` |

```astro
---
import { Content, Image, titleHtml, type TemplateProps } from '@/theme';
import Base from '../parts/Base.astro';
type Props = TemplateProps;
const { query, context, options, notice } = Astro.props;
---
<Base context={context} options={options}>
  <h1 set:html={await titleHtml(query.post!)} />
  <Content post={query.post!} notice={notice} />
</Base>
```

`@/theme` exports what a theme needs: `Head`, `Foot`, `Menu`, `Widgets`, `Content`, `Comments`, `Pagination`, `Image`, `Languages`, `queryPosts()`, `permalink()`, `field()` for custom fields, `t()` for texts and more. The layout must contain `Head` and `Foot`, because plugins print there.
