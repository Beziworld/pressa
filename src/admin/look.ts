import type { AstroCookies } from 'astro';
import { t } from '@/core/i18n';

/**
 * How a person likes the panel: light, dark or as the system, its colours, the size of letters, how
 * close the rows of lists stand, and whether the menu shows icons only. Kept in cookies limited to
 * the panel, so the server marks <html> before anything is painted.
 */
export const MODE = 'pressa_mode';
export const SIDE = 'pressa_side';
/** Choices beyond the mode. The first value of each is the usual one and needs no mark. */
export const CHOICES = {
  theme: ['', 'forest', 'plum', 'sand', 'graphite', 'contrast'],
  text: ['', 'large', 'larger'],
  rows: ['', 'close', 'loose'],
} as const;
export type Choice = keyof typeof CHOICES;
export const choiceLabels = (): Record<Choice, { label: string; options: Record<string, string> }> => ({
  theme: {
    label: t('Kolory panelu'),
    options: {
      '': t('Pressa'),
      forest: t('Las'),
      plum: t('Śliwka'),
      sand: t('Piasek'),
      graphite: t('Grafit'),
      contrast: t('Wysoki kontrast'),
    },
  },
  text: { label: t('Wielkość tekstu w panelu'), options: { '': t('Zwykła'), large: t('Większa'), larger: t('Największa') } },
  rows: { label: t('Odstępy w listach'), options: { close: t('Ciasno'), '': t('Zwykłe'), loose: t('Luźno') } },
});

export function lookOf(cookies: AstroCookies): Record<`data-${string}`, string | undefined> {
  const read = (name: string): string | undefined => cookies.get(name, { decode: (value) => value })?.value;
  const mode = read(MODE);
  return {
    'data-mode': mode === 'light' || mode === 'dark' ? mode : undefined,
    'data-side': read(SIDE) === 'narrow' ? 'narrow' : undefined,
    ...Object.fromEntries(
      (Object.keys(CHOICES) as Choice[]).map((name) => {
        const value = read(`pressa_${name}`) ?? '';
        return [`data-${name}`, value && (CHOICES[name] as readonly string[]).includes(value) ? value : undefined];
      }),
    ),
  };
}
