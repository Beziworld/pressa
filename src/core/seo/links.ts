import { all, count, get, insert, run, transaction, type Row } from '../db.ts';
import { mainLanguage, siteLanguages, splitPath, withLanguage } from '../i18n.ts';
import { option, siteAddress } from '../options.ts';
import { findPost, permalink, type Post } from '../posts.ts';
import { resolve } from '../query.ts';
import { findRedirect, isEnd, ownPath } from '../redirects.ts';
import { contentType, contentTypes } from '../types.ts';
import { canEdit } from '../access.ts';
import type { User } from '../users.ts';
import { plain } from '../util.ts';
import { fold, meaning, sameWord, words } from './words.ts';

/** Which entry links to which. The index is written with every save, so counting does not read the content. */
export interface LinkRow {
  post_id: number;
  target_id: number | null;
  url: string;
  state: '' | 'broken';
}
const LISTS = ['front', 'home', 'archive', 'term', 'author', 'date', 'search'];

/** Finds out what an own address shows; `broken` when nothing is there. */
async function follow(address: string, hops = 0): Promise<{ id: number | null; broken: boolean }> {
  const url = new URL(address, siteAddress());
  // Rules come first, as they do for visitors.
  const rule = /^\/(uploads|admin|api|pressa)(\/|$)/.test(url.pathname) ? null : await findRedirect(url.pathname);
  if (rule) {
    if (isEnd(rule.rule.code) || hops > 9) return { id: null, broken: true };
    const inside = ownPath(rule.location, url.pathname);
    return inside === null ? { id: null, broken: false } : follow(inside === '/' ? '/' : `${encodeURI(inside)}/`, hops + 1);
  }
  if (/^\/(uploads|admin|api|pressa|feed|sitemap\.xml|robots\.txt|llms\.txt|ads\.txt|security\.txt|\.well-known)(\/|$)/.test(url.pathname))
    return {
      id: null,
      broken:
        url.pathname.startsWith('/uploads/') &&
        !(await get('SELECT 1 AS found FROM {media} WHERE file = ?', decodeURIComponent(url.pathname.slice(9)))),
    };
  return withLanguage(splitPath(url.pathname).language, true, async () => {
    const query = await resolve(url);
    // Visitors go to the proper address first, and a rule may wait for them there.
    if (query.redirect && hops < 10) return follow(query.redirect, hops + 1);
    if (query.post) return { id: query.post.id, broken: false };
    return { id: null, broken: !LISTS.includes(query.kind) };
  });
}
export async function indexLinks(post: Post): Promise<void> {
  const live = post.status === 'publish' || post.status === 'future' || post.status === 'private';
  const addresses = live
    ? new Set(
        [...post.content.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)]
          .map((match) => match[1].replace(/&amp;/g, '&'))
          .filter((href) => /^(\/(?!\/)|https?:)/.test(href)),
      )
    : new Set<string>();
  const rows: LinkRow[] = [];
  for (const url of addresses) {
    const inner = url.startsWith('/');
    const { id, broken } = inner ? await follow(url).catch(() => ({ id: null, broken: true })) : { id: null, broken: false };
    if (id !== post.id) rows.push({ post_id: post.id, target_id: id, url: url.slice(0, 480), state: broken ? 'broken' : '' });
  }
  await transaction(async () => {
    await run('DELETE FROM {links} WHERE post_id = ?', post.id);
    for (const row of rows) await insert('links', { ...row });
  });
}
/** Task: checks the links of every entry again, because the other side changes without a word. */
export async function reindexLinks(): Promise<number> {
  let last = 0;
  let total = 0;
  for (;;) {
    const posts = await all<Post>(
      "SELECT * FROM {posts} WHERE id > ? AND status IN ('publish', 'future', 'private') ORDER BY id LIMIT 100",
      last,
    );
    if (!posts.length) return total;
    for (const post of posts) {
      await indexLinks(post);
      total++;
    }
    last = posts.at(-1)!.id;
  }
}
export const incoming = (id: number): Promise<number> =>
  count(
    "SELECT COUNT(DISTINCT l.post_id) FROM {links} l JOIN {posts} p ON p.id = l.post_id AND p.status = 'publish' WHERE l.target_id = ?",
    id,
  );

export interface BrokenLink {
  url: string;
  post: Post;
}
export async function brokenLinks(limit = 200): Promise<BrokenLink[]> {
  const rows = await all<LinkRow>(
    "SELECT l.* FROM {links} l JOIN {posts} p ON p.id = l.post_id AND p.status = 'publish' WHERE l.state = 'broken' ORDER BY l.post_id DESC, l.url LIMIT ?",
    limit,
  );
  return (await Promise.all(rows.map(async (row) => ({ url: row.url, post: (await findPost(row.post_id))! })))).filter((row) => row.post);
}
/** Published entries nothing leads to: neither another entry nor a menu. */
export async function orphans(limit = 200): Promise<Post[]> {
  const menus = new Set(
    (await all('SELECT items FROM {menus}')).flatMap((row) => {
      try {
        return (JSON.parse(row.items) as { kind: string; ref: number }[]).filter((item) => item.kind === 'post').map((item) => item.ref);
      } catch {
        return [];
      }
    }),
  );
  const rows = await all<Post>(
    "SELECT * FROM {posts} WHERE status = 'publish' AND id NOT IN (SELECT target_id FROM {links} l JOIN {posts} s ON s.id = l.post_id AND s.status = 'publish' WHERE l.target_id IS NOT NULL) ORDER BY published_at DESC LIMIT ?",
    limit + menus.size + 2,
  );
  return rows.filter((post) => !menus.has(post.id) && post.id !== option('front_page') && post.id !== option('posts_page')).slice(0, limit);
}

export interface Suggestion {
  id: number;
  title: string;
  url: string;
  phrase: string;
  cornerstone: boolean;
}
/**
 * Entries worth linking to from a text: those whose title or phrase the text talks about. Key
 * content comes first, and what is already linked is left out.
 */
export async function suggestLinks(post: { id: number; language: string }, html: string, limit = 8): Promise<Suggestion[]> {
  const code = post.language || mainLanguage();
  const linked = new Set([...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]));
  const totals = new Map<string, number>();
  for (const word of words(fold(plain(html).slice(0, 60_000)))) if (word.length > 2) totals.set(word, (totals.get(word) ?? 0) + 1);
  if (!totals.size) return [];
  const vocabulary = [...totals];
  const seen = new Map<string, number>();
  const weight = (word: string): number => {
    if (!seen.has(word))
      seen.set(
        word,
        vocabulary.reduce((sum, [other, times]) => sum + (sameWord(word, other, code) ? times : 0), 0),
      );
    return seen.get(word)!;
  };
  const types = contentTypes().map((type) => type.name);
  const rows = await all(
    `SELECT p.*, f.value AS focus, c.value AS corner FROM {posts} p LEFT JOIN {post_meta} f ON f.post_id = p.id AND f.name = 'seo_focus' LEFT JOIN {post_meta} c ON c.post_id = p.id AND c.name = 'seo_cornerstone' WHERE p.status = 'publish' AND p.id != ? AND p.type IN (${types.map(() => '?').join(', ')}) AND p.language IN (?, ?) ORDER BY p.published_at DESC LIMIT 3000`,
    post.id,
    ...types,
    code,
    code === mainLanguage() ? '' : code,
  );
  const scored = rows
    .map((row) => {
      let focus = '';
      try {
        focus = String(JSON.parse(row.focus ?? '""') ?? '');
      } catch {
        focus = '';
      }
      const wanted = meaning(focus || row.title, code).filter((word) => word.length > 2);
      const hits = wanted.map(weight);
      const share = wanted.length ? hits.filter(Boolean).length / wanted.length : 0;
      const cornerstone = row.corner === 'true';
      return {
        row,
        focus,
        cornerstone,
        score: share < 0.5 ? 0 : share * Math.log2(1 + hits.reduce((sum, hit) => sum + Math.min(hit, 6), 0)) * (cornerstone ? 1.5 : 1),
      };
    })
    .filter((item) => item.score > 0.8)
    .sort((a, b) => b.score - a.score);
  const result: Suggestion[] = [];
  for (const { row, focus, cornerstone } of scored) {
    const url = await permalink(row as Post);
    if (!linked.has(url)) result.push({ id: row.id, title: row.title, url, phrase: focus, cornerstone });
    if (result.length >= limit) break;
  }
  return result;
}
/** Other entries that aim at the same phrase. An account learns only about those that are public or that it may edit. */
export async function phraseUsers(phrase: string, id: number, user?: User): Promise<{ id: number; type: string; title: string }[]> {
  const wanted = fold(phrase.trim());
  if (!wanted) return [];
  const phrases = await all("SELECT post_id, value FROM {post_meta} WHERE name = 'seo_focus' AND post_id != ?", id);
  const same = phrases
    .filter((row) => {
      try {
        return fold(String(JSON.parse(row.value)).trim()) === wanted;
      } catch {
        return false;
      }
    })
    .map((row) => row.post_id as number);
  const rows: Row[] = [];
  for (let start = 0; start < same.length; start += 500) {
    const part = same.slice(start, start + 500);
    rows.push(
      ...(await all(
        `SELECT id, type, title, status, password, author_id, language FROM {posts} WHERE status != 'trash' AND id IN (${part.map(() => '?').join(', ')}) ORDER BY id`,
        ...part,
      )),
    );
  }
  return rows
    .filter(
      (row) =>
        !user ||
        (row.status === 'publish' &&
          !row.password &&
          !!contentType(row.type) &&
          siteLanguages().includes(row.language || mainLanguage())) ||
        canEdit(user, row as Post),
    )
    .map(({ id: other, type, title }) => ({ id: other, type, title }));
}
