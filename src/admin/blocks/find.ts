import type { Node as Block } from '@tiptap/pm/model';

export interface Found { from: number; to: number }
/** Joins the words of one paragraph across marks and links; anything that is not text counts as one letter nobody can type. */
function textOf(block: Block): string {
  let text = '';
  block.forEach((node) => { text += node.isText ? node.text : '\ufffc'.repeat(node.nodeSize); });
  return text;
}
/** Every place of the words in a document. Small and capital letters count as the same unless `exact` is set. */
export function findAll(doc: Block, words: string, exact = false): Found[] {
  if (!words) return [];
  // Letter by letter, because some letters change their length when they change their case.
  const fold = (text: string): string => (exact ? text : [...text].map((letter) => { const small = letter.toLocaleLowerCase(); return small.length === letter.length ? small : letter; }).join(''));
  const wanted = fold(words);
  const list: Found[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    const text = fold(textOf(node));
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length)) list.push({ from: position + 1 + at, to: position + 1 + at + wanted.length });
    return false;
  });
  return list;
}

/** Whole blocks that a change took away and did not put elsewhere. Emptied and joined paragraphs do not count. */
export function removedBlocks(before: Block, after: Block): Block[] {
  const [old, now] = [before.children, after.children];
  let head = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const [gone, fresh] = [old.slice(head, old.length - tail), now.slice(head, now.length - tail)];
  if (gone.length <= fresh.length) return [];
  const left = fresh.map((node) => node.textContent).join('\n');
  return gone.filter((node) => !fresh.some((other) => other.eq(node)) && (node.textContent.trim() ? !left.includes(node.textContent) : !node.isTextblock));
}
