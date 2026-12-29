import { readLines, writeLines } from '@/core/field-lines';
import type { Field } from '@/core/fields';
import { at } from '../base';
import { t } from '../t';
import { h } from './dom';

type Draw = (field: Field, value: any, save: (value: any) => void) => HTMLElement;
const share = (part: number, whole: number): number => Math.round(Math.min(100, Math.max(0, (part / whole) * 100)) * 10) / 10;

/**
 * Points of a picture: a click on the picture adds one, and a click after a number has been pressed
 * moves that one. The list under the picture has the same places as numbers, for people who use a keyboard.
 */
export const spotsControl =
  (draw: Draw, image: number): Draw =>
  (field, value, save) => {
    if (!image || !field.lines) return draw(field, value, save);
    const lines = field.lines;
    let now = String(value ?? '');
    let held = -1;
    const picture = h('img', { alt: '', draggable: false });
    const board = h('div', { className: 'ed-spots' }, picture);
    const list = h('div');
    const marks = (): void => {
      for (const mark of [...board.querySelectorAll('button')]) mark.remove();
      board.append(
        ...readLines(now, lines).map((row, index) => {
          const mark = h(
            'button',
            {
              type: 'button',
              'aria-pressed': String(index === held),
              'aria-label': t('Przesuń punkt {number}', { number: index + 1 }),
              'data-tip': t('Przesuń punkt {number}', { number: index + 1 }),
              onclick: (event: Event) => {
                event.stopPropagation();
                held = held === index ? -1 : index;
                marks();
                board.querySelectorAll('button')[index]?.focus();
              },
            },
            String(index + 1),
          );
          Object.assign(mark.style, { left: `${Number(row.x) || 0}%`, top: `${Number(row.y) || 0}%` });
          return mark;
        }),
      );
    };
    const rows = (): void =>
      list.replaceChildren(
        draw(field, now, (next) => {
          now = String(next ?? '');
          held = -1;
          save(now);
          marks();
        }),
      );
    board.addEventListener('click', (event) => {
      const area = picture.getBoundingClientRect();
      if (!area.width) return;
      const spot = { x: share(event.clientX - area.left, area.width), y: share(event.clientY - area.top, area.height) };
      const all = readLines(now, lines);
      if (all[held]) Object.assign(all[held], spot);
      else if (all.length < (field.max ?? 20)) all.push({ ...spot, title: t('Punkt {number}', { number: all.length + 1 }) });
      held = -1;
      now = writeLines(all, lines);
      save(now);
      marks();
      rows();
    });
    void fetch(at(`/admin/api/chosen?${new URLSearchParams({ kind: 'media', ids: String(image) })}`))
      .then((response) => response.json())
      .then(({ items }) => {
        picture.src = items[0]?.url ?? '';
      })
      .catch(() => board.remove());
    marks();
    rows();
    return h(
      'div',
      { className: 'fields' },
      h('small', {}, t('Kliknij obraz, aby dodać punkt. Aby go przesunąć, kliknij numer, a potem nowe miejsce.')),
      board,
      list,
    );
  };
