import type { APIRoute } from 'astro';
import { denied } from '@/admin/page';
import { canEdit } from '@/core/access';
import { findPost } from '@/core/posts';

/** Leads to the editor of an entry known only by its number. */
export const GET: APIRoute = async ({ params, locals, redirect }) => {
  const post = await findPost(Number(params.id));
  return post && canEdit(locals.user, post) ? redirect(`/admin/content/${post.type}/${post.id}`, 302) : denied();
};
