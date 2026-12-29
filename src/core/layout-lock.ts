import { can, type User } from './users.ts';
import { option } from './options.ts';

/** Mark of an entry whose layout stays as it is for everybody without the permission `edit_layout`. */
export const LOCK = '_layout_locked';
export const isLocked = (type: string, meta: Record<string, unknown>): boolean =>
  meta[LOCK] === true || option<string[]>('layout_lock', []).includes(type);
export const mayRearrange = (user: User | null): boolean => can(user, 'edit_layout');

const BLOCK = /^(?:h[1-6]|p|ul|ol|li|blockquote|pre|table|thead|tbody|tfoot|tr|td|th|figure|div|section|aside|article|details|summary|hr)$/;
/**
 * The build of a text without its words: which blocks stand in it, in what order and with what look.
 * Inline marks, pictures, addresses and captions are left out, and paragraphs, points of a list,
 * rows and questions that follow each other count as one, so there may be more or fewer of them.
 */
export function layoutOf(html: string): string {
  let shape = '';
  for (const [, close, tag, rest] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:[^>"]|"[^"]*")*)>/gi)) {
    const name = tag.toLowerCase();
    if (!BLOCK.test(name)) continue;
    if (close) {
      shape += `</${name}>`;
      continue;
    }
    const read = (key: string): string => new RegExp(`\\s${key}="([^"]*)"`).exec(rest)?.[1] ?? '';
    const looks = read('class').split(/\s+/).filter(Boolean).sort().join('.');
    const block = read('data-block');
    const settings =
      block === 'pattern'
        ? `pattern-${/(?:&quot;|&#34;)id(?:&quot;|&#34;):\s*(\d+)/.exec(read('data-attrs'))?.[1] ?? ''}`
        : read('data-attrs');
    shape += `<${name}${looks && ` ${looks}`}${block && ` ${block} ${settings}`}>${name === 'hr' ? '</hr>' : ''}`;
  }
  for (let before = ''; before !== shape;) {
    before = shape;
    shape = shape.replace(/(<(p|li|tr|details)\b[^>]*>(?:(?!<\/?\2\b)[\s\S])*<\/\2>)\1+/g, '$1');
  }
  return shape;
}
/** Refuses a text whose build differs from the stored one, when the entry is locked for this person. */
export function demandLayout(user: User, type: string, meta: Record<string, unknown>, before: string, after: string): void {
  if (!mayRearrange(user) && isLocked(type, meta) && !sameLayout(before, after))
    throw new Error('Układ tej strony jest zablokowany. Zmień teksty i zdjęcia, a budowę zostaw taką, jaka jest.');
}
export const sameLayout = (before: string, after: string): boolean => before === after || layoutOf(before) === layoutOf(after);
