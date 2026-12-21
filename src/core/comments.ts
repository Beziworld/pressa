import { labels } from './i18n.ts';
import { all, count, get, insert, now, run, update } from './db.ts';
import { applyFilters, doAction } from './hooks.ts';
import { sendMail } from './mail.ts';
import { option } from './options.ts';
import { findPost, type Post } from './posts.ts';
import { can, type User } from './users.ts';
import { escapeHtml, safeUrl } from './util.ts';

export type CommentStatus = 'approved' | 'pending' | 'spam' | 'trash';
export const COMMENT_STATUS: Record<CommentStatus, string> = labels({ approved: 'Zatwierdzony', pending: 'Oczekuje', spam: 'Spam', trash: 'W koszu' });
export interface Comment { id: number; post_id: number; parent_id: number | null; user_id: number | null; author: string; email: string; url: string; content: string; status: CommentStatus; created_at: string; replies?: Comment[] }

export function commentsOpen(post: Post): boolean {
  const days = option('comments_close_days');
  return option('comments_enabled') && !!post.comments_open && post.status === 'publish' && !(days > 0 && Date.now() - Date.parse(post.published_at ?? post.created_at) > days * 864e5);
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
export async function addComment(post: Post, input: CommentInput, user: User | null): Promise<Comment> {
  if (!commentsOpen(post)) throw new Error('Komentarze są wyłączone.');
  const author = user?.name ?? input.author.trim().slice(0, 100);
  const email = user?.email ?? input.email.trim().slice(0, 190);
  const content = input.content.trim().slice(0, 5000);
  if (!author || !/^\S+@\S+\.\S+$/.test(email) || content.length < 2) throw new Error('Podaj imię, poprawny e-mail i treść komentarza.');
  const links = (content.match(/https?:\/\//g) ?? []).length;
  const initial: CommentStatus = can(user, 'moderate') ? 'approved' : links > 2 ? 'spam' : option('comments_moderation') ? 'pending' : 'approved';
  const status = await applyFilters('comment.status', initial, { author, email, content });
  const parent = input.parent_id && (await get('SELECT id FROM {comments} WHERE id = ? AND post_id = ?', input.parent_id, post.id)) ? input.parent_id : null;
  const id = await insert('comments', { post_id: post.id, parent_id: parent, user_id: user?.id ?? null, author, email, url: safeUrl(input.url).slice(0, 400), content, status, created_at: now() });
  const comment = (await get<Comment>('SELECT * FROM {comments} WHERE id = ?', id))!;
  await doAction('comment.created', comment);
  if (option('comments_notify') && status !== 'spam' && option('admin_email')) {
    sendMail({ to: option('admin_email'), subject: `Nowy komentarz: ${post.title}`, html: `<p><strong>${escapeHtml(author)}</strong> pisze:</p><p>${escapeHtml(content)}</p>` }).catch((error) => console.error('[mail]', error.message));
  }
  return comment;
}
const findComment = (id: number): Promise<Comment | undefined> => get<Comment>('SELECT * FROM {comments} WHERE id = ?', id);
export async function setCommentStatus(id: number, status: CommentStatus): Promise<void> {
  const comment = await findComment(id);
  if (!comment || comment.status === status) return;
  await update('comments', id, { status });
  await doAction('comment.status', { ...comment, status }, comment.status);
}
export async function deleteComment(id: number): Promise<void> {
  const comment = await findComment(id);
  if (!comment) return;
  await run('DELETE FROM {comments} WHERE id = ?', id);
  await doAction('comment.deleted', comment);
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
