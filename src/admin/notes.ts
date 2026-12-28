import { at } from './base';
import { t } from './t';

export interface Note {
  id: number;
  parent_id: number | null;
  author: string;
  content: string;
  date: string;
  resolved: boolean;
  mine: boolean;
  quote: string;
  assigned: number | null;
  assignee: string;
  suggestion: string;
  marks: { mark: string; count: number; names: string; mine: boolean }[];
}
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
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]>,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const MARKS = ['👍', '✅', '❤️', '👀', '❓'];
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
  const drawn: (() => void)[] = [];
  let picked: (id: number) => void = () => undefined;
  const hint = box.querySelector<HTMLElement>('.notes-answer')!;
  const task = box.querySelector<HTMLSelectElement>('[data-assign]');
  const only = box.classList.contains('only-read');
  const answer = (note: Note | null): void => {
    answering = note?.id ?? null;
    hint.hidden = !note;
    hint.firstElementChild!.textContent = note ? t('Odpowiedź dla: {author}', { author: note.author }) : '';
    const row = task?.closest<HTMLElement>('.notes-task');
    if (row) row.hidden = !!note;
    if (note) text.focus();
  };

  async function send(action: string, fields: Fields = {}): Promise<{ added?: number } | null> {
    const turn = ++asked;
    const body = new FormData();
    body.set('post', box.dataset.notes!);
    body.set('action', action);
    for (const [name, value] of Object.entries(fields)) body.set(name, String(value));
    const response = await fetch(at('/admin/api/notes'), { method: 'POST', body }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (!response?.ok) {
      toast(data?.error ?? t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
      return null;
    }
    if (action === 'return') {
      dispatchEvent(new CustomEvent('pressa:leave'));
      location.reload();
      return null;
    }
    // A slower answer to an earlier question would bring back a list from before.
    if (turn > taken) {
      taken = turn;
      notes = data.notes;
      if (action === 'delete') removed(Number(fields.id));
      draw();
    } else if (data.added || action === 'delete') void send('list');
    return { added: data.added };
  }
  function item(note: Note, root: Note, reply: (note: Note) => void): HTMLElement {
    const names: Record<string, string> = {
      '👍': t('Zgadzam się'),
      '✅': t('Zrobione'),
      '❤️': t('Dziękuję'),
      '👀': t('Patrzę'),
      '❓': t('Nie rozumiem'),
    };
    const mark = (item: { mark: string; count: number; names: string; mine: boolean }): HTMLElement => {
      const node = el('button', {
        type: 'button',
        className: 'note-mark',
        title: item.names || names[item.mark],
        textContent: item.count ? `${item.mark} ${item.count}` : item.mark,
        disabled: only,
        onclick: () => void send('mark', { id: note.id, text: item.mark }),
      });
      node.setAttribute('aria-pressed', String(item.mine));
      node.setAttribute('aria-label', `${names[item.mark]}${item.count ? `: ${item.names}` : ''}`);
      return node;
    };
    const free = MARKS.filter((item) => !note.marks.some((other) => other.mark === item));
    const more = el(
      'details',
      { className: 'note-more' },
      el('summary', { textContent: '+', title: t('Dodaj reakcję') }),
      el('span', {}, ...free.map((item) => mark({ mark: item, count: 0, names: '', mine: false }))),
    );
    more.querySelector('summary')!.setAttribute('aria-label', t('Dodaj reakcję'));
    return el(
      'li',
      { className: note.resolved ? 'resolved' : '', id: root === note ? `note-${note.id}` : '' },
      ...(note.quote
        ? [
            el('button', {
              type: 'button',
              className: 'plain note-quote',
              title: t('Pokaż w treści'),
              textContent: note.quote,
              onclick: () => picked(note.id),
            }),
          ]
        : []),
      el('p', { className: 'note-head' }, el('strong', { textContent: note.author }), el('small', { textContent: note.date })),
      el('p', { className: 'note-text', textContent: note.content }),
      ...(note.assignee
        ? [el('p', { className: 'note-task' }, el('small', { textContent: t('Zadanie dla: {name}', { name: note.assignee }) }))]
        : []),
      ...(only && !note.marks.length
        ? []
        : [el('div', { className: 'note-marks' }, ...note.marks.map(mark), ...(only || !free.length ? [] : [more]))]),
      el(
        'div',
        { className: 'note-tools' },
        ...(root === note && !only
          ? [
              el('button', { type: 'button', className: 'plain', textContent: t('Odpowiedz'), onclick: () => reply(note) }),
              el('button', {
                type: 'button',
                className: 'plain',
                textContent: note.resolved ? t('Otwórz ponownie') : t('Załatwione'),
                onclick: () => void send(note.resolved ? 'reopen' : 'resolve', { id: note.id }),
              }),
            ]
          : []),
        ...(root === note && !only && task ? [assign(note)] : []),
        ...(note.mine
          ? [
              el('button', {
                type: 'button',
                className: 'plain danger',
                textContent: t('Usuń'),
                onclick: () => void send('delete', { id: note.id }),
              }),
            ]
          : []),
      ),
      ...(root === note && notes.some((other) => other.parent_id === note.id)
        ? [el('ul', {}, ...notes.filter((other) => other.parent_id === note.id).map((other) => item(other, root, reply)))]
        : []),
    );
  }
  function assign(note: Note): HTMLElement {
    const select = el(
      'select',
      { className: 'note-assign' },
      ...[...task!.options].map((option) =>
        el('option', {
          value: option.value,
          textContent: option.value ? option.textContent : t('Przypisz…'),
          selected: option.value === String(note.assigned ?? ''),
        }),
      ),
    );
    select.setAttribute('aria-label', t('Zadanie dla'));
    select.addEventListener('change', () => void send('assign', { id: note.id, person: select.value }));
    return select;
  }
  /** One remark with its answers and a place to answer, shown next to the words it is about. */
  function thread(root: Note): { box: HTMLElement; update(root: Note): void } {
    const messages = el('ul', { className: 'notes-list' });
    const update = (now: Note): void => messages.replaceChildren(item(now, now, () => field.focus()));
    const field = el('textarea', { rows: 2, maxLength: 4000 });
    field.setAttribute('aria-label', t('Odpowiedź'));
    field.placeholder = t('Odpowiedź');
    const reply = async (): Promise<void> => {
      const value = field.value;
      if (!value.trim()) return field.focus();
      if ((await send('add', { text: value, parent: root.id })) && field.value === value) field.value = '';
    };
    update(root);
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        void reply();
      }
    });
    return {
      update,
      box: el(
        'div',
        {},
        messages,
        field,
        el(
          'div',
          { className: 'inline' },
          el('button', { type: 'button', className: 'primary', textContent: t('Odpowiedz'), onclick: () => void reply() }),
        ),
      ),
    };
  }
  function draw(): void {
    const roots = notes.filter((note) => !note.parent_id);
    const open = roots.filter((note) => !note.resolved).length;
    counter.textContent = open ? String(open) : '';
    list.replaceChildren(
      ...[...roots.filter((note) => !note.resolved), ...roots.filter((note) => note.resolved)].map((note) => item(note, note, answer)),
    );
    for (const run of drawn) run();
  }
  box.addEventListener('click', async (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-note], button[data-mention]');
    if (!button) return;
    if (button.dataset.mention) {
      text.value = `${text.value.replace(/\s*$/, text.value ? ' ' : '')}@${button.dataset.mention} `;
      return text.focus();
    }
    if (button.dataset.note === 'cancel') return answer(null);
    if (button.dataset.note === 'return' && !text.value.trim()) {
      toast(t('Napisz, co trzeba poprawić.'));
      return text.focus();
    }
    if (
      (await send(button.dataset.note!, {
        text: text.value,
        ...(answering ? { parent: answering } : task?.value ? { assign: task.value } : {}),
      })) &&
      button.dataset.note === 'add'
    ) {
      text.value = '';
      if (task) task.value = '';
      answer(null);
    }
  });
  // Somebody else may have added or settled a remark.
  addEventListener('pressa:notes', (event) => {
    const now = String((event as CustomEvent).detail);
    if (mark && mark !== now) void send('list');
    mark = now;
  });
  if (only)
    box.querySelectorAll<HTMLElement>('textarea, .notes-team, .notes-task, [data-note=add]').forEach((node) => {
      node.hidden = true;
    });
  draw();
  // A letter leads to one remark; it is shown where the words are, and otherwise on the list.
  const [, wanted] = /^#note-(\d+)$/.exec(location.hash) ?? [];
  if (wanted) {
    (box as HTMLDetailsElement).open = true;
    setTimeout(() => {
      document.getElementById(`note-${wanted}`)?.scrollIntoView({ block: 'center' });
      picked(Number(wanted));
    }, 1200);
  }
  return {
    all: () => notes,
    send,
    onDraw(run) {
      drawn.push(run);
      run();
    },
    onRemove(run) {
      removed = run;
    },
    onPick(run) {
      picked = run;
    },
    thread,
  };
}
