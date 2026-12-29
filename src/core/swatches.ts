import { contrast, fixed, isColor, readable } from './colors.ts';
import type { Field } from './fields.ts';

/**
 * Colours the owner adds to the palette of the site. The places are fixed and a text names only
 * the place, so a change of a colour goes through every entry, and a removed one breaks nothing.
 */
const PLACES = [1, 2, 3, 4, 5, 6] as const;
export const INKS_OWN = PLACES.map((place) => `own${place}`);
export interface Swatch {
  key: string;
  name: string;
  color: string;
}
type Values = Record<string, any>;
export const swatchFields = (start: (name: string, value: any) => any): Field[] =>
  PLACES.flatMap((place): Field[] => [
    { name: `swatch_${place}`, label: 'Kolor', type: 'color', default: start(`swatch_${place}`, ''), optional: true },
    { name: `swatch_${place}_name`, label: 'Nazwa koloru', type: 'text', default: start(`swatch_${place}_name`, ''), max: 40 },
  ]);
export const swatchesOf = (options: Values): Swatch[] =>
  PLACES.flatMap((place) => {
    const color = options[`swatch_${place}`];
    return isColor(color) ? [{ key: `own${place}`, name: String(options[`swatch_${place}_name`] || color), color }] : [];
  });
/**
 * Variables of those colours: the colour itself, the text that can be read on it, and the colour as
 * text. On a dark page it is made lighter when the chosen shade would be hard to read there.
 */
export function swatchVariables(options: Values, dark: string): Record<string, string> {
  return Object.fromEntries(
    swatchesOf(options).flatMap(({ key, color }): [string, string][] => [
      [`--${key}`, color],
      [`--on-${key}`, readable(color)],
      [`--ink-${key}`, isColor(dark) && contrast(color, dark) < 4.5 ? `light-dark(${color}, ${fixed(color, dark)})` : color],
    ]),
  );
}
