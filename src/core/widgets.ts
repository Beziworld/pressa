import { measured } from './profile.ts';
import type { Field } from './fields.ts';
import { withDefaults } from './fields.ts';
import { all } from './db.ts';
import { findMenu, buildTree, type MenuNode } from './menus.ts';
import { archivePath, language, ownFields, searchPath, t } from './i18n.ts';
import { option } from './options.ts';
import { noteOverride } from './overrides.ts';
import { isMuted, noteUse, timed } from './permissions.ts';
import { busyTerms, formatDate, inLanguage, permalink, queryPosts, termLink } from './posts.ts';
import { doShortcodes } from './shortcodes.ts';
import { taxonomies } from './types.ts';
import { escapeHtml } from './util.ts';

export interface Widget {
  type: string;
  label: string;
  fields: Field[];
  render: (settings: Record<string, any>, path: string) => string | Promise<string>;
  owner?: string;
}
const store = globalThis as unknown as { __pressaWidgets?: Map<string, Widget> };
const registry = (): Map<string, Widget> => (store.__pressaWidgets ??= new Map(BUILTIN.map((widget) => [widget.type, widget])));

export const registerWidget = (widget: Widget): void => {
  noteOverride('widget', widget.type, registry().get(widget.type)?.owner, widget.owner);
  registry().set(widget.type, widget);
};
export const removeWidgets = (owner: string): void => {
  for (const [type, widget] of registry()) if (widget.owner === owner) registry().delete(type);
};
export const widgetTypes = (): Widget[] => [...registry().values()];
export const widgetType = (type: string): Widget | undefined => registry().get(type);

const title: Field = { name: 'title', label: 'Tytuł', type: 'text' };
const link = (url: string, label: string): string => `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`;
const list = (items: string[]): string => (items.length ? `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>` : '');
export const menuHtml = (nodes: MenuNode[]): string =>
  nodes.length
    ? `<ul>${nodes.map((node) => `<li${node.wide && node.children.length ? ' class="has-panel"' : ''}><a href="${escapeHtml(node.url)}"${node.current ? ' aria-current="page"' : ''}${node.blank ? ' target="_blank" rel="noopener"' : ''}>${node.image ?? ''}${node.image || node.text ? `<span>${escapeHtml(node.label)}</span>` : escapeHtml(node.label)}${node.text ? `<small>${escapeHtml(node.text)}</small>` : ''}</a>${menuHtml(node.children)}</li>`).join('')}</ul>`
    : '';

const BUILTIN: Widget[] = [
  {
    type: 'search',
    label: 'Wyszukiwarka',
    fields: [title],
    render: () => {
      const label = escapeHtml(t('Szukaj'));
      return `<form action="${searchPath()}" role="search" class="search-form"><label class="visually-hidden" for="widget-search">${label}</label><input id="widget-search" type="search" name="q" placeholder="${label}" required><button>${label}</button></form>`;
    },
  },
  {
    type: 'recent',
    label: 'Ostatnie wpisy',
    fields: [
      title,
      { name: 'count', label: 'Liczba wpisów', type: 'number', default: 5, min: 1, max: 20 },
      { name: 'date', label: 'Pokazuj datę', type: 'toggle' },
    ],
    render: async (settings) =>
      list(
        await Promise.all(
          (await queryPosts({ total: false, perPage: settings.count })).posts.map(
            async (post) =>
              `${link(await permalink(post), post.title)}${settings.date ? ` <time>${formatDate(post.published_at)}</time>` : ''}`,
          ),
        ),
      ),
  },
  {
    type: 'terms',
    label: 'Kategorie i tagi',
    fields: [
      title,
      { name: 'taxonomy', label: 'Taksonomia', type: 'text', default: 'category', help: 'Nazwa techniczna, np. category albo tag.' },
      { name: 'count', label: 'Pokazuj liczbę wpisów', type: 'toggle' },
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
    render: async (settings) =>
      taxonomies().some((item) => item.name === settings.taxonomy)
        ? list(
            (await busyTerms(settings.taxonomy, settings.limit)).map(
              (term) => `${link(termLink(term), term.name)}${settings.count ? ` (${term.posts})` : ''}`,
            ),
          )
        : '',
  },
  {
    type: 'archives',
    label: 'Archiwum miesięczne',
    fields: [title, { name: 'limit', label: 'Liczba miesięcy', type: 'number', default: 12, min: 1, max: 120 }],
    render: async (settings) =>
      list(
        (
          await all(
            `SELECT SUBSTR(published_at, 1, 7) AS month, COUNT(*) AS posts FROM {posts} WHERE type = 'post' AND status = 'publish' AND ${inLanguage('language', language())[0]} GROUP BY SUBSTR(published_at, 1, 7) ORDER BY month DESC LIMIT ?`,
            language(),
            settings.limit,
          )
        ).map((row) =>
          link(
            archivePath(row.month.replace('-', '/')),
            new Intl.DateTimeFormat(language(), { month: 'long', year: 'numeric' }).format(new Date(`${row.month}-15`)),
          ),
        ),
      ),
  },
  {
    type: 'comments',
    label: 'Ostatnie komentarze',
    fields: [title, { name: 'count', label: 'Liczba komentarzy', type: 'number', default: 5, min: 1, max: 20 }],
    render: async (settings) => {
      const rows = await all(
        "SELECT c.id, c.author, c.post_id FROM {comments} c JOIN {posts} p ON p.id = c.post_id AND p.status = 'publish' WHERE c.status = 'approved' ORDER BY c.id DESC LIMIT ?",
        settings.count,
      );
      const { posts } = await queryPosts({ total: false, type: ['post', 'page'], ids: rows.map((row) => row.post_id) });
      return list(
        await Promise.all(
          rows.flatMap((row) => {
            const post = posts.find((item) => item.id === row.post_id);
            return post
              ? [permalink(post).then((url) => `${escapeHtml(row.author)}: ${link(`${url}#komentarz-${row.id}`, post.title)}`)]
              : [];
          }),
        ),
      );
    },
  },
  {
    type: 'menu',
    label: 'Menu',
    fields: [title, { name: 'menu', label: 'Identyfikator menu', type: 'number', help: 'Numer widoczny na liście menu.' }],
    render: async (settings, path) => {
      const menu = await findMenu(settings.menu);
      return menu
        ? `<nav aria-label="${escapeHtml(settings.title || menu.name)}">${menuHtml(await buildTree(menu.items, path))}</nav>`
        : '';
    },
  },
  {
    type: 'html',
    label: 'Tekst i shortcode',
    fields: [title, { name: 'content', label: 'Treść', type: 'wysiwyg' }],
    render: (settings) => doShortcodes(settings.content ?? ''),
  },
];

export async function renderArea(area: string, path = '/'): Promise<string> {
  const parts = await Promise.all(
    (option('widgets')[area] ?? []).map(async (instance) => {
      const widget = widgetType(instance.type);
      if (!widget || isMuted(widget.owner)) return '';
      noteUse(widget.owner);
      const settings = ownFields(widget.fields, withDefaults(widget.fields, instance.settings));
      const body = await Promise.resolve(
        measured('part', `${t('widżet')} ${instance.type}`, widget.owner ?? 'core', () =>
          timed(widget.owner ?? 'core', () => widget.render(settings, path)),
        ),
      ).catch((error) => {
        console.error(`[widget] ${instance.type}`, error);
        return '';
      });
      return (
        body &&
        `<section class="widget widget-${escapeHtml(instance.type)}">${settings.title ? `<h2 class="widget-title">${escapeHtml(settings.title)}</h2>` : ''}${body}</section>`
      );
    }),
  );
  return parts.join('');
}
