import * as Y from 'yjs';

/**
 * Looks after words written in a block that somebody else moves or removes at the same moment. In
 * the document a move is a removal and a new block, so words added to the old one would be gone.
 * Each window looks after its own: it finds the block in the new place by the text it had, and
 * writes its words there. When the block is really gone, `lost` gets a way to bring it back.
 */
type Block = Y.XmlElement | Y.XmlText;
interface Past {
  texts: string[];
  own: number;
}
const LIMIT = 300;
const RECENT = 10_000;

function leaves(block: Y.XmlElement | Y.XmlText | Y.XmlHook): Y.XmlText[] {
  if (block instanceof Y.XmlText) return [block];
  return block instanceof Y.XmlElement ? block.toArray().flatMap((item) => leaves(item as Block)) : [];
}
const letters = (text: Y.XmlText): string =>
  text
    .toDelta()
    .map((part: { insert: unknown }) => (typeof part.insert === 'string' ? part.insert : '\ufffc'))
    .join('');

/** The one part in which two texts differ: from `from`, up to `end` letters before the end. */
function difference(before: string, now: string): { from: number; end: number } {
  let from = 0;
  while (from < before.length && from < now.length && before[from] === now[from]) from++;
  let end = 0;
  while (end < before.length - from && end < now.length - from && before[before.length - 1 - end] === now[now.length - 1 - end]) end++;
  return { from, end };
}
/** How much of the longer text both share, from 0 to 1. */
const likeness = (a: string, b: string): number => {
  const { from, end } = difference(a, b);
  return a === b ? 1 : (from + end) / Math.max(a.length, b.length);
};
/** Repeats on a text the change that led from `before` to `after`, wherever its place is now. Marks and work of others stay. */
function repeat(text: Y.XmlText, before: string, after: string): void {
  if (before === after) return;
  const now = letters(text);
  const [mine, theirs] = [difference(before, after), difference(before, now)];
  const words = after.slice(mine.from, after.length - mine.end);
  // Behind the part changed by the other person everything has moved by the difference in length.
  const behind = mine.from >= before.length - theirs.end && !(mine.from < theirs.from);
  const from = Math.min(now.length, behind ? mine.from + now.length - before.length : mine.from);
  const removed = before.slice(mine.from, before.length - mine.end);
  if (removed && now.slice(from, from + removed.length) === removed) text.delete(from, removed.length);
  if (words) text.insert(from, words);
}

export function lookAfter(doc: Y.Doc, fragment: Y.XmlFragment, lost: (words: string, bringBack: () => void) => void): void {
  const past = new Map<Y.XmlText, Past>();
  const blocks = (): Block[] => fragment.toArray() as Block[];
  const note = (text: Y.XmlText, own: boolean): void => {
    const known = past.get(text) ?? { texts: [], own: 0 };
    const now = letters(text);
    if (known.texts.at(-1) !== now) known.texts.push(now);
    if (known.texts.length > LIMIT) known.texts.shift();
    if (own) known.own = Date.now();
    past.set(text, known);
  };
  for (const text of blocks().flatMap(leaves)) note(text, false);

  /** Blocks this person wrote in a moment ago, as they were before a change by somebody else. */
  let before: { block: Block; index: number; copy: Block; texts: Y.XmlText[] }[] = [];
  doc.on('beforeTransaction', (transaction: Y.Transaction) => {
    before =
      transaction.origin !== 'remote'
        ? []
        : blocks().flatMap((block, index) => {
            const texts = leaves(block);
            return texts.some((text) => Date.now() - (past.get(text)?.own ?? 0) < RECENT)
              ? [{ block, index, copy: block.clone() as Block, texts }]
              : [];
          });
  });
  fragment.observeDeep((events, transaction) => {
    const own = transaction.local && transaction.origin !== 'remote';
    const tops = new Set(blocks());
    const present = [...tops].flatMap(leaves);
    const here = new Set(present);
    const fresh = present.filter((text) => !past.has(text));
    const gone = [...past].filter(([text]) => !here.has(text));
    for (const [text] of gone) past.delete(text);
    const missing = new Map<(typeof before)[number], string[]>();
    if (!own)
      for (const [text, { texts, own: written }] of gone) {
        if (!written) continue;
        const last = texts.at(-1)!;
        // Its text may have gone on changing after the move, so the closest of the earlier versions counts.
        const [best] = fresh
          .flatMap((item) => {
            const now = letters(item);
            return texts.filter(Boolean).map((had, age) => ({ item, had, age, value: likeness(had, now) }));
          })
          .filter(({ value }) => value >= 0.5)
          .sort((x, y) => y.value - x.value || y.age - x.age);
        if (best) {
          fresh.splice(fresh.indexOf(best.item), 1);
          note(best.item, true);
          // The document may not be changed while others are still being told about this change.
          if (best.had !== last)
            queueMicrotask(() => {
              if (fragment.doc) doc.transact(() => repeat(best.item, best.had, last), 'words');
            });
          continue;
        }
        const kept = before.find((item) => item.texts.includes(text));
        if (kept && last.trim() && Date.now() - written < RECENT) missing.set(kept, [...(missing.get(kept) ?? []), last]);
      }
    for (const [kept, words] of missing)
      lost(words.join(' ').trim(), () =>
        doc.transact(() => {
          const index = Math.min(kept.index, fragment.length);
          if (!blocks().includes(kept.block)) return fragment.insert(index, [kept.copy as Y.XmlElement]);
          // Only a part of the block was removed, so the words come back as paragraphs behind it.
          fragment.insert(
            Math.min(blocks().indexOf(kept.block) + 1, fragment.length),
            words.map((text) => {
              const block = new Y.XmlElement('paragraph');
              block.insert(0, [new Y.XmlText(text)]);
              return block;
            }),
          );
        }, 'words'),
      );
    const touched = new Set(events.map((event) => event.target as unknown));
    for (const text of present) if (!past.has(text) || touched.has(text)) note(text, own);
  });
}
