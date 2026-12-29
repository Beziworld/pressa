import { fill } from '../trusted.ts';
import type { Editor } from '@tiptap/core';
import { DOMParser } from '@tiptap/pm/model';
import { NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { t } from '../t';
import { PARTS } from './catalog';
import { Blocks, repeat, shift, stretch } from './many';
import { current, units } from './units';

export type Actions = ReturnType<typeof startActions>;
/** What can be done with whole blocks. */
export function startActions(editor: Editor) {
  const select = (pos: number): void => {
    const node = editor.state.doc.nodeAt(pos);
    if (!node) return;
    const selection =
      node.isAtom || !node.isTextblock
        ? NodeSelection.create(editor.state.doc, pos)
        : TextSelection.near(editor.state.doc.resolve(pos + 1));
    editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView());
    editor.view.focus();
  };
  /** Places HTML at the given spot, or after the current block, or instead of it when it is an empty paragraph. */
  function insert(html: string, spot?: number): void {
    const unit = current(editor.state);
    const { doc } = editor.state;
    let from = doc.content.size;
    let to = from;
    if (spot !== undefined) from = to = spot;
    else if (editor.state.selection instanceof Blocks) from = to = editor.state.selection.to;
    else if (unit) {
      const path = units(editor.state).filter(({ node }) => !(node.type.name in PARTS));
      const host = unit.node.type.name === 'column' ? { pos: unit.pos + 1, node: null } : (path.at(-1) ?? unit);
      if (!host.node) from = to = unit.pos + unit.node.nodeSize - 1;
      else if (host.node.type.name === 'paragraph' && !host.node.content.size) {
        from = host.pos;
        to = host.pos + host.node.nodeSize;
      } else from = to = host.pos + host.node.nodeSize;
    }
    const holder = document.createElement('div');
    fill(holder, html);
    const tr = editor.state.tr.replaceWith(from, to, DOMParser.fromSchema(editor.schema).parse(holder).content);
    const node = tr.doc.nodeAt(from);
    if (node)
      tr.setSelection(
        node.isAtom || node.type.name === 'image' ? NodeSelection.create(tr.doc, from) : TextSelection.near(tr.doc.resolve(from + 1)),
      );
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  }
  /** Carries out what concerns several chosen blocks; tells whether there were any. */
  const together = (change: Transaction | null): boolean => {
    if (change) {
      editor.view.dispatch(change);
      editor.view.focus();
    }
    return !!change;
  };
  function move(step: -1 | 1): void {
    if (editor.state.selection instanceof Blocks) return void together(shift(editor.state, step));
    const unit = current(editor.state);
    if (!unit) return;
    const { state } = editor;
    const $pos = state.doc.resolve(unit.pos);
    const target = $pos.index() + step;
    if (target < 0 || target >= $pos.parent.childCount) return;
    const sibling = $pos.parent.child(target);
    const at = step < 0 ? unit.pos - sibling.nodeSize : unit.pos + sibling.nodeSize;
    const tr = state.tr.delete(unit.pos, unit.pos + unit.node.nodeSize).insert(at, unit.node);
    const offset = state.selection.from - unit.pos;
    tr.setSelection(
      state.selection instanceof NodeSelection
        ? NodeSelection.create(tr.doc, at + offset)
        : TextSelection.near(tr.doc.resolve(at + offset)),
    );
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  }
  const remove = (): void => {
    if (editor.state.selection instanceof Blocks) return void together(editor.state.tr.deleteSelection());
    const unit = current(editor.state);
    if (!unit) return;
    let { pos, node } = unit;
    for (
      let $pos = editor.state.doc.resolve(pos);
      $pos.parent.childCount === 1 && $pos.depth && ['columns', 'column', 'buttons'].includes($pos.parent.type.name);
      $pos = editor.state.doc.resolve(pos)
    ) {
      node = $pos.parent;
      pos = $pos.before();
    }
    editor
      .chain()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .focus()
      .run();
  };
  const duplicate = (): void => {
    if (together(repeat(editor.state))) return;
    const unit = current(editor.state);
    if (unit) {
      const at = unit.pos + unit.node.nodeSize;
      editor.view.dispatch(editor.state.tr.insert(at, unit.node));
      select(at);
    }
  };
  const addNear = (before: boolean): void => {
    const unit = current(editor.state);
    if (!unit) return;
    const { paragraph, column, button } = editor.schema.nodes;
    const fresh =
      unit.node.type.name === 'column' ? column.createAndFill()! : unit.node.type.name === 'button' ? button.create() : paragraph.create();
    const at = before ? unit.pos : unit.pos + unit.node.nodeSize;
    const tr = editor.state.tr.insert(at, fresh);
    editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1))));
    editor.view.focus();
  };
  /** Chooses the current block as a whole, and with another turn the one it stands in. */
  const whole = (): void => {
    const { selection, doc } = editor.state;
    const unit = units(editor.state).at(selection instanceof NodeSelection && !selection.node.isInline ? -2 : -1);
    if (unit) together(editor.state.tr.setSelection(NodeSelection.create(doc, unit.pos)));
  };
  const more_ = (): void => {
    const { selection } = editor.state;
    if (!(selection instanceof Blocks || (selection instanceof NodeSelection && !selection.node.isInline))) whole();
    together(stretch(editor.state, 1));
  };
  const group = (): void => {
    const { selection } = editor.state;
    if (selection instanceof Blocks) {
      const { from, to } = selection;
      editor.view.dispatch(
        editor.state.tr.replaceWith(from, to, editor.schema.nodes.group.create({ bg: 'band', pad: 'm' }, selection.content().content)),
      );
      return select(from);
    }
    const unit = current(editor.state);
    if (unit) {
      const { group: type } = editor.schema.nodes;
      editor.view.dispatch(
        editor.state.tr.replaceWith(unit.pos, unit.pos + unit.node.nodeSize, type.create({ bg: 'band', pad: 'm' }, unit.node)),
      );
      select(unit.pos);
    }
  };
  const ungroup = (): void => {
    const unit = current(editor.state);
    if (unit) editor.view.dispatch(editor.state.tr.replaceWith(unit.pos, unit.pos + unit.node.nodeSize, unit.node.content));
    editor.view.focus();
  };
  const set = (attributes: Record<string, any>): void => {
    const unit = current(editor.state);
    if (!unit) return;
    const tr = editor.state.tr;
    for (const [name, value] of Object.entries(attributes)) tr.setNodeAttribute(unit.pos, name, value);
    if (editor.state.selection instanceof NodeSelection) tr.setSelection(NodeSelection.create(tr.doc, unit.pos));
    editor.view.dispatch(tr);
  };
  const turnInto: { label: string; icon: string; run: () => void }[] = [
    { label: t('Akapit'), icon: 'paragraph', run: () => editor.chain().focus().clearNodes().setParagraph().run() },
    ...([2, 3, 4] as const).map((level) => ({
      label: t('Nagłówek {level}', { level }),
      icon: `h${level}`,
      run: () => void editor.chain().focus().clearNodes().setHeading({ level }).run(),
    })),
    { label: t('Lista'), icon: 'list', run: () => editor.chain().focus().clearNodes().toggleBulletList().run() },
    { label: t('Lista numerowana'), icon: 'ordered', run: () => editor.chain().focus().clearNodes().toggleOrderedList().run() },
    { label: t('Cytat'), icon: 'quote', run: () => editor.chain().focus().clearNodes().toggleBlockquote().run() },
    { label: t('Kod'), icon: 'code', run: () => editor.chain().focus().clearNodes().toggleCodeBlock().run() },
  ];
  return { select, insert, together, move, remove, duplicate, addNear, whole, more: more_, group, ungroup, set, turnInto };
}
