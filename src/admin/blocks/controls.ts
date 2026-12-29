import { t } from '../t';
import { h } from './dom';
import { withWord } from './link-words';
import { colorOf } from './palette';

/**
 * The name of a setting. One that differs from the start says so and has a button that takes it
 * back, so nobody has to remember what a block looked like before.
 */
export const named = (label: string, changed: boolean, back: () => void, htmlFor?: string): HTMLElement => {
  const name = htmlFor ? h('label', { className: 'label', htmlFor }, label) : h('span', { className: 'label' }, label);
  return changed
    ? h(
        'div',
        { className: 'ed-named' },
        name,
        h(
          'button',
          {
            type: 'button',
            className: 'ed-changed',
            'data-tip': t('Zmienione tutaj. Kliknij, aby przywrócić.'),
            'aria-label': t('Zmienione tutaj: {label}. Przywróć ustawienie początkowe', { label }),
            onclick: back,
          },
          t('Przywróć'),
        ),
      )
    : name;
};
/** Labels repeat in rows of a list, so every control gets a number of its own. */
let controls = 0;
const idFor = (label: string): string => `b-${label.replace(/\W+/g, '-')}-${++controls}`;
/* Controls the settings of blocks are made of. */
export const row = (label: string, control: HTMLElement, help?: string): HTMLElement => {
  const id = idFor(label);
  if (/INPUT|SELECT|TEXTAREA/.test(control.tagName)) control.id = id;
  return h('div', {}, h('label', { className: 'label', htmlFor: id }, label), control, ...(help ? [h('small', {}, help)] : []));
};
export const text = (label: string, value: string, save: (value: string) => void, props: Record<string, any> = {}): HTMLElement => {
  const input = h('input', { type: 'text', value: value ?? '', ...props });
  input.onchange = () => save(input.value.trim());
  return row(label, input, props.help);
};
export const choice = (
  label: string,
  value: string | null,
  options: Record<string, string>,
  save: (value: string | null) => void,
  /** What a fresh block has here, when it is not the empty choice. */
  start = '',
): HTMLElement =>
  h(
    'div',
    {},
    named(label, !!value && value !== start, () => save(start || null)),
    h(
      'div',
      { className: 'segments', role: 'group', 'aria-label': label },
      ...Object.entries(options).map(([key, title]) =>
        h('button', { type: 'button', 'aria-pressed': String((value ?? '') === key), onclick: () => save(key || null) }, title),
      ),
    ),
  );
/** A choice from a list, for settings with too many values to show them all at once. */
export const selected = (
  label: string,
  value: string | null,
  options: Record<string, string>,
  save: (value: string | null) => void,
): HTMLElement => {
  const id = idFor(label);
  const list = h(
    'select',
    { id },
    ...Object.entries(options).map(([key, title]) => h('option', { value: key, selected: (value ?? '') === key }, title)),
  );
  list.onchange = () => save(list.value || null);
  return h(
    'div',
    {},
    named(label, !!value, () => save(null), id),
    list,
  );
};
export const switcher = (label: string, value: boolean, save: (value: boolean) => void): HTMLElement => {
  const input = h('input', { type: 'checkbox', checked: value });
  input.onchange = () => save(input.checked);
  return h('label', { className: 'toggle' }, input, label);
};
/** How the link of a picture or a button opens and what it says to search engines. */
export const linkSwitches = (attrs: Record<string, any>, set: (attributes: Record<string, any>) => void): HTMLElement[] => [
  switcher(t('Otwieraj w nowej karcie'), !!attrs.blank, (blank) => set({ blank })),
  switcher(t('Nie polecaj tej strony wyszukiwarkom (nofollow)'), String(attrs.rel).includes('nofollow'), (on) =>
    set({ rel: withWord(String(attrs.rel ?? ''), 'nofollow', on) }),
  ),
  switcher(t('Odnośnik płatny lub partnerski (sponsored)'), String(attrs.rel).includes('sponsored'), (on) =>
    set({ rel: withWord(String(attrs.rel ?? ''), 'sponsored', on) }),
  ),
];
/** Round samples of colours. Colours of the site itself come with their value, the others have a class. */
export const swatchRow = (
  label: string,
  value: string | null,
  options: Record<string, string>,
  save: (value: string) => void,
): HTMLElement =>
  h(
    'div',
    { className: 'swatches', role: 'group', 'aria-label': label },
    ...Object.entries(options).map(([key, title]) => {
      const button = h('button', {
        type: 'button',
        className: `swatch s-${key || 'none'}`,
        'aria-label': title,
        'data-tip': title,
        'aria-pressed': String((value ?? '') === key),
        onclick: () => save(key),
      });
      const color = colorOf(key);
      if (color) button.style.setProperty('background', color, 'important');
      return button;
    }),
  );
export const swatches = (
  label: string,
  value: string | null,
  options: Record<string, string>,
  save: (value: string | null) => void,
): HTMLElement =>
  h(
    'div',
    {},
    named(label, !!value, () => save(null)),
    swatchRow(label, value, options, (key) => save(key || null)),
  );
export const section = (title: string, ...items: HTMLElement[]): HTMLElement =>
  h(
    'details',
    { className: 'ed-section', open: title !== t('Zaawansowane') },
    h('summary', {}, title),
    h('div', { className: 'fields' }, ...items),
  );
