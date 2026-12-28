import type { Editor } from '@tiptap/core';
import type { Note, Notes } from '../notes';
import { t } from '../t';
import { DIRECT } from './suggest';

interface Box {
  stage: HTMLElement;
  scroller: HTMLElement;
  mount: HTMLElement;
  toast: (text: string, ok?: boolean) => void;
}
/** Remarks next to the words they are about: adding one to a selection, and reading it after a click on the words. */
export function startRemarks(
  editor: Editor,
  notes: Notes,
  { stage, scroller, mount, toast }: Box,
): { ask(): void; show(id: number): void } {
  const sheet = document.head.appendChild(document.createElement('style'));
  const card = Object.assign(document.createElement('div'), { className: 'ed-remark', hidden: true });
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', t('Uwaga do fragmentu'));
  stage.append(card);
  let shown: number | null = null;
  let thread: ReturnType<Notes['thread']> | null = null;
  let asking: { from: number; to: number; sent: boolean } | null = null;

  const words = (id: number): HTMLElement | null => mount.querySelector<HTMLElement>(`[data-note="${id}"]`);
  const close = (): void => {
    card.hidden = true;
    shown = null;
    thread = null;
    if (!asking?.sent) asking = null;
  };
  function put(top: number, left: number): void {
    const base = stage.getBoundingClientRect();
    card.hidden = false;
    card.style.top = `${top - base.top + 8}px`;
    card.style.left = `${Math.max(8, Math.min(left - base.left, base.width - card.offsetWidth - 8))}px`;
  }
  function show(id: number): void {
    const root = notes.all().find((note) => note.id === id);
    const place = words(id);
    if (!root || !place) return close();
    if (!asking?.sent) asking = null;
    shown = id;
    thread = notes.thread(root);
    card.replaceChildren(thread.box);
    const box = place.getBoundingClientRect();
    put(box.bottom, box.left);
  }
  /** Takes the mark of a removed remark out of the text. */
  function forget(id: number): void {
    const type = editor.schema.marks.remark;
    const tr = editor.state.tr.setMeta(DIRECT, true);
    editor.state.doc.descendants((node, position) => {
      for (const mark of node.marks)
        if (mark.type === type && mark.attrs.note === id) tr.removeMark(position, position + node.nodeSize, mark);
    });
    if (tr.docChanged) editor.view.dispatch(tr);
  }
  notes.onRemove(forget);
  notes.onDraw(() => {
    const now = notes.all();
    const open = now.filter((note) => !note.parent_id && !note.resolved).map((note) => Number(note.id));
    // Only remarks still open stand out; marks of settled ones wait in the text without a sign.
    sheet.textContent = open.length
      ? `${open.map((id) => `#blocks [data-note="${id}"]`).join(',')}{background:var(--warn-soft);box-shadow:inset 0 -2px var(--warn);cursor:pointer}`
      : '';
    const root = now.find((note: Note) => note.id === shown);
    // An answer may be half written here, so only the messages above it change.
    if (shown) {
      if (root && !root.resolved) thread?.update(root);
      else close();
    }
  });
  notes.onPick((id) => {
    const place = words(id);
    if (!place) return toast(t('Tego fragmentu nie ma już w treści.'));
    place.scrollIntoView({ block: 'center' });
    show(id);
  });

  mount.addEventListener('click', (event) => {
    const ids: number[] = [];
    for (
      let node = (event.target as Element).closest<HTMLElement>('[data-note]');
      node;
      node = node.parentElement?.closest<HTMLElement>('[data-note]') ?? null
    )
      ids.push(Number(node.dataset.note));
    const id = ids.find((item) => notes.all().some((note) => note.id === item && !note.resolved));
    if (id && editor.state.selection.empty) show(id);
    else if (!asking || asking.sent) close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !card.hidden) {
      close();
      editor.commands.focus();
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (!card.hidden && !card.contains(event.target as Node) && !mount.contains(event.target as Node)) close();
  });
  editor.on('transaction', ({ transaction }) => {
    if (asking && transaction.docChanged)
      Object.assign(asking, { from: transaction.mapping.map(asking.from, 1), to: transaction.mapping.map(asking.to, -1) });
  });

  return {
    show,
    ask() {
      const { from, to, empty } = editor.state.selection;
      if (empty || asking?.sent) return;
      const quote = editor.state.doc.textBetween(from, to, ' ', ' ').trim();
      if (!quote) return toast(t('Zaznacz tekst, którego dotyczy uwaga.'));
      shown = null;
      const range = { from, to, sent: false };
      asking = range;
      const field = Object.assign(document.createElement('textarea'), {
        rows: 3,
        maxLength: 4000,
        placeholder: t('Uwaga dla zespołu. Odwiedzający jej nie zobaczą.'),
      });
      field.setAttribute('aria-label', t('Nowa uwaga'));
      const button = (text: string, run: () => void, main = false): HTMLButtonElement =>
        Object.assign(document.createElement('button'), {
          type: 'button',
          className: main ? 'primary' : '',
          textContent: text,
          onclick: run,
        });
      const add = async (): Promise<void> => {
        if (!field.value.trim()) return field.focus();
        if (range.sent) return;
        range.sent = true;
        const answer = await notes.send('add', { text: field.value, quote });
        if (!answer?.added) {
          range.sent = false;
          return;
        }
        const present = range.to > range.from && editor.state.doc.textBetween(range.from, range.to, ' ', ' ').trim() === quote;
        if (present)
          editor.view.dispatch(
            editor.state.tr
              .setMeta(DIRECT, true)
              .addMark(range.from, range.to, editor.schema.marks.remark.create({ note: Number(answer.added) })),
          );
        if (asking === range) asking = null;
        if (words(answer.added)) return show(answer.added);
        // Somebody changed the words in the meantime, or they are code, which carries no marks.
        close();
        toast(t('Uwaga jest na liście przy wpisie, ale tych słów nie dało się oznaczyć.'));
      };
      field.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          event.stopPropagation();
          void add();
        }
      });
      const row = Object.assign(document.createElement('div'), { className: 'inline' });
      row.append(
        button(t('Dodaj uwagę'), () => void add(), true),
        button(t('Anuluj'), () => {
          close();
          editor.commands.focus();
        }),
      );
      card.replaceChildren(
        Object.assign(document.createElement('blockquote'), { textContent: quote.length > 160 ? `${quote.slice(0, 160)}…` : quote }),
        field,
        row,
      );
      const end = editor.view.coordsAtPos(to);
      put(end.bottom, editor.view.coordsAtPos(from).left);
      field.focus();
    },
  };
}
