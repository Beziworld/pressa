# Themes

There are two ways to make a theme:

| | In a package | In the code |
| --- | --- | --- |
| Holds | settings, colours, typefaces, styles, layouts made of blocks | the same, and templates in Astro and `setup` |
| Needs a build | no, it is installed in the panel | yes |
| Good for | a look you give to other sites | a site with templates of its own |

## Themes installed in the panel

The quickest way needs no files. Set colours and typefaces in **Customize**, lay out the header, cards or the page of a post in **Parts of the site**, then choose **Themes → Download the look as a theme**. The file holds colours, sizes, typefaces with their files, published parts and their pictures. The logo, texts and addresses of the site stay behind.

To write one by hand:

```bash
npm run pressa theme:new my-look
npm run pressa theme:pack my-look
npm run pressa theme:install my-look/dist/my-look-1.0.0.pressa -- --yes
```

```
my-look/
  theme.json        description, settings, palette, typefaces, layouts
  style.css         styles of the site, after those of the parent
  editor.css        styles of the editor, optional
  screenshot.webp   picture for the Themes screen
  fonts/ images/    files used by styles and layouts
  layouts/card.html content of the layout for the place `card`
  .pressa-key       your key; keep a copy and never publish it
```

```json
{
  "format": 1, "slug": "my-look", "name": "My look", "version": "1.0.0", "author": "Me",
  "description": "Shown on the Themes screen.", "pressa": ">=1.2 <2", "parent": "paper",
  "palette": { "light": { "bg": "#fffaf2" }, "dark": { "bg": "#17110c" } },
  "defaults": { "accent": "#8a3b12", "look_head": "display" },
  "fonts": [{ "key": "display", "name": "Display", "kind": "serif", "files": [{ "file": "fonts/display.woff2", "from": 400, "to": 700, "italic": false }] }],
  "options": [{ "title": "Cards", "fields": [
    { "name": "card_line", "label": "Border", "type": "range", "default": 1, "min": 0, "max": 6, "css": "--card-line", "unit": "px" },
    { "name": "card_shape", "label": "Shape", "type": "select", "default": "soft", "options": { "soft": "Soft", "sharp": "Sharp" }, "mark": true }
  ] }],
  "layouts": [{ "place": "card", "title": "Card" }]
}
```

- `parent` is a theme of the build: `one`, `paper`, `studio`, `class`, `market`, `practice`, `stage` or `table`, or none. A theme without a parent gets the templates but not a single style.
- `defaults` sets starting values of its own settings, of those every theme has and of those of the parent.
- A field with `css` becomes a CSS variable; with `mark` it stands on the page as `data-theme-card-shape="soft"`.
- `layouts` are for `header`, `footer`, `list`, `single`, `card` and `lost`; `where` limits one to `front`, `posts`, `pages` or `lists`. A part made by the owner of the site always comes first. A picture of the theme has the address `/theme-files/images/name.webp`.
- Styles and layouts may use only files from the package. `@import` and addresses of other servers are refused, so a theme cannot learn who visits the site.

Before the installation the panel lists what is wrong: weak contrast, heavy styles, fonts and pictures, typefaces without Polish letters, unknown blocks, a hidden focus outline. Then the theme can be seen with the content of the site before visitors get it. A new version of the theme in use waits in the same way. The previous version and the previous theme are one button away.

A new version waits a few days before it is offered, the same as [a plugin](plugins.md#waiting-with-fresh-versions).

To put a theme on the public list, see [the catalogue](../catalog/README.md#submit-a-theme).

## Themes in the code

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

### Styles of the owner

**Customize → Own CSS** holds styles written by the owner of a site. They come after the styles of the theme, show in the preview while they are written, and every version can be brought back. A bracket or a quotation without an end is pointed out with its line, because a browser drops everything after it.

### Small helpers

- `closestTo(path)` gives published entries with addresses similar to one that leads nowhere, for the page 404.
- `creditHtml(id)` gives the line about the author of a picture and about the part of AI in it. Print it wherever your theme shows a picture without its caption, such as a cover.
- `query.type.description` is the introduction of a list of a type; pass it through `own()` so it can be translated.

## Tailwind and Astro components

A theme is made of Astro files, so everything Astro knows works in it: components with their own `<style>` and `<script>`, and packages of components from npm. Styles of a component stay with it.

Scripts of components need nothing more. A script written straight into the markup (`is:inline`) is stopped by the full protection against foreign scripts, unless it goes through the function that tells the browser its hash:

```astro
---
import { siteScript } from '@/core/site-scripts';
---
<Fragment set:html={siteScript(`document.documentElement.dataset.ready = '1'`)} />
```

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
