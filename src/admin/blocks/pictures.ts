import { t } from '../t';
import { h } from './dom';
import type { Tools } from './setup';

export interface Picture {
  src: string;
  alt?: string;
  caption?: string;
}
/** A list with one thing on another place; a place outside of the list changes nothing. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
/** One thing of a list with some of its values changed. */
export const changed = <T extends object>(list: T[], index: number, values: Partial<T>): T[] =>
  list.map((item, at) => (at === index ? { ...item, ...values } : item));

/** Pictures of a gallery with everything that can be done with each of them. The place in the list is the place on the page. */
export function pictureList(start: Picture[], tools: Pick<Tools, 'pickMedia'>, keep: (images: Picture[]) => void): HTMLElement {
  // The panel is not drawn again while somebody types in it, so the list remembers what has been saved since.
  let images = start;
  const save = (next: Picture[]): void => {
    images = next;
    keep(next);
  };
  const button = (label: string, name: string, run: () => void, off = false): HTMLElement =>
    h('button', { type: 'button', className: 'tool', icon: name, 'aria-label': label, 'data-tip': label, disabled: off, onclick: run });
  const field = (index: number, name: 'caption' | 'alt', label: string, title: string): HTMLElement =>
    h('input', {
      type: 'text',
      value: images[index][name] ?? '',
      placeholder: label,
      'aria-label': title,
      onchange: (event: Event) => save(changed(images, index, { [name]: (event.target as HTMLInputElement).value.trim() })),
    });
  return h(
    'ol',
    { className: 'ed-pictures' },
    ...start.map((item, index) => {
      const value = index + 1;
      return h(
        'li',
        {},
        h('img', { src: item.src, alt: '' }),
        h(
          'div',
          {},
          field(index, 'alt', t('Opis alternatywny'), t('Opis alternatywny obrazu {value}', { value })),
          field(index, 'caption', t('Podpis'), t('Podpis obrazu {value}', { value })),
          h(
            'div',
            { className: 'ed-picture-tools' },
            button(t('Obraz {value}: wcześniej', { value }), 'up', () => save(moved(images, index, index - 1)), !index),
            button(t('Obraz {value}: później', { value }), 'down', () => save(moved(images, index, index + 1)), value === images.length),
            button(t('Zamień obraz {value}', { value }), 'media', async () => {
              const [next] = await tools.pickMedia('image/');
              // The caption tells about the place in the story, and the description about the picture itself.
              if (next?.url) save(changed(images, index, { src: next.url, alt: next.label }));
            }),
            button(t('Usuń obraz {value}', { value }), 'trash', () => save(images.filter((_, at) => at !== index))),
          ),
        ),
      );
    }),
  );
}
