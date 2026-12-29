import type { Slot, Words } from '@/core/slots';
import { at } from '../base';
import { t } from '../t';
import { named, switcher, text } from './controls';
import { h } from './dom';
import type { Tools } from './setup';

/** Whether this page edits a shared pattern itself, where places get their names. */
export const isPattern = (): boolean => document.querySelector<HTMLElement>('.ed')?.dataset.type === 'pressa__pattern';

/** A name nobody uses yet: two places with one name would always show the same. */
export function freeName(wanted: string, taken: string[]): string {
  const name = wanted.replace(/\s+/g, ' ').trim().slice(0, 40).trim() || t('Treść');
  let free = name;
  for (let number = 2; taken.includes(free); number++) free = `${name} ${number}`;
  return free;
}
/** In a pattern: a switch that lets every use change this block, and the name people see there. */
export const slotName = (
  value: string | null,
  suggested: string,
  taken: () => string[],
  save: (slot: string | null) => void,
): HTMLElement[] => [
  switcher(t('Treść zmieniana w każdym miejscu'), !!value, (on) => save(on ? freeName(suggested, taken()) : null)),
  ...(value
    ? [
        text(
          t('Nazwa miejsca'),
          value,
          (name) =>
            save(
              name && name !== value
                ? freeName(
                    name,
                    taken().filter((one) => one !== value),
                  )
                : value,
            ),
          {
            help: t('Zobaczy ją osoba, która wstawi ten wzór. Po zmianie nazwy wpisane wcześniej treści przestaną pasować.'),
          },
        ),
      ]
    : [h('small', {}, t('Każde użycie wzoru dostanie własny tekst albo obraz, a wygląd zostanie wspólny.'))]),
];

/** What a use has of its own, without places it leaves as they are in the pattern. */
export function withWords(all: Words[], slot: string, change: Partial<Words>): Words[] {
  const now = { ...(all.find((one) => one.slot === slot) ?? { slot }), ...change };
  const rest = all.filter((one) => one.slot !== slot);
  return now.text || now.href || now.src || now.alt ? [...rest, now] : rest;
}
const known = new Map<string, Promise<Slot[] | null>>();
const load = (id: number): Promise<Slot[] | null> => {
  const language = document.querySelector<HTMLSelectElement>('#language')?.value ?? '';
  const key = `${id} ${language}`;
  if (!known.has(key))
    known.set(
      key,
      fetch(at(`/admin/api/patterns?${new URLSearchParams({ id: String(id), ...(language ? { language } : {}) })}`))
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => (data ? (data.items[0]?.slots ?? []) : null))
        .catch(() => null)
        .then((slots) => {
          if (!slots) known.delete(key);
          return slots;
        }),
    );
  // A pattern changed in another tab shows its new places a moment later.
  window.setTimeout(() => known.delete(key), 30_000);
  return known.get(key)!;
};
/** In a place of a pattern: fields for everything the pattern lets this place change. */
export function slotFields(id: number, start: unknown, tools: Pick<Tools, 'pickMedia'>, keep: (words: Words[]) => void): HTMLElement {
  let words: Words[] = Array.isArray(start) ? start : [];
  const box = h('div', { className: 'fields' });
  const draw = (slots: Slot[] | null): void => {
    if (!slots) return box.replaceChildren(h('p', { className: 'muted' }, t('Nie udało się wczytać wzorów.')));
    box.replaceChildren(
      ...slots.map((slot) => {
        const own = words.find((one) => one.slot === slot.slot);
        const save = (change: Partial<Words>): void => {
          words = withWords(words, slot.slot, change);
          keep(words);
          draw(slots);
        };
        const line = (key: 'text' | 'href' | 'alt', label: string, start: string, long = false): HTMLElement => {
          const input = h(long ? 'textarea' : 'input', {
            ...(long ? { rows: 3 } : { type: 'text' }),
            value: own?.[key] ?? '',
            placeholder: start,
            'aria-label': `${slot.slot}: ${label}`,
          }) as HTMLInputElement;
          input.addEventListener('change', () => save({ [key]: input.value.trim() }));
          return input;
        };
        return h(
          'div',
          { className: 'ed-slot', role: 'group', 'aria-label': slot.slot },
          named(slot.slot, !!own, () => save({ text: '', href: '', src: '', alt: '' })),
          ...(slot.kind === 'image'
            ? [
                h('img', { className: 'ed-poster', src: at(own?.src || slot.src), alt: '' }),
                h(
                  'button',
                  {
                    type: 'button',
                    onclick: async () => {
                      const [item] = await tools.pickMedia('image/');
                      if (item?.url) save({ src: item.url });
                    },
                  },
                  t('Zmień'),
                ),
                line('alt', t('Opis obrazu'), own?.src ? t('Opis obrazu') : slot.alt || t('Opis obrazu')),
              ]
            : [
                line('text', t('Tekst'), slot.text, slot.kind === 'long'),
                ...(slot.kind === 'button' ? [line('href', t('Adres'), slot.href)] : []),
              ]),
        );
      }),
      ...(slots.length ? [] : [h('small', {}, t('Ten wzór wszędzie pokazuje to samo. Miejsca do zmiany oznaczysz w jego ustawieniach.'))]),
    );
  };
  void load(id).then(draw);
  return box;
}
