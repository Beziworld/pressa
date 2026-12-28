import type { Editor } from '@tiptap/core';
import { at } from '../base';
import { t } from '../t';

interface Found {
  label: string;
  detail: string;
  link: string;
}
/** Tells a screen reader which row of a list is chosen while the caret stays in the text. */
export function announce(field: HTMLElement, box: HTMLElement | null, option = ''): void {
  if (!box) {
    field.removeAttribute('aria-activedescendant');
    field.removeAttribute('aria-controls');
    return;
  }
  box.id ||= `list-${Math.random().toString(36).slice(2)}`;
  field.setAttribute('aria-controls', box.id);
  field.setAttribute('aria-activedescendant', option);
}
/** Typing @ and a few letters of a title offers entries of the site and puts a link to the chosen one. */
export function startMentions(editor: () => Editor): { refresh(): void; key(event: KeyboardEvent): boolean } {
  const box = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'ed-menu ed-mention', hidden: true }));
  box.setAttribute('role', 'listbox');
  box.setAttribute('aria-label', t('Treści witryny'));
  let [found, index, asked, dismissed, timer] = [[] as Found[], 0, '', '', 0];
  let shown: { from: number; to: number; query: string } | null = null;
  const wanted = (): { from: number; to: number; query: string } | null => {
    const { $from, empty } = editor().state.selection;
    if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code || editor().isActive('link')) return null;
    const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '\ufffc');
    // An address of e-mail has letters before the sign, so it is left alone.
    const query = /(?:^|[\s(])@([\p{L}\d][\p{L}\d -]{1,40})$/u.exec(before)?.[1];
    return query === undefined ? null : { from: $from.pos - query.length - 1, to: $from.pos, query };
  };
  const hide = (): void => {
    if (!box.hidden) announce(editor().view.dom, null);
    box.hidden = true;
    found = [];
    index = 0;
    shown = null;
  };
  function draw(): void {
    const place = wanted();
    if (!place || !found.length) return hide();
    shown = place;
    box.replaceChildren(
      ...found.map((item, number) => {
        const button = Object.assign(document.createElement('button'), {
          type: 'button',
          id: `mention-${number}`,
          tabIndex: -1,
          onmousedown: (event: Event) => event.preventDefault(),
          onclick: () => pick(item),
        });
        button.setAttribute('role', 'option');
        button.setAttribute('aria-selected', String(number === index));
        button.append(item.label, Object.assign(document.createElement('small'), { textContent: item.detail }));
        return button;
      }),
    );
    box.hidden = false;
    announce(editor().view.dom, box, `mention-${index}`);
    const start = editor().view.coordsAtPos(place.from);
    box.style.left = `${Math.max(8, Math.min(start.left, innerWidth - box.offsetWidth - 8))}px`;
    box.style.top = `${start.bottom + box.offsetHeight + 8 > innerHeight ? start.top - box.offsetHeight - 8 : start.bottom + 8}px`;
  }
  function pick(item: Found): void {
    const [place, drawn] = [wanted(), shown];
    hide();
    // The list belongs to the words it was asked for, and only those are replaced.
    if (!place || place.query !== drawn?.query || place.from !== drawn.from) return;
    editor()
      .chain()
      .focus()
      .insertContentAt({ from: place.from, to: place.to }, [
        { type: 'text', text: item.label, marks: [{ type: 'link', attrs: { href: item.link } }] },
        { type: 'text', text: ' ' },
      ])
      .run();
  }
  return {
    refresh() {
      const place = wanted();
      if (!editor().isFocused || !place || place.query === dismissed) {
        asked = '';
        clearTimeout(timer);
        if (!place) dismissed = '';
        return hide();
      }
      if (place.query === asked) return draw();
      const query = (asked = place.query);
      hide();
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const answer = (await fetch(at(`/admin/api/posts?${new URLSearchParams({ q: query.trim() })}`)).then(
          (response) => (response.ok ? response.json() : null),
          () => null,
        )) as { items: Found[] } | null;
        // Only the answer to what is written now counts.
        if (query !== asked) return;
        found = (answer?.items ?? []).filter((item) => item.link).slice(0, 7);
        index = 0;
        draw();
      }, 180);
    },
    key(event) {
      if (box.hidden) return false;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        index = (index + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
        draw();
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        pick(found[index]);
        return true;
      }
      if (event.key === 'Escape') {
        dismissed = asked;
        hide();
        return true;
      }
      return false;
    },
  };
}
