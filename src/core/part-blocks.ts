import { authorsOf } from './authors.ts';
import type { Block } from './blocks.ts';
import type { Field } from './fields.ts';
import { authorPath, homePath, own, searchPath, t } from './i18n.ts';
import { imageTag } from './media.ts';
import { buildTree, findMenu, menuTree } from './menus.ts';
import { option, siteAddress } from './options.ts';
import { partScope, piece } from './parts.ts';
import { excerpt, formatDate, mainTerm, permalink, postTerms, queryPosts, termLink, type Post } from './posts.ts';
import { link, list, taxonomyField } from './site-lists.ts';
import { taxonomy } from './types.ts';
import { activeTheme, themeOptions } from './themes.ts';
import { escapeHtml, plain } from './util.ts';

/**
 * Blocks for parts of a site. In the editor, where there is no page around them, they show the
 * newest entry. Lists of menus and areas are read when asked for, because the theme may change.
 */
const sample = async (post: Post | null): Promise<Post | null> =>
  post && post.type !== 'pressa__part' ? post : partScope() ? null : ((await queryPosts({ total: false, perPage: 1 })).posts[0] ?? null);
const note = (text: string): string => `<p class="ink-muted">${escapeHtml(text)}</p>`;
const settings = (): Record<string, any> => partScope()?.options ?? themeOptions();
async function logo(size = 38): Promise<string> {
  const options = settings();
  const name = escapeHtml(own(option('site_title')));
  const image = (id: number): Promise<string> => imageTag(id, { size: 'medium', alt: own(option('site_title')), eager: true });
  const inside = options.logo
    ? options.logo_dark
      ? `<span class="logo-light">${await image(options.logo)}</span><span class="logo-dark">${await image(options.logo_dark)}</span>`
      : await image(options.logo)
    : name;
  return `<p class="site-name" style="--logo:${Math.min(200, Math.max(16, Number(size) || 38))}px"><a href="${homePath()}">${inside}</a></p>`;
}
async function menu(place: string, layout: string, folded: boolean): Promise<string> {
  const { menuHtml } = await import('./widgets.ts');
  const path = partScope()?.context.url.pathname ?? '/';
  const number = Number(place);
  const items = number ? await findMenu(number).then((found) => (found ? buildTree(found.items, path) : [])) : await menuTree(place, path);
  if (!items.length) return partScope() ? '' : note(t('To menu jest puste.'));
  const nav = `<nav class="site-nav is-${layout === 'column' ? 'column' : 'row'}" aria-label="${escapeHtml(t('Menu'))}">${menuHtml(items)}</nav>`;
  return folded
    ? `<div class="part-menu"><button type="button" class="menu-button" data-part-menu aria-expanded="false">${escapeHtml(t('Menu'))}</button><div class="part-menu-inside">${nav}</div></div>`
    : nav;
}
const search = (): string => {
  const label = escapeHtml(t('Szukaj'));
  return `<form action="${searchPath()}" role="search" class="head-search"><input type="search" name="q" placeholder="${label}" aria-label="${label}" required><button aria-label="${label}"><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="7.5" cy="7.5" r="5.5"/><path d="m12 12 5 5"/></svg></button></form>`;
};
const menuField = (): Field => ({
  name: 'menu',
  label: 'Menu',
  type: 'select',
  required: true,
  default: 'primary',
  get options() {
    return activeTheme().menus ?? {};
  },
});
/** Text with the year, the name and the description of the site in place of words in brackets. */
const filled = (text: string): string =>
  escapeHtml(text)
    .replace(/\{(rok|year|jahr)\}/gi, String(new Date().getFullYear()))
    .replace(/\{(nazwa|name)\}/gi, escapeHtml(own(option('site_title'))))
    .replace(/\{(opis|tagline)\}/gi, escapeHtml(own(option('tagline'))));

export const partBlocks = (): Block[] => [
  {
    name: 'site-row',
    label: 'Pasek nagłówka',
    icon: 'menu',
    category: 'site',
    description: 'Logo, menu i narzędzia w jednym rzędzie. Na telefonie menu chowa się pod przyciskiem.',
    keywords: 'header nawigacja',
    fields: [
      { name: 'logo', label: 'Logo', type: 'toggle', default: true },
      { name: 'size', label: 'Wysokość logo (px)', type: 'number', default: 38, min: 16, max: 200 },
      menuField(),
      { name: 'search', label: 'Wyszukiwarka', type: 'toggle' },
      { name: 'languages', label: 'Przełącznik języków', type: 'toggle', default: true },
      { name: 'mode', label: 'Zmiana trybu jasny i ciemny', type: 'toggle' },
      { name: 'button', label: 'Tekst przycisku', type: 'text' },
      { name: 'url', label: 'Adres przycisku', type: 'url' },
      { name: 'middle', label: 'Menu na środku', type: 'toggle' },
    ],
    render: async (item) => {
      const { menuHtml } = await import('./widgets.ts');
      const path = partScope()?.context.url.pathname ?? '/';
      const items = Number(item.menu) ? buildTree((await findMenu(Number(item.menu)))?.items ?? [], path) : menuTree(item.menu, path);
      const inside = [
        `<nav class="site-nav" aria-label="${escapeHtml(t('Menu główne'))}">${menuHtml(await items)}</nav>`,
        item.search ? search() : '',
        item.languages && partScope() ? piece('languages') : '',
        item.mode && partScope() ? piece('mode') : '',
        item.button && item.url ? `<a class="button small" href="${escapeHtml(item.url)}">${escapeHtml(item.button)}</a>` : '',
      ].join('');
      return `<div class="head-row${item.middle ? ' is-middle' : ''}">${item.logo ? await logo(item.size) : ''}<button type="button" class="menu-button" data-part-menu aria-expanded="false">${escapeHtml(t('Menu'))}</button><div class="head-menu">${inside}</div></div>`;
    },
  },
  {
    name: 'site-logo',
    label: 'Logo',
    icon: 'image',
    category: 'site',
    description: 'Logo z ustawień wyglądu albo nazwa witryny.',
    fields: [{ name: 'size', label: 'Wysokość (px)', type: 'number', default: 38, min: 16, max: 200 }],
    render: (item) => logo(item.size),
  },
  {
    name: 'site-menu',
    label: 'Menu',
    icon: 'menu',
    category: 'site',
    description: 'Menu z ekranu Menu, w rzędzie albo w kolumnie.',
    keywords: 'nawigacja',
    fields: [
      menuField(),
      {
        name: 'layout',
        label: 'Układ',
        type: 'select',
        required: true,
        default: 'row',
        options: { row: 'W rzędzie', column: 'W kolumnie' },
      },
      { name: 'folded', label: 'Na telefonie pod przyciskiem', type: 'toggle' },
    ],
    render: (item) => menu(String(item.menu), item.layout, item.folded),
  },
  {
    name: 'site-languages',
    label: 'Przełącznik języków',
    icon: 'languages',
    category: 'site',
    description: 'Odnośniki do tej strony w innych językach.',
    fields: [],
    render: () => (partScope() ? piece('languages') : note(t('Przełącznik języków'))),
  },
  {
    name: 'site-mode',
    label: 'Zmiana trybu',
    icon: 'moon',
    category: 'site',
    description: 'Przycisk między trybem jasnym a ciemnym.',
    fields: [],
    render: () => (partScope() ? piece('mode', { always: true }) : note(t('Zmiana trybu'))),
  },
  {
    name: 'site-widgets',
    label: 'Miejsce na widgety',
    icon: 'widgets',
    category: 'site',
    description: 'Widgety z wybranego miejsca motywu.',
    fields: [
      {
        name: 'area',
        label: 'Miejsce',
        type: 'select',
        required: true,
        default: 'footer',
        get options() {
          return activeTheme().areas ?? {};
        },
      },
    ],
    render: async (item) => {
      const html = await (await import('./widgets.ts')).renderArea(item.area, partScope()?.context.url.pathname);
      return html ? `<div class="foot-widgets">${html}</div>` : partScope() ? '' : note(t('W tym miejscu nie ma widgetów.'));
    },
  },
  {
    name: 'site-copyright',
    label: 'Informacja o prawach',
    icon: 'info',
    category: 'site',
    description: 'Tekst z bieżącym rokiem i nazwą witryny.',
    fields: [{ name: 'text', label: 'Tekst', type: 'text', placeholder: '© {rok} {nazwa}', help: 'Możesz użyć {rok}, {nazwa} i {opis}.' }],
    render: (item) => `<p class="ink-muted">${filled(own(String(item.text || '© {rok} {nazwa}')))}</p>`,
  },

  {
    name: 'entry-title',
    label: 'Tytuł wpisu',
    icon: 'heading',
    category: 'site',
    fields: [
      { name: 'level', label: 'Poziom', type: 'select', required: true, default: '1', options: { 1: 'H1', 2: 'H2', 3: 'H3' } },
      { name: 'link', label: 'Prowadzi do wpisu', type: 'toggle' },
    ],
    render: async (item, page) => {
      const post = await sample(page);
      if (!post) return '';
      const { titleHtml } = await import('./render.ts');
      const title = await titleHtml(post);
      return `<h${item.level} class="entry-title">${item.link ? `<a href="${escapeHtml(await permalink(post))}">${title}</a>` : title}</h${item.level}>`;
    },
  },
  {
    name: 'entry-image',
    label: 'Obraz wpisu',
    icon: 'image',
    category: 'site',
    fields: [
      { name: 'link', label: 'Prowadzi do wpisu', type: 'toggle' },
      {
        name: 'shape',
        label: 'Kształt',
        type: 'select',
        required: true,
        default: 'wide',
        options: { wide: 'Poziomy', square: 'Kwadrat', tall: 'Pionowy', free: 'Jak w pliku' },
      },
    ],
    render: async (item, page) => {
      const post = await sample(page);
      if (!post?.featured_id) return '';
      const image = await imageTag(post.featured_id, {
        size: partScope()?.card ? 'medium' : 'large',
        sizes: partScope()?.card ? '(min-width: 1000px) 400px, 100vw' : '100vw',
        ...(item.link ? { alt: '' } : {}),
      });
      return `<figure class="entry-image is-${item.shape}">${item.link ? `<a href="${escapeHtml(await permalink(post))}" tabindex="-1" aria-hidden="true">${image}</a>` : image}</figure>`;
    },
  },
  {
    name: 'entry-meta',
    label: 'Dane wpisu',
    icon: 'calendar',
    category: 'site',
    description: 'Data, autor, kategoria i czas czytania.',
    fields: [
      { name: 'date', label: 'Data', type: 'toggle', default: true },
      { name: 'author', label: 'Autor', type: 'toggle', default: true },
      { name: 'term', label: 'Kategoria', type: 'toggle', default: true },
      { name: 'time', label: 'Czas czytania', type: 'toggle' },
    ],
    render: async (item, page) => {
      const post = await sample(page);
      if (!post) return '';
      const [writers, term] = [item.author ? await authorsOf(post) : [], item.term ? await mainTerm(post, 'category') : undefined];
      const parts = [
        item.date && `<time datetime="${post.published_at ?? ''}">${escapeHtml(formatDate(post.published_at ?? post.updated_at))}</time>`,
        writers.length &&
          `<span class="authors">${writers.map((writer) => `<a href="${escapeHtml(authorPath(writer.slug))}">${escapeHtml(writer.name)}</a>`).join(', ')}</span>`,
        term && `<a href="${escapeHtml(termLink(term))}">${escapeHtml(term.name)}</a>`,
        item.time &&
          !post.password &&
          `<span>${escapeHtml(t('{count} min czytania', { count: Math.max(1, Math.round(plain(post.content).split(' ').length / 200)) }))}</span>`,
      ].filter(Boolean);
      return parts.length ? `<p class="meta">${parts.join('')}</p>` : '';
    },
  },
  {
    name: 'entry-excerpt',
    label: 'Zajawka',
    icon: 'paragraph',
    category: 'site',
    fields: [{ name: 'words', label: 'Najwyżej słów', type: 'number', default: 24, min: 5, max: 100 }],
    render: async (item, page) => {
      const post = await sample(page);
      const text = post && (await excerpt(post, item.words));
      return text ? `<p class="entry-text">${escapeHtml(text)}</p>` : '';
    },
  },
  {
    name: 'entry-content',
    label: 'Treść wpisu',
    icon: 'page',
    category: 'site',
    fields: [],
    render: () => (partScope() ? piece('content') : note(t('Tu pojawi się treść wpisu.'))),
  },
  {
    name: 'entry-tags',
    label: 'Tagi wpisu',
    icon: 'tag',
    category: 'site',
    fields: [],
    render: async (_, page) => {
      const post = await sample(page);
      const tags = post ? await postTerms(post.id, 'tag') : [];
      return tags.length
        ? `<ul class="tags" aria-label="${escapeHtml(t('Tagi'))}">${tags.map((tag) => `<li><a href="${escapeHtml(termLink(tag))}">${escapeHtml(tag.name)}</a></li>`).join('')}</ul>`
        : '';
    },
  },
  {
    name: 'entry-terms',
    label: 'Kategorie wpisu',
    icon: 'tag',
    category: 'site',
    description: 'Kategorie, tagi albo inny podział, do którego należy wpis.',
    keywords: 'taksonomia',
    fields: [
      taxonomyField(),
      {
        name: 'layout',
        label: 'Układ',
        type: 'select',
        required: true,
        default: 'tags',
        options: { tags: 'Etykiety', line: 'W jednym wierszu' },
      },
      { name: 'label', label: 'Tekst przed listą', type: 'text' },
    ],
    render: async (item, page) => {
      const post = await sample(page);
      const kind = taxonomy(item.taxonomy);
      const terms = post && kind ? await postTerms(post.id, kind.name) : [];
      if (!kind || !terms.length) return '';
      const links = terms.map((term) => link(termLink(term), term.name));
      const label = item.label ? own(String(item.label)) : '';
      return item.layout === 'line'
        ? `<p class="meta">${label ? `<span>${escapeHtml(label)}</span>` : ''}<span>${links.join(', ')}</span></p>`
        : `${label ? `<p class="meta">${escapeHtml(label)}</p>` : ''}${list(links, 'tags').replace('<ul', `<ul aria-label="${escapeHtml(label || t(kind.label))}"`)}`;
    },
  },
  {
    name: 'entry-updated',
    label: 'Data aktualizacji',
    icon: 'calendar',
    category: 'site',
    description: 'Kiedy ostatnio zmieniono wpis. Nie pokazuje się w dniu publikacji.',
    keywords: 'zmiana odświeżono',
    fields: [{ name: 'text', label: 'Tekst przed datą', type: 'text', help: 'Puste: „Zaktualizowano” w języku strony.' }],
    render: async (item, page) => {
      const post = await sample(page);
      if (!post) return '';
      const [first, last] = [formatDate(post.published_at), formatDate(post.updated_at)];
      if (partScope() && (first === last || String(post.updated_at) <= String(post.published_at))) return '';
      return `<p class="meta entry-updated"><span>${escapeHtml(item.text ? own(String(item.text)) : t('Zaktualizowano'))} <time datetime="${escapeHtml(post.updated_at)}">${escapeHtml(last)}</time></span></p>`;
    },
  },
  {
    name: 'entry-neighbours',
    label: 'Poprzedni i następny wpis',
    icon: 'line',
    category: 'site',
    description: 'Odnośniki do wpisów opublikowanych tuż przed tym i tuż po nim.',
    keywords: 'nawigacja kolejny sąsiednie',
    fields: [
      { name: 'same', label: 'Tylko z tej samej kategorii', type: 'toggle' },
      { name: 'image', label: 'Obraz', type: 'toggle' },
    ],
    render: async (item, page) => {
      const post = await sample(page);
      if (!post?.published_at) return '';
      const term = item.same ? await mainTerm(post, 'category') : undefined;
      if (item.same && !term) return '';
      const beside = async (later: boolean): Promise<string> => {
        const [mark, order] = later ? ['>', 'ASC'] : ['<', 'DESC'];
        const found = await queryPosts({
          total: false,
          perPage: 1,
          type: post.type,
          term: term?.id,
          language: post.language || undefined,
          exclude: [post.id],
          // Entries of the same moment, as after an import, follow their numbers.
          only: [
            {
              sql: `p.published_at ${mark} ? OR (p.published_at = ? AND p.id ${mark} ?)`,
              params: [post.published_at!, post.published_at!, post.id],
            },
          ],
          by: { sql: `p.published_at ${order}, p.id ${order}`, params: [] },
        });
        const [other] = found.posts;
        if (!other) return '';
        const image = item.image && other.featured_id ? await imageTag(other.featured_id, { size: 'thumbnail', alt: '' }) : '';
        return `<a class="is-${later ? 'next' : 'previous'}" rel="${later ? 'next' : 'prev'}" href="${escapeHtml(await permalink(other))}">${image}<span><small>${escapeHtml(later ? t('Następny') : t('Poprzedni'))}</small>${escapeHtml(other.title)}</span></a>`;
      };
      const links = (await Promise.all([beside(false), beside(true)])).join('');
      return links ? `<nav class="entry-neighbours" aria-label="${escapeHtml(t('Poprzedni i następny wpis'))}">${links}</nav>` : '';
    },
  },
  {
    name: 'entry-share',
    label: 'Udostępnianie',
    icon: 'external',
    category: 'site',
    description: 'Zwykłe odnośniki, bez skryptów i śledzenia innych serwisów.',
    keywords: 'facebook linkedin poleć social',
    fields: [
      { name: 'text', label: 'Tekst przed przyciskami', type: 'text', help: 'Puste: „Udostępnij” w języku strony.' },
      { name: 'copy', label: 'Kopiuj adres', type: 'toggle', default: true },
      { name: 'more', label: 'Lista aplikacji w telefonie', type: 'toggle', default: true },
      { name: 'facebook', label: 'Facebook', type: 'toggle', default: true },
      { name: 'linkedin', label: 'LinkedIn', type: 'toggle', default: true },
      { name: 'mail', label: 'E-mail', type: 'toggle', default: true },
    ],
    render: async (item, page) => {
      const post = await sample(page);
      if (!post || (partScope() && post.status !== 'publish')) return '';
      const url = siteAddress() + (await permalink(post));
      const code = encodeURIComponent(url);
      // In the editor nothing starts the scripts, so buttons that wait for them are shown at once.
      const wait = partScope() ? ' hidden' : '';
      const out = (address: string, name: string): string =>
        `<a href="${escapeHtml(address)}" target="_blank" rel="noopener nofollow">${name}</a>`;
      const buttons = [
        item.copy && `<button type="button" data-share="copy"${wait}>${escapeHtml(t('Kopiuj adres'))}</button>`,
        item.more && `<button type="button" data-share="more"${wait}>${escapeHtml(t('Wyślij dalej'))}</button>`,
        item.facebook && out(`https://www.facebook.com/sharer/sharer.php?u=${code}`, 'Facebook'),
        item.linkedin && out(`https://www.linkedin.com/sharing/share-offsite/?url=${code}`, 'LinkedIn'),
        item.mail && `<a href="mailto:?subject=${encodeURIComponent(post.title)}&amp;body=${code}">E-mail</a>`,
      ].filter(Boolean);
      return buttons.length
        ? `<div class="entry-share" data-use="share" data-url="${escapeHtml(url)}" data-title="${escapeHtml(post.title)}" data-done="${escapeHtml(t('Skopiowano'))}"><span>${escapeHtml(item.text ? own(String(item.text)) : t('Udostępnij'))}</span>${buttons.join('')}</div>`
        : '';
    },
  },
  {
    name: 'entry-author',
    label: 'O autorze',
    icon: 'user',
    category: 'site',
    fields: [],
    render: async (_, page) => {
      const post = await sample(page);
      const writers = post ? (await authorsOf(post)).filter((writer) => writer.bio) : [];
      return (
        await Promise.all(
          writers.map(
            async (writer) =>
              `<aside class="author-box">${await imageTag(writer.avatar_id, { size: 'thumbnail', alt: '' })}<div><h2><a href="${escapeHtml(authorPath(writer.slug))}">${escapeHtml(writer.name)}</a></h2>${writer.job ? `<p class="author-job">${escapeHtml(writer.job)}</p>` : ''}<p>${escapeHtml(writer.bio)}</p></div></aside>`,
          ),
        )
      ).join('');
    },
  },
  {
    name: 'entry-related',
    label: 'Podobne wpisy',
    icon: 'news',
    category: 'site',
    fields: [{ name: 'count', label: 'Liczba wpisów', type: 'number', default: 3, min: 1, max: 12 }],
    render: async (item, page) => {
      const post = await sample(page);
      const term = post && (await mainTerm(post, 'category'));
      return post && partScope()
        ? piece('entries', { from: 'related', term: term?.id ?? null, count: item.count, layout: 'cards' })
        : note(t('Podobne wpisy'));
    },
  },
  {
    name: 'entry-comments',
    label: 'Komentarze',
    icon: 'comments',
    category: 'site',
    fields: [],
    render: () => (partScope() ? piece('comments') : note(t('Tu pojawią się komentarze.'))),
  },

  {
    name: 'list-title',
    label: 'Tytuł listy',
    icon: 'heading',
    category: 'site',
    description: 'Nazwa kategorii, autora albo szukane słowa, z opisem.',
    fields: [{ name: 'about', label: 'Opis', type: 'toggle', default: true }],
    render: (item) => {
      const query = partScope()?.context.query;
      if (!query) return `<h1>${escapeHtml(t('Tytuł listy'))}</h1>`;
      const about = query.term?.description || query.author?.bio || own(query.type?.description ?? '');
      return `<h1>${escapeHtml(query.kind === 'home' && query.root ? own(option('site_title')) : query.title)}</h1>${item.about && about ? `<p class="size-lg ink-muted">${escapeHtml(about)}</p>` : ''}`;
    },
  },
  {
    name: 'list-entries',
    label: 'Wpisy z listy',
    icon: 'news',
    category: 'site',
    description: 'Wpisy strony, na której jesteś. Ich karty zmienisz w części „Karta wpisu na listach”.',
    fields: [
      {
        name: 'layout',
        label: 'Układ',
        type: 'select',
        required: true,
        default: 'cards',
        options: { cards: 'Karty w siatce', rows: 'Jeden pod drugim', lead: 'Pierwszy duży, reszta w siatce' },
      },
    ],
    render: async (item) =>
      partScope()
        ? piece('entries', { from: 'page', layout: item.layout })
        : (await import('./blocks.ts')).renderBlock('posts', { count: 3, layout: item.layout === 'rows' ? 'list' : 'grid' }, null),
  },
  {
    name: 'list-pages',
    label: 'Numery stron',
    icon: 'line',
    category: 'site',
    fields: [],
    render: () => (partScope() ? piece('pages') : note('1 2 3 …')),
  },
];
