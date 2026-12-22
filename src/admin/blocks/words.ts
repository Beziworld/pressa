import * as Y from 'yjs';

/**
 * Looks after words written in a block that somebody else moves or removes at the same moment. In
 * the document a move is a removal and a new block, so words added to the old one would be gone.
 * Each window looks after its own: it finds the block in the new place by the text it had, and
 * writes its words there. When the block is really gone, `lost` gets a way to bring it back.
 */
type Block = Y.XmlElement | Y.XmlText;
interface Past { texts: string[]; own: number }
const LIMIT = 300;
const RECENT = 10_000;
const PART = '\u0001';

function leaves(block: Y.XmlElement | Y.XmlText | Y.XmlHook): Y.XmlText[] {
  if (block instanceof Y.XmlText) return [block];
  return block instanceof Y.XmlElement ? block.toArray().flatMap((item) => leaves(item as Block)) : [];
}
const letters = (text: Y.XmlText): string => text.toDelta().map((part: { insert: unknown }) => (typeof part.insert === 'string' ? part.insert : '\ufffc')).join('');
const textOf = (block: Block): string => leaves(block).map(letters).join(PART);

/** The one part in which two texts differ: from `from`, up to `end` letters before the end. */
function difference(before: string, now: string): { from: number; end: number } {
  let from = 0;
  while (from < before.length && from < now.length && before[from] === now[from]) from++;
  let end = 0;
  while (end < before.length - from && end < now.length - from && before[before.length - 1 - end] === now[now.length - 1 - end]) end++;
  return { from, end };
}
/** How much of the longer text both share, from 0 to 1. */
const likeness = (a: string, b: string): number => { const { from, end } = difference(a, b); return a === b ? 1 : (from + end) / Math.max(a.length, b.length); };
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
  const past = new Map<Block, Past>();
  const blocks = (): Block[] => fragment.toArray() as Block[];
  const note = (block: Block, own: boolean): void => {
    const known = past.get(block) ?? { texts: [], own: 0 };
    const text = textOf(block);
    if (known.texts.at(-1) !== text) known.texts.push(text);
    if (known.texts.length > LIMIT) known.texts.shift();
    if (own) known.own = Date.now();
    past.set(block, known);
  };
  for (const block of blocks()) note(block, false);

  let before: { block: Block; index: number; copy: Block }[] = [];
  doc.on('beforeTransaction', (transaction: Y.Transaction) => {
    before = transaction.origin === 'remote' ? blocks().flatMap((block, index) => (Date.now() - (past.get(block)?.own ?? 0) < RECENT ? [{ block, index, copy: block.clone() as Block }] : [])) : [];
  });
  fragment.observeDeep((events, transaction) => {
    const present = new Set(blocks());
    const own = transaction.local && transaction.origin !== 'remote';
    const fresh = [...present].filter((block) => !past.has(block));
    const gone = [...past].filter(([block]) => !present.has(block));
    for (const [block] of gone) past.delete(block);
    if (!own) for (const [block, { texts, own: written }] of gone) {
      if (!written) continue;
      const last = texts.at(-1)!;
      // Its text may have gone on changing after the move, so the closest of the earlier versions counts.
      const [best] = fresh.flatMap((item) => { const now = textOf(item); return texts.map((text, age) => ({ item, text, age, value: likeness(text, now) })); }).filter(({ value }) => value >= 0.5).sort((x, y) => y.value - x.value || y.age - x.age);
      if (best) {
        const moved = best.item;
        fresh.splice(fresh.indexOf(moved), 1);
        note(moved, true);
        if (best.text === last) continue;
        const [had, wanted] = [best.text.split(PART), last.split(PART)];
        // The document may not be changed while others are still being told about this change.
        queueMicrotask(() => { const targets = leaves(moved); if (targets.length === wanted.length && had.length === wanted.length) doc.transact(() => targets.forEach((target, index) => repeat(target, had[index], wanted[index])), 'words'); });
        continue;
      }
      const kept = before.find((item) => item.block === block);
      if (kept && last.replaceAll(PART, '').trim()) lost(last.replaceAll(PART, ' ').trim(), () => doc.transact(() => fragment.insert(Math.min(kept.index, fragment.length), [kept.copy as Y.XmlElement]), 'words'));
    }
    const touched = new Set(events.flatMap((event) => { let item: any = event.target; while (item && item.parent !== fragment) item = item.parent; return item ? [item as Block] : []; }));
    for (const block of present) if (touched.has(block) || !past.has(block)) note(block, own && touched.has(block));
  });
}
