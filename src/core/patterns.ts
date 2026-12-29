import { parseDocument } from 'htmlparser2';
import { all } from './db.ts';
import { language } from './i18n.ts';
import { findPost, translationOf, type Post } from './posts.ts';
import { fillSlots } from './slots.ts';
import { PATTERN } from './types.ts';

/** Places in a text that show a shared pattern. */
const PLACE = /<div(?:[^>"]|"[^"]*")*?\sdata-block="pattern"(?:[^>"]|"[^"]*")*><\/div>/g;
/** Which pattern a place shows and what it puts into it. */
function readPlace(place: string): { id: number; words: unknown } {
  try {
    const [node] = parseDocument(place).children;
    const data = JSON.parse(('attribs' in node && node.attribs['data-attrs']) || '{}');
    return { id: Number(data.id) || 0, words: data.words };
  } catch {
    return { id: 0, words: [] };
  }
}
const DEEPEST = 6;

const ready = (post: Post | undefined): post is Post => post?.type === PATTERN && post.status === 'publish' && !post.password;
/** What a place shows on a page in a language: the finished translation of the pattern, or the pattern itself. */
export async function visiblePattern(id: number, code = language()): Promise<Post | undefined> {
  const found = await findPost(id);
  if (found?.type !== PATTERN) return undefined;
  const own = await translationOf(found, code);
  return ready(own) ? own : ready(found) ? found : undefined;
}
/**
 * Text of a pattern as ordinary blocks, with the shared patterns inside of it written out too.
 * With `words` its places are filled, and without them they keep their names.
 */
export async function plainPattern(post: Post, code = language(), open: number[] = [], words?: unknown): Promise<string> {
  const content = words === undefined ? post.content : fillSlots(post.content, words);
  let html = '';
  let from = 0;
  for (const match of content.matchAll(PLACE)) {
    const place = readPlace(match[0]);
    const inner = await visiblePattern(place.id, code);
    html +=
      content.slice(from, match.index) +
      (inner && inner.id !== post.id && !open.includes(inner.id) && open.length < DEEPEST
        ? await plainPattern(inner, code, [...open, post.id], place.words ?? [])
        : '');
    from = match.index + match[0].length;
  }
  return html + content.slice(from);
}
/** Adds the patterns that entries show, their translations and the patterns inside of those. */
export async function withPatterns(ids: number[]): Promise<number[]> {
  const list = new Set(ids);
  for (const id of list) {
    const post = await findPost(id);
    for (const [place] of (post?.content ?? '').matchAll(PLACE)) {
      const found = await findPost(readPlace(place).id);
      if (found?.type !== PATTERN || found.status === 'trash') continue;
      list.add(found.id);
      if (found.translation)
        for (const other of await all("SELECT id FROM {posts} WHERE translation = ? AND status != 'trash'", found.translation))
          list.add(other.id);
    }
  }
  return [...list];
}
