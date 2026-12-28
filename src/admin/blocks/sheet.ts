import type { Editor } from '@tiptap/core';
import { icon } from '@/icons';
import type { Notes } from '../notes';
import { t } from '../t';

interface Parts {
  desk: HTMLElement;
  stage: HTMLElement;
  scroller: HTMLElement;
  mount: HTMLElement;
  notes?: Notes;
  own: boolean;
  edits: boolean;
  toast(text: string, ok?: boolean): void;
  link(button: Element): void;
  footnote(button: Element): void;
  picture(): void;
  ask(): void;
  pick(id: number): void;
  redraw(): void;
}
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]>,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
export interface Heading {
  level: number;
  text: string;
  pos: number;
}
export const headingsOf = (editor: Editor): Heading[] => {
  const list: Heading[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading' && node.textContent.trim())
      list.push({ level: Number(node.attrs.level), text: node.textContent.trim(), pos });
    return !node.isTextblock;
  });
  return list;
};

/** The look of a document: a sheet in the middle, formatting at the top and remarks in the margin, instead of the look of the site. */
export function startSheet(editor: Editor, parts: Parts): { on(): boolean; turn(on?: boolean): void } {
  const { desk, stage, scroller, mount, notes, own, edits } = parts;
  const place = `pressa:view:${own ? 'document' : 'entry'}`;
  const frame_ = el('section', { className: 'ed-sheet-bar' });
  frame_.setAttribute('aria-label', t('Narzędzia dokumentu'));
  const bar = el('div', {});
  bar.setAttribute('role', 'toolbar');
  frame_.append(bar);
  bar.setAttribute('aria-label', t('Formatowanie'));
  const margin = el('div', { className: 'ed-margin' });
  const button = document.querySelector<HTMLButtonElement>('[data-run=sheet]');
  const tool = (name: string, label: string, run: (button: HTMLButtonElement) => void, active?: () => boolean): HTMLButtonElement => {
    const node: HTMLButtonElement = el('button', { type: 'button', className: 'tool', innerHTML: icon(name), onclick: () => run(node) });
    node.setAttribute('aria-label', label);
    node.dataset.tip = label;
    if (active) checks.push(() => node.setAttribute('aria-pressed', String(active())));
    return node;
  };
  const checks: (() => void)[] = [];
  const chain = () => editor.chain().focus();
  const kind = el(
    'select',
    {},
    ...[
      ['paragraph', t('Zwykły tekst')],
      ['1', t('Tytuł rozdziału')],
      ['2', t('Nagłówek {level}', { level: 2 })],
      ['3', t('Nagłówek {level}', { level: 3 })],
      ['4', t('Nagłówek {level}', { level: 4 })],
    ].map(([value, textContent]) => el('option', { value, textContent })),
  );
  kind.setAttribute('aria-label', t('Rodzaj akapitu'));
  kind.addEventListener('change', () => {
    if (kind.value === 'paragraph') chain().setParagraph().run();
    else
      chain()
        .setHeading({ level: Number(kind.value) as 1 | 2 | 3 | 4 })
        .run();
  });
  // What the select says is about the text, not about the form.
  for (const name of ['input', 'change']) bar.addEventListener(name, (event) => event.stopPropagation());
  const count = el('small', { className: 'ed-words' });
  const line = (): HTMLElement => el('span', { className: 'divider' });
  bar.append(
    kind,
    line(),
    tool(
      'bold',
      t('Pogrubienie'),
      () => chain().toggleBold().run(),
      () => editor.isActive('bold'),
    ),
    tool(
      'italic',
      t('Kursywa'),
      () => chain().toggleItalic().run(),
      () => editor.isActive('italic'),
    ),
    tool(
      'underline',
      t('Podkreślenie'),
      () => chain().toggleUnderline().run(),
      () => editor.isActive('underline'),
    ),
    tool(
      'strike',
      t('Przekreślenie'),
      () => chain().toggleStrike().run(),
      () => editor.isActive('strike'),
    ),
    line(),
    tool(
      'link',
      t('Odnośnik'),
      (node) => parts.link(node),
      () => editor.isActive('link'),
    ),
    ...(notes
      ? [
          tool('note', t('Uwaga do zaznaczonego fragmentu'), () => {
            if (editor.state.selection.empty) parts.toast(t('Zaznacz tekst, którego dotyczy uwaga.'));
            else parts.ask();
          }),
        ]
      : []),
    tool('image', t('Obraz'), () => parts.picture()),
    tool('table', t('Tabela'), () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()),
    line(),
    tool(
      'list',
      t('Lista'),
      () => chain().toggleBulletList().run(),
      () => editor.isActive('bulletList'),
    ),
    tool(
      'ordered',
      t('Lista numerowana'),
      () => chain().toggleOrderedList().run(),
      () => editor.isActive('orderedList'),
    ),
    tool(
      'quote',
      t('Cytat'),
      () => chain().toggleBlockquote().run(),
      () => editor.isActive('blockquote'),
    ),
    tool('clear', t('Usuń formatowanie'), () => chain().unsetAllMarks().clearNodes().run()),
    count,
  );
  if (edits) stage.closest('.ed-canvas')!.before(frame_);
  stage.append(margin);

  const on = (): boolean => desk.classList.contains('is-sheet');
  function drawBar(): void {
    for (const check of checks) check();
    const level = editor.isActive('heading') ? String(editor.getAttributes('heading').level) : 'paragraph';
    if (kind.value !== level) kind.value = level;
    count.textContent = t('Słowa: {count}', {
      count: (editor.storage as unknown as { characterCount: { words(): number } }).characterCount.words(),
    });
  }
  /** Remarks stand at the height of their words, one under another when their words are close. */
  function drawMargin(): void {
    if (!on() || !notes) return;
    const base = stage.getBoundingClientRect().top;
    const all = notes.all();
    const open = all
      .filter((note) => !note.parent_id && !note.resolved)
      .flatMap((note) => {
        const words = mount.querySelector<HTMLElement>(`[data-note="${note.id}"]`);
        return words ? [{ note, top: words.getBoundingClientRect().top - base }] : [];
      })
      .sort((a, b) => a.top - b.top);
    margin.replaceChildren(
      ...open.map(({ note }) => {
        const answers = all.filter((item) => item.parent_id === note.id).length;
        const card = el(
          'button',
          { type: 'button', className: 'ed-margin-note', onclick: () => parts.pick(note.id) },
          el('b', { textContent: note.author }),
          el('span', { textContent: note.content.length > 140 ? `${note.content.slice(0, 140)}…` : note.content }),
          ...(answers || note.assignee
            ? [
                el('small', {
                  textContent: [
                    note.assignee && t('Zadanie dla: {name}', { name: note.assignee }),
                    answers && t('odpowiedzi: {count}', { count: answers }),
                  ]
                    .filter(Boolean)
                    .join(', '),
                }),
              ]
            : []),
        );
        return card;
      }),
    );
    let floor = 0;
    [...margin.children].forEach((node, index) => {
      const top = Math.max(open[index].top, floor);
      (node as HTMLElement).style.top = `${top}px`;
      floor = top + (node as HTMLElement).offsetHeight + 8;
    });
  }
  let frame = 0;
  const later = (): void => {
    if (!frame && on())
      frame = requestAnimationFrame(() => {
        frame = 0;
        drawBar();
        drawMargin();
      });
  };
  editor.on('transaction', later);
  notes?.onDraw(later);
  new ResizeObserver(later).observe(stage);
  function turn(now = !on()): void {
    const top = scroller.scrollTop;
    desk.classList.toggle('is-sheet', now);
    button?.setAttribute('aria-pressed', String(now));
    if (button) button.dataset.tip = now ? t('Pokaż jak na stronie') : t('Pokaż jak dokument');
    try {
      localStorage.setItem(place, now ? 'sheet' : 'site');
    } catch {
      /* storage is disabled */
    }
    scroller.scrollTop = top;
    parts.redraw();
    if (now) {
      drawBar();
      drawMargin();
    }
  }
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(place);
  } catch {
    /* storage is disabled */
  }
  if (kept ? kept === 'sheet' : own || !edits) turn(true);
  else button?.setAttribute('aria-pressed', 'false');
  return { on, turn };
}
