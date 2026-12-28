import type { Editor } from '@tiptap/core';
import type { Node as Block } from '@tiptap/pm/model';
import { t } from '../t';
import { icon } from '@/icons';

interface Gap {
  at: number;
  top: number;
  left: number;
  width: number;
}
interface Options {
  stage: HTMLElement;
  /** Whether the inside of a block belongs to the block, as the points of a list do. */
  closed: (node: Block) => boolean;
  /** Whether a list of blocks is open, so that the line it belongs to stays where it is. */
  busy: () => boolean;
  choose: (button: HTMLElement, at: number) => void;
}
/** How far from the middle of a gap the pointer may be. */
const NEAR = 13;

/**
 * Lines with a plus between blocks. Those around the current block stay on the screen, which is what
 * a phone and a keyboard need; any other one shows when the pointer comes near.
 */
export function startGaps(
  editor: Editor,
  { stage, closed, busy, choose }: Options,
): { around(pos: number | null, size?: number): boolean; hide(): void } {
  const line = (hidden = false): { box: HTMLElement; button: HTMLButtonElement; at: number } => {
    const box = document.createElement('div');
    box.className = 'ed-gap';
    box.hidden = true;
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'ed-add', innerHTML: icon('plus') });
    button.setAttribute('aria-haspopup', 'true');
    // The same place can be reached with the keyboard from the block next to it.
    if (hidden) {
      button.tabIndex = -1;
      box.setAttribute('aria-hidden', 'true');
    }
    box.append(button);
    stage.append(box);
    const own = { box, button, at: 0 };
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => choose(button, own.at));
    return own;
  };
  const [before, after, hover] = [line(), line(), line(true)];
  for (const [own, label] of [
    [before, t('Dodaj blok przed')],
    [after, t('Dodaj blok po')],
    [hover, t('Dodaj blok tutaj')],
  ] as const) {
    own.button.setAttribute('aria-label', label);
    own.button.dataset.tip = label;
  }
  const paragraph = editor.schema.nodes.paragraph;
  const rectOf = (pos: number): DOMRect | null => {
    const dom = editor.view.nodeDOM(pos);
    return dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
  };

  /** The gap before the child of this number, when a block may stand there. */
  function gap(parent: Block, start: number, index: number): Gap | null {
    if (parent.inlineContent || !parent.canReplaceWith(index, index, paragraph)) return null;
    let at = start;
    for (let child = 0; child < index; child++) at += parent.child(child).nodeSize;
    const above = index ? rectOf(at - parent.child(index - 1).nodeSize) : null;
    const under = index < parent.childCount ? rectOf(at) : null;
    const beside = under ?? above;
    if (!beside) return null;
    const base = stage.getBoundingClientRect();
    const narrow = above && under && above.width < under.width ? above : beside;
    const middle =
      above && under
        ? under.top >= above.bottom - 2
          ? (above.bottom + under.top) / 2
          : under.top
        : above
          ? above.bottom + 14
          : beside.top - 14;
    return { at, top: middle - base.top, left: narrow.left - base.left, width: narrow.width };
  }
  function draw(own: typeof before, place: Gap | null): void {
    own.box.hidden = !place;
    if (!place) return;
    own.at = place.at;
    Object.assign(own.box.style, { top: `${place.top}px`, left: `${place.left}px`, width: `${place.width}px` });
  }

  /** The gap under the pointer, in the innermost block that holds others. */
  function find(x: number, y: number): Gap | null {
    const page = editor.view.dom.getBoundingClientRect();
    const hit = editor.view.posAtCoords({
      left: Math.min(Math.max(x, page.left + 24), page.right - 24),
      top: Math.min(Math.max(y, page.top + 2), page.bottom - 2),
    });
    if (!hit) return null;
    const { doc } = editor.state;
    const base = stage.getBoundingClientRect();
    const $hit = doc.resolve(hit.inside >= 0 && doc.nodeAt(hit.inside)?.isAtom ? hit.inside : hit.pos);
    let deepest = $hit.depth;
    for (let depth = 1; depth <= $hit.depth; depth++)
      if (closed($hit.node(depth))) {
        deepest = depth - 1;
        break;
      }
    for (let depth = deepest; depth >= 0; depth--) {
      const parent = $hit.node(depth);
      if (parent.inlineContent) continue;
      const index = $hit.index(depth);
      for (let turn = Math.max(0, index - 1); turn <= Math.min(parent.childCount, index + 2); turn++) {
        const place = gap(parent, $hit.start(depth), turn);
        if (place && Math.abs(place.top + base.top - y) <= NEAR && x >= place.left + base.left && x <= place.left + base.left + place.width)
          return place;
      }
    }
    return null;
  }

  let frame = 0;
  const hide = (): void => {
    cancelAnimationFrame(frame);
    if (!busy()) hover.box.hidden = true;
  };
  stage.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || event.buttons || busy()) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (editor.view.dom.closest('[hidden]')) return draw(hover, null);
      const place = find(event.clientX, event.clientY);
      draw(hover, place && [before, after].some((own) => !own.box.hidden && own.at === place.at) ? null : place);
    });
  });
  stage.addEventListener('pointerleave', hide);
  editor.on('update', hide);

  return {
    hide,
    /** Puts the lasting lines around a block, or around the nearest one that may have neighbours; tells whether the upper one shows. */
    around(pos, size) {
      if (pos === null) {
        draw(before, null);
        draw(after, null);
        return false;
      }
      const { doc } = editor.state;
      const $end = doc.resolve(pos + (size ?? doc.nodeAt(pos)?.nodeSize ?? 0));
      const $pos = doc.resolve(pos);
      for (let depth = $pos.depth; depth >= 0; depth--) {
        const parent = $pos.node(depth);
        const [first, last] = [$pos.index(depth), depth === $pos.depth ? $end.index() : $pos.index(depth) + 1];
        const upper = gap(parent, $pos.start(depth), first);
        const lower = gap(parent, $pos.start(depth), last);
        if (!upper && !lower) continue;
        draw(before, upper);
        draw(after, lower);
        if ((!before.box.hidden && before.at === hover.at && !busy()) || (after.at === hover.at && !busy())) hover.box.hidden = true;
        return !!upper;
      }
      draw(before, null);
      draw(after, null);
      return false;
    },
  };
}
