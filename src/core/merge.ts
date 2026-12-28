import { parseDocument } from 'htmlparser2';
import { t } from './i18n.ts';
import { escapeHtml, plain, withoutNotes } from './util.ts';

/** Splits a text into its outermost blocks. Joined again they give exactly the same text. */
export function blocksOf(html: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (const node of parseDocument(html, { withStartIndices: true, withEndIndices: true }).children) {
    const to = (node.endIndex ?? html.length - 1) + 1;
    if (to <= from) continue;
    parts.push(html.slice(from, to));
    from = to;
  }
  if (from < html.length) parts.push(html.slice(from));
  // Spaces between blocks belong to the block before them, so they never count as a change of their own.
  return parts.reduce<string[]>((list, part) => {
    if (!part.trim() && list.length) list[list.length - 1] += part;
    else list.push(part);
    return list;
  }, []);
}
/** Puts marks of remarks back on blocks that came from elsewhere without them and are otherwise the same. */
export function keepNotes(incoming: string, stored: string): string {
  if (!stored.includes('data-note')) return incoming;
  const known = new Map(
    blocksOf(stored)
      .filter((block) => block.includes('data-note'))
      .map((block) => [withoutNotes(block).trim(), block.trim()]),
  );
  return blocksOf(incoming)
    .map((block) => {
      const own = known.get(block.trim());
      return own ? block.replace(block.trim(), () => own) : block;
    })
    .join('');
}
const same = (a: string, b: string): boolean => a.trim() === b.trim();

/** Pairs of positions of the longest common sequence of two lists. */
export function pairs(a: string[], b: string[]): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && same(a[start], b[start])) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && same(a[a.length - 1 - end], b[b.length - 1 - end])) end++;
  const [rows, columns] = [a.length - start - end, b.length - start - end];
  const found: [number, number][] = Array.from({ length: start }, (_, index) => [index, index]);
  // Beyond this size the middle counts as rewritten, which keeps the comparison quick.
  if (rows && columns && rows * columns <= 4_000_000) {
    const table = Array.from({ length: rows + 1 }, () => new Uint32Array(columns + 1));
    for (let i = rows - 1; i >= 0; i--)
      for (let j = columns - 1; j >= 0; j--)
        table[i][j] = same(a[start + i], b[start + j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    for (let i = 0, j = 0; i < rows && j < columns;) {
      if (same(a[start + i], b[start + j])) found.push([start + i++, start + j++]);
      else if (table[i + 1][j] >= table[i][j + 1]) i++;
      else j++;
    }
  }
  for (let index = end; index > 0; index--) found.push([a.length - index, b.length - index]);
  return found;
}

/**
 * The same for long lists of words. Runs of words found exactly once in both texts divide them
 * into parts small enough to compare word by word.
 */
export function pairWords(a: string[], b: string[]): [number, number][] {
  if (a.length * b.length <= 1_000_000) return pairs(a, b);
  const LENGTH = 5;
  const once = (list: string[]): Map<string, number> => {
    const seen = new Map<string, number>();
    for (let index = 0; index + LENGTH <= list.length; index++) {
      const key = list.slice(index, index + LENGTH).join(' ');
      seen.set(key, seen.has(key) ? -1 : index);
    }
    return seen;
  };
  const [left, right] = [once(a), once(b)];
  const common = [...left].flatMap(([key, x]) => {
    const y = right.get(key);
    return x >= 0 && y !== undefined && y >= 0 ? [[x, y] as [number, number]] : [];
  });
  // The longest run of anchors that go forward in both texts.
  const ends: number[] = [];
  const before = new Int32Array(common.length).fill(-1);
  common.forEach(([, y], index) => {
    let [low, high] = [0, ends.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (common[ends[middle]][1] < y) low = middle + 1;
      else high = middle;
    }
    before[index] = low ? ends[low - 1] : -1;
    ends[low] = index;
  });
  const anchors: [number, number][] = [];
  for (let index = ends.at(-1) ?? -1; index >= 0; index = before[index]) anchors.unshift(common[index]);
  const found: [number, number][] = [];
  let [i, j] = [0, 0];
  for (const [x, y] of [...anchors, [a.length, b.length] as [number, number]]) {
    if (x < i || y < j) continue;
    for (const [p, q] of pairs(a.slice(i, x), b.slice(j, y))) found.push([i + p, j + q]);
    if (x < a.length) found.push([x, y]);
    [i, j] = [x + 1, y + 1];
  }
  return found;
}

export type Choice = 'mine' | 'theirs' | 'both';
export interface Clash {
  key: string;
  mine: string;
  theirs: string;
}
/** `taken` names the fields whose value came from the other side. */
export interface Merged<T> {
  value: T;
  clashes: Clash[];
  taken?: string[];
}
/** A change of the blocks from `from` up to `to`; equal numbers mean that blocks were added there. */
interface Hunk {
  from: number;
  to: number;
  blocks: string[];
}
function hunks(o: string[], x: string[]): Hunk[] {
  const list: Hunk[] = [];
  let [i, j] = [0, 0];
  for (const [p, q] of [...pairs(o, x), [o.length, x.length] as [number, number]]) {
    // Neighbouring blocks changed in place are separate changes as long as none came or went.
    if (p - i === q - j) for (; i < p; i++, j++) list.push({ from: i, to: i + 1, blocks: [x[j]] });
    else list.push({ from: i, to: p, blocks: x.slice(j, q) });
    [i, j] = [p + 1, q + 1];
  }
  return list;
}
const meet = (a: Hunk, b: Hunk): boolean => (a.from < b.to && b.from < a.to) || (a.from === a.to && b.from === b.to && a.from === b.from);

/**
 * Joins two changes of one text. Blocks changed by one side only are taken from that side; those
 * changed by both are left to a person, whose choices come back in `choices` under the same keys.
 * A `base` of null means that the common beginning is unknown, so any difference is left to the person.
 */
export function mergeText(base: string | null, mine: string, theirs: string, choices: Record<string, Choice> = {}): Merged<string> {
  if (mine === theirs || theirs === base) return { value: mine, clashes: [] };
  if (mine === base) return { value: theirs, clashes: [] };
  const clashes: Clash[] = [];
  const settle = (key: string, was: string | null, own: string, other: string): string => {
    if (same(own, other) || (was !== null && same(own, was))) return other;
    if (was !== null && same(other, was)) return own;
    const choice = Object.hasOwn(choices, key) ? choices[key] : undefined;
    if (!choice) clashes.push({ key, mine: own, theirs: other });
    return choice === 'theirs' ? other : choice === 'both' ? `${other}${own}` : own;
  };
  if (base === null) return { value: settle('content:all', null, mine, theirs), clashes };
  const [o, a, b] = [base, mine, theirs].map(blocksOf);
  const waiting = [...hunks(o, a).map((hunk) => ({ hunk, own: true })), ...hunks(o, b).map((hunk) => ({ hunk, own: false }))]
    // Added blocks go before a change of the block they were put in front of.
    .sort((x, y) => x.hunk.from - y.hunk.from || x.hunk.to - y.hunk.to);
  const parts: string[] = [];
  let at = 0;
  while (waiting.length) {
    const group = [waiting.shift()!];
    for (let next; (next = waiting.findIndex((item) => group.some((other) => meet(item.hunk, other.hunk)))) >= 0;)
      group.push(...waiting.splice(next, 1));
    const [from, to] = [Math.min(...group.map(({ hunk }) => hunk.from)), Math.max(...group.map(({ hunk }) => hunk.to))];
    parts.push(...o.slice(at, from));
    const side = (own: boolean): string => {
      let [text, place] = ['', from];
      for (const { hunk } of group.filter((item) => item.own === own).sort((x, y) => x.hunk.from - y.hunk.from || x.hunk.to - y.hunk.to)) {
        text += o.slice(place, hunk.from).join('') + hunk.blocks.join('');
        place = hunk.to;
      }
      return text + o.slice(place, to).join('');
    };
    parts.push(settle(`content:${from}-${to}`, o.slice(from, to).join(''), side(true), side(false)));
    at = to;
  }
  return { value: [...parts, ...o.slice(at)].join(''), clashes };
}

/** Joins two changes of a set of fields. A field changed by both sides in different ways is a clash, and so is any difference when `base` is unknown. */
export function mergeFields(
  base: Record<string, unknown> | null,
  mine: Record<string, unknown>,
  theirs: Record<string, unknown>,
  choices: Record<string, Choice> = {},
  prefix = '',
): Merged<Record<string, unknown>> {
  const text = (value: unknown): string => JSON.stringify(value ?? null) ?? 'null';
  const empty = (value: unknown): boolean =>
    value === undefined || value === null || value === '' || value === false || (Array.isArray(value) && !value.length);
  const equal = (a: unknown, b: unknown): boolean => text(a) === text(b) || (empty(a) && empty(b));
  const value: Record<string, unknown> = {};
  const taken: string[] = [];
  const clashes: Clash[] = [];
  for (const name of Object.keys(mine)) {
    const key = `${prefix}${name}`;
    if (equal(mine[name], theirs[name]) || (base && equal(theirs[name], base[name]))) value[name] = mine[name];
    else if (base && equal(mine[name], base[name])) {
      value[name] = theirs[name];
      taken.push(key);
    } else if (Object.hasOwn(choices, key)) {
      value[name] = choices[key] === 'theirs' ? theirs[name] : mine[name];
      if (choices[key] === 'theirs') taken.push(key);
    } else {
      value[name] = mine[name];
      const show = (item: unknown): string =>
        typeof item === 'string'
          ? item
          : Array.isArray(item) || (item && typeof item === 'object')
            ? JSON.stringify(item)
            : String(item ?? '');
      clashes.push({ key, mine: show(mine[name]), theirs: show(theirs[name]) });
    }
  }
  return { value, clashes, taken };
}

const wordsOf = (text: string): string[] => text.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? [];
function marked(before: string, after: string): string {
  const [a, b] = [wordsOf(before), wordsOf(after)];
  const common = pairs(a, b);
  let [i, j, html] = [0, 0, ''];
  const put = (tag: string, list: string[]): void => {
    const text = list.join('');
    if (text) html += text.trim() ? `<${tag}>${escapeHtml(text)}</${tag}>` : escapeHtml(text);
  };
  for (const [x, y] of [...common, [a.length, b.length]]) {
    put('del', a.slice(i, x));
    put('ins', b.slice(j, y));
    if (x < a.length) html += escapeHtml(b[y]);
    [i, j] = [x + 1, y + 1];
  }
  return html;
}
const looks = (block: string): string =>
  [...block.matchAll(/<(img|video|audio|iframe)\b[^>]*?\ssrc="([^"]*)"/g)].map((match) => match[2]).join('\n');
/** What changed between two texts, block after block, with words that came and went marked. Unchanged parts are shortened. */
export function compareText(before: string, after: string): { html: string; changes: number } {
  const [a, b] = [blocksOf(before), blocksOf(after)];
  let [i, j, changes, skipped, html] = [0, 0, 0, 0, ''];
  const rest = (): void => {
    if (skipped) html += `<p class="diff-same">${escapeHtml(t('Bloki bez zmian: {count}', { count: skipped }))}</p>`;
    skipped = 0;
  };
  for (const [x, y] of [...pairs(a, b), [a.length, b.length] as [number, number]]) {
    for (; i < x || j < y;) {
      const [was, now] = [i < x ? a[i++] : '', j < y ? b[j++] : ''];
      rest();
      changes++;
      const files =
        looks(was) === looks(now)
          ? ''
          : `${looks(was) ? `<del>${escapeHtml(looks(was))}</del>` : ''}${looks(now) ? `<ins>${escapeHtml(looks(now))}</ins>` : ''}`;
      const words = marked(plain(was), plain(now));
      html += `<div class="diff-block${was ? (now ? '' : ' is-gone') : ' is-new'}">${words}${files}${!files && plain(was) === plain(now) ? `<em>${escapeHtml(t('Zmienił się wygląd lub ustawienia tego bloku.'))}</em>` : ''}</div>`;
    }
    if (x < a.length) {
      skipped++;
      i = x + 1;
      j = y + 1;
    }
  }
  rest();
  return { html, changes };
}

/** A place where an earlier text differs from the present one. */
export interface Fragment {
  index: number;
  was: string;
  now: string;
}
const shape = (blocks: string[]): string => blocks.join('').trim();
/** Differences between the present text and an earlier one, each of which can be brought back alone. */
export const fragmentsOf = (present: string, earlier: string): Fragment[] => {
  const blocks = blocksOf(present);
  return hunks(blocks, blocksOf(earlier)).flatMap((hunk, index) => {
    const [was, now] = [shape(hunk.blocks), shape(blocks.slice(hunk.from, hunk.to))];
    return was === now ? [] : [{ index, was, now }];
  });
};
/** The present text with one fragment as it was in the earlier one. Everything else stays. */
export function bringFragment(present: string, earlier: string, index: number): string {
  const blocks = blocksOf(present);
  const hunk = hunks(blocks, blocksOf(earlier))[index];
  if (!hunk) throw new Error('Nie ma już tego fragmentu. Odśwież stronę.');
  return [...blocks.slice(0, hunk.from), ...hunk.blocks, ...blocks.slice(hunk.to)].join('');
}
