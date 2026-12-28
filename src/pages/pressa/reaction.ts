import type { APIRoute } from 'astro';
import { mayRead } from '@/core/closed';
import { commentsOffered } from '@/core/comments';
import { errorResponse } from '@/core/error-page';
import { findPost } from '@/core/posts';
import { react, reactionsHtml } from '@/core/reactions';
import { innerPath } from '@/core/util';

export const POST: APIRoute = async ({ request, locals }) => {
  const form = await request.formData();
  const post = await findPost(Number(form.get('post')));
  if (!post || post.status !== 'publish' || post.password || !commentsOffered(post) || !(await mayRead(post, locals.user)))
    return errorResponse(404, { request });
  const back = innerPath(form.get('back'));
  const mine = await react(post.id, String(form.get('name') ?? ''), locals.address).catch(() => null);
  if (mine === null) return errorResponse(404, { request });
  if (request.headers.get('accept') === 'text/x-reactions')
    return new Response(await reactionsHtml(post.id, back, mine), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' },
    });
  return new Response(null, { status: 303, headers: { Location: `${back}#reakcje` } });
};
