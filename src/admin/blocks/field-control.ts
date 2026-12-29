import { readLines, writeLines } from '@/core/field-lines';
import type { Field } from '@/core/fields';
import { at } from '../base';
import { t } from '../t';
import { named, row, switcher } from './controls';
import { h } from './dom';
import { quizFields, rowsControl } from './rows-control';
import type { Media } from './nodes';
import type { Tools } from './setup';

/** Types that are typed in one line, and what the browser calls them. */
const INPUTS: Record<string, string> = { number: 'number', range: 'range', color: 'color', date: 'date', time: 'time', email: 'email' };
type Choice = Media & { detail?: string };
/** Names and pictures of things that a block keeps only as numbers. */
async function chosen(what: 'media' | 'posts', ids: number[]): Promise<Choice[]> {
  if (!ids.length) return [];
  const response = await fetch(at(`/admin/api/chosen?${new URLSearchParams({ kind: what, ids: ids.join(',') })}`)).catch(() => null);
  return response?.ok ? (await response.json()).items : [];
}
const numbers = (value: unknown): number[] =>
  (Array.isArray(value) ? value : [value]).map(Number).filter((one) => Number.isInteger(one) && one > 0);

/** Whether a value is another than the one a fresh block has. */
export const isChanged = (field: Field, value: unknown): boolean =>
  value !== undefined && value !== null && value !== '' && JSON.stringify(value) !== JSON.stringify(field.default ?? null);

/** Draws a field that a block of the server has declared. */
export function fieldControls(tools: Pick<Tools, 'pickMedia' | 'pickPosts'>) {
  /** A field that points at files of the library or at entries by their numbers. */
  function picks(field: Field, value: unknown, save: (value: any) => void): HTMLElement {
    const media = ['image', 'file', 'gallery'].includes(field.type);
    const many = ['gallery', 'relationship'].includes(field.type);
    const kind = media ? (field.type === 'file' ? '' : 'image/') : (field.postType ?? '');
    let ids = numbers(value);
    const known = new Map<number, Choice>();
    const list = h('ul', { className: 'ed-picks' });
    const store = (): void => {
      save(many ? ids : (ids[0] ?? null));
      show();
    };
    const show = (): void => {
      list.hidden = !ids.length;
      list.replaceChildren(
        ...ids.map((id) => {
          const item = known.get(id);
          const label = item?.label ?? `#${id}`;
          return h(
            'li',
            {},
            ...(item?.image ? [h('img', { src: item.image, alt: '' })] : []),
            h('span', {}, label),
            h('button', {
              type: 'button',
              className: 'tool',
              icon: 'trash',
              'aria-label': t('Usuń: {label}', { label }),
              'data-tip': t('Usuń'),
              onclick: () => {
                ids = ids.filter((one) => one !== id);
                store();
              },
            }),
          );
        }),
      );
    };
    show();
    void chosen(media ? 'media' : 'posts', ids).then((items) => {
      for (const item of items) known.set(item.id, item);
      show();
    });
    return h(
      'div',
      { className: 'fields', role: 'group', 'aria-label': field.label },
      h('div', {}, h('span', { className: 'label' }, field.label), ...(field.help ? [h('small', {}, field.help)] : [])),
      list,
      h(
        'button',
        {
          type: 'button',
          onclick: async () => {
            const items = await (media ? tools.pickMedia(kind, many) : tools.pickPosts(kind, many));
            if (!items.length) return;
            for (const item of items) known.set(item.id, item);
            ids = many ? [...new Set([...ids, ...items.map((item) => item.id)])] : [items[0].id];
            store();
          },
        },
        media ? t('Wybierz z biblioteki') : t('Wybierz treść'),
      ),
    );
  }
  function fieldControl(field: Field, value: any, save: (value: any) => void): HTMLElement {
    const now = value ?? field.default ?? '';
    const label = (htmlFor?: string): HTMLElement =>
      named(field.label, field.default !== undefined && isChanged(field, value), () => save(undefined), htmlFor);
    if (field.type === 'tab') return h('h3', { className: 'ed-field-tab' }, field.label);
    if (field.type === 'message') return h('p', { className: 'muted' }, field.help || field.label);
    if (field.type === 'toggle') return switcher(field.label, !!now, save);
    if (field.lines) {
      const { lines } = field;
      return rowsControl(
        { label: field.label, help: field.help, fields: quizFields(lines), button: lines.button, max: field.max },
        readLines(now, lines),
        fieldControl,
        (rows) => save(writeLines(rows, lines)),
      );
    }
    if (field.type === 'repeater')
      return rowsControl(
        { label: field.label, help: field.help, fields: field.fields ?? [], button: field.button, max: field.max },
        Array.isArray(now) ? now : [],
        fieldControl,
        save,
      );
    if (field.type === 'group' || field.type === 'link') {
      const held: Record<string, any> = { ...(now && typeof now === 'object' ? now : {}) };
      const inside: Field[] =
        field.type === 'group'
          ? (field.fields ?? [])
          : [
              { name: 'url', label: t('Adres'), type: 'url', placeholder: 'https://' },
              { name: 'label', label: t('Tekst odnośnika'), type: 'text' },
              { name: 'target', label: t('Otwieraj w nowej karcie'), type: 'toggle' },
            ];
      return h(
        'fieldset',
        { className: 'ed-group' },
        h('legend', { className: 'label' }, field.label),
        ...inside.map((one) =>
          fieldControl(one, held[one.name], (next) => {
            held[one.name] = one.name === 'target' ? (next ? '_blank' : '') : next;
            save({ ...held });
          }),
        ),
        ...(field.help ? [h('small', {}, field.help)] : []),
      );
    }
    if (['image', 'file', 'gallery', 'post', 'relationship'].includes(field.type)) return picks(field, now, save);
    if (field.type === 'checkbox') {
      const ticked: string[] = Array.isArray(value) ? value : (field.default ?? []);
      const list = h(
        'div',
        { className: 'choices', role: 'group', 'aria-label': field.label },
        ...Object.entries(field.options ?? {}).map(([key, title]) => {
          const input = h('input', { type: 'checkbox', checked: ticked.includes(key) });
          input.onchange = () => save(Object.keys(field.options!).filter((item) => (item === key ? input.checked : ticked.includes(item))));
          return h('label', {}, input, title);
        }),
      );
      return h(
        'div',
        {},
        label(),
        Object.keys(field.options ?? {}).length ? list : h('small', {}, t('Ten typ nie ma pól do wyboru.')),
        ...(field.help ? [h('small', {}, field.help)] : []),
      );
    }
    const control =
      field.type === 'select' || field.type === 'radio' || field.type === 'term'
        ? h(
            'select',
            {},
            ...(field.required ? [] : [h('option', { value: '' }, field.placeholder || t('Wszystkie'))]),
            ...(field.keep && now && !(now in (field.options ?? {})) ? [h('option', { value: now, selected: true }, String(now))] : []),
            ...Object.entries(field.options ?? {}).map(([key, title]) => h('option', { value: key, selected: String(now) === key }, title)),
          )
        : ['textarea', 'code', 'wysiwyg'].includes(field.type)
          ? h('textarea', { value: now, rows: 7, className: field.type === 'code' ? 'code' : '', spellcheck: field.type !== 'code' })
          : h('input', {
              type: INPUTS[field.type] ?? 'text',
              value: now,
              min: field.min ?? '',
              max: field.max ?? '',
              step: field.step ?? '',
              placeholder: field.placeholder ?? '',
            });
    control.addEventListener('change', () =>
      save(['number', 'range', 'term'].includes(field.type) ? (control.value === '' ? null : Number(control.value) || 0) : control.value),
    );
    const line = row(field.label, control, field.help);
    line.firstElementChild!.replaceWith(label(control.id));
    if (!field.pick) return line;
    // An address of a picture is shown as the picture, because nobody recognizes one by its address.
    const address = String(now);
    const picture = field.pick === 'image/' && /^(?:https?:\/\/|\/)/.test(address);
    return h(
      'div',
      { className: 'fields' },
      line,
      ...(picture ? [h('img', { className: 'ed-poster', src: address, alt: '' })] : []),
      h(
        'div',
        { className: 'inline' },
        h(
          'button',
          {
            type: 'button',
            onclick: async () => {
              const [item] = await tools.pickMedia(field.pick!);
              if (item?.url) {
                (control as HTMLInputElement).value = item.url;
                save(item.url);
              }
            },
          },
          address ? t('Zmień') : t('Wybierz z biblioteki'),
        ),
        ...(address ? [h('button', { type: 'button', className: 'plain', onclick: () => save('') }, t('Usuń'))] : []),
      ),
    );
  }
  return fieldControl;
}
