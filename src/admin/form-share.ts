import * as Y from 'yjs';

/**
 * The rest of the entry shared like its text: fields, search settings, categories, pictures and
 * lists of rows. Each control is one value, and the last change of it counts. What decides about
 * publication stays with the person who saves.
 */
export interface FormParts {
  drawPick(pick: HTMLElement, items: PickItem[]): void;
  addRowAt(repeater: HTMLElement, layout: string, index: number): void;
  settled(node: HTMLElement): void;
}
export interface PickItem {
  id: number;
  label: string;
  image: string;
}
interface State {
  on: string[];
  values: string[];
}
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const SHARED = /^(fields\[|terms\[|coauthors\[\]$|checklist\[\]$|(excerpt|featured_id|comments_open|sticky|template|ai_used|slug)$)/;
const isBox = (control: Control): control is HTMLInputElement =>
  control instanceof HTMLInputElement && (control.type === 'checkbox' || control.type === 'radio');
const place = (address: string): string => (/^(\/(?!\/)|https?:\/\/)/.test(address) ? address : '');

export function shareForm(doc: Y.Doc, form: HTMLFormElement, parts: FormParts, changed: () => void): void {
  const map = doc.getMap<unknown>('form');
  const last = new Map<string, string>();
  const controls = (): Map<string, Control[]> => {
    const all = new Map<string, Control[]>();
    for (const control of form.elements as unknown as Iterable<Control>)
      if (
        control.name &&
        SHARED.test(control.name) &&
        control.type !== 'password' &&
        control.type !== 'file' &&
        !control.closest('[data-pick]')
      )
        all.set(control.name, [...(all.get(control.name) ?? []), control]);
    return all;
  };
  const picks = (): [string, HTMLElement][] =>
    [...form.querySelectorAll<HTMLElement>('[data-pick]')].flatMap((pick) => {
      const name = pick.querySelector<HTMLInputElement>('input[type=hidden]')?.name ?? '';
      return SHARED.test(name) ? [[`pick:${name}`, pick] as [string, HTMLElement]] : [];
    });
  const repeaters = (): [string, HTMLElement][] =>
    [...form.querySelectorAll<HTMLElement>('[data-repeater][data-name]')].map((repeater) => [`rows:${repeater.dataset.name}`, repeater]);
  const rowsOf = (repeater: HTMLElement): HTMLElement[] => [...repeater.querySelectorAll<HTMLElement>(':scope > ol > .row')];
  const indexOf = (repeater: HTMLElement, row: HTMLElement): number => {
    const start = `${repeater.dataset.name}[r`;
    const name = [...row.querySelectorAll<Control>('[name]')].map((item) => item.name).find((item) => item.startsWith(start));
    return name ? parseInt(name.slice(start.length), 10) : -1;
  };
  const layoutOf = (repeater: HTMLElement, row: HTMLElement): string =>
    row.querySelector<HTMLInputElement>(`:scope > details > input[name$="[_layout]"]`)?.value ?? '';
  const read = (): Map<string, unknown> => {
    const now = new Map<string, unknown>();
    for (const [key, repeater] of repeaters())
      now.set(
        key,
        rowsOf(repeater).map((row) => [indexOf(repeater, row), layoutOf(repeater, row)]),
      );
    for (const [key, pick] of picks())
      now.set(
        key,
        [...pick.querySelectorAll<HTMLElement>('li')].map((item): PickItem => ({
          id: Number(item.dataset.id),
          label: item.querySelector('span')?.textContent ?? '',
          image: item.querySelector('img')?.getAttribute('src') ?? '',
        })),
      );
    for (const [name, list] of controls())
      now.set(name, {
        on: list.filter((item) => isBox(item) && item.checked).map((item) => item.value),
        values: list.filter((item) => !isBox(item)).map((item) => item.value),
      } satisfies State);
    return now;
  };
  // Two people may add a row at the same moment, so each window counts its rows from a place of its own.
  const own = 1000 + (doc.clientID % 900_000) * 100;
  const count = (): void => {
    for (const [, repeater] of repeaters()) if (Number(repeater.dataset.next) < own) repeater.dataset.next = String(own);
  };

  /** Puts shared values into the form. Rows go first, because fields may stand in rows that were not here yet. */
  function apply(keys: Iterable<string>): void {
    const wanted = [...keys].filter((key) => map.has(key));
    for (const key of wanted.filter((item) => item.startsWith('rows:')).sort((a, b) => a.length - b.length)) {
      const repeater = repeaters().find(([name]) => name === key)?.[1];
      const list = repeater?.querySelector(':scope > ol');
      const rows = map.get(key);
      if (!repeater || !list || !Array.isArray(rows)) continue;
      const have = new Map(rowsOf(repeater).map((row) => [indexOf(repeater, row), row]));
      for (const [index, layout] of rows as [number, string][]) {
        if (!Number.isInteger(index) || index < 0) continue;
        if (!have.has(index)) {
          parts.addRowAt(repeater, String(layout), index);
          const row = rowsOf(repeater).at(-1);
          if (row) have.set(index, row);
        }
        const row = have.get(index);
        if (row) list.append(row);
      }
      for (const [index, row] of have) if (!(rows as [number, string][]).some(([item]) => item === index)) row.remove();
    }
    const present = new Map(picks());
    const known = controls();
    for (const key of wanted) {
      const value = map.get(key);
      if (key.startsWith('pick:')) {
        const pick = present.get(key);
        if (pick && Array.isArray(value)) {
          parts.drawPick(
            pick,
            (value as PickItem[])
              .filter((item) => Number(item?.id) > 0)
              .map((item) => ({ id: Number(item.id), label: String(item.label ?? ''), image: place(String(item.image ?? '')) })),
          );
          parts.settled(pick);
        }
        continue;
      }
      const list = known.get(key);
      if (!list || !value || typeof value !== 'object') continue;
      const { on = [], values = [] } = value as State;
      let index = 0;
      for (const control of list) {
        if (isBox(control)) control.checked = on.includes(control.value);
        else {
          const text = String(values[index++] ?? '');
          if (control.value !== text) {
            control.value = text;
            control.dispatchEvent(new Event('pressa:load'));
          }
        }
        parts.settled(control);
      }
    }
    count();
    for (const [key, value] of read()) last.set(key, JSON.stringify(value));
  }
  count();
  for (const [key, value] of read()) last.set(key, JSON.stringify(value));
  if (map.size) {
    apply(map.keys());
    changed();
  }
  let timer = 0;
  const send = (): void =>
    doc.transact(() => {
      for (const [key, value] of read()) {
        const text = JSON.stringify(value);
        if (last.get(key) === text) continue;
        last.set(key, text);
        map.set(key, value);
      }
    }, 'form');
  document.addEventListener('pressa:change', (event) => {
    if ((event as CustomEvent).detail?.live) return;
    clearTimeout(timer);
    timer = window.setTimeout(send, 200);
  });
  map.observe((event, transaction) => {
    if (transaction.local) return;
    // Rows that have just come may wait for values that came before them.
    apply([...event.keysChanged].some((key) => String(key).startsWith('rows:')) ? map.keys() : (event.keysChanged as Set<string>));
    changed();
  });
}
