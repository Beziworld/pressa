import type { Post } from './posts.ts';
import type { ContentAction } from './roles.ts';
import { contentTypes } from './types.ts';
import { can, type User } from './users.ts';

export const allows = (user: User | null | undefined, action: ContentAction, type: string): boolean => can(user, `${action}.${type}`);
/** Whether the account may create entries of a type. */
export const canCreate = (user: User | null, type: string): boolean => allows(user, 'edit', type);
/** Whether the account writes anything at all, which opens the editor tools to it. */
export const isWriter = (user: User | null): boolean => contentTypes().some((type) => canCreate(user, type.name));

/** Without the permission to publish, an entry is out of reach once it goes live. */
export function canEdit(user: User | null, post: Post): boolean {
  if (!user || !canCreate(user, post.type)) return false;
  if (post.author_id !== user.id && !allows(user, 'others', post.type)) return false;
  return allows(user, 'publish', post.type) || !['publish', 'future', 'private'].includes(post.status);
}
export const canDelete = (user: User | null, post: Post): boolean => canEdit(user, post) && allows(user, 'delete', post.type);
