import { fill } from '../trusted.ts';
import { getHTMLFromFragment, type Editor } from '@tiptap/core';
import { DOMParser, Slice } from '@tiptap/pm/model';
import { at } from '../base';
import { t } from '../t';
import { asSuggestion } from './suggest';

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
interface Setup {
  post: number;
  type: string;
  language: string;
}
interface Part {
  heading: string;
  points: string[];
}

/** Help of a language model. It only ever proposes: nothing reaches the text before somebody says so. */
export function startWriting(
  editor: Editor,
  panel: HTMLElement,
  { stage, toast, html, author }: { stage: HTMLElement; toast: (text: string, ok?: boolean) => void; html: () => string; author: string },
): { ways: { label: string; run: () => void }[] } {
  const setup: Setup = JSON.parse(panel.dataset.writing!);
  const result = panel.querySelector<HTMLElement>('[data-result]')!;
  const used = document.querySelector<HTMLSelectElement>('[name=ai_used]');
  const card = el('div', { className: 'ed-remark ed-proposal', hidden: true });
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', t('Propozycja'));
  stage.append(card);
  let busy = false;

  /** Says in the entry that a model had a part in it; what somebody has chosen before stays. */
  const assistant = author ? t('Asystent AI ({name})', { name: author }) : t('Asystent AI');
  const mark = (): void => {
    if (used && !used.value) {
      used.value = 'helped';
      used.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  async function ask(what: string, more: Record<string, string>): Promise<any> {
    if (busy) return null;
    busy = true;
    panel.toggleAttribute('data-busy', true);
    const body = new FormData();
    for (const [name, value] of Object.entries({
      what,
      post: String(setup.post),
      type: setup.type,
      language: setup.language,
      title: document.querySelector<HTMLTextAreaElement>('#post-title')?.value ?? '',
      ...more,
    }))
      body.set(name, value);
    try {
      const response = await fetch(at('/admin/api/writing'), { method: 'POST', body });
      const data = await response.json();
      if (!response.ok) {
        toast(data.error);
        return null;
      }
      return data;
    } catch {
      toast(t('Nie udało się połączyć. Spróbuj ponownie.'));
      return null;
    } finally {
      busy = false;
      panel.toggleAttribute('data-busy', false);
    }
  }
  const button = (text: string, run: () => void, className = ''): HTMLButtonElement =>
    el('button', { type: 'button', textContent: text, className, onclick: run });
  const say = (text: string): void => {
    result.replaceChildren(el('p', { className: 'muted', textContent: text }));
  };

  async function summary(): Promise<void> {
    say(t('Czytamy tekst…'));
    const data = await ask('summary', { html: html() });
    result.replaceChildren();
    if (!data) return;
    const field = document.querySelector<HTMLTextAreaElement>('[name=excerpt]')!;
    result.append(
      el('p', { textContent: data.text }),
      el(
        'div',
        { className: 'inline' },
        button(
          t('Użyj jako zajawki'),
          () => {
            field.value = data.text;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            mark();
            result.replaceChildren();
            toast(t('Zajawka zmieniona.'), true);
          },
          'primary',
        ),
        button(t('Odrzuć'), () => result.replaceChildren(), 'plain'),
      ),
    );
  }
  async function outline(): Promise<void> {
    say(t('Układamy plan…'));
    const data = await ask('outline', { about: panel.querySelector('textarea')!.value });
    result.replaceChildren();
    if (!data) return;
    const parts = data.parts as Part[];
    result.append(
      el(
        'ol',
        { className: 'ed-outline' },
        ...parts.map((part) =>
          el(
            'li',
            {},
            el('strong', { textContent: part.heading }),
            el('ul', {}, ...part.points.map((point) => el('li', { textContent: point }))),
          ),
        ),
      ),
      el(
        'div',
        { className: 'inline' },
        button(
          t('Wstaw nagłówki'),
          () => {
            const end = editor.state.doc.content.size;
            // The questions stay in the panel: in the text they could be published by mistake.
            const headings = editor.schema.nodeFromJSON({
              type: 'doc',
              content: parts.flatMap((part) => [
                { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: part.heading }] },
                { type: 'paragraph' },
              ]),
            }).content;
            editor.view.dispatch(asSuggestion(editor.state, editor.state.tr.insert(end, headings), assistant));
            mark();
            toast(t('Nagłówki są na końcu treści. Pytania do nich zostają tutaj.'), true);
          },
          'primary',
        ),
        button(t('Odrzuć'), () => result.replaceChildren(), 'plain'),
      ),
    );
  }
  async function rewrite(way: string): Promise<void> {
    if (busy) return;
    let { from, to } = editor.state.selection;
    const slice = editor.state.doc.slice(from, to);
    const before = editor.state.doc.textBetween(from, to, '\n');
    const source = getHTMLFromFragment(slice.content, editor.schema);
    if (source.includes('data-suggest')) return toast(t('W tym fragmencie czekają sugestie. Najpierw zdecyduj o nich.'));
    // The place moves along when somebody writes above it in the meantime.
    const follow = ({ transaction }: { transaction: { mapping: { map(position: number, side?: number): number } } }): void => {
      from = transaction.mapping.map(from, 1);
      to = transaction.mapping.map(to, -1);
    };
    const close = (): void => {
      card.hidden = true;
      editor.off('transaction', follow);
    };
    editor.on('transaction', follow);
    const place = editor.view.coordsAtPos(to);
    const base = stage.getBoundingClientRect();
    card.replaceChildren(el('div', {}, el('p', { className: 'muted', textContent: t('Piszemy od nowa…') })));
    card.hidden = false;
    card.style.top = `${place.bottom - base.top + 10}px`;
    card.style.left = `${Math.max(8, Math.min(place.left - base.left - card.offsetWidth / 2, base.width - card.offsetWidth - 8))}px`;
    const data = await ask(way, { html: source });
    if (!data) return close();
    const holder = document.createElement('div');
    fill(holder, data.html);
    const fresh = DOMParser.fromSchema(editor.schema).parse(holder, { preserveWhitespace: true }).content;
    const text = el('div', { className: 'ed-proposal-text' });
    for (const line of holder.innerText.split(/\n+/)) if (line.trim()) text.append(el('p', { textContent: line }));
    const put = (): void => {
      const same = editor.state.doc.textBetween(from, to, '\n') === before;
      close();
      if (!same) return toast(t('Ten fragment zmienił się w międzyczasie. Zaznacz go jeszcze raz.'));
      // What the assistant proposes waits for a person like any other suggestion.
      editor.view.dispatch(
        asSuggestion(editor.state, editor.state.tr.replaceRange(from, to, new Slice(fresh, slice.openStart, slice.openEnd)), assistant),
      );
      toast(t('Propozycja asystenta czeka w tekście jako sugestia. Przyjmij ją albo odrzuć.'), true);
      mark();
      editor.commands.focus();
    };
    card.replaceChildren(
      el(
        'div',
        {},
        text,
        el(
          'div',
          { className: 'note-tools' },
          button(t('Zastąp'), put, 'primary'),
          button(
            t('Odrzuć'),
            () => {
              close();
              editor.commands.focus();
            },
            'plain',
          ),
        ),
      ),
    );
    card.querySelector('button')?.focus({ preventScroll: true });
  }
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      card.querySelector<HTMLButtonElement>('.plain')?.click();
    }
  });
  // Notes for the plan are not a part of the entry.
  for (const name of ['input', 'change']) panel.addEventListener(name, (event) => event.stopPropagation());
  panel.addEventListener('click', (event) => {
    const what = (event.target as Element).closest<HTMLElement>('[data-write]')?.dataset.write;
    if (what === 'summary') void summary();
    else if (what === 'outline') void outline();
  });
  const WAYS: [string, string][] = [
    ['fix', t('Popraw błędy')],
    ['shorter', t('Skróć')],
    ['simple', t('Napisz prościej')],
    ['friendly', t('Napisz cieplej')],
    ['formal', t('Napisz oficjalnie')],
  ];
  return { ways: WAYS.map(([way, label]) => ({ label, run: () => void rewrite(way) })) };
}
