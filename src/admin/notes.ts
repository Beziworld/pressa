import { at } from './base';
import { t } from './t';

export interface Note { id: number; parent_id: number | null; author: string; content: string; date: string; resolved: boolean; mine: boolean; quote: string }
type Fields = Record<string, string | number>;
export interface Notes {
  all(): Note[];
  /** Returns the list after the change, or null when it was refused; the reason is already on the screen. */
  send(action: string, fields?: Fields): Promise<{ added?: number } | null>;
  onDraw(run: () => void): void;
  /** Called after a remark was removed in this window, which then takes its mark out of the text. */
  onRemove(run: (id: number) => void): void;
  /** Called when somebody picks a remark on the list that belongs to a place in the text. */
  onPick(run: (id: number) => void): void;
  /** The box keeps what is being written in it; `update` puts in the present state of the remark. */
  thread(root: Note): { box: HTMLElement; update(root: Note): void };
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };

/** Remarks of the team in the side panel of the editor. They are saved on their own, apart from the entry. */
export function startNotes(box: HTMLElement, toast: (text: string, ok?: boolean) => void): Notes {
  const list = box.querySelector<HTMLElement>('.notes-list')!;
  const text = box.querySelector('textarea')!;
  const counter = box.querySelector('summary b')!;
  let notes: Note[] = JSON.parse(box.querySelector('script')!.textContent!);
  let mark = '';
  let [asked, taken] = [0, 0];
  let removed: (id: number) => void = () => undefined;
  let answering: number | null = null;
  let drawn: () => void = () => undefined;
  let picked: (id: number) => void = () => undefined;
  const hint = box.querySelector<HTMLElement>('.notes-answer')!;
  const answer = (note: Note | null): void => { answering = note?.id ?? null; hint.hidden = !note; hint.firstElementChild!.textContent = note ? t('Odpowiedź dla: {author}', { author: note.author }) : ''; if (note) text.focus(); };

  async function send(action: string, fields: Fields = {}): Promise<{ added?: number } | null> {
    const turn = ++asked;
    const body = new FormData();
    body.set('post', box.dataset.notes!);
    body.set('action', action);
    for (const [name, value] of Object.entries(fields)) body.set(name, String(value));
    const response = await fetch(at('/admin/api/notes'), { method: 'POST', body }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (!response?.ok) { toast(data?.error ?? t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.')); return null; }
    if (action === 'return') { dispatchEvent(new CustomEvent('pressa:leave')); location.reload(); return null; }
    // A slower answer to an earlier question would bring back a list from before.
    if (turn > taken) { taken = turn; notes = data.notes; if (action === 'delete') removed(Number(fields.id)); draw(); }
    else if (data.added || action === 'delete') void send('list');
    return { added: data.added };
  }
  function item(note: Note, root: Note, reply: (note: Note) => void): HTMLElement {
    return el('li', { className: note.resolved ? 'resolved' : '' },
      ...(note.quote ? [el('button', { type: 'button', className: 'plain note-quote', title: t('Pokaż w treści'), textContent: note.quote, onclick: () => picked(note.id) })] : []),
      el('p', { className: 'note-head' }, el('strong', { textContent: note.author }), el('small', { textContent: note.date })),
      el('p', { className: 'note-text', textContent: note.content }),
      el('div', { className: 'note-tools' },
        ...(root === note ? [el('button', { type: 'button', className: 'plain', textContent: t('Odpowiedz'), onclick: () => reply(note) }), el('button', { type: 'button', className: 'plain', textContent: note.resolved ? t('Otwórz ponownie') : t('Załatwione'), onclick: () => void send(note.resolved ? 'reopen' : 'resolve', { id: note.id }) })] : []),
        ...(note.mine ? [el('button', { type: 'button', className: 'plain danger', textContent: t('Usuń'), onclick: () => void send('delete', { id: note.id }) })] : [])),
      ...(root === note && notes.some((other) => other.parent_id === note.id) ? [el('ul', {}, ...notes.filter((other) => other.parent_id === note.id).map((other) => item(other, root, reply)))] : []));
  }
  /** One remark with its answers and a place to answer, shown next to the words it is about. */
  function thread(root: Note): { box: HTMLElement; update(root: Note): void } {
    const messages = el('ul', { className: 'notes-list' });
    const update = (now: Note): void => messages.replaceChildren(item(now, now, () => field.focus()));
    const field = el('textarea', { rows: 2, maxLength: 4000 });
    field.setAttribute('aria-label', t('Odpowiedź'));
    field.placeholder = t('Odpowiedź');
    const reply = async (): Promise<void> => { const value = field.value; if (!value.trim()) return field.focus(); if ((await send('add', { text: value, parent: root.id })) && field.value === value) field.value = ''; };
    update(root);
    field.addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.stopPropagation(); void reply(); } });
    return { update, box: el('div', {}, messages, field, el('div', { className: 'inline' }, el('button', { type: 'button', className: 'primary', textContent: t('Odpowiedz'), onclick: () => void reply() }))) };
  }
  function draw(): void {
    const roots = notes.filter((note) => !note.parent_id);
    const open = roots.filter((note) => !note.resolved).length;
    counter.textContent = open ? String(open) : '';
    list.replaceChildren(...[...roots.filter((note) => !note.resolved), ...roots.filter((note) => note.resolved)].map((note) => item(note, note, answer)));
    drawn();
  }
  box.addEventListener('click', async (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-note], button[data-mention]');
    if (!button) return;
    if (button.dataset.mention) { text.value = `${text.value.replace(/\s*$/, text.value ? ' ' : '')}@${button.dataset.mention} `; return text.focus(); }
    if (button.dataset.note === 'cancel') return answer(null);
    if (button.dataset.note === 'return' && !text.value.trim()) { toast(t('Napisz, co trzeba poprawić.')); return text.focus(); }
    if ((await send(button.dataset.note!, { text: text.value, ...(answering ? { parent: answering } : {}) })) && button.dataset.note === 'add') { text.value = ''; answer(null); }
  });
  // Somebody else may have added or settled a remark.
  addEventListener('pressa:notes', (event) => { const now = String((event as CustomEvent).detail); if (mark && mark !== now) void send('list'); mark = now; });
  draw();
  return { all: () => notes, send, onDraw(run) { drawn = run; run(); }, onRemove(run) { removed = run; }, onPick(run) { picked = run; }, thread };
}
