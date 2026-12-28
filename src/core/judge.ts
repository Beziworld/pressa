import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import type { DocRole } from './doc-access.ts';
import { blocksOf } from './merge.ts';
import { decodeText, textIn } from './words-in.ts';

/**
 * Judges changes of people who may only comment or suggest. A browser can be made to send
 * anything, so the server compares the document from before and after a change: once remarks and
 * the suggestions of this very person are taken away, both have to say the same.
 */
export const TEXT = 'text';
interface Mark {
  type: string;
  attrs?: Record<string, unknown>;
}
interface Part {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Mark[];
  content?: Part[];
}
const stampOf = (value: unknown): { kind: string; by: string } | null => {
  try {
    const [kind, , , by] = JSON.parse(String(value)) as string[];
    return kind ? { kind, by: String(by ?? '') } : null;
  } catch {
    return null;
  }
};

/** A part without the suggestions of `by` and without remarks; null when it exists only as such a suggestion. */
function bare(part: Part, by: string | null): Part | null {
  const marks = (part.marks ?? []).filter((mark) => mark.type !== 'remark');
  if (by !== null && marks.some((mark) => mark.type === 'suggestAdded' && mark.attrs?.by === by)) return null;
  const { suggest, ...attrs } = part.attrs ?? {};
  const stamp = by === null || !suggest ? null : stampOf(suggest);
  if (stamp?.by === by && stamp?.kind === 'added') return null;
  if (suggest && !(stamp?.by === by && stamp?.kind === 'removed')) attrs.suggest = suggest;
  for (const [name, value] of Object.entries(attrs)) if (value === null || value === undefined) delete attrs[name];
  const kept = by === null ? marks : marks.filter((mark) => !(mark.type === 'suggestRemoved' && mark.attrs?.by === by));
  const content: Part[] = [];
  for (const child of part.content ?? []) {
    const clean = bare(child, by);
    if (!clean) continue;
    const last = content.at(-1);
    // The same words may be cut into pieces differently before and after a mark has gone.
    if (clean.type === 'text' && last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(clean.marks ?? []))
      last.text += clean.text ?? '';
    else content.push(clean);
  }
  return {
    type: part.type,
    ...(part.text === undefined ? {} : { text: part.text }),
    ...(Object.keys(attrs).length ? { attrs: Object.fromEntries(Object.entries(attrs).sort(([a], [b]) => a.localeCompare(b))) } : {}),
    ...(kept.length
      ? { marks: kept.sort((a, b) => `${a.type}${JSON.stringify(a.attrs)}`.localeCompare(`${b.type}${JSON.stringify(b.attrs)}`)) }
      : {}),
    ...(content.length ? { content } : {}),
  };
}
function saying(doc: Y.Doc, by: string | null): string {
  const root = yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(TEXT)) as Part;
  const content = (root.content ?? []).flat().flatMap((part) => bare(part as Part, by) ?? []);
  // The editor keeps an empty paragraph at the end for the cursor.
  while (content.at(-1)?.type === 'paragraph' && !content.at(-1)!.content) content.pop();
  return JSON.stringify(content);
}
const others = (doc: Y.Doc): string => JSON.stringify([doc.getText('title').toString(), doc.getMap('form').toJSON()]);
/** Whether a person of this role may bring the document from one state to the other. */
export function mayChange(role: DocRole, name: string, before: Y.Doc, after: Y.Doc): boolean {
  if (role === 'edit') return true;
  if (role === 'read' || others(before) !== others(after)) return false;
  const by = role === 'suggest' ? name : null;
  return saying(before, by) === saying(after, by);
}
const squeezed = (text: string): string => text.replace(/\s+/g, '');
/**
 * Whether a document made in a browser from the stored text says what that text says. Used for
 * people who may not change it: the first of them to open an entry turns it into a document.
 */
export function isFaithful(seed: Y.Doc, title: string, html: string): boolean {
  if (seed.getText('title').toString() !== title || seed.getMap('form').size) return false;
  const words: string[] = [];
  const known = decodeText(html).replaceAll('\\', '');
  const honest = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.every(honest);
    if (value && typeof value === 'object') return Object.values(value).every(honest);
    // Short names of looks may come from the editor; addresses and sentences have to come from the text.
    if (typeof value !== 'string' || (value.length < 25 && !/[:/\s]/.test(value))) return true;
    if (value.startsWith('['))
      try {
        return honest(JSON.parse(value));
      } catch {
        /* an ordinary text */
      }
    return known.includes(value.replaceAll('\\', ''));
  };
  const walk = (part: Part): boolean => {
    if (part.text) words.push(part.text);
    return honest(part.attrs ?? {}) && (part.marks ?? []).every((mark) => honest(mark.attrs ?? {})) && (part.content ?? []).every(walk);
  };
  const root = yXmlFragmentToProsemirrorJSON(seed.getXmlFragment(TEXT)) as Part;
  if (!(root.content ?? []).flat().every((part) => walk(part as Part))) return false;
  const own = squeezed(words.join(''));
  const stored = squeezed(textIn(html));
  if (own === stored) return true;
  // Blocks such as films keep their words in attributes, so those may be missing; plain text may not.
  let at = 0;
  for (const block of blocksOf(html)) {
    if (!/^\s*<(p|h[1-6]|ul|ol|blockquote|table|pre)[\s>]/i.test(block)) continue;
    const text = squeezed(textIn(block));
    const found = own.indexOf(text, at);
    if (found < 0) return false;
    at = found + text.length;
  }
  return own.length <= stored.length;
}
