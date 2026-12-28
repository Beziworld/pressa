import type { Node as Block } from '@tiptap/pm/model';

export interface Found {
  from: number;
  to: number;
}
/** Joins the words of one paragraph across marks and links; anything that is not text counts as one letter nobody can type. */
function textOf(block: Block): string {
  let text = '';
  block.forEach((node) => {
    text += node.isText ? node.text : '\ufffc'.repeat(node.nodeSize);
  });
  return text;
}
/** Every place of the words in a document. Small and capital letters count as the same unless `exact` is set. */
export function findAll(doc: Block, words: string, exact = false): Found[] {
  if (!words) return [];
  // Letter by letter, because some letters change their length when they change their case.
  const fold = (text: string): string =>
    exact
      ? text
      : [...text]
          .map((letter) => {
            const small = letter.toLocaleLowerCase();
            return small.length === letter.length ? small : letter;
          })
          .join('');
  const wanted = fold(words);
  const list: Found[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    const text = fold(textOf(node));
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length))
      list.push({ from: position + 1 + at, to: position + 1 + at + wanted.length });
    return false;
  });
  return list;
}

const TEXTLESS = (node: Block): boolean =>
  !node.textContent.trim() && !node.isAtom && !node.children.some((child) => child.isAtom || !TEXTLESS(child));
/**
 * Whole blocks that a change took away and did not put elsewhere, also inside of quotes and groups.
 * Joined and rewritten paragraphs do not count; one emptied at once does, because the last block of
 * a text or a group always leaves an empty one behind.
 */
export function removedBlocks(before: Block, after: Block): Block[] {
  const [old, now] = [before.children, after.children];
  let head = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const [gone, fresh] = [old.slice(head, old.length - tail), now.slice(head, now.length - tail)];
  if (gone.length === 1 && fresh.length === 1 && gone[0].type === fresh[0].type && !gone[0].isTextblock && !gone[0].isAtom)
    return removedBlocks(gone[0], fresh[0]);
  const emptied = fresh.length > 0 && fresh.every(TEXTLESS);
  if (gone.length <= fresh.length && !emptied) return [];
  const left = fresh.map((node) => node.textContent).join('\n');
  // Rubbing out the last letter of a paragraph is writing, not removing.
  return gone.filter(
    (node) =>
      !fresh.some((other) => other.eq(node)) &&
      (node.textContent.trim()
        ? !left.includes(node.textContent) && !(gone.length <= fresh.length && node.isTextblock && node.textContent.trim().length < 2)
        : !node.isTextblock && !TEXTLESS(node)),
  );
}
