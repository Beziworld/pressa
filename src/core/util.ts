import { parseDocument } from 'htmlparser2';
import { FRAME_HOSTS } from './embed.ts';
import { relWords } from './link-words.ts';
import sanitizeHtml from 'sanitize-html';

const LETTERS: Record<string, string> = { ł: 'l', ß: 'ss', æ: 'ae', ø: 'o', đ: 'd' };
export const slugify = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[łßæøđ]/g, (letter) => LETTERS[letter])
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180);

export const plain = (html: string): string =>
  sanitizeHtml(html.replace(/<\/(p|h\d|li|div)>/g, ' '), { allowedTags: [], allowedAttributes: {} })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

export const trimWords = (text: string, words = 40): string => {
  const list = text.split(' ');
  return list.length > words ? `${list.slice(0, words).join(' ')}…` : text;
};

/** Rich text that editors may save. Scripts, event handlers, inline styles and foreign frames are dropped. */
export const cleanHtml = (html: string): string =>
  sanitizeHtml(html, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      'img',
      'figure',
      'figcaption',
      'iframe',
      'video',
      'audio',
      'source',
      'track',
      'h1',
      'h2',
      'del',
      'ins',
      'details',
      'summary',
      'picture',
    ],
    allowedAttributes: {
      '*': ['class', 'id', 'title', 'lang', 'dir', 'aria-label', 'data-suggest', 'data-by', 'data-at', 'data-when'],
      div: ['data-block', 'data-attrs'],
      span: ['data-note'],
      ...Object.fromEntries(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'figure'].map((name) => [name, ['data-slot']])),
      a: ['data-slot', 'href', 'name', 'target', 'rel', 'download'],
      img: ['src', 'srcset', 'sizes', 'alt', 'width', 'height', 'loading', 'decoding'],
      iframe: ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen', 'loading'],
      video: ['src', 'controls', 'poster', 'width', 'height', 'preload', 'loop', 'muted', 'playsinline'],
      audio: ['src', 'controls', 'preload'],
      source: ['src', 'type', 'srcset', 'media'],
      track: ['src', 'kind', 'srclang', 'label', 'default'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan', 'scope'],
      ol: ['start', 'type'],
      details: ['open'],
    },
    allowedIframeHostnames: FRAME_HOSTS,
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: attribs.target === '_blank' ? { ...attribs, rel: `noopener ${relWords(attribs.rel)}`.trim() } : attribs,
      }),
    },
  });

/**
 * Turns links to the site itself into addresses without the domain and folder, so content keeps
 * working after a change of domain or a move between a test copy and the live site.
 */
export function localLinks(html: string, address: string): string {
  const origin = address.replace(/^https?:/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html.replace(
    new RegExp(`(\\s(?:href|src|srcset|poster)="|,\\s*)https?:${origin}(?=[/"?#\\s])/*`, 'gi'),
    (whole, before: string, at: number) => (before.startsWith(',') && !/srcset="[^"]*$/i.test(html.slice(0, at)) ? whole : `${before}/`),
  );
}

/** Size of a file or of data in words, such as 12 KB. */
export const sizeText = (bytes: number): string =>
  bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
export { escapeHtml, safeUrl } from './links.ts';
/** Whether something from this moment is younger than the span. Something from the future is not: the clock has been put back since. */
export const isWithin = (at: number, span: number, now = Date.now()): boolean => now >= at && now - at < span;

/** Files of a field that takes many of them, whichever way the hosting has passed them on. */
export const formFiles = (form: FormData, name: string): File[] =>
  [...form.entries()]
    .filter(([key, value]) => key.replace(/\[\d*\]$/, '') === name && value instanceof File && value.size > 0)
    .map(([, value]) => value as File);

const FORBIDDEN = ['__proto__', 'constructor', 'prototype'];
/**
 * Turns form names such as `rows[r0][title]` into nested objects. Keys like `r0` become a
 * list in the order of the fields on the page, so rows can be moved without renumbering.
 */
export function parseForm(form: FormData): Record<string, any> {
  const root: Record<string, any> = {};
  for (const [name, value] of form.entries()) {
    const keys = [...name.matchAll(/[^[\]]+|\[\]/g)].map(([part]) => part);
    if (!keys.length || keys.some((part) => FORBIDDEN.includes(part))) continue;
    let node: any = root;
    for (let index = 0; index < keys.length; index++) {
      const part = keys[index];
      if (part === '[]') {
        if (Array.isArray(node)) node.push(value);
        break;
      }
      if (index === keys.length - 1) node[part] = value;
      else {
        if (!node[part] || typeof node[part] !== 'object') node[part] = keys[index + 1] === '[]' ? [] : {};
        node = node[part];
      }
    }
  }
  return listify(root);
}
/** Number a row had when the form was drawn, by which it finds what was stored for it after others were removed or moved. */
export const ROW = Symbol('row');
function listify(node: any): any {
  if (Array.isArray(node)) return node;
  if (!node || typeof node !== 'object' || node instanceof Blob) return node;
  const keys = Object.keys(node);
  // Plain numbers come from hostings whose PHP takes a form apart and numbers the values of `name[]` itself.
  if (keys.length && keys.every((part) => /^r?\d+$/.test(part)))
    return keys.map((part) => {
      const row = listify(node[part]);
      if (row && typeof row === 'object' && !(row instanceof Blob))
        Object.defineProperty(row, ROW, { value: Number(part.replace('r', '')), enumerable: false });
      return row;
    });
  return Object.fromEntries(keys.map((part) => [part, listify(node[part])]));
}

/**
 * Takes away the marks of remarks of the team, which stay in the stored text so that a remark
 * follows its words. A mark is a `span` with nothing but the number of the remark.
 */
export function withoutNotes(html: string): string {
  if (!html.includes('data-note')) return html;
  const open: boolean[] = [];
  // Values stand in quotes, so words that only look like the attribute are never taken for it.
  return html.replace(/<span((?:\s+[\w-]+(?:="[^"]*")?)*)\s*>|<\/span>/gi, (tag, list: string | undefined) => {
    if (tag[1] === '/') return open.pop() ? '' : tag;
    const attributes = list?.match(/[\w-]+(?:="[^"]*")?/g) ?? [];
    const others = attributes.filter((item) => !/^data-note(=|$)/i.test(item));
    const bare = attributes.length > 0 && !others.length;
    open.push(bare);
    return bare ? '' : others.length === attributes.length ? tag : `<span ${others.join(' ')}>`;
  });
}

/**
 * The text as it is without suggestions nobody has accepted: added words and blocks are left out,
 * removed ones stay, and marks of remarks go. Everything visitors, feeds and searches get is made of it.
 */
export function forVisitors(html: string): string {
  const text = withoutNotes(html);
  if (!text.includes('data-suggest')) return text;
  const cuts: [number, number, string][] = [];
  const walk = (nodes: ReturnType<typeof parseDocument>['children']): void => {
    for (const node of nodes) {
      if (!('attribs' in node)) continue;
      const [from, to] = [node.startIndex!, node.endIndex! + 1];
      const state = node.attribs['data-suggest']?.split(':')[0];
      if (state === 'added') {
        cuts.push([from, to, '']);
        continue;
      }
      if (state !== undefined) {
        const open = text.indexOf('>', from) + 1;
        if (node.name === 'del') {
          cuts.push([from, open, '']);
          if (text.slice(0, to).endsWith('</del>')) cuts.push([to - 6, to, '']);
        } else cuts.push([from, open, text.slice(from, open).replace(/\sdata-(?:suggest|by|at)="[^"]*"/g, '')]);
      }
      walk(node.children);
    }
  };
  walk(parseDocument(text, { withStartIndices: true, withEndIndices: true }).children);
  return cuts.sort((a, b) => b[0] - a[0]).reduce((result, [from, to, put]) => result.slice(0, from) + put + result.slice(to), text);
}
/** A path of this site taken from a form, without its parameters; anything else becomes the front page. */
export const innerPath = (value: unknown): string => {
  const path = String(value ?? '');
  return /^\/(?![/\\])[^\s\\]*$/.test(path) ? path.split(/[?#]/)[0] : '/';
};

/** Something read from a file or sent by another program: its shape is not known until it is checked. */
export type Data = Record<string, unknown>;
export const isData = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value);
/** The value when it is an object, or an empty one. */
export const dataOf = (value: unknown): Data => (isData(value) ? value : {});
