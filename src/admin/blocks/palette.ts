import type { Swatch } from '@/core/swatches';
import { t } from '../t';

/** Colours the owner has added to the palette of the site, handed over with the page of the editor. */
export const ownSwatches: Swatch[] = JSON.parse(document.querySelector<HTMLElement>('.canvas')?.dataset.swatches || '[]');
const own = (): Record<string, string> => Object.fromEntries(ownSwatches.map(({ key, name }) => [key, name]));
export const colorOf = (key: string): string | undefined => ownSwatches.find((one) => one.key === key)?.color;

/** Names of colours, in the order they are shown. The empty key takes a colour away. */
export const inks = (): Record<string, string> => ({
  '': t('Domyślny'),
  muted: t('Stonowany'),
  accent: t('Główny'),
  light: t('Biały'),
  dark: t('Ciemny'),
  ...own(),
});
export const grounds = (): Record<string, string> => ({
  '': t('Brak'),
  band: t('Jasne'),
  accent: t('Główne'),
  dark: t('Ciemne'),
  sun: t('Żółte'),
  coral: t('Koralowe'),
  mint: t('Miętowe'),
  ...own(),
});
export const pens = (): Record<string, string> => ({
  none: t('Bez zakreślenia'),
  sun: t('Żółte'),
  coral: t('Koralowe'),
  mint: t('Miętowe'),
  accent: t('Główne'),
  ...own(),
});
