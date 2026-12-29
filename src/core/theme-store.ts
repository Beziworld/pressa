import { createHash } from 'node:crypto';
import { openTheme, THEME_FILES, type ThemeManifest } from '../box/theme-package.ts';
import { get } from './db.ts';
import { option } from './options.ts';
import type { Theme } from './themes.ts';

/**
 * Themes installed in the panel. Their description lives in the settings and their files in the
 * database, so a backup, a copy for tests and another server have them too.
 */
export interface InstalledTheme {
  manifest: ThemeManifest;
  key: string;
  at: string;
  /** Version that can be brought back. */ previous: string;
  /** Beginning of the hash of the file; it stands in addresses, so a browser may keep files for good. */ stamp: string;
  /** Files other than the description, by name with their size. */ files: Record<string, number>;
}
/** A new version of the theme in use waits under this name until somebody has looked at it. */
export const WAITING = '--new';
export const plainSlug = (slug: string): string => (slug.endsWith(WAITING) ? slug.slice(0, -WAITING.length) : slug);
export const rowOf = (slug: string): string => `theme:${slug}`;
export const installedThemes = (): Record<string, InstalledTheme> => option<Record<string, InstalledTheme>>('packaged_themes', {});
export const isPackagedTheme = (slug: string): boolean => Object.hasOwn(installedThemes(), slug);
export const stampOf = (data: Buffer): string => createHash('sha256').update(data).digest('hex').slice(0, 12);

export const themeFileUrl = (slug: string, stamp: string, name: string): string => `/pressa/theme/${plainSlug(slug)}/${stamp}/${name}`;
/** Address of a file of a packaged theme, or nothing when the theme does not have it. */
export function packagedFile(slug: string, name: string): string | undefined {
  const item = installedThemes()[slug];
  return item && name in item.files ? themeFileUrl(slug, item.stamp, name) : undefined;
}
export const packagedScreenshot = (slug: string): string | undefined => {
  const name = Object.keys(installedThemes()[slug]?.files ?? {}).find((file) => file.startsWith('screenshot.'));
  return name && packagedFile(slug, name);
};
export const fontKey = (slug: string, key: string): string => `theme-${plainSlug(slug)}-${key}`;

const FACES = ['look_head', 'look_sans', 'look_serif'];
/** A packaged theme as the rest of the application sees it. */
export function themeOf(slug: string, { manifest, stamp }: Pick<InstalledTheme, 'manifest' | 'stamp'>): Theme {
  const { fonts = [], layouts = [], defaults = {}, format: _, pressa: __, homepage: ___, license: ____, ...rest } = manifest;
  const own = new Set(fonts.map((font) => font.key));
  return {
    ...rest,
    slug,
    ...(manifest.parent ? {} : { frame: 'one' }),
    defaults: Object.fromEntries(
      Object.entries(defaults).map(([name, value]) => [
        name,
        FACES.includes(name) && own.has(String(value)) ? fontKey(slug, String(value)) : value,
      ]),
    ),
    layouts: layouts.map((item) => ({ ...item, content: item.content.replaceAll(THEME_FILES, themeFileUrl(slug, stamp, '')) })),
  };
}
const store = globalThis as unknown as {
  __pressaThemes?: { from: unknown; list: Theme[] };
  __pressaThemeFiles?: Map<string, Promise<Map<string, Buffer>>>;
};
/** Packaged themes as the rest of the application sees them, waiting versions included; made again only after a change. */
export function packagedThemes(): Theme[] {
  const from = option<Record<string, InstalledTheme> | null>('packaged_themes', null);
  if (!from) return [];
  if (store.__pressaThemes?.from !== from)
    store.__pressaThemes = { from, list: Object.entries(from).map(([slug, item]) => themeOf(slug, item)) };
  return store.__pressaThemes.list;
}
export interface PackagedFace {
  key: string;
  name: string;
  kind: 'sans' | 'serif';
  files: { url: string; from: number; to: number; italic: boolean }[];
}
/** Typefaces that came with themes. A waiting version has the same ones, unless it brings new. */
export function packagedFaces(): PackagedFace[] {
  const faces = new Map<string, PackagedFace>();
  for (const [slug, { manifest, stamp }] of Object.entries(installedThemes()))
    for (const font of manifest.fonts ?? []) {
      const key = fontKey(slug, font.key);
      if (slug.endsWith(WAITING) && faces.has(key)) continue;
      faces.set(key, {
        key,
        name: font.name,
        kind: font.kind,
        files: font.files.map(({ file, ...rest }) => ({ ...rest, url: themeFileUrl(slug, stamp, file) })),
      });
    }
  return [...faces.values()];
}

/** Files of a theme by the address they have. Old addresses stop working with the version they belong to. */
export async function readThemeFile(slug: string, stamp: string, name: string): Promise<Buffer | undefined> {
  const [found] = Object.entries(installedThemes()).filter(([key, item]) => plainSlug(key) === slug && item.stamp === stamp);
  if (!found || !(name in found[1].files)) return undefined;
  const files = (store.__pressaThemeFiles ??= new Map());
  let work = files.get(stamp);
  if (!work) {
    work = (async () => {
      const row = await get<{ archive: string }>('SELECT archive FROM {packages} WHERE slug = ?', rowOf(found[0]));
      if (!row) throw new Error('Brakuje plików tego motywu. Zainstaluj go ponownie.');
      return openTheme(Buffer.from(row.archive, 'base64')).files;
    })();
    files.set(stamp, work);
    work.catch(() => files.delete(stamp));
    // Files of versions that are gone do not stay in the memory.
    const known = new Set(Object.values(installedThemes()).map((item) => item.stamp));
    for (const key of files.keys()) if (!known.has(key)) files.delete(key);
  }
  return (await work).get(name);
}
