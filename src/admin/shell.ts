import { at } from './base';
import { t } from './t';

/** Behaviour of the frame around every screen: mode, menu, tabs and tables on a phone. */
const root = document.documentElement;
const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)];
const keep = (name: string, value: string): void => {
  document.cookie = `${name}=${value}; path=${at('/admin')}; max-age=${value ? 31536000 : 0}; samesite=lax`;
};
const kept = (name: string): string => document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1] ?? '';

function showMode(mode: string): void {
  if (mode) root.dataset.mode = mode;
  else delete root.dataset.mode;
  all('[data-mode-set]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.modeSet === mode)));
}
all('[data-mode-set]').forEach((button) =>
  button.addEventListener('click', () => {
    keep('pressa_mode', button.dataset.modeSet!);
    showMode(button.dataset.modeSet!);
    const menu = button.closest<HTMLDetailsElement>('.drop');
    if (menu) {
      menu.open = false;
      menu.querySelector('summary')!.focus();
    }
  }),
);
all('[data-look-name]').forEach((button) =>
  button.addEventListener('click', () => {
    const [name, value] = [button.dataset.lookName!, button.dataset.lookValue!];
    keep(`pressa_${name}`, value);
    if (value) root.setAttribute(`data-${name}`, value);
    else root.removeAttribute(`data-${name}`);
    all(`[data-look-name=${name}]`).forEach((other) => other.setAttribute('aria-pressed', String(other.dataset.lookValue === value)));
  }),
);
// A screen brought back from the memory of the browser may be older than the choice.
addEventListener('pageshow', (event) => {
  if (event.persisted) showMode(kept('pressa_mode'));
});

const side = document.querySelector<HTMLElement>('.side-toggle');
side?.addEventListener('click', () => {
  const narrow = root.dataset.side !== 'narrow';
  if (narrow) root.dataset.side = 'narrow';
  else delete root.dataset.side;
  keep('pressa_side', narrow ? 'narrow' : '');
  const label = narrow ? t('Rozwiń menu') : t('Zwiń menu');
  side.setAttribute('aria-label', label);
  side.dataset.tip = label;
});
/** Names of icons in the narrow menu; the menu scrolls, so a label inside it would be cut off. */
const menu = document.querySelector<HTMLElement>('.sidebar');
if (menu) {
  const tip = Object.assign(document.createElement('span'), { className: 'side-tip', hidden: true });
  tip.setAttribute('aria-hidden', 'true');
  document.body.append(tip);
  const show = (event: Event): void => {
    const item =
      root.dataset.side === 'narrow' && innerWidth > 900
        ? (event.target as Element).closest<HTMLElement>('.sidebar li a, .sidebar summary')
        : null;
    tip.hidden = !item;
    if (!item) return;
    const box = item.getBoundingClientRect();
    tip.textContent = item.querySelector('span')?.textContent ?? '';
    Object.assign(tip.style, { left: `${box.right + 10}px`, top: `${box.top + box.height / 2}px` });
  };
  for (const name of ['pointerover', 'focusin']) menu.addEventListener(name, show);
  for (const name of ['pointerleave', 'focusout', 'scroll'])
    menu.addEventListener(name, () => {
      tip.hidden = true;
    });
}

const opener = document.querySelector<HTMLElement>('.nav-toggle');
/** While the menu covers the screen, nothing behind it can be reached; closing gives the focus back. */
const drawer = (open: boolean, back = true): void => {
  document.body.classList.toggle('nav-open', open);
  opener?.setAttribute('aria-expanded', String(open));
  for (const other of [...(menu?.parentElement?.children ?? [])]) if (other !== menu && other instanceof HTMLElement) other.inert = open;
  if (open) menu?.querySelector<HTMLElement>('a')?.focus();
  else if (back) opener?.focus();
};
const drawn = (): boolean => document.body.classList.contains('nav-open');
opener?.addEventListener('click', (event) => {
  event.stopPropagation();
  drawer(true);
});
menu?.querySelector('.nav-close')?.addEventListener('click', (event) => {
  event.stopPropagation();
  drawer(false);
});
document.addEventListener('click', (event) => {
  if (drawn() && !(event.target as Element).closest('.sidebar')) drawer(false);
});
// A wider window shows the menu next to the screen.
matchMedia('(min-width: 901px)').addEventListener('change', () => {
  if (drawn()) drawer(false, false);
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (drawn()) drawer(false);
  const open = document.querySelector<HTMLDetailsElement>('.drop[open]');
  if (open) {
    open.open = false;
    open.querySelector('summary')!.focus();
  }
});

// The current one of many tabs is in sight on a narrow screen.
all('.tabs [aria-current], .sections > nav [aria-current]').forEach((item) => {
  const bar = item.closest<HTMLElement>('nav')!;
  if (bar.scrollWidth > bar.clientWidth) bar.scrollLeft = item.offsetLeft - bar.offsetLeft - 40;
});
