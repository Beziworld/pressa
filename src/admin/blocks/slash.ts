import type { Editor } from '@tiptap/core';
import { t } from '../t';
import type { BlockInfo } from './catalog';
import { h } from './dom';
import { announce } from './mention';
import { matches } from './stock';

/** Blocks used lately stand first under the slash. They are a habit of one person at one computer, so they stay in the browser. */
const RECENT = 'pressa-recent-blocks';
export const recentFirst = <T extends { name: string }>(infos: T[], recent: string[]): T[] => [
  ...recent.flatMap((name) => infos.find((info) => info.name === name) ?? []),
  ...infos.filter((info) => !recent.includes(info.name)),
];
export const remember = (recent: string[], name: string): string[] => [name, ...recent.filter((one) => one !== name)].slice(0, 4);
const recentNames = (): string[] => {
  try {
    const kept = JSON.parse(localStorage.getItem(RECENT) ?? '[]');
    return Array.isArray(kept) ? kept.filter((name) => typeof name === 'string').slice(0, 4) : [];
  } catch {
    return [];
  }
};

/** The list of blocks opened by typing a slash in an empty paragraph. */
export function startSlash(editor: Editor, infos: BlockInfo[], insert: (html: string) => void) {
  const slashBox = h('div', { className: 'ed-menu ed-slash', hidden: true, role: 'listbox', 'aria-label': t('Bloki') });
  document.body.append(slashBox);
  const slash = {
    found: [] as BlockInfo[],
    index: 0,
    dismissed: false,
    refresh(): void {
      const { $from, empty } = editor.state.selection;
      const query =
        empty && $from.parent.type.name === 'paragraph' ? $from.parent.textContent.match(/^\/([\p{L}\d ]{0,24})$/u)?.[1] : undefined;
      if (query === undefined) this.dismissed = false;
      this.found =
        query === undefined || this.dismissed
          ? []
          : recentFirst(infos, query ? [] : recentNames())
              .filter((info) => matches(info, query))
              .slice(0, 8);
      this.index = Math.min(this.index, Math.max(0, this.found.length - 1));
      slashBox.hidden = !this.found.length;
      if (slashBox.hidden) {
        if (this.index >= 0 && editor.view.dom.getAttribute('aria-activedescendant')?.startsWith('slash-')) announce(editor.view.dom, null);
        this.index = 0;
        return;
      }
      slashBox.replaceChildren(
        ...this.found.map((info, index) =>
          h(
            'button',
            {
              type: 'button',
              id: `slash-${index}`,
              tabIndex: -1,
              icon: info.icon,
              role: 'option',
              'aria-selected': String(index === this.index),
              onmousedown: (event: Event) => event.preventDefault(),
              onclick: () => this.pick(info),
            },
            info.label,
          ),
        ),
      );
      announce(editor.view.dom, slashBox, `slash-${this.index}`);
      const box = editor.view.coordsAtPos($from.pos);
      slashBox.style.left = `${Math.min(box.left, innerWidth - 270)}px`;
      slashBox.style.top = `${box.bottom + slashBox.offsetHeight + 8 > innerHeight ? box.top - slashBox.offsetHeight - 8 : box.bottom + 8}px`;
    },
    pick(info: BlockInfo): void {
      const { $from } = editor.state.selection;
      editor.commands.deleteRange({ from: $from.start(), to: $from.end() });
      insert(info.html);
      try {
        localStorage.setItem(RECENT, JSON.stringify(remember(recentNames(), info.name)));
      } catch {
        /* Without storage the usual order stays. */
      }
    },
    key(event: KeyboardEvent): boolean {
      if (slashBox.hidden) return false;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        this.index = (this.index + (event.key === 'ArrowDown' ? 1 : -1) + this.found.length) % this.found.length;
        this.refresh();
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        this.pick(this.found[this.index]);
        return true;
      }
      if (event.key === 'Escape') {
        this.dismissed = true;
        this.refresh();
        return true;
      }
      return false;
    },
  };
  return slash;
}
