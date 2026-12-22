import { visitorKey } from './antispam.ts';
import { labels, mainLanguage, t } from './i18n.ts';
import { all, count, get, insert, now, run, transaction, update } from './db.ts';
import { applyFilters, doAction } from './hooks.ts';
import { sendMail } from './mail.ts';
import { option } from './options.ts';
import { learn, listed, noteHeld, type Reason } from './spam.ts';
import { findPost, type Post } from './posts.ts';
import { contentType } from './types.ts';
import { can, inTurn, type User } from './users.ts';
import { escapeHtml, safeUrl } from './util.ts';

export type CommentStatus = 'approved' | 'pending' | 'spam' | 'trash';
export const COMMENT_STATUS: Record<CommentStatus, string> = labels({ approved: 'Zatwierdzony', pending: 'Oczekuje', spam: 'Spam', trash: 'W koszu' });
export interface Comment { id: number; post_id: number; parent_id: number | null; user_id: number | null; author: string; email: string; url: string; content: string; status: CommentStatus; created_at: string; replies?: Comment[] }

export function commentsOpen(post: Post): boolean {
  const days = option('comments_close_days');
  return option('comments_enabled') && !!contentType(post.type)?.supports.includes('comments') && !!post.comments_open && post.status === 'publish' && !(days > 0 && Date.now() - Date.parse(post.published_at ?? post.created_at) > days * 864e5);
}
export async function commentTree(postId: number): Promise<Comment[]> {
  const list = (await all<Comment>("SELECT * FROM {comments} WHERE post_id = ? AND status = 'approved' ORDER BY id", postId)).map((comment) => ({ ...comment, replies: [] as Comment[] }));
  const byId = new Map(list.map((comment) => [comment.id, comment]));
  return list.filter((comment) => {
    const parent = comment.parent_id ? byId.get(comment.parent_id) : undefined;
    parent?.replies.push(comment);
    return !parent;
  });
}
export const commentCount = (postId: number): Promise<number> => count("SELECT COUNT(*) FROM {comments} WHERE post_id = ? AND status = 'approved'", postId);

export interface CommentInput { author: string; email: string; url: string; content: string; parent_id: number | null }
export async function addComment(post: Post, input: CommentInput, user: User | null, address = '', held: Reason[] = []): Promise<Comment> {
  if (!commentsOpen(post)) throw new Error('Komentarze są wyłączone.');
  const author = user?.name ?? input.author.trim().slice(0, 100);
  const email = user?.email ?? input.email.trim().slice(0, 190);
  const content = input.content.trim().slice(0, 5000);
  if (!author || !/^\S+@\S+\.\S+$/.test(email) || content.length < 2) throw new Error('Podaj imię, poprawny e-mail i treść komentarza.');
  const moderator = can(user, 'moderate');
  const visitor = address ? visitorKey('comment', address) : '';
  const links = (content.match(/https?:\/\//g) ?? []).length;
  const reasons = moderator ? [] : [...new Set<Reason>([...held, ...(links > 2 ? ['links' as const] : []), ...(listed({ author, email, url: input.url, text: content, address }) ? ['blocked' as const] : [])])];
  const initial: CommentStatus = moderator ? 'approved' : reasons.length ? 'spam' : option('comments_moderation') ? 'pending' : 'approved';
  const status = await applyFilters('comment.status', initial, { author, email, content });
  const parent = input.parent_id && (await get('SELECT id FROM {comments} WHERE id = ? AND post_id = ?', input.parent_id, post.id)) ? input.parent_id : null;
  const limit = moderator || !visitor ? 0 : option('comments_per_hour');
  // Comments of one address are stored one after another, so a burst cannot get ahead of the limit.
  const id = await inTurn(`comment:${visitor || Math.random()}`, async () => {
    if (limit > 0 && (await count('SELECT COUNT(*) FROM {comments} WHERE visitor = ? AND created_at >= ?', visitor, new Date(Date.now() - 36e5).toISOString())) >= limit) throw new Error('Za dużo komentarzy w krótkim czasie. Spróbuj ponownie za godzinę.');
    return insert('comments', { post_id: post.id, parent_id: parent, user_id: user?.id ?? null, author, email, url: safeUrl(input.url).slice(0, 400), content, status, visitor, trashed_at: status === 'trash' ? now() : null, created_at: now() });
  });
  const comment = (await get<Comment>('SELECT * FROM {comments} WHERE id = ?', id))!;
  if (status === 'spam') await noteHeld(`comment:${id}`, reasons);
  await doAction('comment.created', comment);
  if (option('comments_notify') && status !== 'spam' && option('admin_email')) {
    sendMail({ to: option('admin_email'), subject: t('Nowy komentarz: {title}', { title: post.title }, mainLanguage()), html: `<p>${escapeHtml(t('{author} pisze:', { author }, mainLanguage()))}</p><p>${escapeHtml(content)}</p>` }).catch((error) => console.error('[mail]', error.message));
  }
  return comment;
}
const findComment = (id: number): Promise<Comment | undefined> => get<Comment>('SELECT * FROM {comments} WHERE id = ?', id);
export async function setCommentStatus(id: number, status: CommentStatus): Promise<void> {
  const comment = await findComment(id);
  if (!comment || comment.status === status) return;
  await update('comments', id, { status, trashed_at: status === 'trash' ? now() : null });
  // Only a decision about spam teaches the filter; the trash may mean anything.
  if (status === 'spam' || status === 'approved') await learn(`comment:${id}`, { author: comment.author, email: comment.email, url: comment.url, text: comment.content }, status === 'spam');
  await doAction('comment.status', { ...comment, status }, comment.status);
}
/** Answers to a deleted comment move to the one above it. With `trashedBefore` it goes only if it is still in the trash since then. */
export async function deleteComment(id: number, trashedBefore?: string): Promise<boolean> {
  const comment = await findComment(id);
  if (!comment) return false;
  const deleted = await transaction(async () => {
    if (trashedBefore && !(await get("SELECT 1 AS found FROM {comments} WHERE id = ? AND status = 'trash' AND trashed_at <= ?", id, trashedBefore))) return false;
    await run('UPDATE {comments} SET parent_id = ? WHERE parent_id = ?', comment.parent_id, id);
    return (await run('DELETE FROM {comments} WHERE id = ?', id)).changes > 0;
  });
  if (deleted) await doAction('comment.deleted', comment);
  return deleted;
}
export async function listComments(status: string, page = 1, perPage = 30): Promise<{ items: (Comment & { post?: Post })[]; pages: number }> {
  const filter = status in COMMENT_STATUS ? 'status = ?' : "status IN ('approved', 'pending')";
  const params = status in COMMENT_STATUS ? [status] : [];
  const items = await all<Comment>(`SELECT * FROM {comments} WHERE ${filter} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, perPage, (page - 1) * perPage);
  return {
    items: await Promise.all(items.map(async (comment) => ({ ...comment, post: await findPost(comment.post_id) }))),
    pages: Math.ceil((await count(`SELECT COUNT(*) FROM {comments} WHERE ${filter}`, ...params)) / perPage),
  };
}
