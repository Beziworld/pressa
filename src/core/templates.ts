import type { AstroComponentFactory } from 'astro/runtime/server/index.js';
import { activeTheme } from './themes.ts';

/**
 * Kept apart from the theme registry: a page that imports this module also receives the
 * styles and scripts reachable from every template, which the panel must not load.
 */
const templates = import.meta.glob<{ default: AstroComponentFactory }>('/themes/*/templates/**/*.astro');

/** Whether a theme or its parent has a template. */
export const hasTemplate = (name: string, theme = activeTheme()): boolean =>
  [theme.slug, theme.parent].some((slug) => slug && `/themes/${slug}/templates/${name}.astro` in templates);
export async function loadTemplate(names: string[], theme = activeTheme()): Promise<AstroComponentFactory> {
  for (const name of names) {
    for (const slug of [theme.slug, theme.parent].filter(Boolean)) {
      const load = templates[`/themes/${slug}/templates/${name}.astro`];
      if (load) return (await load()).default;
    }
  }
  throw new Error(`Theme ${theme.slug} has no index template.`);
}
