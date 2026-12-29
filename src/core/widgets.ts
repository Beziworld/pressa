import { AsyncLocalStorage } from 'node:async_hooks';
import { measured } from './profile.ts';
import type { Field } from './fields.ts';
import { withDefaults } from './fields.ts';
import { findMenu, buildTree, type MenuNode } from './menus.ts';
import { ownFields, searchPath, t } from './i18n.ts';
import { option } from './options.ts';
import { noteOverride } from './overrides.ts';
import { isMuted, noteUse, timed } from './permissions.ts';
import { doShortcodes } from './shortcodes.ts';
import { partScope, RULE, weightOf } from './parts.ts';
import { visiblePattern } from './patterns.ts';
import { list, recentItems, SHARED } from './site-lists.ts';
import { PATTERN } from './types.ts';
import { escapeHtml } from './util.ts';
import { currentVisit, meantFor } from './visit.ts';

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

/** Where and for whom a widget is shown. The same for every kind. */
const conditions = (): Field[] => [
  {
    name: 'show_who',
    label: 'Dla kogo',
    type: 'select',
    required: true,
    default: 'all',
    options: { all: 'Dla wszystkich', guests: 'Dla niezalogowanych', members: 'Dla zalogowanych' },
  },
  {
    name: 'show_rules',
    label: 'Gdzie pokazać',
    type: 'repeater',
    button: 'Dodaj miejsce',
    max: 30,
    fields: RULE,
    help: 'Puste: wszędzie.',
  },
  { name: 'show_except', label: 'Gdzie nie pokazywać', type: 'repeater', button: 'Dodaj wyjątek', max: 30, fields: RULE },
];
/** All settings of a kind of widget, its own and the common ones. */
export const widgetFields = (type: string): Field[] => {
  const widget = widgetType(type);
  return widget ? [...widget.fields, ...conditions()] : [];
};
async function belongs(settings: Record<string, any>): Promise<boolean> {
  if (!meantFor(settings.show_who)) return false;
  const [rules, except] = [settings.show_rules ?? [], settings.show_except ?? []];
  const context = partScope()?.context ?? currentVisit()?.page?.context;
  return !context || (!rules.length && !except.length) || !!(await weightOf({ place: 'footer', rules, except }, context));
}

const title: Field = { name: 'title', label: 'Tytuł', type: 'text' };
export const menuHtml = (nodes: MenuNode[]): string =>
  nodes.length
    ? `<ul>${nodes.map((node) => `<li${node.wide && node.children.length ? ' class="has-panel"' : ''}><a href="${escapeHtml(node.url)}"${node.current ? ' aria-current="page"' : ''}${node.blank ? ' target="_blank" rel="noopener"' : ''}>${node.image ?? ''}${node.image || node.text ? `<span>${escapeHtml(node.label)}</span>` : escapeHtml(node.label)}${node.text ? `<small>${escapeHtml(node.text)}</small>` : ''}</a>${menuHtml(node.children)}</li>`).join('')}</ul>`
    : '';

const inside = new AsyncLocalStorage<number[]>();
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
    render: async (settings) => list(await recentItems(settings)),
  },
  ...(['terms', 'archives', 'comments'] as const).map((type): Widget => ({
    type,
    label: SHARED[type].label,
    fields: [title, ...SHARED[type].fields()],
    render: async (settings) => list(await SHARED[type].items(settings)),
  })),
  {
    type: 'menu',
    label: 'Menu',
    fields: [title, { name: 'menu', label: 'Identyfikator menu', type: 'number' }],
    render: async (settings, path) => {
      const menu = await findMenu(Number(settings.menu));
      return menu
        ? `<nav aria-label="${escapeHtml(settings.title || menu.name)}">${menuHtml(await buildTree(menu.items, path))}</nav>`
        : '';
    },
  },
  {
    type: 'pattern',
    label: 'Bloki z wzoru',
    fields: [title, { name: 'pattern', label: 'Wzór', type: 'post', postType: PATTERN, help: 'Układasz go w edytorze, na ekranie Wzory.' }],
    render: async (settings) => {
      const pattern = await visiblePattern(Number(settings.pattern));
      // A pattern may hold a place for widgets, also the one it stands in.
      if (!pattern || inside.getStore()?.includes(pattern.id)) return '';
      const { contentHtml } = await import('./render.ts');
      return inside.run([...(inside.getStore() ?? []), pattern.id], () => contentHtml(pattern));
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
      if (!widget || isMuted(widget.owner) || !(await belongs(instance.settings))) return '';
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
