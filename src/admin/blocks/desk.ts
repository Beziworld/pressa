import type { Editor } from '@tiptap/core';
import { at } from '../base';
import { t } from '../t';
import type { Actions } from './actions';
import type { Bar } from './bar';
import { $, h } from './dom';
import type { startFinding } from './find-panel';
import { startKeys, type Action } from './keys';
import type { Left, LeftMode } from './left';
import type { Menu } from './menu';
import type { Modes } from './modes';
import type { startPeople } from './people';
import type { Tools } from './setup';
import { growCells } from './table';
import type { startSheet } from './sheet';
import { current } from './units';
import type { startVoice } from './voice';

/** Shortcuts, their list, the menu of the whole text and the buttons of the top bar. */
export function startDesk(
  editor: Editor,
  {
    tools,
    mount,
    edits,
    actions: { set, move, whole },
    menu: { openMenu, entry },
    bar: { bar, editLink, editNote, addBeside },
    left: { openLeft, mode },
    modes,
    voice,
    finding,
    sheet,
    people,
    ask,
    suggest,
  }: {
    tools: Tools;
    mount: HTMLElement;
    /** Whether this person may change the text. */
    edits: boolean;
    actions: Actions;
    menu: Menu;
    bar: Bar;
    left: Left;
    modes: Modes;
    voice: ReturnType<typeof startVoice>;
    finding: ReturnType<typeof startFinding>;
    sheet: ReturnType<typeof startSheet>;
    people: ReturnType<typeof startPeople> | null;
    /** Asks for a remark to the chosen words, when remarks are on. */
    ask?: () => void;
    /** Turns suggesting on and off. */
    suggest?: () => void;
  },
): void {
  const KEYS: [string, string][] = [
    ['/', t('lista bloków')],
    [`@${t('tytuł')}`, t('odnośnik do treści witryny')],
    ['## ', t('nagłówek, tyle znaków #, jaki poziom')],
    ['- ', t('lista punktowana')],
    ['1. ', t('lista numerowana')],
    ['> ', t('cytat')],
    ['``` ', t('blok kodu')],
    ['--- ', t('linia')],
    ['**x**', t('pogrubienie')],
    ['*x*', t('kursywa')],
    ['~~x~~', t('przekreślenie')],
    ['`x`', t('kod w tekście')],
    ['Shift+↑ / ↓', t('kolejne bloki do zaznaczonego')],
    ['Ctrl+Shift+V', t('wklejenie bez formatowania')],
    ['Ctrl+Alt+1…4', t('nagłówek')],
    ['Ctrl+Shift+8', t('lista punktowana')],
    ['Ctrl+Shift+7', t('lista numerowana')],
    ['Ctrl+Z', t('cofnięcie')],
    ['Ctrl+S', t('zapis')],
  ];
  const align = (value: string | null) => (): void => {
    if (['paragraph', 'heading'].includes(current(editor.state)?.node.type.name ?? '')) set({ align: value });
  };
  const level_ = (deeper: boolean) => (): void => {
    if (!editor.isActive('listItem')) return;
    const chain = editor.chain().focus();
    if (deeper) chain.sinkListItem('listItem').run();
    else chain.liftListItem('listItem').run();
  };
  const ACTIONS: Action[] = [
    { id: 'bold', label: t('pogrubienie'), keys: 'Ctrl+KeyB', run: () => editor.chain().focus().toggleBold().run() },
    { id: 'italic', label: t('kursywa'), keys: 'Ctrl+KeyI', run: () => editor.chain().focus().toggleItalic().run() },
    { id: 'underline', label: t('podkreślenie'), keys: 'Ctrl+KeyU', run: () => editor.chain().focus().toggleUnderline().run() },
    { id: 'strike', label: t('przekreślenie'), keys: 'Alt+Shift+Digit5', run: () => editor.chain().focus().toggleStrike().run() },
    {
      id: 'link',
      label: t('odnośnik'),
      keys: 'Ctrl+KeyK',
      run: () => {
        const link = bar.querySelector('[data-link]');
        if (link) editLink(link);
      },
    },
    { id: 'clear', label: t('usunięcie formatowania'), keys: 'Ctrl+Backslash', run: () => editor.chain().focus().unsetAllMarks().run() },
    { id: 'plain', label: t('zwykły tekst'), keys: 'Ctrl+Alt+Digit0', run: () => editor.chain().focus().setParagraph().run() },
    { id: 'left', label: t('do lewej'), keys: 'Ctrl+Shift+KeyL', run: align(null) },
    { id: 'center', label: t('na środek'), keys: 'Ctrl+Shift+KeyE', run: align('center') },
    { id: 'right', label: t('do prawej'), keys: 'Ctrl+Shift+KeyR', run: align('right') },
    { id: 'deeper', label: t('głębiej na liście'), keys: 'Ctrl+BracketRight', run: level_(true) },
    { id: 'shallower', label: t('płycej na liście'), keys: 'Ctrl+BracketLeft', run: level_(false) },
    { id: 'up', label: t('blok w górę'), keys: 'Alt+Shift+ArrowUp', run: () => move(-1) },
    { id: 'down', label: t('blok w dół'), keys: 'Alt+Shift+ArrowDown', run: () => move(1) },
    { id: 'block', label: t('zaznaczenie całego bloku, potem tego, w którym stoi'), keys: 'Ctrl+Alt+KeyB', run: whole },
    { id: 'before', label: t('nowy blok przed'), keys: 'Ctrl+Alt+Shift+Enter', run: () => addBeside(0) },
    { id: 'after', label: t('nowy blok po'), keys: 'Ctrl+Alt+Enter', run: () => addBeside(-1) },
    ...(ask ? [{ id: 'remark', label: t('uwaga do zaznaczonego fragmentu'), keys: 'Ctrl+Alt+KeyM', run: () => ask() }] : []),
    {
      id: 'cells-right',
      label: t('zaznaczenie komórek tabeli w prawo'),
      keys: 'Ctrl+Alt+ArrowRight',
      run: () => growCells(editor, 'right'),
    },
    { id: 'cells-down', label: t('zaznaczenie komórek tabeli w dół'), keys: 'Ctrl+Alt+ArrowDown', run: () => growCells(editor, 'down') },
    {
      id: 'cells-join',
      label: t('scalenie albo podział komórek tabeli'),
      keys: 'Ctrl+Alt+KeyJ',
      run: () => editor.chain().focus().mergeOrSplit().run(),
    },
    { id: 'note', label: t('przypis'), keys: 'Ctrl+Alt+KeyF', run: () => editNote(bar) },
    { id: 'find', label: t('znajdź i zamień'), keys: 'Ctrl+KeyF', run: () => finding.open() },
    { id: 'replace', label: t('znajdź i zamień, drugi skrót'), keys: 'Ctrl+KeyH', run: () => finding.open() },
    { id: 'style', label: t('pisownia i styl'), keys: 'Ctrl+Alt+KeyP', run: () => openLeft('style') },
    { id: 'dictate', label: t('dyktowanie'), keys: 'Ctrl+Alt+KeyD', run: () => voice.dictate() },
    { id: 'read', label: t('czytanie na głos'), keys: 'Ctrl+Alt+KeyR', run: () => voice.read() },
    {
      id: 'count',
      label: t('liczba słów'),
      keys: 'Ctrl+Shift+KeyC',
      run: () => {
        const count = editor.storage.characterCount;
        tools.toast(t('Słowa: {words}. Znaki: {letters}.', { words: count.words(), letters: count.characters() }), true);
      },
    },
    { id: 'calm', label: t('tylko tekst'), keys: 'Alt+Shift+KeyF', run: () => calm(!desk.classList.contains('is-calm')) },
    { id: 'help', label: t('ta lista skrótów'), keys: 'Ctrl+Slash', run: () => help.showModal() },
  ];
  const keys = startKeys(ACTIONS);
  const help = h(
    'dialog',
    { className: 'ed-help', 'aria-label': t('Skróty i znaki') },
    h('h2', {}, t('Skróty i znaki')),
    h(
      'p',
      { className: 'muted' },
      t('Skróty z przyciskiem możesz zmienić. Zostaną na Twoim koncie. Backspace przywraca skrót początkowy.'),
    ),
    h('dl', { className: 'ed-keys' }, ...keys.rows()),
    h('h3', {}, t('Znaki i skróty stałe')),
    h('dl', {}, ...KEYS.map(([keys, label]) => h('div', {}, h('dt', {}, h('kbd', {}, keys)), h('dd', {}, label)))),
    h('button', { type: 'button', className: 'primary', onclick: () => help.close() }, t('Zamknij')),
  );
  document.body.append(help);
  /** Hides everything but the text. Escape or the button brings the tools back. */
  const desk = $('.ed');
  const back = h('button', { type: 'button', className: 'ed-back', hidden: true, onclick: () => calm(false) }, t('Pokaż narzędzia (Esc)'));
  desk.append(back);
  function calm(on: boolean): void {
    desk.classList.toggle('is-calm', on);
    back.hidden = !on;
    if (modes.now() === 'visual') editor.commands.focus();
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && desk.classList.contains('is-calm')) calm(false);
  });
  /** Downloads show the last saved text, and the person should know about it. */
  const fetchFile = (format: string): void => {
    if (!['', t('zapisano')].includes($('[data-state]').textContent!.trim().replace(/^- /, '')) && edits)
      tools.toast(t('Plik zawiera ostatnio zapisaną wersję.'), true);
    dispatchEvent(new CustomEvent('pressa:leave'));
    location.assign(at(`/admin/docs/${$('.ed').dataset.entry}.${format}`));
  };
  const commands: Record<string, (button: HTMLElement) => void> = {
    suggest: () => {
      if (modes.now() !== 'visual') return tools.toast(t('Sugestie działają w edytorze wizualnym.'));
      suggest?.();
    },
    sheet: () => {
      if (modes.now() !== 'visual') return tools.toast(t('Ten widok działa w edytorze wizualnym.'));
      sheet.turn();
    },
    undo: () => editor.chain().focus().undo().run(),
    redo: () => editor.chain().focus().redo().run(),
    more: (button) =>
      openMenu(button, [
        ...(
          [
            ['visual', 'blocks', t('Edytor wizualny')],
            ['markdown', 'markdown', t('Zwykły tekst (Markdown)')],
            ['html', 'html', t('Edytor kodu')],
          ] as const
        )
          .filter(([mode]) => mode !== modes.now())
          .map(([mode, picture, label]) => entry(picture, label, () => void modes.write(mode))),
        entry('copy', t('Kopiuj całą treść'), () => {
          void navigator.clipboard.writeText(modes.source()).then(() => tools.toast(t('Skopiowano treść.'), true));
        }),
        ...(modes.now() === 'visual'
          ? [
              entry('search', t('Znajdź i zamień'), () => finding.open()),
              entry('check', t('Pisownia i styl'), () => {
                if (mode() !== 'style') openLeft('style');
              }),
              entry('mic', t('Dyktuj'), () => voice.dictate()),
              entry('play', t('Czytaj na głos'), () => voice.read()),
              entry('trash', t('Usunięte bloki'), () => {
                if (mode() !== 'bin') openLeft('bin');
              }),
            ]
          : []),
        entry('eye', t('Tylko tekst'), () => calm(true)),
        ...(people
          ? [entry('users', people.quiet() ? t('Zapowiadaj zmiany innych') : t('Nie zapowiadaj zmian innych'), () => people.turn())]
          : []),
        ...(/^\d+$/.test($('.ed').dataset.entry ?? '')
          ? [entry('file', t('Pobierz jako Word'), () => fetchFile('docx')), entry('file', t('Pobierz jako PDF'), () => fetchFile('pdf'))]
          : []),
        entry('question', t('Skróty i znaki'), () => help.showModal()),
      ]),
  };
  document.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('[data-run], [data-left]');
    if (button?.dataset.left) openLeft(button.dataset.left as LeftMode);
    else if (button) commands[button.dataset.run!]?.(button);
  });
  mount.addEventListener(
    'keydown',
    (event) => {
      if (!(event.target as Element).closest('input, textarea, select')) keys.handle(event);
    },
    true,
  );
}
