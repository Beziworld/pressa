import { existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanHtml } from '../core/util.ts';
import { fingerprint, ManifestError, openFiles, sealFiles, SLUG } from './package.ts';

/**
 * A theme installed in the panel. It holds no code: settings, colours, typefaces, styles and
 * layouts made of blocks. Templates come from its parent, or from the plain theme when it has none.
 */
export interface ThemeField {
  name: string;
  label: string;
  type: 'color' | 'toggle' | 'range' | 'number' | 'select';
  help?: string;
  default?: string | number | boolean | null;
  options?: Record<string, string>;
  min?: number;
  max?: number;
  step?: number;
  against?: string[];
  optional?: boolean;
  /** CSS variable that gets the value, and the unit written after a number. */
  css?: string;
  unit?: string;
  /** The value stands on the page as `data-theme-<name>`, so styles can ask about it. */
  mark?: boolean;
}
export type LayoutPlace = 'header' | 'footer' | 'list' | 'single' | 'card' | 'lost';
export interface ThemeLayout {
  place: LayoutPlace;
  title: string;
  content: string;
  /** Kinds of pages the layout is for; empty for all of them. */
  where?: ('front' | 'posts' | 'pages' | 'lists')[];
  sticky?: boolean;
  over?: boolean;
}
export interface ThemeFont {
  key: string;
  name: string;
  kind: 'sans' | 'serif';
  files: { file: string; from: number; to: number; italic: boolean }[];
}
type Colors = Partial<Record<'bg' | 'band' | 'text' | 'muted' | 'line', string>>;
export interface ThemeManifest {
  format: 1;
  slug: string;
  name: string;
  version: string;
  author: string;
  description: string;
  homepage?: string;
  license?: string;
  pressa: string;
  parent?: string;
  menus?: Record<string, string>;
  areas?: Record<string, string>;
  options?: { title: string; fields: ThemeField[] }[];
  palette?: { light?: Colors; dark?: Colors };
  /** Starting values of settings, also of those that every theme has and of those of the parent. */
  defaults?: Record<string, string | number | boolean | null>;
  fonts?: ThemeFont[];
  layouts?: ThemeLayout[];
}
export interface OpenTheme {
  manifest: ThemeManifest;
  files: Map<string, Buffer>;
  key: string;
  publicKey: string;
}

const FILES =
  /^(?:manifest\.json|style\.css|editor\.css|README\.md|screenshot\.(?:webp|png|jpg)|fonts\/[\w-]{1,60}\.(?:woff2|woff|ttf|otf)|images\/[\w-]{1,60}\.(?:webp|avif|png|jpg|gif))$/;
/** Address of a picture of the theme inside of its layouts; it becomes the real one when a page is made. */
export const THEME_FILES = '/theme-files/';
const TYPES = ['color', 'toggle', 'range', 'number', 'select'];
const PLACES: LayoutPlace[] = ['header', 'footer', 'list', 'single', 'card', 'lost'];
const WHERE = ['front', 'posts', 'pages', 'lists'];
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const NAME = /^[a-z][a-z0-9_]{0,40}$/;
const UNITS = ['', 'px', 'rem', 'em', '%', 'vw', 'vh', 'ch', 's', 'ms', 'deg'];

const bad = (text: string): never => {
  throw new ManifestError(`Opis motywu jest nieprawidłowy: ${text}`);
};
const isMap = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown, limit = 200): value is string => typeof value === 'string' && value.length <= limit && !/[<>]/.test(value);
function words(value: unknown, where: string, pattern = NAME, limit = 40): Record<string, string> {
  if (
    !isMap(value) ||
    Object.keys(value).length > limit ||
    Object.entries(value).some(([name, text]) => !pattern.test(name) || !isText(text))
  )
    return bad(where);
  return value;
}
function colors(value: unknown, where: string): Colors {
  if (
    !isMap(value) ||
    Object.entries(value).some(([name, color]) => !['bg', 'band', 'text', 'muted', 'line'].includes(name) || !COLOR.test(color))
  )
    return bad(where);
  return value;
}
/** Only what a field may hold, so nothing unexpected reaches the panel. */
function field(value: any, where: string): ThemeField {
  if (!isMap(value) || !NAME.test(value.name) || !isText(value.label) || !TYPES.includes(value.type)) return bad(where);
  const { name, label, type, help, options, css, unit = '', against, mark, optional } = value;
  const start = value.default;
  const fits =
    start === undefined ||
    start === null ||
    (type === 'color'
      ? start === '' || COLOR.test(start)
      : type === 'toggle'
        ? typeof start === 'boolean'
        : type === 'select'
          ? isText(start)
          : Number.isFinite(start));
  if (
    !fits ||
    (help !== undefined && !isText(help, 400)) ||
    (css !== undefined && !/^--[a-z][a-z0-9-]{0,40}$/.test(css)) ||
    !UNITS.includes(unit) ||
    ['min', 'max', 'step'].some((edge) => value[edge] !== undefined && !Number.isFinite(value[edge])) ||
    (against !== undefined &&
      (!Array.isArray(against) || against.some((item) => typeof item !== 'string' || !(NAME.test(item) || COLOR.test(item))))) ||
    (type === 'select' && (!isMap(options) || !Object.keys(options).length))
  )
    return bad(`${where}.${name}`);
  return {
    name,
    label,
    type,
    ...(help ? { help } : {}),
    ...(start !== undefined ? { default: start } : {}),
    ...(type === 'select' ? { options: words(options, `${where}.${name}`, /^[\w#.,% /()-]{0,60}$/) } : {}),
    ...Object.fromEntries(['min', 'max', 'step'].filter((edge) => value[edge] !== undefined).map((edge) => [edge, value[edge]])),
    ...(against ? { against } : {}),
    ...(optional ? { optional: true } : {}),
    ...(css ? { css } : {}),
    ...(unit ? { unit } : {}),
    ...(mark ? { mark: true } : {}),
  };
}
const FOREIGN = /^(?:[a-z][a-z0-9+.-]*:|[\\/]\s*[\\/])/i;
/** Addresses of files that a browser would fetch from elsewhere while showing a layout. */
export const foreignFiles = (html: string): string[] =>
  [...html.matchAll(/\s(?:src|srcset|poster)="([^"]*)"/g)]
    .flatMap(([, value]) => value.split(/,\s+/))
    .map((value) => value.trim())
    .filter((value) => FOREIGN.test(value));
/** Checks the description and returns it with nothing but the known parts. */
export function checkTheme(value: any, names: Iterable<string>): ThemeManifest {
  const files = new Set(names);
  if (!isMap(value) || value.format !== 1) return bad('format');
  if (!SLUG.test(value.slug) || value.slug.endsWith('--new')) bad('slug');
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(value.version)) bad('version');
  for (const name of ['name', 'author', 'description', 'pressa']) if (!isText(value[name], 500) && name !== 'pressa') bad(name);
  if (typeof value.pressa !== 'string' || !value.pressa.trim() || value.pressa.length > 60) bad('pressa');
  if (!value.name.trim()) bad('name');
  if (value.parent !== undefined && !SLUG.test(value.parent)) bad('parent');
  if (value.homepage !== undefined && !/^https:\/\/[^\s"<>]{3,300}$/.test(value.homepage)) bad('homepage');
  if (value.license !== undefined && !isText(value.license, 60)) bad('license');
  if (value.options !== undefined && (!Array.isArray(value.options) || value.options.length > 20)) bad('options');
  const options = (value.options ?? []).map((section: any, at: number) => {
    if (!isMap(section) || !isText(section.title) || !Array.isArray(section.fields) || section.fields.length > 40)
      return bad(`options.${at}`);
    return { title: section.title, fields: section.fields.map((item: any) => field(item, `options.${at}`)) };
  });
  if (
    value.defaults !== undefined &&
    (!isMap(value.defaults) ||
      Object.entries(value.defaults).some(
        ([name, item]) =>
          !/^[a-z][a-z0-9_]{0,60}$/.test(name) || !(item === null || ['number', 'boolean'].includes(typeof item) || isText(item)),
      ))
  )
    bad('defaults');
  if (value.fonts !== undefined && (!Array.isArray(value.fonts) || value.fonts.length > 12)) bad('fonts');
  const fonts = (value.fonts ?? []).map((font: any): ThemeFont => {
    if (
      !isMap(font) ||
      !/^[a-z][a-z0-9-]{0,30}$/.test(font.key) ||
      !/^[\p{L}\p{N} ._-]{1,60}$/u.test(font.name) ||
      !['sans', 'serif'].includes(font.kind) ||
      !Array.isArray(font.files) ||
      !font.files.length ||
      font.files.some(
        (item: any) =>
          !isMap(item) ||
          !/^fonts\//.test(item.file) ||
          !files.has(item.file) ||
          ![item.from, item.to].every((weight) => weight >= 1 && weight <= 1000),
      )
    )
      return bad('fonts');
    return {
      key: font.key,
      name: font.name,
      kind: font.kind,
      files: font.files.map((item: any) => ({ file: item.file, from: item.from, to: item.to, italic: !!item.italic })),
    };
  });
  if (value.layouts !== undefined && (!Array.isArray(value.layouts) || value.layouts.length > 30)) bad('layouts');
  const layouts = (value.layouts ?? []).map((item: any): ThemeLayout => {
    if (
      !isMap(item) ||
      !PLACES.includes(item.place) ||
      !isText(item.title) ||
      typeof item.content !== 'string' ||
      item.content.length > 200_000 ||
      (item.where !== undefined && (!Array.isArray(item.where) || item.where.some((one: any) => !WHERE.includes(one))))
    )
      return bad('layouts');
    const content = cleanHtml(item.content);
    if (foreignFiles(content).length) bad(`layouts.${item.place}: ${foreignFiles(content)[0].slice(0, 100)}`);
    for (const [, name] of content.matchAll(/\/theme-files\/([^"\s,&]+)/g)) if (!files.has(name)) bad(`layouts.${item.place}: ${name}`);
    return {
      place: item.place,
      title: item.title,
      content,
      ...(item.where?.length ? { where: item.where } : {}),
      ...(item.sticky ? { sticky: true } : {}),
      ...(item.over ? { over: true } : {}),
    };
  });
  return {
    format: 1,
    slug: value.slug,
    name: value.name,
    version: value.version,
    author: value.author,
    description: value.description,
    ...(value.homepage ? { homepage: value.homepage } : {}),
    ...(value.license ? { license: value.license } : {}),
    pressa: value.pressa,
    ...(value.parent ? { parent: value.parent } : {}),
    ...(value.menus ? { menus: words(value.menus, 'menus') } : {}),
    ...(value.areas ? { areas: words(value.areas, 'areas') } : {}),
    ...(options.length ? { options } : {}),
    ...(value.palette
      ? { palette: { light: colors(value.palette.light ?? {}, 'palette.light'), dark: colors(value.palette.dark ?? {}, 'palette.dark') } }
      : {}),
    ...(value.defaults ? { defaults: value.defaults } : {}),
    ...(fonts.length ? { fonts } : {}),
    ...(layouts.length ? { layouts } : {}),
  };
}

/** Text of a style sheet as a browser reads it: without comments, with escapes turned into letters. */
const readCss = (css: string): string =>
  css
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
    .replace(/\\(?:([0-9a-f]{1,6})\s?|([\s\S]))/gi, (_, code?: string, letter?: string) => {
      const point = code ? Number.parseInt(code, 16) : 0;
      return code ? (point && point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd') : (letter ?? '');
    })
    .replace(/[\t\n\r\f]/g, '');
/**
 * What a style sheet of a package must not hold. Everything it shows has to come with it, because
 * a file fetched from elsewhere would tell that server about each visitor.
 */
export function cssProblem(css: string, names: Iterable<string>): string {
  const files = new Set(names);
  const text = readCss(css);
  if (/@import/i.test(text)) return '@import';
  if (/@charset|@namespace/i.test(text)) return '@charset';
  if (/<\/|<!--/.test(text)) return '</';
  if (/expression\s*\(|-moz-binding|behavior\s*:/i.test(text)) return 'expression()';
  const addresses = [...text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)].map(([, a, b, c]) => (a ?? b ?? c ?? '').trim());
  for (const address of addresses) {
    if (/^data:(?:image|font)\//i.test(address) || address.startsWith('#')) continue;
    if (!files.has(address.replace(/^\.\//, '').replace(/[?#].*$/, ''))) return address.slice(0, 100) || 'url()';
  }
  // Names of files may also stand in quotes alone, as in image-set().
  const rest = text.replace(/url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)/gi, '');
  if (/url\(/i.test(rest)) return 'url()';
  const other = /(?:https?|ftp|wss?|javascript)\s*:|[\\/]{2}/i.exec(rest);
  return other ? rest.slice(other.index, other.index + 60) : '';
}

export function openTheme(data: Buffer): OpenTheme {
  try {
    const { files, publicKey } = openFiles('theme', data, FILES);
    const manifest = checkTheme(JSON.parse(files.get('manifest.json')?.toString() ?? ''), files.keys());
    for (const name of ['style.css', 'editor.css']) {
      const problem = cssProblem(files.get(name)?.toString() ?? '', files.keys());
      if (problem) throw new ManifestError(`Plik ${name} ma coś, czego nie może mieć motyw z paczki: ${problem}`);
    }
    return { manifest, files, key: fingerprint(publicKey), publicKey };
  } catch (error) {
    throw error instanceof ManifestError ? error : new Error('To nie jest prawidłowa paczka motywu albo jej podpis się nie zgadza.');
  }
}
/** Signs a theme and opens it again, so an author learns about a mistake before anybody else. */
export function sealTheme(manifest: ThemeManifest, files: Map<string, Buffer>, privateKey: string): Buffer {
  const data = sealFiles(
    'theme',
    new Map([...files, ['manifest.json', Buffer.from(JSON.stringify(manifest, null, 1))]]),
    privateKey,
    FILES,
  );
  openTheme(data);
  return data;
}
/** Packs a folder with `theme.json`, styles, fonts and pictures. A layout may stand in `layouts/<place>.html`. */
export function packTheme(folder: string, privateKey: string): { data: Buffer; manifest: ThemeManifest } {
  const file = path.join(folder, 'theme.json');
  if (!existsSync(file)) throw new Error('W katalogu nie ma pliku theme.json.');
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as ThemeManifest;
  const files = new Map<string, Buffer>();
  for (const name of globSync('{style.css,editor.css,README.md,screenshot.*,fonts/*,images/*}', { cwd: folder }).sort())
    files.set(name.replaceAll('\\', '/'), readFileSync(path.join(folder, name)));
  const layouts = (manifest.layouts ?? []).map((item) => {
    const own = path.join(folder, 'layouts', `${(item as { file?: string }).file ?? item.place}.html`);
    return item.content === undefined && existsSync(own) ? { ...item, content: readFileSync(own, 'utf8') } : item;
  });
  const whole = { ...manifest, format: 1 as const, ...(layouts.length ? { layouts } : {}) };
  const data = sealTheme(whole, files, privateKey);
  return { data, manifest: openTheme(data).manifest };
}
