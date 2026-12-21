import { applyFilters } from './hooks.ts';
import type { Field } from './fields.ts';
import { readFields, withDefaults } from './fields.ts';
import { searchPath, t } from './i18n.ts';
import { imageTag } from './media.ts';
import { asOwner } from './permissions.ts';
import { excerpt, formatDate, permalink, queryPosts, termLink, terms, type Post } from './posts.ts';
import { doShortcodes } from './shortcodes.ts';
import { contentType, taxonomies } from './types.ts';
import { cleanHtml, escapeHtml } from './util.ts';

/**
 * A block rendered on the server at every view. The entry stores only its name and settings,
 * so the output follows current data. `render` returns HTML and escapes what it prints.
 */
export interface Block {
  name: string; label: string; icon?: string; category?: 'text' | 'media' | 'layout' | 'dynamic'; description?: string; keywords?: string;
  fields: Field[]; render: (attributes: Record<string, any>, post: Post | null) => string | Promise<string>; owner?: string;
}
const store = globalThis as unknown as { __pressaBlocks?: Map<string, Block> };
const registry = (): Map<string, Block> => (store.__pressaBlocks ??= new Map(BUILTIN.map((block) => [block.name, block])));

export const registerBlock = (block: Block): void => void registry().set(block.name, block);
export const removeBlocks = (owner: string): void => { for (const [name, block] of registry()) if (block.owner === owner) registry().delete(name); };
export const blockTypes = (): Block[] => [...registry().values()];

const BUILTIN: Block[] = [
  {
    name: 'posts', label: 'Najnowsze wpisy', icon: 'news', category: 'dynamic', description: 'Lista wpisów, która sama się aktualizuje.', keywords: 'lista artykuły blog',
    fields: [
      { name: 'count', label: 'Liczba wpisów', type: 'number', default: 3, min: 1, max: 24 }, { name: 'category', label: 'Kategoria', type: 'term', taxonomy: 'category' },
      { name: 'layout', label: 'Układ', type: 'select', required: true, default: 'grid', options: { grid: 'Siatka', list: 'Lista' } },
      { name: 'image', label: 'Obraz', type: 'toggle', default: true }, { name: 'excerpt', label: 'Zajawka', type: 'toggle', default: true }, { name: 'date', label: 'Data', type: 'toggle', default: true },
    ],
    render: async (attributes, post) => {
      const { posts } = await queryPosts({ perPage: attributes.count, term: attributes.category ?? undefined, exclude: post ? [post.id] : [] });
      if (!posts.length) return `<p>${escapeHtml(t('Nie ma jeszcze wpisów.'))}</p>`;
      const items = await Promise.all(posts.map(async (item) => {
        const url = escapeHtml(await permalink(item));
        return `<article>${attributes.image && item.featured_id ? `<a href="${url}" tabindex="-1" aria-hidden="true">${await imageTag(item.featured_id, { size: 'medium', sizes: '(min-width: 900px) 400px, 100vw', alt: '' })}</a>` : ''}<div><h3><a href="${url}">${escapeHtml(item.title)}</a></h3>${attributes.excerpt ? `<p>${escapeHtml(await excerpt(item, 22))}</p>` : ''}${attributes.date ? `<time datetime="${escapeHtml(item.published_at)}">${formatDate(item.published_at)}</time>` : ''}</div></article>`;
      }));
      return `<div class="block-posts is-${attributes.layout}">${items.join('')}</div>`;
    },
  },
  {
    name: 'terms', label: 'Kategorie i tagi', icon: 'tag', category: 'dynamic', description: 'Odnośniki do kategorii albo tagów.', keywords: 'taksonomia',
    fields: [{ name: 'taxonomy', label: 'Taksonomia', type: 'text', default: 'category', help: 'Nazwa techniczna, np. category albo tag.' }, { name: 'count', label: 'Liczba wpisów', type: 'toggle' }],
    render: async (attributes) => taxonomies().some((item) => item.name === attributes.taxonomy) ? `<ul class="block-terms">${(await terms(attributes.taxonomy)).filter((term) => term.posts).map((term) => `<li><a href="${escapeHtml(termLink(term))}">${escapeHtml(term.name)}</a>${attributes.count ? ` (${term.posts})` : ''}</li>`).join('')}</ul>` : '',
  },
  {
    name: 'search', label: 'Wyszukiwarka', icon: 'search', category: 'dynamic', description: 'Pole wyszukiwania w witrynie.', keywords: 'szukaj', fields: [{ name: 'button', label: 'Tekst przycisku', type: 'text', help: 'Puste: „Szukaj” w języku strony.' }],
    render: (attributes) => `<form action="${searchPath()}" role="search" class="search-form"><input type="search" name="q" aria-label="${escapeHtml(t('Szukaj'))}" required><button>${escapeHtml(attributes.button && attributes.button !== 'Szukaj' ? attributes.button : t('Szukaj'))}</button></form>`,
  },
  {
    name: 'breadcrumbs', label: 'Okruszki', icon: 'route', category: 'dynamic', description: 'Droga od strony głównej do tej treści.', keywords: 'nawigacja ścieżka', fields: [],
    render: async (_, post) => {
      if (!post) return `<p>${escapeHtml(t('Strona główna'))} › …</p>`;
      const { breadcrumbs } = await import('./seo/head.ts');
      const trail = await breadcrumbs({ kind: post.type === 'page' ? 'page' : 'single', post, type: post.type === 'post' ? undefined : contentType(post.type), title: post.title, path: await permalink(post), root: false, page: 1, result: { posts: [], total: 0, pages: 0, page: 1 } });
      return `<nav class="breadcrumbs" aria-label="${escapeHtml(t('Okruszki'))}"><ol>${trail.map((crumb, index) => `<li>${index === trail.length - 1 ? `<span aria-current="page">${escapeHtml(crumb.label)}</span>` : `<a href="${escapeHtml(crumb.url)}">${escapeHtml(crumb.label)}</a>`}</li>`).join('')}</ol></nav>`;
    },
  },
  { name: 'shortcode', label: 'Shortcode', icon: 'braces', category: 'dynamic', description: 'Element dodawany przez wtyczkę.', fields: [{ name: 'code', label: 'Shortcode', type: 'text', placeholder: '[nazwa id="1"]' }], render: (attributes, post) => doShortcodes(escapeHtml(attributes.code ?? ''), post) },
  { name: 'html', label: 'Własny HTML', icon: 'html', category: 'dynamic', description: 'Fragment kodu HTML bez skryptów.', keywords: 'kod', fields: [{ name: 'code', label: 'Kod HTML', type: 'code' }], render: (attributes) => cleanHtml(attributes.code ?? '') },
];

export const decode = (value: string): string => value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
export async function renderBlock(name: string, attributes: Record<string, any>, post: Post | null): Promise<string> {
  const block = registry().get(name);
  if (!block) return '';
  try {
    return await applyFilters('block.html', await asOwner(block.owner ?? 'core', () => block.render(withDefaults(block.fields, readFields(block.fields, attributes)), post)), name, post);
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
  for (const match of html.matchAll(/<div([^>]*\sdata-block="([\w-]+)"[^>]*)><\/div>/g)) {
    let attributes: Record<string, any> = {};
    try { attributes = JSON.parse(decode(match[1].match(/data-attrs="([^"]*)"/)?.[1] ?? '{}')); } catch { attributes = {}; }
    const body = await renderBlock(match[2], attributes, post);
    const className = match[1].match(/class="([^"]*)"/)?.[1] ?? '';
    const anchor = match[1].match(/\sid="([^"]*)"/)?.[1];
    output += html.slice(position, match.index) + (body && `<div class="${className}"${anchor ? ` id="${anchor}"` : ''}>${body}</div>`);
    position = match.index + match[0].length;
  }
  return output + html.slice(position);
}
