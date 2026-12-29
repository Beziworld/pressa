import type { Editor } from '@tiptap/core';
import { h } from './dom';
import { linkForm, type Link } from './link-menu';
import type { Tools } from './setup';

export type Menu = ReturnType<typeof startMenu>;
/** The one menu of the editor, opened under the button it belongs to. */
export function startMenu(editor: Editor, pickMedia: Tools['pickMedia']) {
  const popup = h('div', { className: 'ed-menu', hidden: true });
  document.body.append(popup);
  let anchor: Element | null = null;
  const closeMenu = (): void => {
    popup.hidden = true;
    anchor?.setAttribute('aria-expanded', 'false');
    anchor = null;
  };
  function openMenu(button: Element, content: Node[]): void {
    if (anchor === button) return closeMenu();
    closeMenu();
    anchor = button;
    button.setAttribute('aria-expanded', 'true');
    popup.replaceChildren(...content);
    popup.hidden = false;
    // A shortcut may open the menu of a tool that is not on the screen; it then comes up at the caret.
    const box = button.getClientRects().length ? button.getBoundingClientRect() : editor.view.coordsAtPos(editor.state.selection.from);
    popup.style.left = `${Math.max(8, Math.min(box.left, innerWidth - popup.offsetWidth - 8))}px`;
    popup.style.top = `${box.bottom + popup.offsetHeight + 6 > innerHeight ? Math.max(8, box.top - popup.offsetHeight - 6) : box.bottom + 6}px`;
    popup.querySelector<HTMLElement>('input, button')?.focus();
  }
  const entry = (name: string, label: string, run: () => void, danger = false): HTMLButtonElement =>
    h(
      'button',
      {
        type: 'button',
        className: danger ? 'danger' : '',
        icon: name,
        onclick: () => {
          closeMenu();
          run();
        },
      },
      label,
    );
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as Element;
    if (!picking && !popup.hidden && !popup.contains(target) && !anchor?.contains(target)) closeMenu();
  });
  popup.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      editor.commands.focus();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const list = [...popup.querySelectorAll('button')];
      list.at((list.indexOf(document.activeElement as HTMLButtonElement) + (event.key === 'ArrowDown' ? 1 : -1)) % list.length)?.focus();
    }
  });

  /** The library is a window of its own, so the menu stays open under it and waits for the file. */
  let picking = false;
  const linkMenu = (button: Element, link: Link, save: (link: Link) => void): void =>
    openMenu(
      button,
      linkForm(link, {
        save: (next) => {
          closeMenu();
          save(next);
        },
        pickFile: async () => {
          picking = true;
          const [item] = await pickMedia('').finally(() => {
            picking = false;
          });
          return item?.url ?? '';
        },
      }),
    );
  return {
    openMenu,
    closeMenu,
    entry,
    linkMenu,
    /** The button whose menu is open. */
    owner: (): Element | null => (popup.hidden ? null : anchor),
  };
}
