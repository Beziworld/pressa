import type { Editor } from '@tiptap/core';
import { t } from '../t';
import { listSuggestions, setSuggesting, settle, suggesting, type Suggestion } from './suggest';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const short = (text: string): string => (text.length > 120 ? `${text.slice(0, 120)}…` : text);

/** The switch, the list and the card of suggestions. */
export function startSuggesting(editor: Editor, panel: HTMLElement, { stage, mount, toast, author }: { stage: HTMLElement; mount: HTMLElement; toast: (text: string, ok?: boolean) => void; author: string }): { toggle(): void; busy(): boolean } {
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
  const decide = (accept: boolean, ids?: string[]): void => { card.hidden = true; editor.view.dispatch(settle(editor.state, accept, ids)); editor.commands.focus(); };
  const when = (value: string): string => (Number.isNaN(Date.parse(value)) ? '' : new Date(value).toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' }));
  const describe = ({ added, removed }: Suggestion): HTMLElement => el('p', { className: 'note-text' }, ...(removed ? [el('del', { textContent: short(removed) }), ' '] : []), ...(added ? [el('ins', { textContent: short(added) })] : []), ...(added || removed ? [] : [t('Zmiana bloku bez tekstu')]));
  const row = (item: Suggestion): Node[] => [
    el('p', { className: 'note-head' }, el('strong', { textContent: item.by || t('Ktoś') }), el('small', { textContent: when(item.at) })), describe(item),
    el('div', { className: 'note-tools' }, el('button', { type: 'button', className: 'plain', textContent: t('Przyjmij'), onclick: () => decide(true, [item.id]) }), el('button', { type: 'button', className: 'plain danger', textContent: t('Odrzuć'), onclick: () => decide(false, [item.id]) })),
  ];
  function show(item: Suggestion, place: Element): void {
    card.replaceChildren(el('div', {}, ...row(item)));
    const [box, base] = [place.getBoundingClientRect(), stage.getBoundingClientRect()];
    card.hidden = false;
    card.style.top = `${box.bottom - base.top + 8}px`;
    card.style.left = `${Math.max(8, Math.min(box.left - base.left, base.width - card.offsetWidth - 8))}px`;
  }
  const placeOf = (id: string): Element | null => mount.querySelector(`[data-suggest$=":${CSS.escape(id)}"], [data-suggestion="${CSS.escape(id)}"]`);
  function draw(): void {
    all = listSuggestions(editor.state.doc);
    const now = JSON.stringify(all.map(({ id, by, at, added, removed }) => [id, by, at, added, removed]));
    if (now === drawn) return;
    drawn = now;
    panel.hidden = !all.length;
    counter.textContent = all.length ? String(all.length) : '';
    list.replaceChildren(...all.map((item) => { const node = el('li', {}, ...row(item)); node.addEventListener('click', (event) => { if ((event.target as Element).closest('button')) return; const place = placeOf(item.id); if (place) { place.scrollIntoView({ block: 'center' }); show(item, place); } }); return node; }));
  }
  let waiting = 0;
  editor.on('transaction', ({ transaction }) => { if (!transaction.docChanged) return; card.hidden = true; clearTimeout(waiting); waiting = window.setTimeout(draw, 150); });
  mount.addEventListener('click', (event) => {
    const place = (event.target as Element).closest('[data-suggest], [data-suggestion]');
    const id = place?.getAttribute('data-suggestion') ?? place?.getAttribute('data-suggest')?.split(':')[1];
    draw();
    const item = all.find((other) => other.id === id);
    // A remark on the same words opens its own card.
    if (item && editor.state.selection.empty && !(event.target as Element).closest('[data-note]')) show(item, place!); else card.hidden = true;
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !card.hidden) { card.hidden = true; editor.commands.focus(); } });
  panel.addEventListener('click', (event) => { const what = (event.target as Element).closest<HTMLElement>('[data-all]')?.dataset.all; if (what) decide(what === 'accept'); });
  draw();
  return {
    toggle() {
      setSuggesting(editor, !on());
      button?.setAttribute('aria-pressed', String(on()));
      mount.classList.toggle('is-suggesting', on());
      toast(on() ? t('Sugerujesz zmiany. Odwiedzający zobaczą je dopiero po przyjęciu i zapisie.') : t('Zmieniasz treść wprost.'), true);
      editor.commands.focus();
    },
    busy: () => on() || listSuggestions(editor.state.doc).length > 0,
  };
}
