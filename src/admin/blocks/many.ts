import { Slice, type Node as Block, type ResolvedPos } from '@tiptap/pm/model';
import { NodeSelection, Plugin, Selection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Mappable } from '@tiptap/pm/transform';

const fits = ($anchor: ResolvedPos, $head: ResolvedPos): boolean =>
  $anchor.pos !== $head.pos && $anchor.sameParent($head) && !$anchor.parent.inlineContent;

/** A choice of whole blocks that stand one after another in the same place. The head is the end that moves. */
export class Blocks extends Selection {
  override visible = false;
  map(doc: Block, mapping: Mappable): Selection {
    const [$anchor, $head] = [doc.resolve(mapping.map(this.anchor)), doc.resolve(mapping.map(this.head))];
    return fits($anchor, $head) ? new Blocks($anchor, $head) : Selection.near($head);
  }
  override content(): Slice {
    return this.$from.doc.slice(this.from, this.to);
  }
  eq(other: Selection): boolean {
    return other instanceof Blocks && other.anchor === this.anchor && other.head === this.head;
  }
  toJSON(): { type: string; anchor: number; head: number } {
    return { type: 'blocks', anchor: this.anchor, head: this.head };
  }
  static override fromJSON(doc: Block, json: { anchor: number; head: number }): Selection {
    const [$anchor, $head] = [doc.resolve(json.anchor), doc.resolve(json.head)];
    return fits($anchor, $head) ? new Blocks($anchor, $head) : Selection.near($head);
  }
}
Selection.jsonID('blocks', Blocks);

/** Where the choice is among its siblings: the block it has started from and the one it has reached. */
function span(selection: Selection): { $at: ResolvedPos; start: number; end: number } | null {
  const { $from, $to } = selection;
  if (selection instanceof NodeSelection) return selection.node.isInline ? null : { $at: $from, start: $from.index(), end: $from.index() };
  if (!(selection instanceof Blocks)) return null;
  const [first, last] = [$from.index(), $to.index() - 1];
  return selection.head > selection.anchor ? { $at: $from, start: first, end: last } : { $at: $from, start: last, end: first };
}
/** Chooses the blocks from one to another; one alone is an ordinary choice of a block. */
export function choice(doc: Block, $at: ResolvedPos, start: number, end: number): Selection {
  if (start === end) return NodeSelection.create(doc, $at.posAtIndex(start));
  const edge = (index: number): ResolvedPos => doc.resolve($at.posAtIndex(index));
  return start < end ? new Blocks(edge(start), edge(end + 1)) : new Blocks(edge(start + 1), edge(end));
}
/** Takes one more block into the choice, or lets the last one go. */
export function stretch(state: EditorState, step: -1 | 1): Transaction | null {
  const now = span(state.selection);
  if (!now) return null;
  const end = now.end + step;
  return end < 0 || end >= now.$at.parent.childCount
    ? state.tr
    : state.tr.setSelection(choice(state.doc, now.$at, now.start, end)).scrollIntoView();
}
export function shift(state: EditorState, step: -1 | 1): Transaction | null {
  const { selection } = state;
  if (!(selection instanceof Blocks)) return null;
  const { $from, $to, from, to } = selection;
  const other = step < 0 ? $from.nodeBefore : $to.nodeAfter;
  if (!other) return null;
  const at = step < 0 ? from - other.nodeSize : from + other.nodeSize;
  const tr = state.tr.delete(from, to).insert(at, selection.content().content);
  return tr.setSelection(new Blocks(tr.doc.resolve(at), tr.doc.resolve(at + to - from))).scrollIntoView();
}
export function repeat(state: EditorState): Transaction | null {
  const { selection } = state;
  if (!(selection instanceof Blocks)) return null;
  const tr = state.tr.insert(selection.to, selection.content().content);
  return tr
    .setSelection(new Blocks(tr.doc.resolve(selection.to), tr.doc.resolve(selection.to + selection.to - selection.from)))
    .scrollIntoView();
}

/** Shows the chosen blocks and lets Shift reach further, with the arrows as well as with a click. */
export const manyBlocks = (): Plugin =>
  new Plugin({
    props: {
      decorations: ({ doc, selection }) => {
        if (!(selection instanceof Blocks)) return null;
        const marks: Decoration[] = [];
        for (let index = selection.$from.index(); index < selection.$to.index(); index++) {
          const start = selection.$from.posAtIndex(index);
          marks.push(Decoration.node(start, start + selection.$from.parent.child(index).nodeSize, { class: 'is-chosen' }));
        }
        return DecorationSet.create(doc, marks);
      },
      handleKeyDown: (view, event) => {
        if (!event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key))
          return false;
        const tr = stretch(view.state, event.key === 'ArrowUp' ? -1 : 1);
        if (tr) view.dispatch(tr);
        return !!tr;
      },
      handleDOMEvents: {
        mousedown: (view, event) => {
          const now = event.shiftKey && event.button === 0 ? span(view.state.selection) : null;
          const hit = now && view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (!now || !hit) return false;
          const { doc } = view.state;
          const $hit = doc.resolve(hit.inside >= 0 && doc.nodeAt(hit.inside)?.isAtom ? hit.inside : hit.pos);
          const depth = now.$at.depth;
          if ($hit.depth < depth || $hit.start(depth) !== now.$at.start(depth)) return false;
          event.preventDefault();
          view.dispatch(
            view.state.tr.setSelection(choice(doc, now.$at, now.start, Math.min($hit.index(depth), now.$at.parent.childCount - 1))),
          );
          view.focus();
          return true;
        },
      },
    },
  });
