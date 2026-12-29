import type { Editor } from '@tiptap/core';
import type { Notes } from '../notes';
import { t } from '../t';
import { listSuggestions, setSuggesting, settle, suggesting, type Suggestion } from './suggest';

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const short = (text: string): string => (text.length > 120 ? `${text.slice(0, 120)}…` : text);

/** The switch, the list and the card of suggestions. */
export function startSuggesting(
  editor: Editor,
  panel: HTMLElement,
  {
    stage,
    mount,
    toast,
    author,
    notes,
    decides,
    only,
  }: {
    stage: HTMLElement;
    mount: HTMLElement;
    toast: (text: string, ok?: boolean) => void;
    author: string;
    notes?: Notes;
    /** Whether this person accepts and rejects suggestions of others. */ decides: boolean;
    /** Whether this person can do nothing else than suggest. */ only: boolean;
  },
): { toggle(): void; busy(): boolean } {
  (editor.storage as unknown as Record<string, { author: { name: string } }>).suggestions.author = { name: author };
  const list = panel.querySelector('ul')!;
  const counter = panel.querySelector('.badge')!;
  const button = document.querySelector<HTMLButtonElement>('[data-run=suggest]');
  const card = el('div', { className: 'ed-remark', hidden: true });
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', t('Sugestia'));
  stage.append(card);
  let all: Suggestion[] = [];
  let drawn = '';

  const on = (): boolean => !!suggesting.getState(editor.state);
  const reasons = (id: string) => (notes?.all() ?? []).filter((note) => !note.parent_id && note.suggestion === id);
  const decide = (accept: boolean, ids?: string[]): void => {
    card.hidden = true;
    for (const note of (ids ?? all.map((item) => item.id)).flatMap(reasons))
      if (!note.resolved) void notes!.send('resolve', { id: note.id });
    // From the list the next suggestion comes under the finger, and the list stays on the screen.
    const place = [...list.children].findIndex((one) => one.contains(document.activeElement));
    const word = document.activeElement?.textContent;
    editor.view.dispatch(settle(editor.state, accept, ids));
    if (place >= 0) {
      draw();
      const next = list.children[Math.min(place, list.children.length - 1)];
      const same = [...(next?.querySelectorAll('button') ?? [])].find((one) => one.textContent === word);
      if (same) return same.focus();
    }
    editor.commands.focus();
  };
  const when = (value: string): string =>
    Number.isNaN(Date.parse(value))
      ? ''
      : new Date(value).toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' });
  const describe = ({ added, removed }: Suggestion): HTMLElement =>
    el(
      'p',
      { className: 'note-text' },
      ...(removed ? [el('del', { textContent: short(removed) }), ' '] : []),
      ...(added ? [el('ins', { textContent: short(added) })] : []),
      ...(added || removed ? [] : [t('Zmiana bloku bez tekstu')]),
    );
  const row = (item: Suggestion): Node[] => [
    el('p', { className: 'note-head' }, el('strong', { textContent: item.by || t('Ktoś') }), el('small', { textContent: when(item.at) })),
    describe(item),
    ...reasons(item.id).map((note) =>
      el('p', { className: 'note-text suggest-why' }, el('small', { textContent: `${note.author}: ` }), note.content),
    ),
    el(
      'div',
      { className: 'note-tools' },
      ...(decides
        ? [
            el('button', { type: 'button', className: 'plain', textContent: t('Przyjmij'), onclick: () => decide(true, [item.id]) }),
            el('button', { type: 'button', className: 'plain danger', textContent: t('Odrzuć'), onclick: () => decide(false, [item.id]) }),
          ]
        : item.by === author && only
          ? [
              el('button', {
                type: 'button',
                className: 'plain danger',
                textContent: t('Wycofaj'),
                onclick: () => decide(false, [item.id]),
              }),
            ]
          : []),
      ...(notes
        ? [
            el('button', {
              type: 'button',
              className: 'plain',
              textContent: item.by === author ? t('Uzasadnij') : t('Skomentuj'),
              onclick: (event) => explain(item, event.currentTarget as HTMLElement),
            }),
          ]
        : []),
    ),
  ];
  /** Asks for the reason of a suggestion, which is kept as a remark tied to it. */
  function explain(item: Suggestion, button: HTMLElement): void {
    const field = el('textarea', { rows: 2, maxLength: 4000, placeholder: t('Dlaczego tak będzie lepiej?') });
    field.setAttribute('aria-label', t('Uzasadnienie'));
    const save = async (): Promise<void> => {
      if (!field.value.trim()) return field.focus();
      if (await notes!.send('add', { text: field.value, suggestion: item.id, quote: short(item.added || item.removed) })) {
        drawn = '';
        card.hidden = true;
        draw();
      }
    };
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        void save();
      }
    });
    button.parentElement!.replaceWith(
      el(
        'div',
        {},
        field,
        el(
          'div',
          { className: 'inline' },
          el('button', { type: 'button', className: 'primary', textContent: t('Zapisz'), onclick: () => void save() }),
        ),
      ),
    );
    field.focus();
  }
  function show(item: Suggestion, place: Element): void {
    card.replaceChildren(el('div', {}, ...row(item)));
    const [box, base] = [place.getBoundingClientRect(), stage.getBoundingClientRect()];
    card.hidden = false;
    card.style.top = `${box.bottom - base.top + 8}px`;
    card.style.left = `${Math.max(8, Math.min(box.left - base.left, base.width - card.offsetWidth - 8))}px`;
  }
  const placeOf = (id: string): Element | null =>
    mount.querySelector(`[data-suggest$=":${CSS.escape(id)}"], [data-suggestion="${CSS.escape(id)}"]`);
  function draw(): void {
    all = listSuggestions(editor.state.doc);
    const now = JSON.stringify(
      all.map(({ id, by, at, added, removed }) => [id, by, at, added, removed, reasons(id).map((note) => note.id)]),
    );
    if (now === drawn) return;
    drawn = now;
    panel.hidden = !all.length;
    counter.textContent = all.length ? String(all.length) : '';
    list.replaceChildren(
      ...all.map((item) => {
        const node = el('li', {}, ...row(item));
        node.addEventListener('click', (event) => {
          if ((event.target as Element).closest('button')) return;
          const place = placeOf(item.id);
          if (place) {
            place.scrollIntoView({ block: 'center' });
            show(item, place);
          }
        });
        return node;
      }),
    );
  }
  notes?.onDraw(() => {
    if (drawn) draw();
  });
  let waiting = 0;
  editor.on('transaction', ({ transaction }) => {
    if (!transaction.docChanged) return;
    card.hidden = true;
    clearTimeout(waiting);
    waiting = window.setTimeout(draw, 150);
  });
  mount.addEventListener('click', (event) => {
    const place = (event.target as Element).closest('[data-suggest], [data-suggestion]');
    const id = place?.getAttribute('data-suggestion') ?? place?.getAttribute('data-suggest')?.split(':')[1];
    draw();
    const item = all.find((other) => other.id === id);
    // A remark on the same words opens its own card.
    if (item && editor.state.selection.empty && !(event.target as Element).closest('[data-note]')) show(item, place!);
    else card.hidden = true;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !card.hidden) {
      card.hidden = true;
      editor.commands.focus();
    }
  });
  panel.addEventListener('click', (event) => {
    const what = (event.target as Element).closest<HTMLElement>('[data-all]')?.dataset.all;
    if (what) decide(what === 'accept');
  });
  if (!decides)
    panel.querySelectorAll<HTMLElement>('[data-all]').forEach((node) => {
      node.hidden = true;
    });
  if (only) {
    setSuggesting(editor, true);
    mount.classList.add('is-suggesting');
  }
  draw();
  return {
    toggle() {
      if (only) return;
      setSuggesting(editor, !on());
      button?.setAttribute('aria-pressed', String(on()));
      mount.classList.toggle('is-suggesting', on());
      toast(on() ? t('Sugerujesz zmiany. Odwiedzający zobaczą je dopiero po przyjęciu i zapisie.') : t('Zmieniasz treść wprost.'), true);
      editor.commands.focus();
    },
    busy: () => on() || listSuggestions(editor.state.doc).length > 0,
  };
}
