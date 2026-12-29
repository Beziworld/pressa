import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { t } from '../t';
import type { Bar } from './bar';
import { $, h, tool } from './dom';
import type { Menu } from './menu';
import { swatchRow } from './controls';
import { inks, pens } from './palette';

/** Languages words of another language are usually quoted in. */
const SPOKEN =
  'ar be bg bn ca cs cy da de el en es et eu fa fi fr ga gl he hi hr hu hy id is it ja ka kk ko la lb lt lv mk mt nb nl pl pt ro ru sk sl sq sr sv th tr uk ur vi yi zh'.split(
    ' ',
  );
/** Formatting of a selected text, right under it. */
export function startBubble(
  editor: Editor,
  {
    mount,
    menu: { openMenu, closeMenu, owner },
    bar: { mark, editLink },
    ways,
    ask,
    refresh,
  }: {
    mount: HTMLElement;
    menu: Menu;
    bar: Bar;
    /** Ways of writing the chosen words anew, when there is a helper. */
    ways?: { label: string; run: () => void }[];
    /** Asks for a remark to the chosen words, when remarks are on. */
    ask?: () => void;
    refresh: () => void;
  },
): () => void {
  const INKS = inks();
  const PENS = pens();
  const names = new Intl.DisplayNames([document.documentElement.lang || 'pl'], { type: 'language' });
  const bubble = h('div', { className: 'ed-bar ed-bubble', role: 'toolbar', 'aria-label': t('Formatowanie zaznaczenia'), hidden: true });
  $('.ed-stage').append(bubble);
  bubble.addEventListener('mousedown', (event) => event.preventDefault());
  let pointing = false;
  mount.addEventListener('pointerdown', () => {
    pointing = true;
  });
  document.addEventListener('pointerup', () => {
    if (pointing) {
      pointing = false;
      refresh();
    }
  });
  /** The language of the chosen words. Without it a screen reader says foreign words as if they were its own. */
  function languageForm(now: string): HTMLElement[] {
    const list = h(
      'select',
      { 'aria-label': t('Język fragmentu') },
      h('option', { value: '' }, t('Taki jak reszta treści')),
      ...[...new Set([...SPOKEN, ...(now ? [now] : [])])]
        .map((code) => ({ code, name: names.of(code) ?? code }))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(({ code, name }) => h('option', { value: code, selected: code === now }, name)),
    );
    const done = (): void => {
      closeMenu();
      const chain = editor.chain().focus().extendMarkRange('spoken');
      if (list.value) chain.setMark('spoken', { lang: list.value }).run();
      else chain.unsetMark('spoken').run();
    };
    return [h('div', { className: 'ed-link' }, list, h('button', { type: 'button', className: 'primary', onclick: done }, t('Zapisz')))];
  }
  function drawBubble(): void {
    const { selection } = editor.state;
    const formats =
      selection instanceof TextSelection &&
      !selection.empty &&
      selection.$from.parent.inlineContent &&
      selection.$from.parent.type.spec.marks !== '';
    const keep = bubble.contains(owner());
    bubble.hidden = !formats || pointing || mount.hidden || !(editor.isFocused || keep || bubble.contains(document.activeElement));
    if (bubble.hidden || keep) return;
    const current = editor.getAttributes('textColor').ink ?? '';
    const color = h('button', {
      type: 'button',
      className: 'tool',
      icon: 'theme',
      'aria-label': t('Kolor tekstu'),
      'data-tip': t('Kolor tekstu'),
      'aria-pressed': String(!!current),
      onclick: () =>
        openMenu(color, [
          swatchRow(t('Kolor tekstu'), current, INKS, (key) => {
            closeMenu();
            const chain = editor.chain().focus();
            if (key) chain.setMark('textColor', { ink: key }).run();
            else chain.unsetMark('textColor').run();
          }),
        ]),
    });
    const marked = editor.isActive('highlight') ? (editor.getAttributes('highlight').tone ?? 'sun') : 'none';
    const pen: HTMLButtonElement = tool(
      'highlight',
      t('Zakreślenie'),
      () =>
        openMenu(pen, [
          swatchRow(t('Zakreślenie'), marked, PENS, (key) => {
            closeMenu();
            const chain = editor.chain().focus();
            // Yellow is what a browser gives by itself, so it needs no class.
            if (key === 'none') chain.unsetMark('highlight').run();
            else chain.setMark('highlight', { tone: key === 'sun' ? null : key }).run();
          }),
        ]),
      marked !== 'none',
    );
    const speech = String(editor.getAttributes('spoken').lang ?? '');
    const tongue: HTMLButtonElement = tool('languages', t('Język fragmentu'), () => openMenu(tongue, languageForm(speech)), !!speech);
    const link = tool('link', t('Odnośnik (Ctrl+K)'), () => editLink(link), editor.isActive('link'));
    const again: HTMLButtonElement = tool('sparkles', t('Napisz inaczej'), () =>
      openMenu(
        again,
        ways!.map((way) =>
          h(
            'button',
            {
              type: 'button',
              onclick: () => {
                closeMenu();
                way.run();
              },
            },
            way.label,
          ),
        ),
      ),
    );
    bubble.replaceChildren(
      ...(ways ? [again] : []),
      ...(ask
        ? [
            tool('note', t('Dodaj uwagę do fragmentu (Ctrl+Alt+M)'), () => {
              bubble.hidden = true;
              ask();
            }),
          ]
        : []),
      mark('bold', t('Pogrubienie'), 'bold'),
      mark('italic', t('Kursywa'), 'italic'),
      mark('underline', t('Podkreślenie'), 'underline'),
      link,
      color,
      pen,
      mark('superscript', t('Indeks górny'), 'superscript'),
      mark('subscript', t('Indeks dolny'), 'subscript'),
      tongue,
      tool('clear', t('Wyczyść formatowanie'), () => editor.chain().focus().unsetAllMarks().run()),
    );
    const base = $('.ed-stage').getBoundingClientRect();
    const start = editor.view.coordsAtPos(selection.from);
    const end = editor.view.coordsAtPos(selection.to);
    bubble.style.top = `${end.bottom - base.top + 10}px`;
    bubble.style.left = `${Math.max(8, Math.min((start.top === end.top ? (start.left + end.left) / 2 : end.left) - base.left - bubble.offsetWidth / 2, base.width - bubble.offsetWidth - 8))}px`;
  }
  return drawBubble;
}
