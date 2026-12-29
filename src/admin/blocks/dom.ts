import { fill } from '../trusted.ts';
import { icon } from '@/icons';

/** An element of the page that is always there. */
export const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
/** Makes an element with its properties, handlers and children. */
export const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, any>> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'icon') fill(node, icon(value) + node.innerHTML);
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name in node && !name.startsWith('aria-')) (node as any)[name] = value;
    else node.setAttribute(name, String(value));
  }
  node.append(...children);
  return node;
};
export const tool = (name: string, label: string, run: () => void, pressed?: boolean): HTMLButtonElement =>
  h('button', {
    type: 'button',
    className: 'tool',
    icon: name,
    'aria-label': label,
    'data-tip': label,
    'aria-pressed': pressed === undefined ? undefined : String(pressed),
    onclick: run,
  });
