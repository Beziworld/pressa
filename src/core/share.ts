import { randomBytes, timingSafeEqual } from 'node:crypto';
import { all, count, get, insert, now, run } from './db.ts';
import { isWithin } from './util.ts';
import { formatDate, findPost, type Post } from './posts.ts';
import { sign, siteUrl } from './render.ts';
import { digest, hashPassword, verifyPassword, type User } from './users.ts';

/** A link that shows one entry, also an unpublished one, to somebody without an account until the day it ends. */
export interface ShareLink {
  id: number;
  author: string;
  created_at: string;
  expires_at: string;
  opened: number;
  opened_at: string | null;
  password: string | null;
  role: string | null;
}
const LIMIT = 20;
export const SHARE_DAYS = [1, 7, 30];

/** Makes a link and returns its address. Only a digest is stored, so the address cannot be shown again. */
export async function shareEntry(
  user: User,
  post: Post,
  days: number,
  { password = '', role = 'read' }: { password?: string; role?: 'read' | 'comment' } = {},
): Promise<{ id: number; url: string }> {
  if (post.status === 'trash') throw new Error('Ta treść jest w koszu. Najpierw ją przywróć.');
  if (!SHARE_DAYS.includes(days)) throw new Error('Wybierz, jak długo link ma działać.');
  if (password && password.length < 6) throw new Error('Hasło do linku musi mieć co najmniej 6 znaków.');
  await run('DELETE FROM {share_links} WHERE expires_at < ?', now());
  if ((await count('SELECT COUNT(*) FROM {share_links} WHERE post_id = ?', post.id)) >= LIMIT)
    throw new Error('Ta treść ma już 20 linków. Wyłącz nieużywane.');
  const token = randomBytes(32).toString('base64url');
  const id = await insert('share_links', {
    post_id: post.id,
    user_id: user.id,
    token: digest(token),
    password: password ? await hashPassword(password) : null,
    role,
    created_at: now(),
    expires_at: new Date(Date.now() + days * 864e5).toISOString(),
  });
  return { id, url: siteUrl(`/pressa/share/${token}`) };
}
export const shareLinks = (postId: number): Promise<ShareLink[]> =>
  all<ShareLink>(
    "SELECT s.id, COALESCE(u.name, '') AS author, s.created_at, s.expires_at, s.opened, s.opened_at, s.password, s.role FROM {share_links} s LEFT JOIN {users} u ON u.id = s.user_id WHERE s.post_id = ? AND s.expires_at > ? ORDER BY s.id DESC",
    postId,
    now(),
  );
export const shareItems = async (postId: number) =>
  (await shareLinks(postId)).map((link) => ({
    id: link.id,
    author: link.author,
    until: formatDate(link.expires_at, { dateStyle: 'medium', timeStyle: 'short' }),
    opened: link.opened,
    locked: !!link.password,
    comments: link.role === 'comment',
    seen: link.opened_at ? formatDate(link.opened_at, { dateStyle: 'medium', timeStyle: 'short' }) : '',
  }));
export const stopSharing = async (postId: number, id: number): Promise<boolean> =>
  (await run('DELETE FROM {share_links} WHERE id = ? AND post_id = ?', id, postId)).changes > 0;

export const shareCookie = (postId: number): string => `pressa_share_${postId}`;
interface Link {
  id: number;
  post_id: number;
  password: string | null;
  role: string | null;
}
const linkOf = async (token: string | null | undefined): Promise<Link | undefined> =>
  token && /^[\w-]{43}$/.test(token)
    ? get<Link>('SELECT id, post_id, password, role FROM {share_links} WHERE token = ? AND expires_at > ?', digest(token), now())
    : undefined;
/** Proof that the password of a link was given. It ends when the link does. */
const proof = (link: Link): string => sign(`share:${link.id}:${link.password}`);
/** What the browser keeps after a link has been opened. */
export const keepsake = async (token: string): Promise<string> => {
  const link = await linkOf(token);
  return link?.password ? `${token}.${proof(link)}` : token;
};
export const needsPassword = async (token: string | undefined): Promise<boolean> => !!(await linkOf(token))?.password;
const tries = new Map<number, { count: number; from: number }>();
const TRIES = 10;
/** Checks the password of a link. After several mistakes the link rests for a quarter of an hour. */
export async function opensLink(token: string, password: string): Promise<boolean> {
  const link = await linkOf(token);
  if (!link?.password) return !!link;
  const known = tries.get(link.id);
  const past = known && isWithin(known.from, 9e5) ? known : { count: 0, from: Date.now() };
  if (past.count >= TRIES) throw new Error('Zbyt wiele prób. Spróbuj za kwadrans.');
  // Counted before the check, because several tries may come at once.
  past.count++;
  if (tries.size > 5000) tries.clear();
  tries.set(link.id, past);
  if (!(await verifyPassword(password, link.password))) return false;
  tries.delete(link.id);
  return true;
}
/**
 * The entry behind the key of a link, or undefined when the link has ended, was switched off, or
 * never existed. The key travels in the address only once: it is then kept in a cookie, so scripts
 * of the page, such as statistics, never see it.
 */
export async function sharedEntry(
  value: string | null | undefined,
  opening = false,
): Promise<(Post & { shareRole: 'read' | 'comment' }) | undefined> {
  const [token, given = ''] = String(value ?? '').split('.');
  const link = await linkOf(token);
  if (!link || (link.password && !matches(given, proof(link)))) return undefined;
  const post = await findPost(link.post_id);
  if (!post || post.status === 'trash') return undefined;
  if (opening) await run('UPDATE {share_links} SET opened = opened + 1, opened_at = ? WHERE id = ?', now(), link.id);
  // Whoever has the link does not need the password of the entry as well, and a guest only reads.
  return { ...post, password: null, comments_open: 0, shareRole: link.role === 'comment' ? 'comment' : 'read' };
}
const matches = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
