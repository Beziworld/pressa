import { Extension, Mark, type Editor } from '@tiptap/core';
import { Fragment, type Mark as PMMark, type Node as Block } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/**
 * Suggestions: changes that wait for somebody's decision. Added and removed words carry a mark,
 * added and removed blocks an attribute, so both travel through the common document and the stored
 * HTML like any other formatting. Visitors get the text without them.
 */
export interface Author {
  name: string;
}
export interface Suggestion {
  id: string;
  by: string;
  at: string;
  added: string;
  removed: string;
  from: number;
  to: number;
}
type Kind = 'added' | 'removed';
interface Stamp {
  id: string;
  by: string;
  at: string;
}

/** Set on transactions that change the text itself while suggestions are on, such as accepting one. */
export const DIRECT = 'suggest:direct';
export const suggesting = new PluginKey<boolean>('suggesting');
const KINDS: Record<Kind, { mark: string; tag: string }> = {
  added: { mark: 'suggestAdded', tag: 'ins' },
  removed: { mark: 'suggestRemoved', tag: 'del' },
};
const parse = (value: string): (Stamp & { kind: Kind }) | null => {
  try {
    const [kind, id, at, by] = JSON.parse(value) as string[];
    return (kind === 'added' || kind === 'removed') && id ? { kind, id: String(id), at: String(at ?? ''), by: String(by ?? '') } : null;
  } catch {
    return null;
  }
};
const pack = (kind: Kind, { id, by, at }: Stamp): string => JSON.stringify([kind, id, at, by]);
const html = ({ kind, id, by, at }: Stamp & { kind: Kind }): Record<string, string> => ({
  'data-suggest': `${kind}:${id}`,
  'data-by': by,
  'data-at': at,
});
const read = (element: HTMLElement): (Stamp & { kind: Kind }) | null => {
  const [kind, id] = (element.dataset.suggest ?? '').split(':');
  return parse(JSON.stringify([kind, id, element.dataset.at, element.dataset.by]));
};

const mark = (kind: Kind) =>
  Mark.create({
    name: KINDS[kind].mark,
    inclusive: false,
    clearable: false,
    excludes: KINDS[kind].mark,
    addAttributes: () => ({
      id: { default: '', rendered: false },
      by: { default: '', rendered: false },
      at: { default: '', rendered: false },
    }),
    parseHTML: () => [
      {
        tag: `${KINDS[kind].tag}[data-suggest]`,
        priority: 100,
        getAttrs: (element) => {
          const found = read(element as HTMLElement);
          return found?.kind === kind ? { id: found.id, by: found.by, at: found.at } : false;
        },
      },
    ],
    renderHTML: ({ mark: item }) => [KINDS[kind].tag, html({ kind, ...(item.attrs as Stamp) }), 0],
  });

export const suggestions = (types: string[]) => [
  mark('added'),
  mark('removed'),
  Extension.create({
    name: 'suggestions',
    addGlobalAttributes: () => [
      {
        types,
        attributes: {
          suggest: {
            default: null,
            parseHTML: (element: HTMLElement) => {
              const found = read(element);
              return found && pack(found.kind, found);
            },
            renderHTML: (attributes) => {
              const found = attributes.suggest && parse(String(attributes.suggest));
              return found ? html(found) : {};
            },
          },
        },
      },
    ],
    addStorage: () => ({ author: null as Author | null }),
    addProseMirrorPlugins: () => [
      new Plugin<boolean>({
        key: suggesting,
        state: { init: () => false, apply: (transaction, on) => (transaction.getMeta(suggesting) as boolean | undefined) ?? on },
        props: {
          decorations: (state) => {
            const list: Decoration[] = [];
            state.doc.descendants((node, position) => {
              const found = node.attrs.suggest && parse(String(node.attrs.suggest));
              if (found)
                list.push(
                  Decoration.node(position, position + node.nodeSize, {
                    class: `suggest-block is-${found.kind}`,
                    'data-suggestion': found.id,
                  }),
                );
            });
            return DecorationSet.create(state.doc, list);
          },
        },
      }),
    ],
    dispatchTransaction({ transaction, next }) {
      const { state } = this.editor;
      // Changes of others, going back and accepting are what they are; only what a person does here becomes a suggestion.
      const own =
        transaction.docChanged &&
        suggesting.getState(state) &&
        !transaction.getMeta(DIRECT) &&
        !transaction.getMeta('y-sync$') &&
        !transaction.getMeta('history$') &&
        transaction.getMeta('addToHistory') !== false;
      next(own ? asSuggestion(state, transaction, (this.storage as { author: Author | null }).author?.name ?? '') : transaction);
    },
  }),
];

const stampOf = (item: PMMark | undefined, by: string): Stamp | null => (item && item.attrs.by === by ? (item.attrs as Stamp) : null);
/** Turns a finished change into one that keeps the old words, marked as removed, beside the new ones. */
export function asSuggestion(state: EditorState, change: Transaction, by: string): Transaction {
  const [before, after] = [state.doc, change.doc];
  const start = before.content.findDiffStart(after.content);
  if (start === null) return change;
  let { a: endBefore, b: endAfter } = before.content.findDiffEnd(after.content)!;
  // Repeated letters can make both ends overlap; then the change is counted from its start.
  const overlap = start - Math.min(endBefore, endAfter);
  if (overlap > 0) {
    endBefore += overlap;
    endAfter += overlap;
  }
  const { added, removed } = { added: state.schema.marks[KINDS.added.mark], removed: state.schema.marks[KINDS.removed.mark] };
  const result = state.tr.setMeta(DIRECT, true);
  const from = before.resolve(start);
  const [to, newTo] = [before.resolve(endBefore), after.resolve(endAfter)];
  const same =
    from.sameParent(to) &&
    after.resolve(start).sameParent(newTo) &&
    from.parent.inlineContent &&
    from.parent.sameMarkup(after.resolve(start).parent);
  // Code carries no marks, so a change there is a suggestion of the whole block.
  const markable = (doc: Block, to: number): boolean => {
    let fine = true;
    doc.nodesBetween(start, to, (node, _, parent) => {
      if (
        node.isInline &&
        !(parent!.type.allowsMarkType(added) && [added, removed].every((type) => type.isInSet(type.create().addToSet(node.marks))))
      )
        fine = false;
    });
    return fine && from.parent.type.allowsMarkType(added);
  };

  if (same && markable(before, endBefore) && markable(after, endAfter)) {
    // Inside of a block that is itself a suggestion everything is still being written.
    for (let depth = from.depth; depth > 0; depth--)
      if (parse(String(from.node(depth).attrs.suggest ?? ''))?.kind === 'added') return change;
    const near = (position: number): PMMark[] => {
      const place = before.resolve(position);
      return [...(place.nodeBefore?.marks ?? []), ...(place.nodeAfter?.marks ?? [])];
    };
    const around = [...near(start), ...near(endBefore)];
    const stamp: Stamp = stampOf(
      around.find((item) => item.type === added),
      by,
    ) ??
      stampOf(
        around.find((item) => item.type === removed),
        by,
      ) ?? { id: Math.random().toString(36).slice(2, 10), by, at: new Date().toISOString() };
    // Words suggested earlier simply go; the others stay and are marked.
    const old: { from: number; to: number; fresh: boolean }[] = [];
    before.nodesBetween(start, endBefore, (node, position) => {
      if (node.isInline)
        old.push({
          from: Math.max(start, position),
          to: Math.min(endBefore, position + node.nodeSize),
          fresh: node.marks.some((item) => item.type === added && item.attrs.by === by),
        });
    });
    for (const part of old.reverse())
      if (part.fresh) result.delete(part.from, part.to);
      else result.addMark(part.from, part.to, removed.create(stamp));
    const kept = result.mapping.map(endBefore, 1);
    const words = after.slice(start, endAfter).content;
    let end = kept;
    if (words.size) {
      const clean: Block[] = [];
      words.forEach((node) => clean.push(node.mark(added.create(stamp).addToSet(removed.removeFromSet(node.marks)))));
      result.insert(kept, clean);
      end = kept + words.size;
    }
    const backwards = state.selection.empty && state.selection.from > start;
    const caret = words.size || !(backwards || !state.selection.empty) ? end : result.mapping.map(start, -1);
    result.setSelection(TextSelection.create(result.doc, caret));
    if (change.storedMarks) result.setStoredMarks(change.storedMarks);
    return result.scrollIntoView();
  }

  // Whole blocks: the smallest part whose blocks can carry the attribute is kept and followed by the new one.
  const stamp: Stamp = { id: Math.random().toString(36).slice(2, 10), by, at: new Date().toISOString() };
  let place: { at: number; old: Block[]; fresh: Block[] } | null = null;
  const look = (one: Block, two: Block, at: number): void => {
    const [x, y] = [one.children, two.children];
    let head = 0;
    while (head < x.length && head < y.length && x[head].eq(y[head])) head++;
    let tail = 0;
    while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail].eq(y[y.length - 1 - tail])) tail++;
    const [old, fresh] = [x.slice(head, x.length - tail), y.slice(head, y.length - tail)];
    const position = at + x.slice(0, head).reduce((sum, node) => sum + node.nodeSize, 0);
    if (![...old, ...fresh].every((node) => 'suggest' in node.attrs)) return;
    place = { at: position, old, fresh };
    if (old.length === 1 && fresh.length === 1 && !old[0].isTextblock && !old[0].isAtom && old[0].sameMarkup(fresh[0]))
      look(old[0], fresh[0], position + 1);
  };
  look(before, after, 0);
  // Nothing may slip in as a plain change while suggestions are on.
  if (!place) return state.tr;
  const { at, old, fresh } = place as { at: number; old: Block[]; fresh: Block[] };
  // A block that is still a suggestion may be worked on; everything in it waits anyway.
  if (fresh.length && old.length && old.every((node) => parse(String(node.attrs.suggest ?? ''))?.kind === 'added')) return change;
  let position = at;
  for (const node of old) {
    const waiting = parse(String(node.attrs.suggest ?? ''));
    // A suggestion of somebody else is for the card with Accept and Reject, not for the Delete key.
    if (waiting?.kind === 'added' && waiting.by === by) result.delete(position, position + node.nodeSize);
    else {
      if (!node.attrs.suggest) result.setNodeAttribute(position, 'suggest', pack('removed', stamp));
      position += node.nodeSize;
    }
  }
  if (fresh.length) {
    result.insert(
      position,
      Fragment.from(fresh.map((node) => node.type.create({ ...node.attrs, suggest: pack('added', stamp) }, node.content, node.marks))),
    );
    // The caret goes where it was in the new blocks.
    const caret = Math.min(
      Math.max(0, change.selection.head - at),
      fresh.reduce((sum, node) => sum + node.nodeSize, 0),
    );
    result.setSelection(Selection.near(result.doc.resolve(Math.min(result.doc.content.size, position + caret)), 1));
  } else result.setSelection(Selection.near(result.doc.resolve(Math.min(at, result.doc.content.size)), -1));
  return result.scrollIntoView();
}
const waitingOn = (node: Block): { kind: Kind; stamp: Stamp }[] => {
  const block = node.attrs.suggest && parse(String(node.attrs.suggest));
  // One person may want to remove what another one has only suggested, so words can carry both marks.
  return block
    ? [{ kind: block.kind, stamp: block }]
    : (['added', 'removed'] as const).flatMap((kind) => {
        const found = node.marks.find((item) => item.type.name === KINDS[kind].mark);
        return found ? [{ kind, stamp: found.attrs as Stamp }] : [];
      });
};
/** Everything that waits in the text, in the order of reading. */
export function listSuggestions(doc: Block): Suggestion[] {
  const all = new Map<string, Suggestion>();
  doc.descendants((node, position) => {
    const waiting = waitingOn(node);
    for (const {
      kind,
      stamp: { id, by, at },
    } of waiting) {
      const item = all.get(id) ?? { id, by, at, added: '', removed: '', from: position, to: position };
      item[kind] += `${item[kind] && node.isBlock ? ' / ' : ''}${node.isText ? node.text : node.textContent}`;
      item.to = Math.max(item.to, position + node.nodeSize);
      all.set(id, item);
    }
    // A new block repeats suggestions made inside of the old one, which have been counted there.
    return !(node.isBlock && waiting.some(({ kind }) => kind === 'added'));
  });
  return [...all.values()];
}
/** Accepts or rejects suggestions; without `ids` all of them. */
export function settle(state: EditorState, accept: boolean, ids?: string[]): Transaction {
  const result = state.tr.setMeta(DIRECT, true);
  const places: { from: number; to: number; kinds: Kind[]; block: boolean }[] = [];
  state.doc.descendants((node, position) => {
    const kinds = waitingOn(node)
      .filter(({ stamp }) => !ids || ids.includes(stamp.id))
      .map(({ kind }) => kind);
    if (!kinds.length) return true;
    places.push({ from: position, to: position + node.nodeSize, kinds, block: node.isBlock });
    // Inside of a block that goes there is nothing left to decide.
    return node.isBlock && (kinds[0] === 'added') === accept;
  });
  for (const { from, to, kinds, block } of places.reverse()) {
    if (kinds.some((kind) => (kind === 'added') !== accept)) {
      const place = result.doc.resolve(from);
      // A container may not stay without any block.
      if (block && place.parent.childCount === 1)
        result.replaceWith(from, to, place.parent.contentMatchAt(0).defaultType?.createAndFill() ?? state.schema.nodes.paragraph.create());
      else result.delete(from, to);
    } else if (block) result.setNodeAttribute(from, 'suggest', null);
    else for (const kind of kinds) result.removeMark(from, to, state.schema.marks[KINDS[kind].mark]);
  }
  return result;
}
export const setSuggesting = (editor: Editor, on: boolean): void => editor.view.dispatch(editor.state.tr.setMeta(suggesting, on));
