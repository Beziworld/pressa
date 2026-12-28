import { measured } from './profile.ts';
import { BESIDE } from './links.ts';
import { partBlocks } from './part-blocks.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { applyFilters } from './hooks.ts';
import type { Field } from './fields.ts';
import { readFields, withDefaults } from './fields.ts';
import { language, searchPath, t } from './i18n.ts';
import { LISTING } from './listing.ts';
import { moreBlocks } from './more-blocks.ts';
import { localBlocks } from './seo/local.ts';
import { seoSettings } from './seo/settings.ts';
import { imageTag } from './media.ts';
import { noteOverride } from './overrides.ts';
import { isMuted, noteUse, timed } from './permissions.ts';
import { busyTerms, excerpt, formatDate, permalink, queryPosts, termLink, type Post } from './posts.ts';
import { doShortcodes } from './shortcodes.ts';
import { visiblePattern } from './patterns.ts';
import { contentType, taxonomies, PATTERN } from './types.ts';
import { cleanHtml, escapeHtml, safeUrl } from './util.ts';

/**
 * A block rendered on the server at every view. The entry stores only its name and settings,
 * so the output follows current data. `render` returns HTML and escapes what it prints.
 */
export interface Block {
  name: string;
  label: string;
  icon?: string; /** Blocks of the category `site` are offered only in parts of the site and in patterns. */
  category?: 'text' | 'media' | 'layout' | 'dynamic' | 'site';
  description?: string;
  keywords?: string;
  fields: Field[];
  render: (attributes: Record<string, any>, post: Post | null) => string | Promise<string>;
  owner?: string;
}
const store = globalThis as unknown as { __pressaBlocks?: Map<string, Block> };
const registry = (): Map<string, Block> =>
  (store.__pressaBlocks ??= new Map(
    [...BUILTIN, ...moreBlocks(), ...localBlocks(seoSettings), ...partBlocks()].map((block) => [block.name, block]),
  ));

export const registerBlock = (block: Block): void => {
  noteOverride('block', block.name, registry().get(block.name)?.owner, block.owner);
  registry().set(block.name, block);
};
export const removeBlocks = (owner: string): void => {
  for (const [name, block] of registry()) if (block.owner === owner) registry().delete(name);
};
export const blockTypes = (): Block[] => [...registry().values()];

const SERVICES: Record<string, string> = {
  'facebook.com': 'Facebook',
  'instagram.com': 'Instagram',
  'linkedin.com': 'LinkedIn',
  'youtube.com': 'YouTube',
  'x.com': 'X',
  'twitter.com': 'X',
  'tiktok.com': 'TikTok',
  'pinterest.com': 'Pinterest',
  'github.com': 'GitHub',
  'bsky.app': 'Bluesky',
  'threads.net': 'Threads',
  'threads.com': 'Threads',
  'wa.me': 'WhatsApp',
  't.me': 'Telegram',
  'discord.gg': 'Discord',
  'vimeo.com': 'Vimeo',
  'spotify.com': 'Spotify',
  'behance.net': 'Behance',
  'dribbble.com': 'Dribbble',
};
/** Name of the service behind an address; an unknown one is called by its domain. */
function serviceOf(address: string): string {
  if (/^mailto:/i.test(address)) return address.slice(7).split('?')[0];
  const host = URL.canParse(address) ? new URL(address).hostname.replace(/^www\./, '') : '';
  return Object.entries(SERVICES).find(([domain]) => host === domain || host.endsWith(`.${domain}`))?.[1] ?? host;
}

/** Patterns being rendered now, so one that contains itself ends instead of going round for ever. */
const nesting = new AsyncLocalStorage<number[]>();
async function renderPattern(id: number, page: Post | null): Promise<string> {
  const open = nesting.getStore() ?? [];
  const post = await visiblePattern(id, page?.language || language());
  if (!post || open.includes(post.id) || open.length > 5) return '';
  const { prepareText } = await import('./render.ts');
  return nesting.run([...open, post.id], async () => renderBlocks(await prepareText(post.content), page));
}

export const BUILTIN: Block[] = [
  {
    name: 'closed-line',
    label: 'Dalej tylko z dostępem',
    icon: 'key',
    category: 'layout',
    description: 'Wszystko poniżej przeczytają tylko osoby wybrane w polu Kto może czytać.',
    keywords: 'płatne członkowie zamknięte paywall',
    fields: [],
    render: () => '',
  },
  {
    name: 'pattern',
    label: 'Wspólny wzór',
    icon: 'blocks',
    category: 'layout',
    description: 'Fragment używany w wielu miejscach. Zmiana wzoru zmienia je wszystkie.',
    keywords: 'szablon wielokrotny',
    fields: [{ name: 'id', label: 'Wzór', type: 'post', postType: PATTERN }],
    render: (attributes, post) => renderPattern(Number(attributes.id) || 0, post),
  },
  {
    name: 'posts',
    label: 'Najnowsze wpisy',
    icon: 'news',
    category: 'dynamic',
    description: 'Lista wpisów, która sama się aktualizuje.',
    keywords: 'lista artykuły blog',
    fields: [
      { name: 'count', label: 'Liczba wpisów', type: 'number', default: 3, min: 1, max: 24 },
      { name: 'category', label: 'Kategoria', type: 'term', taxonomy: 'category' },
      { name: 'layout', label: 'Układ', type: 'select', required: true, default: 'grid', options: { grid: 'Siatka', list: 'Lista' } },
      { name: 'image', label: 'Obraz', type: 'toggle', default: true },
      { name: 'excerpt', label: 'Zajawka', type: 'toggle', default: true },
      { name: 'date', label: 'Data', type: 'toggle', default: true },
    ],
    render: async (attributes, post) => {
      const { posts } = await queryPosts({
        total: false,
        perPage: attributes.count,
        term: attributes.category ?? undefined,
        exclude: post ? [post.id] : [],
      });
      if (!posts.length) return `<p>${escapeHtml(t('Nie ma jeszcze wpisów.'))}</p>`;
      const items = await Promise.all(
        posts.map(async (item) => {
          const card = attributes.layout === 'grid' ? await applyFilters('entry.card', '', item) : '';
          if (card) return card;
          const url = escapeHtml(await permalink(item));
          return `<article>${attributes.image && item.featured_id ? `<a href="${url}" tabindex="-1" aria-hidden="true">${await imageTag(item.featured_id, { size: 'medium', sizes: '(min-width: 900px) 400px, 100vw', alt: '' })}</a>` : ''}<div><h3><a href="${url}">${escapeHtml(item.title)}</a></h3>${attributes.excerpt ? `<p>${escapeHtml(await excerpt(item, 22))}</p>` : ''}${attributes.date ? `<time datetime="${escapeHtml(item.published_at)}">${formatDate(item.published_at)}</time>` : ''}</div></article>`;
        }),
      );
      return `<div class="block-posts is-${attributes.layout}">${items.join('')}</div>`;
    },
  },
  {
    name: 'terms',
    label: 'Kategorie i tagi',
    icon: 'tag',
    category: 'dynamic',
    description: 'Odnośniki do kategorii albo tagów.',
    keywords: 'taksonomia',
    fields: [
      { name: 'taxonomy', label: 'Taksonomia', type: 'text', default: 'category', help: 'Nazwa techniczna, np. category albo tag.' },
      { name: 'count', label: 'Liczba wpisów', type: 'toggle' },
      {
        name: 'limit',
        label: 'Najwyżej',
        type: 'number',
        default: 20,
        min: 1,
        max: 500,
        help: 'Gdy jest ich więcej, zostaną te z największą liczbą wpisów.',
      },
    ],
    render: async (attributes) =>
      taxonomies().some((item) => item.name === attributes.taxonomy)
        ? `<ul class="block-terms">${(await busyTerms(attributes.taxonomy, attributes.limit)).map((term) => `<li><a href="${escapeHtml(termLink(term))}">${escapeHtml(term.name)}</a>${attributes.count ? ` (${term.posts})` : ''}</li>`).join('')}</ul>`
        : '',
  },
  {
    name: 'search',
    label: 'Wyszukiwarka',
    icon: 'search',
    category: 'dynamic',
    description: 'Pole wyszukiwania w witrynie.',
    keywords: 'szukaj',
    fields: [{ name: 'button', label: 'Tekst przycisku', type: 'text', help: 'Puste: „Szukaj” w języku strony.' }],
    render: (attributes) =>
      `<form action="${searchPath()}" role="search" class="search-form"><input type="search" name="q" aria-label="${escapeHtml(t('Szukaj'))}" required><button>${escapeHtml(attributes.button && attributes.button !== 'Szukaj' ? attributes.button : t('Szukaj'))}</button></form>`,
  },
  {
    name: 'audio',
    label: 'Dźwięk',
    icon: 'audio',
    category: 'media',
    description: 'Odtwarzacz nagrania z biblioteki albo z podanego adresu.',
    keywords: 'muzyka podcast nagranie mp3',
    fields: [
      { name: 'src', label: 'Adres nagrania', type: 'url', pick: 'audio/', placeholder: 'https://' },
      { name: 'caption', label: 'Podpis', type: 'text' },
    ],
    render: ({ src, caption }) =>
      /^(https?:|\/)/.test(src)
        ? `<figure class="block-audio"><audio src="${escapeHtml(src)}" controls preload="metadata"></audio>${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''}</figure>`
        : '',
  },
  {
    name: 'social',
    label: 'Profile społecznościowe',
    icon: 'users',
    category: 'dynamic',
    description: 'Odnośniki do profili w innych serwisach.',
    keywords: 'facebook instagram linkedin youtube',
    fields: [
      {
        name: 'links',
        label: 'Adresy profili',
        type: 'textarea',
        help: 'Jeden w wierszu. Nazwę serwisu rozpoznamy, a własną dopiszesz po spacji.',
        placeholder: 'https://www.linkedin.com/company/firma',
      },
    ],
    render: ({ links }) => {
      const items = String(links ?? '')
        .split('\n')
        .map((line) => /^\s*(\S+)\s*(.*?)\s*$/.exec(line))
        .flatMap((match) => {
          const url = safeUrl(match?.[1] ?? '');
          return /^(https?:|mailto:)/i.test(url) ? [{ url, label: match![2] || serviceOf(url) }] : [];
        });
      return items.length
        ? `<ul class="block-social">${items.map(({ url, label }) => `<li><a href="${escapeHtml(url)}" rel="me noopener">${escapeHtml(label)}</a></li>`).join('')}</ul>`
        : '';
    },
  },
  {
    name: 'pages',
    label: 'Lista stron',
    icon: 'tree',
    category: 'dynamic',
    description: 'Odnośniki do stron, także podrzędnych.',
    keywords: 'mapa podstrony spis',
    fields: [
      {
        name: 'scope',
        label: 'Zakres',
        type: 'select',
        required: true,
        default: 'all',
        options: { all: 'Wszystkie strony', children: 'Podstrony tej strony' },
      },
    ],
    render: async ({ scope }, post) => {
      const below = new Map<number, Post[]>();
      const add = (parent: number, item: Post): void => void below.set(parent, [...(below.get(parent) ?? []), item]);
      if (scope === 'children') {
        // Level after level, so that a large site does not hide the pages below this one.
        let level = post ? [post.id] : [];
        for (let depth = 0; level.length && depth < 10; depth++) {
          const next: number[] = [];
          for (const parent of level.slice(0, 100))
            for (const item of (await queryPosts({ total: false, type: 'page', parent, perPage: 200, order: 'position' })).posts) {
              add(parent, item);
              next.push(item.id);
            }
          level = next;
        }
      } else {
        const { posts } = await queryPosts({ total: false, type: 'page', perPage: 500, order: 'position' });
        const known = new Set(posts.map((item) => item.id));
        for (const item of posts) add(item.parent_id && known.has(item.parent_id) ? item.parent_id : 0, item);
      }
      const branch = async (parent: number, depth = 0): Promise<string> => {
        const items = below.get(parent) ?? [];
        return items.length && depth < 10
          ? `<ul>${(await Promise.all(items.map(async (item) => `<li><a href="${escapeHtml(await permalink(item))}"${item.id === post?.id ? ' aria-current="page"' : ''}>${escapeHtml(item.title)}</a>${await branch(item.id, depth + 1)}</li>`))).join('')}</ul>`
          : '';
      };
      const html = await branch(scope === 'children' ? (post?.id ?? -1) : 0);
      return html && `<div class="block-list">${html}</div>`;
    },
  },
  ...(['archives', 'comments'] as const).map((name): Block => ({
    name,
    category: 'dynamic',
    ...(name === 'archives'
      ? {
          label: 'Archiwum miesięczne',
          icon: 'calendar',
          description: 'Odnośniki do wpisów z kolejnych miesięcy.',
          keywords: 'miesiące daty',
          fields: [{ name: 'limit', label: 'Liczba miesięcy', type: 'number', default: 12, min: 1, max: 120 }],
        }
      : {
          label: 'Ostatnie komentarze',
          icon: 'comments',
          description: 'Kto i co ostatnio skomentował.',
          keywords: 'dyskusja',
          fields: [{ name: 'count', label: 'Liczba komentarzy', type: 'number', default: 5, min: 1, max: 20 }],
        }),
    // The widget of the same name prints the list. Widgets are loaded late, because they use blocks as well.
    render: async (settings) => {
      const html = await (await import('./widgets.ts')).widgetType(name)!.render(settings, '/');
      return html && `<div class="block-list">${html}</div>`;
    },
  })),
  {
    name: 'breadcrumbs',
    label: 'Okruszki',
    icon: 'route',
    category: 'dynamic',
    description: 'Droga od strony głównej do tej treści.',
    keywords: 'nawigacja ścieżka',
    fields: [],
    render: async (_, post) => {
      if (!post) return `<p>${escapeHtml(t('Strona główna'))} › …</p>`;
      const { breadcrumbs } = await import('./seo/head.ts');
      const trail = await breadcrumbs({
        kind: post.type === 'page' ? 'page' : 'single',
        post,
        type: post.type === 'post' ? undefined : contentType(post.type),
        title: post.title,
        path: await permalink(post),
        root: false,
        page: 1,
        result: { posts: [], total: 0, pages: 0, page: 1 },
      });
      return `<nav class="breadcrumbs" aria-label="${escapeHtml(t('Okruszki'))}"><ol>${trail.map((crumb, index) => `<li>${index === trail.length - 1 ? `<span aria-current="page">${escapeHtml(crumb.label)}</span>` : `<a href="${escapeHtml(crumb.url)}">${escapeHtml(crumb.label)}</a>`}</li>`).join('')}</ol></nav>`;
    },
  },
  LISTING,
  {
    name: 'shortcode',
    label: 'Shortcode',
    icon: 'braces',
    category: 'dynamic',
    description: 'Element dodawany przez wtyczkę.',
    fields: [{ name: 'code', label: 'Shortcode', type: 'text', placeholder: '[nazwa id="1"]' }],
    render: (attributes, post) => doShortcodes(escapeHtml(attributes.code ?? ''), post),
  },
  {
    name: 'html',
    label: 'Własny HTML',
    icon: 'html',
    category: 'dynamic',
    description: 'Fragment kodu HTML bez skryptów.',
    keywords: 'kod',
    fields: [{ name: 'code', label: 'Kod HTML', type: 'code' }],
    render: (attributes) => cleanHtml(attributes.code ?? ''),
  },
];

export const decode = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
/**
 * Puts a picture that a text flows around together with the paragraphs next to it. Themes lay
 * content out in a grid, where a floating element would not float on its own.
 */
export function flowAround(html: string): string {
  return html.replace(
    /(<figure class="[^"]*\bwrap-(?:left|right)\b[^"]*"[^>]*>(?:(?!<\/figure>)[\s\S])*<\/figure>)((?:\s*<p(?:\s[^>]*)?>(?:(?!<\/p>)[\s\S])*<\/p>)+)/g,
    (_, figure: string, text: string) => {
      let beside = '';
      for (const [part] of text.matchAll(/\s*<p(?:\s[^>]*)?>[\s\S]*?<\/p>/g)) {
        if (decode(beside.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ')).length > BESIDE) break;
        beside += part;
      }
      return `<div class="block-flow">${figure}${beside}</div>${text.slice(beside.length)}`;
    },
  );
}

export async function renderBlock(name: string, attributes: Record<string, any>, post: Post | null): Promise<string> {
  const block = registry().get(name);
  if (!block || isMuted(block.owner)) return '';
  noteUse(block.owner);
  try {
    return await applyFilters(
      'block.html',
      await measured('part', `${t('blok')} ${block.name}`, block.owner ?? 'core', () =>
        timed(block.owner ?? 'core', () => block.render(readFields(block.fields, withDefaults(block.fields, attributes)), post)),
      ),
      name,
      post,
    );
  } catch (error) {
    console.error(`[block] ${name}`, error);
    return '';
  }
}

/** Fills the placeholders of server-rendered blocks; a block of a disabled plugin disappears. */
export async function renderBlocks(html: string, post: Post | null): Promise<string> {
  if (!html.includes('data-block=')) return html;
  let output = '';
  let position = 0;
  // A quoted value may hold the sign that ends a tag, because browsers write it there as it is.
  for (const match of html.matchAll(/<div((?:[^>"]|"[^"]*")*?\sdata-block="([\w-]+)"(?:[^>"]|"[^"]*")*)><\/div>/g)) {
    let attributes: Record<string, any> = {};
    try {
      attributes = JSON.parse(decode(match[1].match(/data-attrs="([^"]*)"/)?.[1] ?? '{}'));
    } catch {
      attributes = {};
    }
    const body = await renderBlock(match[2], attributes, post);
    const className = match[1].match(/class="([^"]*)"/)?.[1] ?? '';
    const anchor = match[1].match(/\sid="([^"]*)"/)?.[1];
    // A pattern stands in the text as if it had been written there, so widths and backgrounds of its blocks work.
    output +=
      html.slice(position, match.index) +
      (match[2] === 'pattern' ? body : body && `<div class="${className}"${anchor ? ` id="${anchor}"` : ''}>${body}</div>`);
    position = match.index + match[0].length;
  }
  return output + html.slice(position);
}
