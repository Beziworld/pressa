import { isColor, readable } from './colors.ts';
import type { Field } from './fields.ts';

/** How buttons, links and menus answer to the pointer, the keyboard and a press. */
export const stateFields = (start: (name: string, value: any) => any): Field[] => [
  {
    name: 'look_hover_button',
    label: 'Przycisk pod kursorem',
    type: 'select',
    required: true,
    default: start('look_hover_button', ''),
    options: { '': 'Jak w motywie', dark: 'Ciemnieje', lift: 'Unosi się', swap: 'Zamienia kolory' },
  },
  {
    name: 'look_hover_color',
    label: 'Kolor przycisku pod kursorem',
    type: 'color',
    default: start('look_hover_color', ''),
    optional: true,
    help: 'Pusty: kolor wynika z wyboru powyżej. Kolor napisu dobierzemy sami.',
  },
  {
    name: 'look_hover_link',
    label: 'Odnośnik w treści pod kursorem',
    type: 'select',
    required: true,
    default: start('look_hover_link', ''),
    options: { '': 'Jak w motywie', thick: 'Grubsze podkreślenie', none: 'Bez podkreślenia', back: 'Tło w kolorze głównym' },
  },
  {
    name: 'look_hover_menu',
    label: 'Pozycja menu pod kursorem',
    type: 'select',
    required: true,
    default: start('look_hover_menu', ''),
    options: { '': 'Jak w motywie', line: 'Kreska pod spodem', back: 'Tło w kolorze głównym' },
  },
  {
    name: 'look_press',
    label: 'Przycisk ugina się po naciśnięciu',
    type: 'toggle',
    default: start('look_press', true),
  },
  {
    name: 'look_focus',
    label: 'Ramka wokół elementu wybranego klawiaturą',
    type: 'color',
    default: start('look_focus', ''),
    against: ['look_bg'],
    optional: true,
    help: 'Pusty: kolor z motywu.',
  },
  {
    name: 'look_focus_width',
    label: 'Grubość tej ramki (px)',
    type: 'number',
    default: start('look_focus_width', null),
    min: 2,
    max: 6,
    placeholder: 'Z motywu',
  },
];

const BUTTON =
  ':is(.button,.block-button,button[type=submit],form button:not([type])):not(.ghost,.is-outline,.menu-button,.mode-switch,.plain)';
const EVERY = ':is(.button,.ghost,.block-button,button[type=submit],form button:not([type]))';
const LINK = '.entry-content :is(p,li,td,th,dd,blockquote,figcaption) a:not([class])';
const MENU = '.site-nav a';
const PALE = 'color-mix(in srgb,var(--accent) 14%,transparent)';
/**
 * Rules of the chosen answers. They leave out the high contrast mode, which has its own, and touch
 * screens keep no trace of a finger that has gone.
 */
export function stateRules(options: Record<string, any>): string {
  const on = (selector: string, state: string, rules: string): string => `html:not([data-contrast]) ${selector}${state}{${rules}}`;
  const hover: string[] = [];
  const color = isColor(options.look_hover_color) ? String(options.look_hover_color) : '';
  const looks: Record<string, string> = {
    dark: 'background:color-mix(in oklab,var(--accent) 78%,black);opacity:1',
    lift: 'box-shadow:0 6px 18px color-mix(in srgb,var(--accent) 34%,transparent);opacity:1',
    swap: 'background:transparent;color:var(--accent);border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent);opacity:1',
  };
  const look = looks[options.look_hover_button];
  if (look) hover.push(on(BUTTON, ':hover', look));
  if (color) hover.push(on(BUTTON, ':hover', `background:${color};border-color:${color};color:${readable(color)};opacity:1`));
  const link: Record<string, string> = {
    thick: 'text-decoration:underline;text-decoration-thickness:2px',
    none: 'text-decoration:none',
    back: `background:${PALE};border-radius:3px`,
  };
  if (link[options.look_hover_link]) hover.push(on(LINK, ':hover', link[options.look_hover_link]));
  const menu: Record<string, string> = {
    line: 'text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:.4em',
    back: `background:${PALE};border-radius:var(--radius);box-shadow:-8px 0 0 ${PALE},8px 0 0 ${PALE}`,
  };
  if (menu[options.look_hover_menu]) hover.push(on(MENU, ':hover', menu[options.look_hover_menu]));
  const moves = [
    options.look_hover_button === 'lift'
      ? `@media (hover:hover){${on(BUTTON, '', 'transition:transform .15s,box-shadow .15s')}${on(BUTTON, ':hover', 'transform:translateY(-2px)')}}`
      : '',
    options.look_press === false ? '' : on(EVERY, ':active:not(:disabled)', 'transform:scale(.97)'),
  ].join('');
  const width = Number(options.look_focus_width);
  const ring = [
    isColor(options.look_focus) ? `outline-color:${options.look_focus}` : '',
    width >= 2 && width <= 6 ? `outline-width:${width}px` : '',
  ].filter(Boolean);
  return [
    hover.length ? `@media (hover:hover){${hover.join('')}}` : '',
    moves && `@media (prefers-reduced-motion:no-preference){${moves}}`,
    // A style of the line is given too, because a theme may have none for some elements.
    ring.length
      ? on(
          ':is(a,button,input,select,textarea,summary,[tabindex])',
          ':focus-visible',
          `outline-style:solid;outline-offset:2px;${ring.join(';')}`,
        )
      : '',
  ].join('');
}
