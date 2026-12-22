import { Extension } from '@tiptap/core';
import type { Node as Block } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/** The most text next to a picture, the same as on the site. */
const MOST = 700;
/** Pictures with a text around them and the paragraphs that stand next to them, by the rule the site draws them with. */
export function flowing(doc: Block): { from: number; to: number; first: boolean }[] {
  const found: { from: number; to: number; first: boolean }[] = [];
  const look = (parent: Block, start: number): void => {
    let room = -1;
    let first = false;
    parent.forEach((node, offset) => {
      const from = start + offset;
      const to = from + node.nodeSize;
      if (node.type.name === 'image' && node.attrs.wrap) {
        // Without a paragraph next to it the site does not let the picture float either.
        const next = parent.maybeChild(parent.childCount ? indexAt(parent, offset) + 1 : 0);
        room = next?.type.name === 'paragraph' ? MOST : -1;
        first = true;
        if (room >= 0) found.push({ from, to, first: false });
      } else if (node.type.name === 'paragraph' && room >= 0) { found.push({ from, to, first }); first = false; room -= node.textContent.length; } else room = -1;
      if (!node.isTextblock && !node.isAtom) look(node, from + 1);
    });
  };
  look(doc, 0);
  return found;
}
const indexAt = (parent: Block, wanted: number): number => { let index = 0; parent.forEach((_, offset, at) => { if (offset === wanted) index = at; }); return index; };
export const Flow = Extension.create({
  name: 'flow',
  addProseMirrorPlugins: () => [new Plugin<DecorationSet>({
    state: {
      init: (_, { doc }) => draw(doc),
      apply: (tr, set) => (tr.docChanged ? draw(tr.doc) : set),
    },
    props: { decorations(state) { return this.getState(state); } },
  })],
});
const draw = (doc: Block): DecorationSet => DecorationSet.create(doc, flowing(doc).map(({ from, to, first }) => Decoration.node(from, to, { class: first ? 'in-flow is-first' : 'in-flow' })));
