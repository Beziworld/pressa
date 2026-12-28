import type { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';

interface Place {
  at: number;
  top: number;
  left: number;
  width: number;
}
/** Moves a block with a finger or a pen; a mouse has dragging of its own. The block goes where the line shows. */
export function carry(
  editor: Editor,
  grip: HTMLElement,
  pos: number,
  { scroller, stage }: { scroller: HTMLElement; stage: HTMLElement },
): void {
  grip.addEventListener('pointerdown', (down) => {
    if (down.pointerType === 'mouse' || !down.isPrimary) return;
    down.preventDefault();
    const node = editor.state.doc.nodeAt(pos);
    if (!node) return;
    const { doc } = editor.state;
    const $from = doc.resolve(pos);
    // A column or an answer always holds something, so its only block stays.
    if ($from.parent.childCount === 1 && $from.depth && !$from.node(-1).canReplace($from.index(-1), $from.index(-1) + 1)) return;
    const line = stage.appendChild(Object.assign(document.createElement('i'), { className: 'ed-drop', hidden: true }));
    const dom = editor.view.nodeDOM(pos) as HTMLElement;
    let place: Place | null = null;
    let [x, y] = [down.clientX, down.clientY];
    let frame = 0;
    let moved = false;
    /** The nearest gap under the finger in which this block may stand. */
    const find = (): Place | null => {
      const box = editor.view.dom.getBoundingClientRect();
      const hit = editor.view.posAtCoords({
        left: Math.min(Math.max(x, box.left + 24), box.right - 24),
        top: Math.min(Math.max(y, box.top + 2), box.bottom - 2),
      });
      if (!hit) return null;
      const $hit = doc.resolve(hit.inside >= 0 && doc.nodeAt(hit.inside)?.isAtom ? hit.inside : hit.pos);
      for (let depth = $hit.depth; depth >= 0; depth--) {
        const parent = $hit.node(depth);
        if (parent.isTextblock) continue;
        const index = Math.min($hit.index(depth), parent.childCount - 1);
        if (index < 0) continue;
        const start = $hit.posAtIndex(index, depth);
        const here = editor.view.nodeDOM(start);
        if (!(here instanceof HTMLElement)) continue;
        const target = here.getBoundingClientRect();
        const after = y > target.top + target.height / 2;
        const gap = index + Number(after);
        if (!parent.canReplaceWith(gap, gap, node.type)) continue;
        const at = after ? start + parent.child(index).nodeSize : start;
        // Inside of itself there is nowhere to go, and next to itself nothing would change.
        if (at >= pos && at <= pos + node.nodeSize) return null;
        const base = stage.getBoundingClientRect();
        return { at, top: (after ? target.bottom : target.top) - base.top, left: target.left - base.left, width: target.width };
      }
      return null;
    };
    const draw = (): void => {
      place = find();
      line.hidden = !place;
      if (place) Object.assign(line.style, { top: `${place.top}px`, left: `${place.left}px`, width: `${place.width}px` });
    };
    /** Near an edge the text moves by itself, because no finger is free for it. */
    const roll = (): void => {
      const box = scroller.getBoundingClientRect();
      const top = Math.max(0, box.top);
      const bottom = Math.min(innerHeight, box.bottom);
      const speed = y < top + 70 ? -(top + 70 - y) / 5 : y > bottom - 70 ? (y - bottom + 70) / 5 : 0;
      if (moved && speed) {
        scroller.scrollBy(0, Math.max(-16, Math.min(16, speed)));
        draw();
      }
      frame = requestAnimationFrame(roll);
    };
    const drag = (event: PointerEvent): void => {
      if (event.pointerId !== down.pointerId) return;
      [x, y] = [event.clientX, event.clientY];
      if (!moved && Math.hypot(x - down.clientX, y - down.clientY) < 6) return;
      if (!moved) dom.classList.add('is-carried');
      moved = true;
      draw();
    };
    const end = (event: PointerEvent): void => {
      if (event.pointerId !== down.pointerId) return;
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', drag);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      dom.classList.remove('is-carried');
      line.remove();
      // Somebody else may have changed the text while the block was carried, and then the places are no longer true.
      if (event.type !== 'pointerup' || !moved || editor.state.doc !== doc) return;
      [x, y] = [event.clientX, event.clientY];
      const paper = scroller.getBoundingClientRect();
      place = x < paper.left || x > paper.right || y < paper.top || y > paper.bottom ? null : find();
      if (!place) return;
      // A group left without its last block goes as well.
      const whole = $from.depth && $from.parent.childCount === 1;
      const tr = editor.state.tr.delete(whole ? $from.before() : pos, whole ? $from.after() : pos + node.nodeSize);
      const at = tr.mapping.map(place.at);
      const $at = tr.doc.resolve(at);
      if (!$at.parent.canReplaceWith($at.index(), $at.index(), node.type)) return;
      tr.insert(at, node);
      editor.view.dispatch(
        tr.setSelection(node.isTextblock ? TextSelection.near(tr.doc.resolve(at + 1)) : NodeSelection.create(tr.doc, at)).scrollIntoView(),
      );
    };
    // The toolbar is drawn anew all the time, so the button may be gone before the finger is lifted.
    addEventListener('pointermove', drag);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    frame = requestAnimationFrame(roll);
  });
}
