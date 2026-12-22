import type { APIRoute } from 'astro';
import { localPath } from '@/core/i18n';
import { siteUrl } from '@/core/render';
import { shareCookie, sharedEntry } from '@/core/share';

/** Turns the key of a link into a cookie and goes on to an address without it. */
export const GET: APIRoute = async ({ params, cookies }) => {
  const post = await sharedEntry(params.token, true);
  if (post) cookies.set(shareCookie(post.id), params.token!, { path: '/', httpOnly: true, sameSite: 'lax', secure: siteUrl().startsWith('https:'), maxAge: 31 * 86400 });
  return new Response(null, { status: 303, headers: { Location: `${localPath('/')}?shared=${post?.id ?? 0}`, 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store' } });
};
