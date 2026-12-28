import type { Post } from './posts.ts';
import type { ContentAction } from './roles.ts';
import { allTypes, contentTypes, DOCUMENT } from './types.ts';
import { can, type User } from './users.ts';

/**
 * Whether a role allows something. Working documents are open to everybody who writes on the site,
 * but only to their authors: others see them once they are shared, and administrators always.
 */
export function allows(user: User | null | undefined, action: ContentAction, type: string): boolean {
  if (type !== DOCUMENT) return can(user, `${action}.${type}`);
  return can(user, '*') || (action !== 'others' && action !== 'suggest' && contentTypes().some((item) => can(user, `edit.${item.name}`)));
}
/** Whether the account may create entries of a type. */
export const canCreate = (user: User | null, type: string): boolean => allows(user, 'edit', type);
/** Whether the account writes anything at all, which opens the editor tools to it. */
export const isWriter = (user: User | null): boolean => allTypes().some((type) => canCreate(user, type.name));

/** Without the permission to publish, an entry is out of reach once it goes live. */
export function canEdit(user: User | null, post: Post): boolean {
  if (!user || !canCreate(user, post.type)) return false;
  if (post.author_id !== user.id && !allows(user, 'others', post.type)) return false;
  return allows(user, 'publish', post.type) || !['publish', 'future', 'private'].includes(post.status);
}
/** The same rule as a condition of a query, for lists that show only what the account may open. */
export function editable(user: User, table = '{posts}'): { sql: string; values: (string | number)[] } {
  const values: (string | number)[] = [];
  const parts = allTypes()
    .filter((type) => canCreate(user, type.name))
    .map(({ name }) => {
      values.push(name);
      if (!allows(user, 'others', name)) values.push(Number(user.id));
      return `(${table}.type = ?${allows(user, 'others', name) ? '' : ` AND ${table}.author_id = ?`}${allows(user, 'publish', name) ? '' : ` AND ${table}.status NOT IN ('publish', 'future', 'private')`})`;
    });
  return { sql: parts.length ? `(${parts.join(' OR ')})` : '1 = 0', values };
}
export const canDelete = (user: User | null, post: Post): boolean => canEdit(user, post) && allows(user, 'delete', post.type);
