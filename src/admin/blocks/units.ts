import type { Node as Block } from '@tiptap/pm/model';
import { NodeSelection, type EditorState } from '@tiptap/pm/state';
import { BLOCKS } from './nodes';

export interface Unit {
  node: Block;
  pos: number;
}

/** Nodes whose inner paragraphs belong to the block itself. */
export const CLOSED = new Set(['bulletList', 'orderedList', 'blockquote', 'table', 'codeBlock']);
/** The blocks around the caret, from the outermost one to the one in use. */
export const units = (state: EditorState): Unit[] => {
  const { selection } = state;
  const { $from } = selection;
  const path: Unit[] = [];
  for (let depth = 1; depth <= $from.depth; depth++) {
    const node = $from.node(depth);
    if (!BLOCKS.includes(node.type.name)) continue;
    path.push({ node, pos: $from.before(depth) });
    if (CLOSED.has(node.type.name)) return path;
  }
  if (selection instanceof NodeSelection && BLOCKS.includes(selection.node.type.name))
    path.push({ node: selection.node, pos: selection.from });
  return path;
};
export const current = (state: EditorState): Unit | undefined => units(state).at(-1);
