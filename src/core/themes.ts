import type { Field } from './fields.ts';
import { withDefaults } from './fields.ts';
import { doAction } from './hooks.ts';
import { ownFields } from './i18n.ts';
import { AGAINST, forDevices, lookSections, type Palette } from './look.ts';
import { isSafe, option, setOption } from './options.ts';
import type { SiteQuery } from './query.ts';
import { apiFor, stopPlugin, type PluginApi } from './plugins.ts';

export interface Theme {
  slug: string;
  name: string;
  version: string;
  author: string;
  description: string;
  /** A theme without its own template falls back to the one of its parent. */
  parent?: string;
  menus?: Record<string, string>;
  areas?: Record<string, string>;
  pageTemplates?: Record<string, string>;
  /** Customizer sections. Values are available through `themeOptions()`. */
  options?: { title: string; fields: Field[] }[];
  /** Starting colours of a page in both modes; the owner changes them in the customizer. */
  palette?: { light?: Partial<Palette>; dark?: Partial<Palette> };
  /** Starting values of the settings of appearance that every theme has. */
  look?: Record<string, any>;
  /** CSS variables for the editor canvas; `editor.css` of the theme is loaded there as well. */
  editor?: (options: Record<string, any>) => Record<string, string>;
  setup?: (api: PluginApi) => void;
}

const bundled = !!import.meta.env;
const definitions: Record<string, { default: Theme }> = bundled
  ? import.meta.glob<{ default: Theme }>('/themes/*/theme.ts', { eager: true })
  : {};
const screenshots: Record<string, { default: { src: string } }> = bundled
  ? import.meta.glob<{ default: { src: string } }>('/themes/*/screenshot.{png,webp,jpg}', { eager: true })
  : {};

const siteStyles: Record<string, string> = bundled
  ? import.meta.glob<string>('/themes/*/style.css', { eager: true, query: '?url', import: 'default' })
  : {};
const editorStyles: Record<string, string> = bundled
  ? import.meta.glob<string>('/themes/*/editor.css', { eager: true, query: '?url', import: 'default' })
  : {};

export const themes = (): Theme[] =>
  Object.values(definitions)
    .map((module) => module.default)
    .sort((a, b) => a.name.localeCompare(b.name));
export const findTheme = (slug: string): Theme | undefined => themes().find((theme) => theme.slug === slug);
export const screenshot = (slug: string): string | undefined =>
  Object.entries(screenshots).find(([file]) => file.startsWith(`/themes/${slug}/`))?.[1].default.src;

export const editorStyle = (theme: Theme): string | undefined =>
  editorStyles[`/themes/${theme.slug}/editor.css`] ?? (theme.parent ? editorStyles[`/themes/${theme.parent}/editor.css`] : undefined);

/** Stylesheets of a theme for the site; the one of a child theme comes after the one of its parent. */
export const styleSheets = (chosen?: string): string[] =>
  [activeTheme(chosen).parent, activeTheme(chosen).slug].flatMap((slug) => (slug && siteStyles[`/themes/${slug}/style.css`]) || []);

/** Sections of the parent with fields that the child redefines by name, followed by the new ones of the child. */
function joinOptions(parent: Theme, child: Theme): Theme['options'] {
  const taken = new Set(optionFields(parent).map((field) => field.name));
  const mine = new Map(optionFields(child).map((field) => [field.name, field]));
  return [
    ...(parent.options ?? []).map((section) => ({ ...section, fields: section.fields.map((field) => mine.get(field.name) ?? field) })),
    ...(child.options ?? [])
      .map((section) => ({ ...section, fields: section.fields.filter((field) => !taken.has(field.name)) }))
      .filter((section) => section.fields.length),
  ];
}

/** The theme that comes with Pressa and is a part of its tests. */
export const PLAIN = 'one';
export const isPlainTheme = (): boolean => activeTheme().slug === PLAIN;
/** The chosen theme, or any installed one when the chosen theme was removed from disk. */
export function activeTheme(slug = isSafe() ? PLAIN : option('theme')): Theme {
  const theme = findTheme(slug) ?? themes()[0];
  if (!theme) throw new Error('No theme is installed in themes/.');
  const parent = theme.parent ? findTheme(theme.parent) : undefined;
  return withLook(
    parent
      ? {
          ...parent,
          ...theme,
          menus: { ...parent.menus, ...theme.menus },
          areas: { ...parent.areas, ...theme.areas },
          pageTemplates: { ...parent.pageTemplates, ...theme.pageTemplates },
          options: joinOptions(parent, theme),
          palette: {
            light: { ...parent.palette?.light, ...theme.palette?.light },
            dark: { ...parent.palette?.dark, ...theme.palette?.dark },
          },
          look: { ...parent.look, ...theme.look },
        }
      : theme,
  );
}
/** Sizes that a theme declares in its own sections and that may differ between devices. */
const SIZES = ['text_size', 'radius'];
/** Adds the settings of appearance that every theme has. A field of the theme with the same name stays. */
function withLook(theme: Theme): Theme {
  const own = (theme.options ?? []).map((section) => ({
    ...section,
    fields: section.fields.flatMap((field) =>
      SIZES.includes(field.name)
        ? forDevices(field)
        : [AGAINST[field.name] && field.type === 'color' && !field.against ? { ...field, against: AGAINST[field.name] } : field],
    ),
  }));
  const taken = new Set(own.flatMap((section) => section.fields.map((field) => field.name)));
  return {
    ...theme,
    menus: { ...theme.menus, extra: 'Menu dodatkowe' },
    options: [
      ...own,
      ...lookSections(theme)
        .map((section) => ({ ...section, fields: section.fields.filter((field) => !taken.has(field.name)) }))
        .filter((section) => section.fields.length),
    ],
  };
}
export const optionFields = (theme: Theme): Field[] => (theme.options ?? []).flatMap((section) => section.fields);
export const themeOptions = <T extends Record<string, any> = Record<string, any>>(
  preview?: Record<string, any>,
  theme = activeTheme(),
): T => ownFields(optionFields(theme), withDefaults(optionFields(theme), { ...option(`theme_${theme.slug}`, {}), ...preview })) as T;

/** One saved appearance of a theme that the owner can go back to. */
export interface LookVersion {
  at: string;
  by: string;
  values: Record<string, any>;
}
const VERSIONS = 20;
export const lookVersions = (slug: string): LookVersion[] => option<LookVersion[]>(`look_versions_${slug}`, []);
/** Saves the appearance of a theme and keeps the one from before. */
export async function saveLook(slug: string, values: Record<string, any>, by: string): Promise<void> {
  const before = option<Record<string, any> | null>(`theme_${slug}`, null);
  if (JSON.stringify(before) === JSON.stringify(values)) return;
  await setOption(
    `look_versions_${slug}`,
    [{ at: new Date().toISOString(), by, values: before ?? {} }, ...lookVersions(slug)].slice(0, VERSIONS),
  );
  await setOption(`theme_${slug}`, values);
}
export async function restoreLook(slug: string, at: string, by: string): Promise<void> {
  const version = lookVersions(slug).find((item) => item.at === at);
  if (!version) throw new Error('Nie ma już tej wersji.');
  await saveLook(slug, version.values, by);
}
/** Settings that say who the site belongs to, not how it looks. They go along to another theme by themselves. */
const IDENTITY = ['image', 'link', 'text', 'textarea', 'url', 'email', 'repeater', 'wysiwyg', 'gallery'];
/**
 * Turns another theme on. What the owner has written stays: the logo, texts and profiles go along
 * wherever the new theme has the same field and nothing of its own yet, and `colours` takes the
 * colours, typefaces and sizes too. Settings of the old theme wait for its return.
 */
export async function switchTheme(slug: string, colours = false): Promise<void> {
  if (!findTheme(slug)) throw new Error('Nie ma takiego motywu.');
  const old = activeTheme();
  const next = activeTheme(slug);
  if (old.slug !== next.slug) {
    const [mine, kept] = [option<Record<string, any>>(`theme_${old.slug}`, {}), option<Record<string, any>>(`theme_${next.slug}`, {})];
    const known = new Map(optionFields(old).map((field) => [field.name, field]));
    const carried = optionFields(next).filter(
      (field) =>
        known.get(field.name)?.type === field.type &&
        mine[field.name] !== undefined &&
        (IDENTITY.includes(field.type) ? !kept[field.name] || (Array.isArray(kept[field.name]) && !kept[field.name].length) : colours) &&
        (!field.options || String(mine[field.name]) in field.options),
    );
    if (carried.length)
      await saveLook(next.slug, { ...kept, ...Object.fromEntries(carried.map((field) => [field.name, mine[field.name]])) }, '');
    // A menu and widgets of a place that the new theme does not have move to its first free one.
    const places = { ...option('menu_locations') };
    const free = Object.keys(next.menus ?? {}).filter((name) => !places[name]);
    for (const name of Object.keys(old.menus ?? {}))
      if (!(name in (next.menus ?? {})) && places[name] && free.length) places[free.shift()!] = places[name];
    await setOption('menu_locations', places);
  }
  await setOption('theme', slug);
  startTheme();
  await doAction('theme.switched', slug);
}
export function startTheme(): void {
  stopPlugin('theme');
  const theme = activeTheme();
  const api = apiFor('theme');
  api.addFilter('mail.look', (look) => ({ ...look, color: look.color || String(themeOptions().accent ?? '') }));
  if (theme.parent) findTheme(theme.parent)?.setup?.(api);
  findTheme(theme.slug)?.setup?.(api);
}

/** Template names from the most to the least specific. */
export function hierarchy(query: SiteQuery): string[] {
  const { post, term, taxonomy, type, author } = query;
  switch (query.kind) {
    case 'front':
      return ['front-page', ...pageNames(query), 'page', 'singular', 'index'];
    case 'home':
      return ['home', 'index'];
    case 'page':
      return [...pageNames(query), 'page', 'singular', 'index'];
    case 'single':
      return [`single-${post!.type}-${post!.slug}`, `single-${post!.type}`, 'single', 'singular', 'index'];
    case 'archive':
      return [`archive-${type!.name}`, 'archive', 'index'];
    case 'term':
      return [`${taxonomy!.name}-${term!.slug}`, taxonomy!.name, `taxonomy-${taxonomy!.name}`, 'taxonomy', 'archive', 'index'];
    case 'author':
      return [`author-${author!.slug}`, 'author', 'archive', 'index'];
    case 'date':
      return ['date', 'archive', 'index'];
    case 'search':
      return ['search', 'archive', 'index'];
    default:
      return ['404', 'index'];
  }
}
const pageNames = ({ post }: SiteQuery): string[] => [
  ...(post!.template ? [`page-templates/${post!.template}`] : []),
  `page-${post!.slug}`,
  `page-${post!.id}`,
];
