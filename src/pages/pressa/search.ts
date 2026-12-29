import type { APIRoute } from 'astro';
import { isLanguage, siteLanguages, mainLanguage, own, withLanguage } from '@/core/i18n';
import { hasWebTools } from '@/core/bots';
import { option } from '@/core/options';
import { excerpt, permalink } from '@/core/posts';
import { titleHtml } from '@/core/render';
import { searchPosts } from '@/core/search';
import { contentType } from '@/core/types';
import { plain } from '@/core/util';

/**
 * Suggestions for the search field while somebody types, and with `text` results with a piece of
 * text for an assistant in the browser of a visitor. They are not counted as questions.
 */
export const GET: APIRoute = async ({ url }) => {
  const question = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const asked = url.searchParams.get('language') ?? '';
  const code = isLanguage(asked) && siteLanguages().includes(asked) ? asked : mainLanguage();
  const full = url.searchParams.has('text');
  if (!(full ? hasWebTools() : option('search_suggest')) || question.length < 2) return Response.json({ items: [] });
  return withLanguage(code, true, async () => {
    const { posts } = await searchPosts(question, { perPage: full ? 10 : 6 });
    const items = await Promise.all(
      posts.map(async (post) => ({
        title: plain(await titleHtml(post)),
        url: await permalink(post),
        type: own(contentType(post.type)?.singular ?? ''),
        ...(full ? { text: plain(await excerpt(post, 40)) } : {}),
      })),
    );
    return Response.json({ items }, { headers: { 'Cache-Control': 'public, max-age=60' } });
  });
};
