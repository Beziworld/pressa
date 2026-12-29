import { parseDocument } from 'htmlparser2';
import { escapeHtml, safeUrl } from './links.ts';

/**
 * Places in a shared pattern whose content every use may give for itself. The pattern keeps the
 * look and the order, and a use keeps only words, addresses and pictures, so a later change of the
 * pattern still reaches all of them.
 */
export interface Slot {
  slot: string;
  kind: 'text' | 'long' | 'button' | 'image';
  text: string;
  href: string;
  src: string;
  alt: string;
}
export type Words = Partial<Omit<Slot, 'kind'>> & { slot: string };
type Piece = ReturnType<typeof parseDocument>['children'][number];
type Tag = Extract<Piece, { attribs: Record<string, string> }>;

const isTag = (node: Piece): node is Tag => 'attribs' in node;
const inside = (node: Tag, name: string): Tag | undefined => {
  for (const child of node.children as Piece[]) {
    if (!isTag(child)) continue;
    const found = child.name === name ? child : inside(child, name);
    if (found) return found;
  }
  return undefined;
};
const letters = (nodes: Piece[]): string =>
  nodes
    .map((node) =>
      'data' in node && node.type === 'text'
        ? node.data
        : isTag(node)
          ? node.name === 'br'
            ? '\n'
            : letters(node.children as Piece[])
          : '',
    )
    .join('');
function marked(html: string): Tag[] {
  const found: Tag[] = [];
  const walk = (nodes: Piece[]): void => {
    for (const node of nodes) {
      if (!isTag(node)) continue;
      if (node.attribs['data-slot'] !== undefined) found.push(node);
      // Nothing with a name of its own can stand inside of another one, because replacing the outer would remove it.
      else walk(node.children as Piece[]);
    }
  };
  walk(parseDocument(html, { withStartIndices: true, withEndIndices: true }).children);
  return found;
}
const kindOf = (node: Tag): Slot['kind'] =>
  node.name === 'figure' ? 'image' : node.name === 'a' ? 'button' : node.name === 'p' ? 'long' : 'text';

/** Names of the places of a pattern with what they show when a use says nothing. A name used twice is one place. */
export function slotsOf(html: string): Slot[] {
  if (!html.includes('data-slot')) return [];
  const list = new Map<string, Slot>();
  for (const node of marked(html)) {
    const name = node.attribs['data-slot'].trim();
    if (!name || list.has(name)) continue;
    const kind = kindOf(node);
    const image = kind === 'image' ? inside(node, 'img') : undefined;
    list.set(name, {
      slot: name,
      kind,
      text: kind === 'image' ? '' : letters(node.children as Piece[]).trim(),
      href: node.attribs.href ?? '',
      src: image?.attribs.src ?? '',
      alt: image?.attribs.alt ?? '',
    });
  }
  return [...list.values()];
}
const attributesOf = (values: Record<string, string>): string =>
  Object.entries(values)
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join('');
/** Puts the content of a use into the text of a pattern and takes the names of places away. */
export function fillSlots(html: string, words: unknown): string {
  if (!html.includes('data-slot')) return html;
  const given = new Map(
    (Array.isArray(words) ? words : []).flatMap((one): [string, Words][] =>
      one && typeof one === 'object' && typeof one.slot === 'string' ? [[one.slot.trim(), one]] : [],
    ),
  );
  const cuts: [number, number, string][] = [];
  const open = (node: Tag, attribs: Record<string, string>): void => {
    const from = node.startIndex!;
    const first = (node.children as Piece[])[0]?.startIndex ?? null;
    // The end of the first tag: where its content begins, or for an empty one the closing tag.
    const to =
      first ??
      (html.slice(from, node.endIndex! + 1).endsWith(`</${node.name}>`) ? node.endIndex! + 1 - node.name.length - 3 : node.endIndex! + 1);
    cuts.push([from, to, `<${node.name}${attributesOf(attribs)}>`]);
  };
  for (const node of marked(html)) {
    const { 'data-slot': name, ...attribs } = node.attribs;
    const own = given.get(name.trim());
    const kind = kindOf(node);
    const text = (key: keyof Words): string => (typeof own?.[key] === 'string' ? own[key].trim() : '');
    if (kind === 'button' && safeUrl(text('href'))) attribs.href = safeUrl(text('href'));
    open(node, attribs);
    if (kind === 'image') {
      const image = inside(node, 'img');
      const src = safeUrl(text('src'));
      if (!image || (!src && !text('alt'))) continue;
      const { srcset: _, sizes: __, width: ___, height: ____, ...rest } = image.attribs;
      // The description belongs to the picture, so a new one does not take over the words of the old one.
      open(image, src ? { ...rest, src, alt: text('alt') } : { ...image.attribs, alt: text('alt') });
    } else if (text('text') && node.children.length) {
      const [first, last] = [node.children[0], node.children.at(-1)!];
      cuts.push([first.startIndex!, last.endIndex! + 1, escapeHtml(text('text')).replace(/\n/g, '<br>')]);
    }
  }
  return cuts.sort((a, b) => b[0] - a[0]).reduce((result, [from, to, put]) => result.slice(0, from) + put + result.slice(to), html);
}
