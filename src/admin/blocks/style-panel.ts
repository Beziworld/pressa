import type { Editor } from '@tiptap/core';
import { at } from '../base';
import { t } from '../t';
import { hintsIn, type Hint, type Kind } from './style';

/** One hint in the document, with the place it has now. */
interface Placed extends Hint {
  block: number;
  words: string;
  key: string;
}
const NAMES = (): Record<Kind, string> => ({
  spelling: t('Częsty błąd'),
  wordy: t('Można krócej'),
  long: t('Długie zdanie. Podziel je na dwa.'),
  twice: t('Słowo powtórzone dwa razy'),
  spaces: t('Za dużo spacji'),
  'space-before': t('Zbędna spacja przed znakiem'),
  'space-after': t('Brak spacji po przecinku'),
  comma: t('Brak przecinka'),
  quotes: t('Cudzysłów maszynowy'),
  dash: t('Łącznik zamiast myślnika'),
  server: '',
});
/** Text of a paragraph in which every letter stands where the document has it. */
function textOf(editor: Editor, position: number): string {
  let text = '';
  editor.state.doc.nodeAt(position)?.forEach((node) => {
    text += node.isText ? node.text : '\ufffc'.repeat(node.nodeSize);
  });
  return text;
}
/** A list of hints beside the text. Each one can be taken with one click or put aside for this visit. */
export function startStyle(
  editor: Editor,
  { language, toast }: { language: () => string; toast: (text: string, ok?: boolean) => void },
): { draw(box: HTMLElement): void } {
  const aside = new Set<string>();
  const server = document.querySelector<HTMLElement>('.ed')?.dataset.spelling === '1';
  let checked = new Map<string, Hint[]>();
  let trouble = '';
  let timer = 0;
  const el = (tag: string, props: object, ...children: (Node | string)[]): HTMLElement => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  function all(): Placed[] {
    const list: Placed[] = [];
    editor.state.doc.descendants((node, position) => {
      if (!node.isTextblock) return true;
      if (node.type.name === 'codeBlock') return false;
      const text = textOf(editor, position);
      const own = hintsIn(text, language());
      const more = (checked.get(text) ?? []).filter((hint) => !own.some((one) => one.from < hint.to && hint.from < one.to));
      for (const hint of [...own, ...more].sort((a, b) => a.from - b.from)) {
        const words = text.slice(hint.from, hint.to);
        const key = `${hint.kind}:${words}`;
        if (!aside.has(key)) list.push({ ...hint, block: position, words, key });
      }
      return false;
    });
    return list;
  }
  /** The dictionary of the server sees whole paragraphs, each of them once. */
  async function ask(done: () => void): Promise<void> {
    const texts: string[] = [];
    editor.state.doc.descendants((node, position) => {
      if (!node.isTextblock) return true;
      const text = textOf(editor, position);
      if (node.type.name !== 'codeBlock' && text.trim() && !checked.has(text)) texts.push(text);
      return false;
    });
    if (!texts.length) return;
    try {
      const response = await fetch(at('/admin/api/spelling'), {
        method: 'POST',
        body: new URLSearchParams({ language: language(), texts: JSON.stringify(texts.slice(0, 200)) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      checked = new Map([...checked, ...(data.hints as Hint[][]).map((hints, index) => [texts[index], hints] as [string, Hint[]])]);
      trouble = '';
    } catch (error) {
      trouble = (error as Error).message || t('Nie udało się połączyć. Spróbuj ponownie.');
    }
    done();
  }
  /** Finds the words again, because the text may have moved since the list was drawn. */
  const rangeOf = (hint: Placed): { from: number; to: number } | null => {
    const now =
      all().find((one) => one.key === hint.key && Math.abs(one.block - hint.block) < 2) ?? all().find((one) => one.key === hint.key);
    return now ? { from: now.block + 1 + now.from, to: now.block + 1 + now.to } : null;
  };
  function draw(box: HTMLElement): void {
    const again = (): void => {
      if (box.querySelector('[data-style]')) draw(box);
    };
    const list = all();
    const names = NAMES();
    const item = (hint: Placed): HTMLElement =>
      el(
        'li',
        {},
        el(
          'button',
          {
            type: 'button',
            className: 'ed-hint',
            onclick: () => {
              const range = rangeOf(hint);
              if (range) editor.chain().focus().setTextSelection(range).scrollIntoView().run();
            },
          },
          el('b', { textContent: hint.words.length > 90 ? `${hint.words.slice(0, 90)}…` : hint.words.replace(/^\s+$/, '␣␣') }),
          el('small', { textContent: hint.text || names[hint.kind] }),
        ),
        el(
          'div',
          { className: 'inline' },
          ...hint.fixes.slice(0, 3).map((fix) =>
            el('button', {
              type: 'button',
              textContent: fix.trim() ? fix.trim() : t('Popraw'),
              onclick: () => {
                const range = rangeOf(hint);
                if (!range) return again();
                editor.view.dispatch(
                  fix ? editor.state.tr.insertText(fix, range.from, range.to) : editor.state.tr.delete(range.from, range.to),
                );
                draw(box);
              },
            }),
          ),
          el('button', {
            type: 'button',
            className: 'plain',
            textContent: t('Pomiń'),
            onclick: () => {
              aside.add(hint.key);
              draw(box);
            },
          }),
        ),
      );
    const sure = list.filter((hint) => hint.fixes.length === 1 && !['wordy', 'server', 'twice'].includes(hint.kind));
    box.replaceChildren(
      el('h2', { textContent: t('Pisownia i styl') }),
      el('p', {
        className: 'muted',
        textContent: list.length ? t('Do sprawdzenia: {count}.', { count: list.length }) : t('Nie widzimy nic do poprawy.'),
      }),
      ...(trouble ? [el('p', { className: 'danger', textContent: trouble })] : []),
      ...(sure.length > 1
        ? [
            el('button', {
              type: 'button',
              textContent: t('Popraw pewne: {count}', { count: sure.length }),
              onclick: () => {
                // From the end, so the places before a change stay where they were.
                const { tr } = editor.state;
                let edge = Infinity;
                for (const hint of [...sure].reverse()) {
                  const [from, to] = [hint.block + 1 + hint.from, hint.block + 1 + hint.to];
                  if (to > edge) continue;
                  edge = from;
                  if (hint.fixes[0]) tr.insertText(hint.fixes[0], from, to);
                  else tr.delete(from, to);
                }
                editor.view.dispatch(tr);
                toast(t('Poprawione. Zmianę cofniesz skrótem Ctrl+Z.'), true);
                draw(box);
              },
            }),
          ]
        : []),
      el('ul', { className: 'ed-hints' }, ...list.slice(0, 200).map(item)),
      el(
        'p',
        { className: 'muted' },
        el('small', {
          textContent: server
            ? t('Pełny słownik sprawdza Twój serwer LanguageTool.')
            : t('Pojedyncze literówki podkreśla przeglądarka. Pełny słownik podłączysz w Ustawieniach, Pisanie.'),
        }),
      ),
    );
    box.querySelector('h2')!.dataset.style = '';
    if (server) void ask(again);
    clearTimeout(timer);
  }
  editor.on('update', () => {
    const box = document.querySelector<HTMLElement>('.ed-left:has([data-style])');
    if (!box || box.hidden) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (box.querySelector('[data-style]') && !box.contains(document.activeElement)) draw(box);
    }, 900);
  });
  return { draw };
}
