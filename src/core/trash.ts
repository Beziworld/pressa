import { all } from './db.ts';
import { deleteComment } from './comments.ts';
import { deleteMedia } from './media.ts';
import { option } from './options.ts';
import { deletePost } from './posts.ts';

/**
 * Deletes for good what has been in the trash since before the given moment. Entries carry the
 * moment in their last change, because an entry in the trash cannot be edited.
 */
export async function emptyTrash(before = new Date().toISOString()): Promise<number> {
  const posts = await all("SELECT id FROM {posts} WHERE status = 'trash' AND updated_at <= ?", before);
  const comments = await all("SELECT id FROM {comments} WHERE status = 'trash' AND trashed_at <= ?", before);
  const media = await all('SELECT id FROM {media} WHERE trashed_at <= ?', before);
  for (const { id } of posts) await deletePost(id);
  for (const { id } of comments) await deleteComment(id);
  for (const { id } of media) await deleteMedia(id);
  return posts.length + comments.length + media.length;
}
/** Daily task; zero days in the settings keep the trash until somebody empties it. */
export const pruneTrash = async (): Promise<number> => (option('trash_days') > 0 ? emptyTrash(new Date(Date.now() - option('trash_days') * 864e5).toISOString()) : 0);
