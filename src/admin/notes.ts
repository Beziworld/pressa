import { at } from './base';
import { t } from './t';

interface Note { id: number; parent_id: number | null; author: string; content: string; date: string; resolved: boolean; mine: boolean }
/** Remarks of the team in the side panel of the editor. They are saved on their own, apart from the entry. */
export function startNotes(box: HTMLElement, toast: (text: string, ok?: boolean) => void): void {
  const list = box.querySelector<HTMLElement>('.notes-list')!;
  const text = box.querySelector('textarea')!;
  const counter = box.querySelector('summary b')!;
  let answering: number | null = null;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
  const hint = box.querySelector<HTMLElement>('.notes-answer')!;
  const answer = (note: Note | null): void => { answering = note?.id ?? null; hint.hidden = !note; hint.firstElementChild!.textContent = note ? t('Odpowiedź dla: {author}', { author: note.author }) : ''; if (note) text.focus(); };

  async function send(action: string, fields: Record<string, string | number> = {}): Promise<void> {
    const body = new FormData();
    body.set('post', box.dataset.notes!);
    body.set('action', action);
    for (const [name, value] of Object.entries(fields)) body.set(name, String(value));
    const response = await fetch(at('/admin/api/notes'), { method: 'POST', body }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (!response?.ok) return toast(data?.error ?? t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
    if (action === 'return') { dispatchEvent(new CustomEvent('pressa:leave')); return location.reload(); }
    if (action === 'add') { text.value = ''; answer(null); }
    draw(data.notes);
  }
  function draw(notes: Note[]): void {
    const roots = notes.filter((note) => !note.parent_id);
    const open = roots.filter((note) => !note.resolved).length;
    counter.textContent = open ? String(open) : '';
    const item = (note: Note, root: Note): HTMLElement => el('li', { className: note.resolved ? 'resolved' : '' },
      el('p', { className: 'note-head' }, el('strong', { textContent: note.author }), el('small', { textContent: note.date })),
      el('p', { className: 'note-text', textContent: note.content }),
      el('div', { className: 'note-tools' },
        ...(root === note ? [el('button', { type: 'button', className: 'plain', textContent: t('Odpowiedz'), onclick: () => answer(note) }), el('button', { type: 'button', className: 'plain', textContent: note.resolved ? t('Otwórz ponownie') : t('Załatwione'), onclick: () => void send(note.resolved ? 'reopen' : 'resolve', { id: note.id }) })] : []),
        ...(note.mine ? [el('button', { type: 'button', className: 'plain danger', textContent: t('Usuń'), onclick: () => void send('delete', { id: note.id }) })] : [])),
      ...(root === note && notes.some((other) => other.parent_id === note.id) ? [el('ul', {}, ...notes.filter((other) => other.parent_id === note.id).map((other) => item(other, root)))] : []));
    list.replaceChildren(...[...roots.filter((note) => !note.resolved), ...roots.filter((note) => note.resolved)].map((note) => item(note, note)));
  }
  box.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-note], button[data-mention]');
    if (!button) return;
    if (button.dataset.mention) { text.value = `${text.value.replace(/\s*$/, text.value ? ' ' : '')}@${button.dataset.mention} `; return text.focus(); }
    if (button.dataset.note === 'cancel') return answer(null);
    if (button.dataset.note === 'return' && !text.value.trim()) { toast(t('Napisz, co trzeba poprawić.')); return text.focus(); }
    void send(button.dataset.note!, { text: text.value, ...(answering ? { parent: answering } : {}) });
  });
  draw(JSON.parse(box.querySelector('script')!.textContent!));
}
