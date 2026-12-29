import { siteScript } from './site-scripts.ts';
import { contrast, isColor, mix, readable } from './colors.ts';
import type { Field } from './fields.ts';
import { OWN_CSS, safeCss } from './own-css.ts';
import { isSafe } from './options.ts';
import { fontFaces, typeface, typefaces } from './fonts.ts';
import type { Theme } from './themes.ts';
import { stateFields, stateRules } from './look-states.ts';
import { swatchFields, swatchVariables } from './swatches.ts';
import { escapeHtml } from './util.ts';

export interface Palette {
  bg: string;
  band: string;
  text: string;
  muted: string;
  line: string;
}
const PLAIN: { light: Palette; dark: Palette } = {
  light: { bg: '#ffffff', band: '#f2f4f9', text: '#141a2b', muted: '#566079', line: '#dce1eb' },
  dark: { bg: '#0f131d', band: '#171d2b', text: '#eaedf5', muted: '#a1abc1', line: '#2a3246' },
};
const paletteOf = (theme: Theme): { light: Palette; dark: Palette } => ({
  light: { ...PLAIN.light, ...theme.palette?.light },
  dark: { ...PLAIN.dark, ...theme.palette?.dark },
});

/** Widths below which the settings for a tablet and a phone work. */
export const DEVICES = { tablet: 1080, phone: 700 } as const;
export type Device = keyof typeof DEVICES;
/** A field that may differ between devices, with its own places for a tablet and a phone. Empty ones follow the larger screen. */
export const forDevices = (field: Field): Field[] => [
  { ...field, devices: true },
  ...(Object.keys(DEVICES) as Device[]).map((device): Field => ({
    name: `${field.name}__${device}`,
    label: field.label,
    type: 'number',
    min: field.min,
    max: field.max,
    step: field.step,
    device,
  })),
];

/** Settings of the appearance that every theme has, with the starting values of the theme. */
export function lookSections(theme: Theme): { title: string; fields: Field[] }[] {
  const { light, dark } = paletteOf(theme);
  const start = (name: string, value: any): any => theme.look?.[name] ?? value;
  const color = (value: string, field: Pick<Field, 'name' | 'label' | 'against'>): Field => ({
    ...field,
    type: 'color',
    default: start(field.name, value),
  });
  const faces = { '': 'Z motywu', ...Object.fromEntries(typefaces().map((face) => [face.key, face.name])) };
  return [
    {
      title: 'Kolory strony',
      fields: [
        color(light.bg, { name: 'look_bg', label: 'Tło' }),
        color(light.band, { name: 'look_band', label: 'Tło sekcji i ramek' }),
        color(light.text, { name: 'look_text', label: 'Tekst', against: ['look_bg', 'look_band'] }),
        color(light.muted, { name: 'look_muted', label: 'Tekst drugorzędny', against: ['look_bg', 'look_band'] }),
        color(light.line, { name: 'look_line', label: 'Linie' }),
      ],
    },
    { title: 'Dodatkowe kolory do treści', fields: swatchFields(start) },
    {
      title: 'Tryb ciemny',
      fields: [
        {
          name: 'look_switch',
          label: 'Przycisk do zmiany trybu dla czytelnika',
          type: 'toggle',
          default: start('look_switch', false),
          help: 'Wybór zostaje tylko w przeglądarce tej osoby.',
        },
        {
          name: 'look_ease',
          label: 'Przyciski wysokiego kontrastu i wielkości tekstu',
          type: 'toggle',
          default: start('look_ease', false),
          help: 'Oczekiwane na stronach instytucji. Wybór zostaje tylko w przeglądarce tej osoby.',
        },
        { name: 'logo_dark', label: 'Logo na ciemne tło', type: 'image' },
        {
          name: 'dark_accent',
          label: 'Kolor główny',
          type: 'color',
          default: start('dark_accent', ''),
          against: ['dark_bg'],
          optional: true,
          help: 'Pusty: rozjaśnimy kolor główny, żeby dało się go przeczytać.',
        },
        color(dark.bg, { name: 'dark_bg', label: 'Tło' }),
        color(dark.band, { name: 'dark_band', label: 'Tło sekcji i ramek' }),
        color(dark.text, { name: 'dark_text', label: 'Tekst', against: ['dark_bg', 'dark_band'] }),
        color(dark.muted, { name: 'dark_muted', label: 'Tekst drugorzędny', against: ['dark_bg', 'dark_band'] }),
        color(dark.line, { name: 'dark_line', label: 'Linie' }),
      ],
    },
    {
      title: 'Kroje pisma',
      fields: [
        { name: 'look_head', label: 'Nagłówki', type: 'select', required: true, default: start('look_head', ''), options: faces },
        {
          name: 'look_sans',
          label: 'Menu, przyciski i strony',
          type: 'select',
          required: true,
          default: start('look_sans', ''),
          options: faces,
        },
        { name: 'look_serif', label: 'Tekst artykułów', type: 'select', required: true, default: start('look_serif', ''), options: faces },
        {
          name: 'head_weight',
          label: 'Grubość nagłówków',
          type: 'select',
          required: true,
          default: start('head_weight', ''),
          options: { '': 'Z motywu', 400: '400', 500: '500', 600: '600', 700: '700', 800: '800' },
        },
      ],
    },
    {
      title: 'Wielkości i odstępy',
      fields: [
        ...forDevices({
          name: 'look_scale',
          label: 'Wielkość nagłówków (%)',
          type: 'range',
          default: start('look_scale', 100),
          min: 60,
          max: 140,
          step: 5,
        }),
        ...forDevices({
          name: 'look_space',
          label: 'Odstępy między sekcjami (%)',
          type: 'range',
          default: start('look_space', 100),
          min: 40,
          max: 180,
          step: 5,
        }),
        {
          name: 'look_width',
          label: 'Szerokość strony (px)',
          type: 'number',
          default: start('look_width', null),
          min: 720,
          max: 2200,
          step: 20,
          placeholder: 'Z motywu',
        },
        {
          name: 'look_button',
          label: 'Przyciski',
          type: 'select',
          required: true,
          default: start('look_button', ''),
          options: { '': 'Jak reszta motywu', square: 'Proste rogi', soft: 'Lekko zaokrąglone', pill: 'W pełni zaokrąglone' },
        },
      ],
    },
    { title: 'Pod kursorem, z klawiatury i po naciśnięciu', fields: stateFields(start) },
    {
      title: 'Ruch',
      fields: [
        {
          name: 'look_motion',
          label: 'Pojawianie się bloków',
          type: 'toggle',
          default: start('look_motion', true),
          help: 'Działa na blokach, którym ustawisz to w edytorze. Osoby, które ograniczyły ruch w systemie, zobaczą stronę bez animacji.',
        },
        { name: 'look_pages', label: 'Płynne przejście między stronami', type: 'toggle', default: start('look_pages', false) },
      ],
    },
    {
      title: 'Wydruk',
      fields: [
        { name: 'print_images', label: 'Drukuj obrazy', type: 'toggle', default: true },
        { name: 'print_links', label: 'Dopisz adresy odnośników', type: 'toggle', default: true },
        { name: 'print_note', label: 'Dopisek na końcu wydruku', type: 'text', help: 'Obok dodamy adres strony.' },
      ],
    },
    {
      title: 'Własny CSS',
      fields: [
        {
          name: OWN_CSS,
          label: 'Reguły CSS',
          type: 'code',
          default: '',
          placeholder: '.site-head { border-bottom: 2px solid var(--accent); }',
          help: 'Działają na każdej stronie witryny, po stylach motywu. Kolory motywu są w zmiennych, np. var(--accent), var(--text), var(--band). W trybie bezpiecznym są wyłączone.',
        },
      ],
    },
  ];
}
/** Backgrounds a colour of a theme is read on. A theme may name its own in the field. */
export const AGAINST: Record<string, string[]> = { accent: ['look_bg'], dark: ['#ffffff'] };

type Values = Record<string, any>;
const pick = (value: unknown, other: string): string => (isColor(value) ? value : other);
/** Colour of links and buttons on a dark page: the chosen one, or the main one made lighter. */
export const darkAccent = (options: Values): string => pick(options.dark_accent, mix(pick(options.accent, '#2145d6'), '#ffffff', 0.45));
const CORNERS: Record<string, string> = { square: '0px', soft: '8px', pill: '999px' };

const fieldsOf = (theme: Theme): Field[] => (theme.options ?? []).flatMap((section) => section.fields);
/** Variables a theme has named in its own settings. */
function ownVariables(options: Values, theme: Theme): Record<string, string> {
  return Object.fromEntries(
    fieldsOf(theme).flatMap(({ name, css, type, unit = '', options: choices }): [string, string][] => {
      const value = options[name];
      if (!css || value === undefined || value === null || value === '') return [];
      if (type === 'color') return isColor(value) ? [[css, value]] : [];
      if (type === 'toggle') return [[css, value ? '1' : '0']];
      if (type === 'select') return choices && Object.hasOwn(choices, String(value)) ? [[css, String(value)]] : [];
      return Number.isFinite(Number(value)) ? [[css, `${Number(value)}${unit}`]] : [];
    }),
  );
}
/** Attributes of the page for settings of the theme that styles ask about, such as `data-theme-frame="wide"`. */
export const lookMarks = (options: Values, theme: Theme): Record<string, string> =>
  Object.fromEntries(
    fieldsOf(theme).flatMap(({ name, mark, type }): [string, string][] => {
      const value = options[name];
      if (!mark || value === undefined || value === null || (type === 'toggle' && !value)) return [];
      return [[`data-theme-${name.replaceAll('_', '-')}`, type === 'toggle' ? '1' : String(value)]];
    }),
  );
/** Variables of the appearance. The editor puts them on its canvas, and the site in the head of each page. */
export function lookVariables(options: Values, theme: Theme): Record<string, string> {
  const { light, dark } = paletteOf(theme);
  const accent = pick(options.accent, '#2145d6');
  const pale = darkAccent(options);
  const both = (name: keyof Palette): string =>
    `light-dark(${pick(options[`look_${name}`], light[name])}, ${pick(options[`dark_${name}`], dark[name])})`;
  const face = (key: unknown): string | undefined => (key ? typeface(String(key))?.stack : undefined);
  const head = face(options.look_head);
  const sans = face(options.look_sans);
  return Object.fromEntries(
    Object.entries({
      ...ownVariables(options, theme),
      ...swatchVariables(options, pick(options.dark_bg, dark.bg)),
      '--accent-base': accent,
      '--on-base': readable(accent),
      '--accent': `light-dark(${accent}, ${pale})`,
      '--on-accent': `light-dark(${readable(accent)}, ${readable(pale, '#ffffff', pick(options.dark_bg, dark.bg))})`,
      '--deep': options.dark && pick(options.dark, '#141a2b'),
      '--bg': both('bg'),
      '--band': both('band'),
      '--text': both('text'),
      '--muted': both('muted'),
      '--line': both('line'),
      '--radius': options.radius !== undefined && `${Number(options.radius) || 0}px`,
      '--button-radius': CORNERS[options.look_button],
      '--sans': sans,
      '--head': head ?? sans,
      '--serif': face(options.look_serif),
      '--head-weight': options.head_weight,
      '--size': options.text_size && `${Number(options.text_size)}px`,
      '--scale': String((Number(options.look_scale) || 100) / 100),
      '--space': String((Number(options.look_space) || 100) / 100),
      '--width': options.look_width && `${Number(options.look_width)}px`,
    }).filter(([, value]) => value),
  ) as Record<string, string>;
}
const DEVICE_VALUES: [string, string, (value: number) => string][] = [
  ['look_scale', '--scale', (value) => String(value / 100)],
  ['look_space', '--space', (value) => String(value / 100)],
  ['text_size', '--size', (value) => `${value}px`],
  ['radius', '--radius', (value) => `${value}px`],
];
const rules = (values: Record<string, string>): string =>
  Object.entries(values)
    .map(([name, value]) => `${name}:${value}`)
    .join(';');

/** What the page needs in its head to look as the owner has chosen. */
export async function lookHtml(options: Values, theme: Theme): Promise<string> {
  const keys = [...new Set([options.look_head, options.look_sans, options.look_serif].filter(Boolean).map(String))];
  const sheets = keys.flatMap((key) => typeface(key)?.sheet ?? []);
  const devices = (Object.keys(DEVICES) as Device[])
    .map((device) => {
      const own = Object.fromEntries(
        DEVICE_VALUES.flatMap(([field, name, write]) => {
          const value = options[`${field}__${device}`];
          return value === null || value === undefined || value === '' ? [] : [[name, write(Number(value))]];
        }),
      );
      return Object.keys(own).length ? `@media (max-width:${DEVICES[device]}px){html:root:root{${rules(own)}}}` : '';
    })
    .join('');
  // The doubled name makes these rules stronger than those of any theme, wherever its files are linked.
  const css = [
    await fontFaces(keys),
    `html:root:root{${rules(lookVariables(options, theme))}}`,
    devices,
    options.look_head || options.look_sans ? ':root:root :is(h1,h2,h3,h4,.site-name){font-family:var(--head)}' : '',
    options.head_weight ? ':root:root :is(h1,h2,h3,h4){font-weight:var(--head-weight)}' : '',
    CORNERS[options.look_button] ? ':root:root :is(button,.button,.ghost,.block-button){border-radius:var(--button-radius)}' : '',
    stateRules(options),
    options.look_motion === false ? ':root:root [class*=move-]{animation:none}' : '',
    options.look_pages ? '@media (prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}' : '',
    PRINT,
    options.print_images === false ? '@media print{main img,main video,main svg{display:none!important}}' : '',
    options.print_links === false
      ? ''
      : `@media print{.entry-content a[href^=http]::after{content:' (' attr(href) ')';font-size:.8em;overflow-wrap:anywhere}}`,
  ].join('');
  // In an element of its own, so a mistake there spoils nothing else.
  const own = isSafe() ? '' : String(options[OWN_CSS] ?? '').trim();
  const mode = options.look_switch
    ? siteScript(
        `try{const m=localStorage.getItem('pressa-mode');if(m==='light'||m==='dark')document.documentElement.dataset.scheme=m}catch{}`,
      )
    : '';
  const ease = options.look_ease
    ? siteScript(
        `try{const p=document.documentElement.dataset;if(localStorage.getItem('pressa-contrast')==='1')p.contrast='1';const s=localStorage.getItem('pressa-size');if(s==='1'||s==='2')p.size=s}catch{}`,
      )
    : '';
  return `${sheets.map((sheet) => `<link rel="stylesheet" href="${escapeHtml(sheet)}">`).join('')}<style id="look">${css}</style>${own ? `<style id="look-own">${safeCss(own)}</style>` : ''}${mode}${ease}`;
}
const PRINT =
  '@media print{html:root:root{color-scheme:light;--bg:#fff;--band:#fff;--text:#000;--muted:#333;--accent:#000;--deep:#fff}body{background:#fff;color:#000}.head-menu,.menu-button,.site-foot,.skip,.pressa-bar,.toc,.share,.comments,.comment-form,.pagination,.breadcrumbs,.search-form,.side,.consent,.consent-open,.block-buttons,.embed,video,audio,form,dialog,[class*=on-screen]{display:none!important}.site-head{position:static!important;border:0}.article-grid,.list-page{display:block!important}main{max-width:none}h1,h2,h3,h4{break-after:avoid}img,table,blockquote,pre,figure{break-inside:avoid}.print-end{display:block!important;margin-top:2em;padding-top:1em;border-top:1px solid #000}details:not([open])::details-content{content-visibility:visible;height:auto}[class*=bg-]{border:1px solid #999}}@media not print{.print-end{display:none}}';
/** Colours of a set of options that would be hard to read, with their contrast. */
export function weakColors(fields: Field[], values: Values): { name: string; label: string; contrast: number }[] {
  return fields.flatMap((field) =>
    field.type === 'color' && isColor(values[field.name])
      ? (field.against ?? AGAINST[field.name] ?? [])
          .flatMap((name) => {
            const back = name.startsWith('#') ? name : values[name];
            if (!isColor(back)) return [];
            const now = contrast(values[field.name], back);
            return now < 4.5 ? [{ name: field.name, label: field.label, contrast: Math.round(now * 10) / 10 }] : [];
          })
          .sort((a, b) => a.contrast - b.contrast)
          .slice(0, 1)
      : [],
  );
}
