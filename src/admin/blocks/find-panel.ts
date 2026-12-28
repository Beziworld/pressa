import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { t } from '../t';
import { findAll, type Found } from './find';
import { suggesting } from './suggest';

const key = new PluginKey<DecorationSet>('find');
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/** A bar over the text that finds words and puts others in their place. */
export function startFinding(editor: Editor, stage: HTMLElement): { open(): void } {
  let list: Found[] = [];
  let at = 0;
  let waiting = 0;
  const words = el('input', { type: 'text', placeholder: t('Znajdź') });
  const other = el('input', { type: 'text', placeholder: t('Zamień na') });
  for (const [field, name] of [
    [words, t('Znajdź')],
    [other, t('Zamień na')],
  ] as const)
    field.setAttribute('aria-label', name);
  const exact = el('input', { type: 'checkbox' });
  const count = el('span', { className: 'muted' });
  count.setAttribute('role', 'status');
  const button = (text: string, run: () => void, className = ''): HTMLButtonElement =>
    el('button', { type: 'button', textContent: text, className, onclick: run });
  const bar = el(
    'div',
    { className: 'ed-find', hidden: true },
    el(
      'div',
      { className: 'inline' },
      words,
      button('↑', () => go(-1)),
      button('↓', () => go(1)),
      count,
      button('×', () => close(), 'plain'),
    ),
    el(
      'div',
      { className: 'inline' },
      other,
      button(t('Zamień'), () => replace()),
      button(t('Zamień wszystkie'), () => replaceAll()),
    ),
    el('label', { className: 'toggle' }, exact, t('Rozróżniaj wielkość liter')),
  );
  bar.querySelectorAll('button')[0].setAttribute('aria-label', t('Poprzednie'));
  bar.querySelectorAll('button')[1].setAttribute('aria-label', t('Następne'));
  bar.querySelectorAll('button')[2].setAttribute('aria-label', t('Zamknij'));
  bar.setAttribute('role', 'search');
  // The holder takes no room, so opening the bar does not move the text.
  stage.before(el('div', { className: 'ed-find-place' }, bar));
  // The form of the entry must neither send these fields nor count them as changes.
  bar.addEventListener('input', (event) => event.stopPropagation());
  bar.addEventListener('change', (event) => event.stopPropagation());

  editor.registerPlugin(
    new Plugin({
      key,
      state: {
        init: () => DecorationSet.empty,
        apply: (transaction, set) => transaction.getMeta(key) ?? set.map(transaction.mapping, transaction.doc),
      },
      props: { decorations: (state) => key.getState(state) },
    }),
  );
  const mark = (): void => {
    const set = DecorationSet.create(
      editor.state.doc,
      list.map(({ from, to }, index) => Decoration.inline(from, to, { class: index === at ? 'found is-current' : 'found' })),
    );
    editor.view.dispatch(editor.state.tr.setMeta(key, set).setMeta('addToHistory', false));
  };
  function look(): void {
    const { doc, schema } = editor.state;
    // Words suggested for removal are on their way out and are left alone.
    list = findAll(doc, words.value, exact.checked).filter(({ from, to }) => {
      const place = doc.resolve(from);
      return (
        !doc.rangeHasMark(from, to, schema.marks.suggestRemoved) &&
        !Array.from({ length: place.depth }, (_, index) => place.node(index + 1)).some((node) =>
          String(node.attrs.suggest ?? '').startsWith('["removed"'),
        )
      );
    });
    at = Math.min(at, Math.max(0, list.length - 1));
    count.textContent = !words.value
      ? ''
      : list.length
        ? t('{number} z {count}', { number: at + 1, count: list.length })
        : t('Nic nie znaleziono.');
    mark();
  }
  function show(): void {
    const found = list[at];
    if (!found) return;
    const place = editor.view.domAtPos(found.from).node;
    (place instanceof Element ? place : place.parentElement)?.scrollIntoView({ block: 'center' });
  }
  const go = (step: number): void => {
    look();
    if (list.length) at = (at + step + list.length) % list.length;
    look();
    show();
  };
  const put = (tr: Transaction, { from, to }: Found): Transaction => {
    const node = editor.state.doc.resolve(from).nodeAfter;
    return other.value ? tr.replaceWith(from, to, editor.schema.text(other.value, node?.marks)) : tr.delete(from, to);
  };
  function replace(): void {
    look();
    if (!list.length) return;
    const from = list[at].from;
    editor.view.dispatch(put(editor.state.tr, list[at]));
    look();
    // Goes on behind the new words, which may hold the old ones.
    const next = list.findIndex((found) => found.from >= from + other.value.length);
    at = Math.max(0, next);
    look();
    show();
  }
  function replaceAll(): void {
    look();
    const total = list.length;
    // One change is one step back; as suggestions each place is its own decision.
    if (suggesting.getState(editor.state)) {
      const { doc, schema } = editor.state;
      const groups = new Map<number, Found[]>();
      for (const found of list) {
        const place = doc.resolve(found.from);
        // Code is suggested as a whole block, so all its places go into one change.
        const whole =
          !place.parent.type.allowsMarkType(schema.marks.suggestAdded) || doc.rangeHasMark(place.start(), place.end(), schema.marks.code);
        const name = whole ? -place.start() : found.from;
        groups.set(name, [...(groups.get(name) ?? []), found]);
      }
      for (const group of [...groups.values()].sort((a, b) => b[0].from - a[0].from)) {
        const { tr } = editor.state;
        for (const found of [...group].reverse()) put(tr, found);
        editor.view.dispatch(tr);
      }
    } else if (total) {
      const { tr } = editor.state;
      for (const found of [...list].reverse()) put(tr, found);
      editor.view.dispatch(tr);
    }
    at = 0;
    look();
    count.textContent = t('Zamieniono: {count}', { count: total });
  }
  function close(): void {
    clearTimeout(waiting);
    // Others may have changed the text since the last look.
    look();
    bar.hidden = true;
    const found = list[at];
    list = [];
    mark();
    if (found) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, found.from, found.to)));
    editor.view.focus();
  }
  words.addEventListener('input', () => {
    at = 0;
    look();
    show();
  });
  exact.addEventListener('change', () => look());
  bar.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      if (event.target === other) replace();
      else go(event.shiftKey ? -1 : 1);
    }
  });
  editor.on('transaction', ({ transaction }) => {
    if (bar.hidden || !transaction.docChanged) return;
    clearTimeout(waiting);
    waiting = window.setTimeout(look, 200);
  });
  return {
    open() {
      const { from, to } = editor.state.selection;
      const chosen = editor.state.doc.textBetween(from, to, '\n');
      if (chosen && !chosen.includes('\n') && chosen.length < 200) words.value = chosen;
      bar.hidden = false;
      at = Math.max(
        0,
        findAll(editor.state.doc, words.value, exact.checked).findIndex((found) => found.from >= from),
      );
      look();
      words.select();
      words.focus();
    },
  };
}
