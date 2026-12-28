/** Mathematics of colours, used by the site, the panel and the browser alike. */
type Three = [number, number, number];
export const isColor = (text: unknown): text is string => typeof text === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(text);
const read = (hex: string): Three => {
  const text = hex.slice(1);
  const full = text.length === 3 ? [...text].map((one) => one + one).join('') : text.slice(0, 6);
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16) / 255) as Three;
};
const write = (color: Three): string =>
  `#${color
    .map((one) =>
      Math.round(Math.min(1, Math.max(0, one)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const flat = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const curved = (value: number): number => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
export const luminance = (hex: string): number => {
  const [r, g, b] = read(hex).map(flat);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Contrast of two colours as WCAG counts it, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((one, two) => two - one);
  return (x + 0.05) / (y + 0.05);
}
/** Text that can be read on a colour. */
export const readable = (back: string, light = '#ffffff', dark = '#141a2b'): string =>
  contrast(back, light) >= Math.min(4.5, contrast(back, dark)) ? light : dark;

const toLab = (hex: string): Three => {
  const [r, g, b] = read(hex).map(flat);
  const [l, m, s] = [
    0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b,
    0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b,
    0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b,
  ].map(Math.cbrt);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const fromLab = ([L, a, b]: Three): string => {
  const [l, m, s] = [
    L + 0.3963377774 * a + 0.2158037573 * b,
    L - 0.1055613458 * a - 0.0638541728 * b,
    L - 0.0894841775 * a - 1.291485548 * b,
  ].map((one) => one ** 3);
  return write(
    [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((one) => curved(Math.max(0, one))) as Three,
  );
};
/** Mixes colours as `color-mix(in oklab)` does; `part` belongs to the first one. */
export function mix(a: string, b: string, part: number): string {
  const [x, y] = [toLab(a), toLab(b)];
  return fromLab(x.map((one, index) => one * part + y[index] * (1 - part)) as Three);
}
/** The closest shade of a colour that can be read on a background. */
export function fixed(color: string, back: string, wanted = 4.5): string {
  if (contrast(color, back) >= wanted) return color;
  const goal = luminance(back) > 0.18 ? '#000000' : '#ffffff';
  for (let part = 0.95; part > 0; part -= 0.05) {
    const next = mix(color, goal, part);
    if (contrast(next, back) >= wanted) return next;
  }
  return goal;
}
