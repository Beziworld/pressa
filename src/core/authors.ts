import { all, get, insert, run } from './db.ts';
import { findUser, type User } from './users.ts';

/** Field of an entry with the numbers of the people who wrote it together with its author. */
export const CO_AUTHORS = 'coauthors';
export const readCoAuthors = (value: unknown): number[] =>
  [...new Set((Array.isArray(value) ? value : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, 20);
/** Everybody who signs an entry, its author first. */
export async function authorsOf(post: { id: number; author_id: number | null }): Promise<User[]> {
  const rows = await all('SELECT user_id FROM {co_authors} WHERE post_id = ? ORDER BY id', post.id);
  const people = await Promise.all([...new Set([post.author_id, ...rows.map((row) => Number(row.user_id))])].map((id) => findUser(id)));
  return people.filter((person) => !!person);
}
/** The table follows the field, so that lists of an author need not read the fields of every entry. */
export async function keepCoAuthors(postId: number, value: unknown): Promise<void> {
  await run('DELETE FROM {co_authors} WHERE post_id = ?', postId);
  for (const id of readCoAuthors(value))
    if (await get('SELECT 1 AS found FROM {users} WHERE id = ?', id)) await insert('co_authors', { post_id: postId, user_id: id });
}
export const isCoAuthor = async (userId: number): Promise<boolean> =>
  !!(await get('SELECT 1 AS found FROM {co_authors} WHERE user_id = ? LIMIT 1', userId));

/** Pages of a person elsewhere, one address in each line. Only addresses of the web are kept. */
export const linksOf = (person: { links?: string }): { url: string; name: string }[] =>
  (person.links ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^https?:\/\/[^\s"<>]+$/.test(line) && URL.canParse(line))
    .slice(0, 10)
    .map((url) => {
      const host = new URL(url).hostname.replace(/^www\./, '');
      return { url, name: NAMES[host] ?? host };
    });
const NAMES: Record<string, string> = {
  'linkedin.com': 'LinkedIn',
  'x.com': 'X',
  'twitter.com': 'X',
  'facebook.com': 'Facebook',
  'instagram.com': 'Instagram',
  'youtube.com': 'YouTube',
  'github.com': 'GitHub',
  'tiktok.com': 'TikTok',
  'bsky.app': 'Bluesky',
  'threads.com': 'Threads',
  'threads.net': 'Threads',
  'orcid.org': 'ORCID',
  'pl.wikipedia.org': 'Wikipedia',
  'en.wikipedia.org': 'Wikipedia',
};
