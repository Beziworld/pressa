import type { Editor } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { t } from '../t';
import type { Actions } from './actions';
import { carry } from './carry';
import { PARTS, type BlockInfo } from './catalog';
import { $, h, tool } from './dom';
import { startGaps } from './gaps';
import { Blocks } from './many';
import { linkOf } from './link-menu';
import type { Menu } from './menu';
import type { Tools } from './setup';
import { signs } from './signs';
import { matches, type Stock } from './stock';
import { changeColumn, growCells } from './table';
import { CLOSED, current, units, type Unit } from './units';

export type Bar = ReturnType<typeof startBar>;
/** The tools that stand over the block in use. */
export function startBar(
  editor: Editor,
  {
    tools,
    stock,
    actions,
    menu,
    scroller,
    mount,
    patterns,
  }: {
    tools: Tools;
    stock: Stock;
    actions: Actions;
    menu: Menu;
    scroller: HTMLElement;
    mount: HTMLElement;
    patterns: { save: (button: Element) => void; detach: (unit: Unit) => Promise<void> };
  },
) {
  const { infos, about } = stock;
  const { select, insert, together, move, remove, duplicate, addNear, more: more_, group, ungroup, set, turnInto } = actions;
  const { openMenu, closeMenu, entry, linkMenu } = menu;
  const bar = h('div', { className: 'ed-bar', role: 'toolbar', 'aria-label': t('Narzędzia bloku'), hidden: true });
  /** The place between blocks a list was opened for. Others may write above it in the meantime. */
  let spot = 0;
  editor.on('transaction', ({ transaction }) => {
    spot = transaction.mapping.map(spot);
  });
  function chooseBlock(button: Element, at: number): void {
    spot = at;
    const search = h('input', { type: 'search', placeholder: t('Szukaj bloku'), 'aria-label': t('Szukaj bloku') });
    const list = h('div', { className: 'ed-found' });
    const put = (info: BlockInfo): void => {
      closeMenu();
      insert(info.html, spot);
    };
    const found = (): BlockInfo[] => infos.filter((info) => matches(info, search.value));
    const draw = (): void => {
      const items = found();
      list.replaceChildren(
        ...(items.length
          ? items.map((info) => h('button', { type: 'button', icon: info.icon, onclick: () => put(info) }, info.label))
          : [h('p', { className: 'muted' }, t('Nie ma takiego bloku.'))]),
      );
    };
    search.oninput = draw;
    search.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const [info] = found();
        if (info) put(info);
      }
    };
    draw();
    openMenu(button, [h('div', { className: 'ed-seek' }, search), list]);
  }
  const gaps = startGaps(editor, {
    stage: $('.ed-stage'),
    closed: (node) => CLOSED.has(node.type.name),
    busy: () => !!menu.owner()?.closest('.ed-gap'),
    choose: chooseBlock,
  });
  $('.ed-stage').append(bar);
  bar.addEventListener('mousedown', (event) => {
    if (!(event.target as Element).closest('.grip, input')) event.preventDefault();
  });
  const divider = (): HTMLElement => h('i', { className: 'ed-divider' });
  const mark = (name: string, label: string, type: string): HTMLButtonElement =>
    tool(name, label, () => editor.chain().focus().toggleMark(type).run(), editor.isActive(type));

  /** A footnote where the caret is, or the one that is chosen. */
  function footnote(): HTMLButtonElement {
    const button = tool('notes', t('Przypis'), () => editNote(button));
    return button;
  }
  function editNote(button: Element): void {
    const { selection } = editor.state;
    const present =
      selection instanceof NodeSelection && selection.node.type.name === 'footnote' ? (selection.node.attrs.text as string) : '';
    const input = h('textarea', {
      value: present,
      rows: 3,
      placeholder: t('Treść przypisu, także z adresem źródła'),
      'aria-label': t('Treść przypisu'),
    });
    const done = (value: string): void => {
      closeMenu();
      const chain = editor.chain().focus();
      if (value.trim()) chain.insertContent({ type: 'footnote', attrs: { text: value.trim() } }).run();
      else if (present) chain.deleteSelection().run();
    };
    openMenu(button, [
      h(
        'div',
        { className: 'ed-link ed-note' },
        input,
        h('button', { type: 'button', className: 'primary', onclick: () => done(input.value) }, t('Zapisz')),
        ...(present ? [h('button', { type: 'button', className: 'plain', onclick: () => done('') }, t('Usuń'))] : []),
      ),
    ]);
    input.focus();
  }
  mount.addEventListener('dblclick', (event) => {
    const mark = (event.target as Element).closest('sup.note');
    if (mark) editNote(mark);
  });

  /** Special characters and emoji, put where the caret is. */
  function sign(): HTMLButtonElement {
    const button: HTMLButtonElement = tool('sign', t('Znaki specjalne i emoji'), () =>
      openMenu(
        button,
        signs((text) => {
          closeMenu();
          editor.chain().focus().insertContent({ type: 'text', text }).run();
        }),
      ),
    );
    return button;
  }
  /** Tools for several blocks at once. */
  function drawMany(selection: Blocks): void {
    const count = selection.$to.index() - selection.$from.index();
    const { parent } = selection.$from;
    const grip = h('button', {
      type: 'button',
      className: 'tool grip',
      icon: 'grip',
      'aria-label': t('Przeciągnij'),
      'data-tip': t('Przeciągnij'),
      draggable: true,
    });
    grip.addEventListener('dragstart', (event) => {
      event.dataTransfer!.setData('text/html', '<p></p>');
      event.dataTransfer!.effectAllowed = 'move';
      event.dataTransfer!.setDragImage(editor.view.nodeDOM(selection.from) as HTMLElement, 0, 0);
      editor.view.dragging = { slice: selection.content(), move: true };
    });
    grip.addEventListener('dragend', () => {
      editor.view.dragging = null;
    });
    const groups = parent.canReplaceWith(selection.$from.index(), selection.$to.index(), editor.schema.nodes.group);
    const more = h('button', {
      type: 'button',
      className: 'tool',
      icon: 'more',
      'aria-label': t('Więcej'),
      'data-tip': t('Więcej'),
      onclick: () =>
        openMenu(more, [
          entry('copy', t('Kopiuj'), () => {
            editor.view.focus();
            document.execCommand('copy');
          }),
          entry('copy', t('Powiel'), duplicate),
          ...(groups ? [entry('group', t('Zgrupuj'), group)] : []),
          entry('trash', t('Usuń'), remove, true),
        ]),
    });
    bar.replaceChildren(
      h('span', { className: 'ed-count', role: 'status' }, t('Bloki: {count}', { count })),
      grip,
      tool('up', t('Przesuń w górę'), () => move(-1)),
      tool('down', t('Przesuń w dół'), () => move(1)),
      divider(),
      tool('plus', t('Zaznacz też następny blok'), more_),
      more,
    );
  }
  function drawBar(unit: Unit): void {
    const { node, pos } = unit;
    const name = node.type.name;
    const info = about(node);
    const path = units(editor.state);
    const parts: Node[] = [];
    if (path.length > 1)
      parts.push(
        tool('up', t('Zaznacz: {label}', { label: about(path.at(-2)!.node).label }), () => select(path.at(-2)!.pos)),
        divider(),
      );
    const convertible = ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock'].includes(name);
    const kind = h('button', {
      type: 'button',
      className: 'tool kind',
      icon: name === 'heading' ? `h${node.attrs.level}` : info.icon,
      'aria-label': `${info.label}${convertible ? t(', zmień rodzaj') : ''}`,
      'data-tip': info.label,
      disabled: !convertible,
      onclick: () =>
        openMenu(
          kind,
          turnInto.map((item) => entry(item.icon, item.label, item.run)),
        ),
    });
    const grip = h('button', {
      type: 'button',
      className: 'tool grip',
      icon: 'grip',
      'aria-label': t('Zaznacz cały blok albo przeciągnij'),
      'data-tip': t('Zaznacz cały blok albo przeciągnij'),
      draggable: true,
    });
    grip.addEventListener('dragstart', (event) => {
      const selection = NodeSelection.create(editor.state.doc, pos);
      editor.view.dispatch(editor.state.tr.setSelection(selection));
      event.dataTransfer!.setData('text/html', '<p></p>');
      event.dataTransfer!.effectAllowed = 'move';
      const dom = editor.view.nodeDOM(pos) as HTMLElement;
      event.dataTransfer!.setDragImage(dom, 0, 0);
      editor.view.dragging = { slice: new Slice(Fragment.from(node), 0, 0), move: true };
    });
    carry(editor, grip, pos, { scroller, stage: $('.ed-stage') });
    grip.addEventListener('dragend', () => {
      editor.view.dragging = null;
    });
    grip.addEventListener('click', () => together(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos))));
    parts.push(
      kind,
      grip,
      tool('up', t('Przesuń w górę'), () => move(-1)),
      tool('down', t('Przesuń w dół'), () => move(1)),
    );
    if (['paragraph', 'heading', 'image', 'cover', 'buttons', 'group'].includes(name)) {
      const align = h('button', {
        type: 'button',
        className: 'tool',
        icon: `align-${node.attrs.align ?? 'left'}`,
        'aria-label': t('Wyrównanie'),
        'data-tip': t('Wyrównanie'),
        onclick: () =>
          openMenu(align, [
            entry('align-left', t('Do lewej'), () => set({ align: null })),
            entry('align-center', t('Do środka'), () => set({ align: 'center' })),
            entry('align-right', t('Do prawej'), () => set({ align: 'right' })),
          ]),
      });
      parts.push(divider(), align);
    }
    if (
      ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'table', 'image'].includes(name) &&
      !(editor.state.selection instanceof NodeSelection)
    ) {
      const link = tool('link', t('Odnośnik (Ctrl+K)'), () => editLink(link), editor.isActive('link'));
      link.dataset.link = '';
      parts.push(
        divider(),
        mark('bold', t('Pogrubienie'), 'bold'),
        mark('italic', t('Kursywa'), 'italic'),
        mark('underline', t('Podkreślenie'), 'underline'),
        mark('strike', t('Przekreślenie'), 'strike'),
        mark('code', t('Kod w tekście'), 'code'),
        link,
        footnote(),
        sign(),
      );
    }
    const swap = (kindOf: string): HTMLButtonElement =>
      h(
        'button',
        {
          type: 'button',
          className: 'tool text',
          onclick: async () => {
            const [item] = await tools.pickMedia(kindOf);
            if (item?.url) set({ src: item.url, alt: item.label });
          },
        },
        node.attrs.src ? t('Zmień') : t('Wybierz obraz'),
      );
    if (['image', 'cover', 'mediaText'].includes(name)) parts.push(divider(), swap('image/'));
    if (name === 'gallery')
      parts.push(
        divider(),
        h(
          'button',
          {
            type: 'button',
            className: 'tool text',
            onclick: async () => {
              const items = await tools.pickMedia('image/', true);
              if (items.length)
                set({
                  images: [...node.attrs.images, ...items.filter((item) => item.url).map((item) => ({ src: item.url, alt: item.label }))],
                });
            },
          },
          t('Dodaj obrazy'),
        ),
      );
    if (name === 'button') {
      const link = tool(
        'link',
        t('Adres przycisku'),
        () => linkMenu(link, linkOf(node.attrs), (next) => set({ ...next })),
        !!node.attrs.href,
      );
      parts.push(divider(), link);
    }
    if (name === 'buttons' || name === 'button')
      parts.push(
        h(
          'button',
          {
            type: 'button',
            className: 'tool text',
            onclick: () => {
              const host = name === 'button' ? path.at(-2)! : unit;
              const at = host.pos + host.node.nodeSize - 1;
              const tr = editor.state.tr.insert(at, editor.schema.nodes.button.create());
              editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)));
              editor.view.focus();
            },
          },
          t('Dodaj przycisk'),
        ),
      );
    if (name === 'columns' || name === 'column')
      parts.push(
        divider(),
        h(
          'button',
          {
            type: 'button',
            className: 'tool text',
            onclick: () => {
              const host = name === 'column' ? path.at(-2)! : unit;
              if (host.node.childCount < 6)
                editor.view.dispatch(
                  editor.state.tr.insert(host.pos + host.node.nodeSize - 1, editor.schema.nodes.column.createAndFill()!),
                );
            },
          },
          t('Dodaj kolumnę'),
        ),
      );
    const host = path.find((item) => item.node.type.name === 'faq');
    if (host)
      parts.push(
        divider(),
        h(
          'button',
          {
            type: 'button',
            className: 'tool text',
            onclick: () => {
              const at = host.pos + host.node.nodeSize - 1;
              const tr = editor.state.tr.insert(at, editor.schema.nodes.details.createAndFill()!);
              editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2))));
              editor.view.focus();
            },
          },
          t('Dodaj pytanie'),
        ),
      );
    if (name === 'table') {
      const cells = h(
        'button',
        {
          type: 'button',
          className: 'tool text',
          onclick: () =>
            openMenu(cells, [
              entry('plus', t('Wiersz powyżej'), () => editor.chain().focus().addRowBefore().run()),
              entry('plus', t('Wiersz poniżej'), () => editor.chain().focus().addRowAfter().run()),
              entry('plus', t('Kolumna po lewej'), () => changeColumn(editor, 'before')),
              entry('plus', t('Kolumna po prawej'), () => changeColumn(editor, 'after')),
              entry('table', t('Wiersz nagłówka'), () => editor.chain().focus().toggleHeaderRow().run()),
              entry('table', t('Kolumna nagłówkowa'), () => editor.chain().focus().toggleHeaderColumn().run()),
              entry('right', t('Zaznacz komórki w prawo'), () => growCells(editor, 'right')),
              entry('down', t('Zaznacz komórki w dół'), () => growCells(editor, 'down')),
              entry('group', t('Scal lub podziel komórki'), () => editor.chain().focus().mergeOrSplit().run()),
              entry('trash', t('Usuń wiersz'), () => editor.chain().focus().deleteRow().run(), true),
              entry('trash', t('Usuń kolumnę'), () => changeColumn(editor, 'delete'), true),
            ]),
        },
        t('Komórki'),
      );
      parts.push(cells);
    }
    const more = h('button', {
      type: 'button',
      className: 'tool',
      icon: 'more',
      'aria-label': t('Więcej'),
      'data-tip': t('Więcej'),
      onclick: () =>
        openMenu(more, [
          entry('copy', t('Powiel'), duplicate),
          entry('up', t('Dodaj przed'), () => addNear(true)),
          entry('down', t('Dodaj po'), () => addNear(false)),
          entry('plus', t('Zaznacz też następny blok'), more_),
          ...(name in PARTS
            ? []
            : unit.node.attrs.block === 'pattern'
              ? [entry('blocks', t('Zamień na zwykłe bloki'), () => void patterns.detach(unit))]
              : [entry('blocks', t('Zapisz jako wzór'), () => patterns.save(more))]),
          ...(['group', 'callout', 'cover', 'howto', 'timeline'].includes(name)
            ? [entry('group', t('Rozgrupuj'), ungroup)]
            : name in PARTS
              ? []
              : [entry('group', t('Zgrupuj'), group)]),
          entry('trash', t('Usuń'), remove, true),
        ]),
    });
    parts.push(divider(), more);
    bar.replaceChildren(...parts);
  }
  const editLink = (button: Element): void =>
    linkMenu(button, linkOf(editor.getAttributes('link')), ({ href, blank, rel }) => {
      const attrs = { href, target: blank ? '_blank' : null, rel: rel || null };
      const chain = editor.chain().focus().extendMarkRange('link');
      if (!href) chain.unsetLink().run();
      else if (editor.state.selection.empty && !editor.isActive('link'))
        chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs }] }).run();
      else chain.setLink(attrs).run();
    });
  let used = false;
  function place(): void {
    const { selection } = editor.state;
    const unit =
      selection instanceof Blocks
        ? { pos: selection.from, last: selection.to - selection.$to.nodeBefore!.nodeSize, size: selection.to - selection.from }
        : ((one) => one && { pos: one.pos, last: one.pos, size: one.node.nodeSize })(current(editor.state));
    const dom = unit && (editor.view.nodeDOM(unit.pos) as HTMLElement | null);
    bar.hidden = !used || !dom?.getBoundingClientRect || mount.hidden;
    if (bar.hidden) return void gaps.around(null);
    const base = $('.ed-stage').getBoundingClientRect();
    const box = dom!.getBoundingClientRect();
    const bottom = (editor.view.nodeDOM(unit!.last) as HTMLElement).getBoundingClientRect().bottom;
    const view = scroller.getBoundingClientRect();
    // A block that has been scrolled away takes its tools along.
    if (bottom < view.top - 8 || box.top > view.bottom) {
      bar.hidden = true;
      return void gaps.around(null);
    }
    // The line above the block stays free, so the tools stand a little higher over it.
    const room = editor.isEditable && gaps.around(unit!.pos, unit!.size) ? 30 : 10;
    bar.style.top = `${Math.min(Math.max(box.top - bar.offsetHeight - room, view.top + 8), Math.max(bottom, view.top) + 8) - base.top}px`;
    bar.style.left = `${Math.max(8, Math.min(box.left - base.left, base.width - bar.offsetWidth - 8))}px`;
  }

  /** Opens the list of blocks at the first or the last line around the block. The lines are drawn a frame after the cursor moves, so they are put in place first. */
  function addBeside(end: 0 | -1): void {
    place();
    [...document.querySelectorAll<HTMLElement>('.ed-gap:not([hidden], [aria-hidden]) .ed-add')].at(end)?.click();
  }
  editor.on('focus', () => {
    used = true;
    $('.ed-stage').classList.add('is-used');
  });
  return { bar, drawBar, drawMany, place, addBeside, mark, editLink, editNote, used: () => used };
}
