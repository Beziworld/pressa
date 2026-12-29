import type { Field } from '@/core/fields';
import type { Lines } from '@/core/field-lines';
import { isEmptyRow } from '@/core/field-lines';
import { t } from '../t';
import { h } from './dom';
import { moved } from './pictures';

type Row = Record<string, any>;
type Draw = (field: Field, value: any, save: (value: any) => void) => HTMLElement;

/** Things to do with one row. They name the row, because a screen reader meets them one after another. */
const tools = (index: number, count: number, move: (to: number) => void, remove: () => void): HTMLElement => {
  const value = index + 1;
  const button = (label: string, icon: string, run: () => void, disabled = false): HTMLElement =>
    h('button', { type: 'button', className: 'tool', icon, 'aria-label': label, 'data-tip': label, disabled, onclick: run });
  return h(
    'div',
    { className: 'ed-row-tools' },
    button(t('Pozycja {value}: wyżej', { value }), 'up', () => move(index - 1), !index),
    button(t('Pozycja {value}: niżej', { value }), 'down', () => move(index + 1), value === count),
    button(t('Usuń pozycję {value}', { value }), 'trash', remove),
  );
};
/**
 * A list of things, each with its own fields. An added row is not saved until something is typed
 * in it, so an empty one never reaches the text.
 */
export function rowsControl(
  { label, help, fields, button, max = 200 }: { label: string; help?: string; fields: Field[]; button?: string; max?: number },
  start: Row[],
  draw: Draw,
  save: (rows: Row[]) => void,
): HTMLElement {
  let rows = start.map((row) => ({ ...row }));
  const list = h('ol', { className: 'ed-rows' });
  const store = (): void => save(rows.filter((row) => !isEmptyRow(row)));
  const single = fields.length === 1 && ['text', 'textarea', 'url'].includes(fields[0].type);
  const focus = (index: number): void =>
    list.children[index]?.querySelector<HTMLElement>('input:not([type=checkbox]), textarea, select')?.focus();
  /** Drawing the rows again takes the used button away, so the focus goes to the same one of the row now in that place. */
  const press = (index: number, which: number): void => {
    const buttons = [
      ...(list.children[index]?.querySelectorAll<HTMLButtonElement>(
        ':scope > .ed-row-tools > *, :scope > .ed-row-head > .ed-row-tools > *',
      ) ?? []),
    ];
    (buttons[which]?.disabled ? buttons[1 - which] : (buttons[which] ?? add))?.focus();
  };
  const add = h(
    'button',
    {
      type: 'button',
      icon: 'plus',
      onclick: () => {
        rows.push({});
        show();
        focus(rows.length - 1);
      },
    },
    button || t('Dodaj pozycję'),
  );
  function line(row: Row, index: number): HTMLElement {
    const { name, placeholder } = fields[0];
    const input = h('input', {
      type: 'text',
      value: row[name] ?? '',
      placeholder: placeholder ?? '',
      'aria-label': `${label} ${index + 1}`,
      onchange: () => {
        row[name] = input.value.trim();
        store();
      },
      onkeydown: (event: KeyboardEvent) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        row[name] = input.value.trim();
        store();
        if (rows.length >= max) return;
        rows.splice(index + 1, 0, {});
        show();
        focus(index + 1);
      },
      // A list copied from elsewhere becomes rows and not one long line.
      onpaste: (event: ClipboardEvent) => {
        const parts = (event.clipboardData?.getData('text/plain') ?? '')
          .split(/\r?\n/)
          .map((part) => part.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
          .filter(Boolean);
        if (parts.length < 2) return;
        event.preventDefault();
        const before = input.value.trim();
        rows.splice(index, 1, ...(before ? [{ [name]: before }] : []), ...parts.map((part) => ({ [name]: part })));
        rows = rows.slice(0, max);
        store();
        show();
        focus(Math.min(rows.length - 1, index + parts.length - (before ? 0 : 1)));
      },
    });
    return input;
  }
  function show(): void {
    list.replaceChildren(
      ...rows.map((row, index) => {
        const bar = tools(
          index,
          rows.length,
          (to) => {
            rows = moved(rows, index, to);
            store();
            show();
            press(to, to < index ? 0 : 1);
          },
          () => {
            rows.splice(index, 1);
            store();
            show();
            press(Math.min(index, rows.length - 1), 2);
          },
        );
        return h(
          'li',
          { className: single ? 'is-single' : '' },
          ...(single
            ? [line(row, index), bar]
            : [
                h('div', { className: 'ed-row-head' }, h('b', {}, `${index + 1}.`), bar),
                ...fields.map((field) =>
                  draw(field, row[field.name], (value) => {
                    row[field.name] = value;
                    store();
                  }),
                ),
              ]),
        );
      }),
    );
    list.hidden = !rows.length;
    add.hidden = rows.length >= max;
  }
  show();
  return h(
    'div',
    { className: 'ed-list', role: 'group', 'aria-label': label },
    h('span', { className: 'label' }, label),
    ...(help ? [h('small', {}, help)] : []),
    list,
    add,
  );
}
/** Fields of a question of a quiz: the answers are a list of their own, each with a mark at the right one. */
export const quizFields = (lines: Lines): Field[] =>
  lines.format === 'quiz'
    ? lines.fields.map((field) =>
        field.name === 'answers'
          ? {
              ...field,
              type: 'repeater',
              fields: [
                { name: 'text', label: t('Odpowiedź'), type: 'text' },
                { name: 'right', label: t('Dobra odpowiedź'), type: 'toggle' },
              ],
            }
          : field,
      )
    : lines.fields;
