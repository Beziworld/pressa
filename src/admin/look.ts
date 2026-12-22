import type { AstroCookies } from 'astro';

/**
 * How a person likes the panel: light, dark or as the system, and whether the menu shows icons only.
 * Both are kept in cookies limited to the panel, so the server marks <html> before anything is painted.
 */
export const MODE = 'pressa_mode';
export const SIDE = 'pressa_side';

export function lookOf(cookies: AstroCookies): { 'data-mode'?: 'light' | 'dark'; 'data-side'?: 'narrow' } {
  const read = (name: string): string | undefined => cookies.get(name, { decode: (value) => value })?.value;
  const mode = read(MODE);
  return { 'data-mode': mode === 'light' || mode === 'dark' ? mode : undefined, 'data-side': read(SIDE) === 'narrow' ? 'narrow' : undefined };
}
