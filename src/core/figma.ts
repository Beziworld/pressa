import { isColor } from './colors.ts';
import { typefaces } from './fonts.ts';
import { dataOf, isData, type Data } from './util.ts';

/** Colours and typefaces of a project, read from a file with tokens or straight from Figma. */
export interface Design {
  colors: { name: string; hex: string; dark: boolean }[];
  fonts: { name: string; family: string; weight: number }[];
}
const two = (value: number): string =>
  Math.round(Math.min(1, Math.max(0, value)) * 255)
    .toString(16)
    .padStart(2, '0');
/** Objects of a list; anything else in it is left out. */
const listOf = (value: unknown): Data[] => (Array.isArray(value) ? value.filter(isData) : []);
/** Kinds of styles that carry a colour or a typeface. */
const SHOWN = ['FILL', 'TEXT'];
const DARK = /dark|night|ciemn|noc|dunkel/i;
/** A colour as hex, from the many ways in which tokens write it. */
function toHex(value: unknown): string {
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^#[0-9a-f]{8}$/i.test(text)) return text.slice(0, 7).toLowerCase();
    if (isColor(text)) return text.toLowerCase();
    const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
    if (rgb)
      return `#${rgb
        .slice(1, 4)
        .map((one) => two(Number(one) / 255))
        .join('')}`;
    const hsl = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/i.exec(text);
    if (hsl) {
      const [h, s, l] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100];
      const part = (n: number): number => {
        const k = (n + h / 30) % 12;
        return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      };
      return `#${two(part(0))}${two(part(8))}${two(part(4))}`;
    }
    return '';
  }
  const { hex, components, colorSpace, r, g, b } = dataOf(value);
  if (typeof hex === 'string') return toHex(hex);
  if (Array.isArray(components) && /^srgb$|^display-p3$/.test(String(colorSpace ?? 'srgb')))
    return `#${components
      .slice(0, 3)
      .map((one: number) => two(Number(one) || 0))
      .join('')}`;
  return typeof r === 'number' ? `#${two(r)}${two(Number(g) || 0)}${two(Number(b) || 0)}` : '';
}
const WEIGHTS: Record<string, number> = {
  thin: 100,
  light: 300,
  regular: 400,
  normal: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
  black: 900,
};
const weightOf = (value: unknown): number =>
  Number(value) ||
  WEIGHTS[
    String(value ?? '')
      .toLowerCase()
      .replace(/[^a-z]/g, '')
  ] ||
  400;

/** Reads tokens of the common format, of Tokens Studio, and variables as the API of Figma gives them. */
export function readTokens(text: string): Design {
  let data: Data;
  try {
    data = dataOf(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch {
    throw new Error('To nie jest plik JSON z kolorami. Wyeksportuj z Figmy zmienne albo tokeny.');
  }
  const design: Design = { colors: [], fonts: [] };
  const meta = dataOf(data.meta);
  const variables = meta.variables ?? data.variables;
  if (isData(variables)) {
    const collections = dataOf(meta.variableCollections ?? data.variableCollections);
    for (const item of Object.values(variables)) {
      if (!isData(item) || !isData(item.valuesByMode)) continue;
      const name = String(item.name);
      const modes = new Map(
        listOf(dataOf(collections[String(item.variableCollectionId)]).modes).map(
          (mode) => [String(mode.modeId), String(mode.name)] as const,
        ),
      );
      for (const [mode, start] of Object.entries(item.valuesByMode)) {
        let value = start;
        // One variable may point at another, and that one at the next.
        for (let step = 0; step < 10; step++) {
          const { type, id } = dataOf(value);
          if (type !== 'VARIABLE_ALIAS') break;
          const values = dataOf(dataOf(variables[String(id)]).valuesByMode);
          value = values[mode] ?? Object.values(values)[0];
        }
        if (item.resolvedType === 'COLOR' && toHex(value))
          design.colors.push({
            name,
            hex: toHex(value),
            dark: DARK.test(modes.get(mode) ?? '') || DARK.test(name),
          });
        if (item.resolvedType === 'STRING' && /font|family|krój|typeface/i.test(name) && typeof value === 'string')
          design.fonts.push({ name, family: value, weight: 400 });
      }
    }
    return checked(design);
  }
  const all = new Map<string, { kind: string; value: unknown }>();
  const visit = (node: unknown, path: string[], type: string, depth: number): void => {
    if (!isData(node) || depth > 12) return;
    const kind = typeof node.$type === 'string' ? node.$type : typeof node.type === 'string' ? node.type : type;
    const value = node.$value ?? (Object.hasOwn(node, 'value') ? node.value : undefined);
    if (value !== undefined) {
      all.set(path.join('.'), { kind, value });
      return;
    }
    for (const [key, child] of Object.entries(node)) if (!key.startsWith('$')) visit(child, [...path, key], kind, depth + 1);
  };
  visit(data, [], '', 0);
  const names = [...all.keys()];
  const follow = (value: unknown): unknown => {
    for (let step = 0; step < 10; step++) {
      const link = typeof value === 'string' && /^\{([^}]+)\}$/.exec(value.trim());
      if (!link) return value;
      const found = all.get(link[1]) ?? all.get(names.find((name) => name.endsWith(`.${link[1]}`)) ?? '');
      if (!found) return '';
      value = found.value;
    }
    return '';
  };
  for (const [name, { kind, value: raw }] of all) {
    const value = follow(raw);
    if ((kind === 'color' || !kind) && toHex(value)) design.colors.push({ name, hex: toHex(value), dark: DARK.test(name) });
    else if (kind === 'typography' && isData(value)) {
      const family = follow(value.fontFamily);
      design.fonts.push({
        name,
        family: String(Array.isArray(family) ? family[0] : (family ?? '')),
        weight: weightOf(follow(value.fontWeight)),
      });
    } else if (/^fontFamil(y|ies)$/.test(kind))
      design.fonts.push({ name, family: String(Array.isArray(value) ? value[0] : value), weight: 400 });
  }
  return checked(design);
}
function checked(design: Design): Design {
  const seen = new Set<string>();
  const colors = design.colors
    .filter((item) => {
      const key = `${item.name}|${item.hex}|${item.dark}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 400);
  const fonts = design.fonts.filter((item) => item.family && !item.family.startsWith('{')).slice(0, 100);
  if (!colors.length && !fonts.length) throw new Error('Nie znaleźliśmy tu kolorów ani krojów pisma.');
  return { colors, fonts };
}

const ask = async (path: string, token: string): Promise<Data> => {
  const response = await fetch(`https://api.figma.com/v1/${path}`, {
    headers: { 'X-Figma-Token': token },
    signal: AbortSignal.timeout(30_000),
  }).catch(() => {
    throw new Error('Figma nie odpowiada. Spróbuj ponownie za chwilę.');
  });
  if (response.status === 403 || response.status === 401)
    throw new Error('Figma nie przyjęła tokenu. Sprawdź, czy ma dostęp do tego pliku.');
  if (response.status === 404) throw new Error('Figma nie zna takiego pliku.');
  if (!response.ok) throw new Error('Figma nie odpowiada. Spróbuj ponownie za chwilę.');
  return dataOf(await response.json());
};
/** Reads styles that the owner of a file has published in it, and its variables where the plan of Figma allows it. */
export async function readFigma(link: string, token: string): Promise<Design> {
  const key =
    /figma\.com\/(?:file|design)\/([A-Za-z0-9]+)/.exec(link)?.[1] ?? (/^[A-Za-z0-9]{15,40}$/.test(link.trim()) ? link.trim() : '');
  if (!key) throw new Error('Wklej link do pliku w Figmie.');
  if (!/^[\w-]{10,200}$/.test(token.trim())) throw new Error('Wklej token dostępu z ustawień konta w Figmie.');
  const design: Design = { colors: [], fonts: [] };
  const variables = await ask(`files/${key}/variables/local`, token.trim()).catch(() => null);
  if (variables)
    try {
      const found = readTokens(JSON.stringify(variables));
      design.colors.push(...found.colors);
      design.fonts.push(...found.fonts);
    } catch {
      /* A file without variables still has styles. */
    }
  const file = await ask(`files/${key}?depth=1`, token.trim());
  const styles = Object.entries(dataOf(file.styles))
    .map(([id, style]) => ({ id, name: String(dataOf(style).name), kind: String(dataOf(style).styleType) }))
    .filter((style) => SHOWN.includes(style.kind))
    .slice(0, 200);
  const published = styles.length
    ? []
    : listOf(dataOf((await ask(`files/${key}/styles`, token.trim())).meta).styles)
        .map((style) => ({ id: String(style.node_id), name: String(style.name), kind: String(style.style_type) }))
        .filter((style) => SHOWN.includes(style.kind))
        .slice(0, 200);
  const list = [...styles, ...published];
  for (let start = 0; start < list.length; start += 50) {
    const part = list.slice(start, start + 50);
    const answer = await ask(`files/${key}/nodes?ids=${encodeURIComponent(part.map((item) => item.id).join(','))}`, token.trim());
    const nodes = dataOf(answer.nodes);
    for (const { id, name, kind } of part) {
      const node = dataOf(dataOf(nodes[id]).document);
      const style = dataOf(node.style);
      const fill = kind === 'FILL' && listOf(node.fills).find((item) => item.type === 'SOLID');
      if (fill) design.colors.push({ name, hex: toHex(fill.color), dark: DARK.test(name) });
      if (kind === 'TEXT' && style.fontFamily)
        design.fonts.push({ name, family: String(style.fontFamily), weight: Number(style.fontWeight) || 400 });
    }
  }
  return checked(design);
}

/** Places of the appearance with names under which projects usually keep them. */
const PLACES: [string, RegExp][] = [
  ['accent', /primary|accent|brand|główny|akcent|marka/i],
  ['dark', /deep|inverse|footer|stopka/i],
  ['look_bg', /background|^bg|surface|canvas|page|tło|base/i],
  ['look_band', /band|subtle|secondary.*(bg|background|surface)|surface.*(2|alt|muted|secondary)|section|card/i],
  ['look_muted', /muted|secondary.*text|text.*(secondary|muted|subtle)|caption|drugorz/i],
  ['look_text', /text|foreground|ink|tekst|content|on-?background/i],
  ['look_line', /border|line|divider|stroke|outline|lini/i],
];
/** Proposes which colour goes where, by its name; the owner confirms. */
export function propose(design: Design): Record<string, string> {
  const found: Record<string, string> = {};
  const used = new Set<string>();
  for (const dark of [false, true])
    for (const [place, names] of [...PLACES].sort(
      (a, b) => ['look_band', 'look_muted'].indexOf(b[0]) - ['look_band', 'look_muted'].indexOf(a[0]),
    )) {
      if (dark && place === 'dark') continue;
      const target = dark ? (place === 'accent' ? 'dark_accent' : place.replace('look_', 'dark_')) : place;
      const color = design.colors.find((item) => item.dark === dark && names.test(item.name) && !used.has(`${item.name}|${dark}`));
      if (color) {
        found[target] = color.hex;
        used.add(`${color.name}|${dark}`);
      }
    }
  const plain = (text: string): string =>
    text
      .toLowerCase()
      .replace(/ variable$/, '')
      .replace(/[^a-z0-9]/g, '');
  const face = (names: RegExp): string | undefined => {
    const font = design.fonts.find((item) => names.test(item.name));
    return font && typefaces().find((item) => plain(item.name) === plain(font.family))?.key;
  };
  const [head, text] = [face(/head|title|display|h1|nagłów|tytuł/i), face(/body|text|paragraph|base|tekst|treść/i)];
  return { ...found, ...(head ? { look_head: head } : {}), ...(text ? { look_sans: text, look_serif: text } : {}) };
}
/** Typefaces of the project that the site does not have yet. */
export const missingFonts = (design: Design): string[] => {
  const plain = (text: string): string =>
    text
      .toLowerCase()
      .replace(/ variable$/, '')
      .replace(/[^a-z0-9]/g, '');
  const known = new Set(typefaces().map((item) => plain(item.name)));
  return [...new Set(design.fonts.map((font) => font.family))].filter((family) => !known.has(plain(family)));
};
