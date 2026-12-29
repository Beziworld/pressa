import { all } from './db.ts';
import { language } from './i18n.ts';
import { inLanguage, queryPosts, type Post } from './posts.ts';
import { searchPosts } from './search.ts';
import { listedTypes } from './types.ts';

/** Words of an address, without its ending and numbers. Empty for an address of a file or of a program that tries doors. */
export function wordsOfAddress(path: string): string[] {
  let last = path.split('/').filter(Boolean).at(-1) ?? '';
  try {
    last = decodeURIComponent(last);
  } catch {
    return [];
  }
  last = last.replace(/\.html?$/i, '');
  if (!last || last.length > 200 || /[.<>"'\\{}()$;=]/.test(last)) return [];
  return last
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2 && !/^\d+$/.test(word))
    .slice(0, 6);
}

/**
 * Published entries whose addresses are the closest to one that leads nowhere: first those that have
 * the same ending elsewhere or begin the same way, then those that answer to its words, also with a
 * slip in them.
 */
export async function closestTo(path: string, limit = 3): Promise<Post[]> {
  const words = wordsOfAddress(path);
  if (!words.length) return [];
  const types = listedTypes().map((type) => type.name);
  const [own, codes] = inLanguage('language', language());
  const start = words.join('-');
  const same = await all<{ id: number }>(
    `SELECT id FROM {posts} WHERE status = 'publish' AND type IN (${types.map(() => '?').join(', ')}) AND ${own} AND slug LIKE ? ORDER BY CASE WHEN slug = ? THEN 0 ELSE 1 END, id DESC LIMIT ?`,
    ...types,
    ...codes,
    `${start}%`,
    start,
    limit,
  );
  const found = new Map<number, Post>();
  if (same.length) {
    const { posts } = await queryPosts({ total: false, type: types, ids: same.map((row) => row.id), perPage: limit, language: null });
    for (const post of posts) found.set(post.id, post);
  }
  // Fewer and fewer words, because one that is not on the site would leave nothing.
  for (let count = words.length; count > 0 && !found.size; count -= 1) {
    const { posts } = await searchPosts(words.slice(0, count).join(' '), { perPage: limit });
    for (const post of posts) found.set(post.id, post);
    if (count === 1 && words.length > 1 && !found.size)
      for (const post of (await searchPosts(words.at(-1)!, { perPage: limit })).posts) found.set(post.id, post);
  }
  return [...found.values()].slice(0, limit);
}
