import { parseDocument } from 'htmlparser2';

/** Words of a stored text, one by one and in place, so that something can be said about each of them. */
type Piece = ReturnType<typeof parseDocument>['children'][number];
const SILENT = new Set(['script', 'style', 'template']);
function walk(nodes: Piece[], run: (text: Piece & { data: string }) => void): void {
  for (const node of nodes) {
    if (node.type === 'text') run(node as Piece & { data: string });
    else if ('children' in node && !SILENT.has((node as { name?: string }).name ?? '')) walk(node.children as Piece[], run);
  }
}
export const wordsIn = (html: string): string[] => {
  const words: string[] = [];
  walk(parseDocument(html).children, ({ data }) => {
    for (const word of data.match(/\S+/g) ?? []) words.push(word);
  });
  return words;
};
/** All letters of a text, without its tags. */
export const textIn = (html: string): string => {
  let text = '';
  walk(parseDocument(html).children, ({ data }) => {
    text += data;
  });
  return text;
};
/** The source of a text with entities turned into letters, also in attributes. */
export const decodeText = (html: string): string =>
  html
    .replace(/&(?:quot|#34);/g, '"')
    .replace(/&(?:apos|#39);/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, '\u00a0')
    .replace(/&amp;/g, '&');
/** Rewrites the only place where given words stand in one piece of text. Returns null when there is none, more than one, or it is a suggestion already. */
export function markWords(html: string, words: string, change: (source: string) => string): string | null {
  const wanted = words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const found: { from: number; free: boolean }[] = [];
  walk(parseDocument(html, { withStartIndices: true, withEndIndices: true, decodeEntities: false }).children, (node) => {
    const source = html.slice(node.startIndex!, node.endIndex! + 1);
    let free = true;
    for (let above = node.parent; above; above = above.parent)
      if ('attribs' in above && (above.attribs['data-suggest'] || ['pre', 'code'].includes(above.name))) free = false;
    for (let at = source.indexOf(wanted); at >= 0; at = source.indexOf(wanted, at + 1)) found.push({ from: node.startIndex! + at, free });
  });
  if (found.length !== 1 || !found[0].free) return null;
  const [{ from }] = found;
  return `${html.slice(0, from)}${change(wanted)}${html.slice(from + wanted.length)}`;
}
/** Rewrites each word of a text, given its number, and leaves the tags as they are. */
export function mapWords(
  html: string,
  change: (index: number, words: string) => string | null,
  groups: { from: number; to: number }[],
): string {
  let result = '';
  let at = 0;
  let index = 0;
  walk(parseDocument(html, { withStartIndices: true, withEndIndices: true, decodeEntities: false }).children, (node) => {
    const [start, end] = [node.startIndex!, node.endIndex! + 1];
    const source = html.slice(start, end);
    // A hard space written as an entity divides words like any other.
    const words = [...source.matchAll(/(?:(?!&nbsp;|&#160;|&#xa0;)\S)+/gi)];
    if (!words.length) return;
    result += html.slice(at, start);
    let from = 0;
    for (const group of groups) {
      const [first, final] = [Math.max(group.from, index) - index, Math.min(group.to, index + words.length) - index];
      if (first >= final) continue;
      const [open, close] = [words[first].index, words[final - 1].index + words[final - 1][0].length];
      const text = source.slice(open, close);
      result += source.slice(from, open) + (change(group.from, text) ?? text);
      from = close;
    }
    result += source.slice(from);
    at = end;
    index += words.length;
  });
  return result + html.slice(at);
}
