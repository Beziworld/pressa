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

### Appearance every theme gets

Colours of the page, dark mode, typefaces, sizes, motion and printing are added to the customizer of every theme. Pressa writes them as CSS variables in the head of the page: `--bg`, `--band`, `--text`, `--muted`, `--line`, `--accent`, `--on-accent`, `--deep`, `--radius`, `--size`, `--sans`, `--head`, `--serif`, `--scale`, `--space` and `--width`. Use them in `style.css`, and multiply large headings by `--scale` and the space between sections by `--space`:

```css
h1 { font-size: calc(var(--scale, 1) * clamp(36px, 5vw, 60px)); }
section { padding-block: calc(var(--space, 1) * clamp(36px, 4.6vw, 68px)); }
```

A theme sets its starting values with `palette` and `look`:

```ts
palette: { light: { bg: '#fffaf2', text: '#2a1c12' }, dark: { bg: '#17110c' } },
look: { look_head: 'fraunces', look_button: 'pill' },
```

A field named `accent` is the main colour, `dark` is the background of dark sections, `text_size` and `radius` get separate values for a tablet and a phone. The panel shows the contrast of each colour. For a colour of your own name the backgrounds in `against: ['look_bg']`.

`<Logo options={options} />` prints the logo with its version for dark pages, and `<ModeSwitch options={options} />` the button that changes the mode. An element with `data-look="footer_text"` opens that setting when it is clicked in the preview.

When the owner changes the theme, fields with the same name and type go along: the logo, texts, links and profiles always, colours and typefaces when asked.

### Parts made in the editor

On the screen "Parts of the site" the owner lays out the header, footer, lists, the page of a post, cards, the 404 page, the text at the sign-in, the maintenance page, windows and bars. Each part says on which pages it works; the most exact rule wins. A draft changes nothing.

A theme supports them in two places. Its layout asks for a header and a footer, and shows its own when there is none:

```astro
---
import { partFor, placeHtml } from '@/theme';
const made = await placeHtml('header', context, options);
---
{made ? <header class="site-head"><Pieces html={made} context={context} options={options} /></header> : <header>…</header>}
```

The template `part` prints a list, a post or the 404 page; it gets the HTML as `made`. Without this template those places stay with the theme. Some blocks leave a mark for a component of the theme, such as the text of the post, comments or page numbers. `pieces(html)` splits the text at those marks; `themes/one/parts/Pieces.astro` is a complete example. A child theme has all of it from its parent.

A link to `#okno-12` opens the window whose number is 12. The number stands at the end of the address of the part in the panel.

A menu item with "Wide panel with columns" gets the class `has-panel` on its `li`; pictures and notes stand inside of links.

## Tailwind and Astro components

A theme is made of Astro files, so everything Astro knows works in it: components with their own `<style>` and `<script>`, and packages of components from npm. Styles of a component stay with it.

Tailwind is switched on by the style sheet of the theme. There is nothing to configure:

```css
@layer theme, utilities;
@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/utilities.css" source("./") important;

@theme inline {
  --color-ink: var(--text);
  --color-accent: var(--accent);
}
```

`source("./")` keeps Tailwind to the files of this theme. `@theme inline` turns the colours of the customizer into Tailwind colours, so `text-ink` follows the owner's choice and the dark mode. The base styles of Tailwind are left out here, because a parent theme has its own; a theme without a parent may take them with `@import "tailwindcss" source("./")`.

`examples/themes/tailwind` is a complete example, and `examples/themes/bare` is the smallest theme without a parent. Copy a folder to `themes/` and build the site.

## Child themes

A child names its `parent` and contains only what differs:

- a missing template is taken from the parent,
- its `style.css` is loaded after the one of the parent,
- an option with the same name replaces the one of the parent, and new ones are added.

`themes/studio` is a complete example. `themes/market`, `table`, `class`, `paper`, `practice` and `stage` are children of One as well: each has a palette, typefaces, a style sheet and a `home` template, and takes the rest from the parent.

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
