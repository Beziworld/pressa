import { at } from './base';
import { t } from './t';

/** Behaviour of the frame around every screen: mode, menu, tabs and tables on a phone. */
const root = document.documentElement;
const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)];
const keep = (name: string, value: string): void => { document.cookie = `${name}=${value}; path=${at('/admin')}; max-age=${value ? 31536000 : 0}; samesite=lax`; };
const kept = (name: string): string => document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1] ?? '';

function showMode(mode: string): void {
  if (mode) root.dataset.mode = mode; else delete root.dataset.mode;
  all('[data-mode-set]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.modeSet === mode)));
}
all('[data-mode-set]').forEach((button) => button.addEventListener('click', () => {
  keep('pressa_mode', button.dataset.modeSet!);
  showMode(button.dataset.modeSet!);
  const menu = button.closest<HTMLDetailsElement>('.drop');
  if (menu) { menu.open = false; menu.querySelector('summary')!.focus(); }
}));
// A screen brought back from the memory of the browser may be older than the choice.
addEventListener('pageshow', (event) => { if (event.persisted) showMode(kept('pressa_mode')); });

const side = document.querySelector<HTMLElement>('.side-toggle');
side?.addEventListener('click', () => {
  const narrow = root.dataset.side !== 'narrow';
  if (narrow) root.dataset.side = 'narrow'; else delete root.dataset.side;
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
    const item = root.dataset.side === 'narrow' && innerWidth > 900 ? (event.target as Element).closest<HTMLElement>('.sidebar li a, .sidebar summary') : null;
    tip.hidden = !item;
    if (!item) return;
    const box = item.getBoundingClientRect();
    tip.textContent = item.querySelector('span')?.textContent ?? '';
    Object.assign(tip.style, { left: `${box.right + 10}px`, top: `${box.top + box.height / 2}px` });
  };
  for (const name of ['pointerover', 'focusin']) menu.addEventListener(name, show);
  for (const name of ['pointerleave', 'focusout', 'scroll']) menu.addEventListener(name, () => { tip.hidden = true; });
}

const opener = document.querySelector<HTMLElement>('.nav-toggle');
const drawer = (open: boolean): void => { document.body.classList.toggle('nav-open', open); opener?.setAttribute('aria-expanded', String(open)); };
opener?.addEventListener('click', () => { drawer(!document.body.classList.contains('nav-open')); menu?.querySelector<HTMLElement>('a')?.focus(); });
document.addEventListener('click', (event) => { if (document.body.classList.contains('nav-open') && !(event.target as Element).closest('.sidebar, .nav-toggle')) drawer(false); });
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (document.body.classList.contains('nav-open')) { drawer(false); opener?.focus(); }
  const open = document.querySelector<HTMLDetailsElement>('.drop[open]');
  if (open) { open.open = false; open.querySelector('summary')!.focus(); }
});

// The current one of many tabs is in sight on a narrow screen.
all('.tabs [aria-current], .sections > nav [aria-current]').forEach((item) => { const bar = item.closest<HTMLElement>('nav')!; if (bar.scrollWidth > bar.clientWidth) bar.scrollLeft = item.offsetLeft - bar.offsetLeft - 40; });
// So is the current screen in a menu longer than the window.
const here = menu?.querySelector<HTMLElement>('[aria-current]');
if (menu && here && here.getBoundingClientRect().bottom > innerHeight - 24) menu.scrollTop = here.getBoundingClientRect().bottom - innerHeight + 80;
