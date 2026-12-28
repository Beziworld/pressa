import type { APIRoute } from 'astro';
import { isLanguage, siteLanguages, mainLanguage, own, withLanguage } from '@/core/i18n';
import { option } from '@/core/options';
import { permalink } from '@/core/posts';
import { titleHtml } from '@/core/render';
import { searchPosts } from '@/core/search';
import { contentType } from '@/core/types';
import { plain } from '@/core/util';

/** Suggestions for the search field while somebody types. They are not counted as questions. */
export const GET: APIRoute = async ({ url }) => {
  const question = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const asked = url.searchParams.get('language') ?? '';
  const code = isLanguage(asked) && siteLanguages().includes(asked) ? asked : mainLanguage();
  if (!option('search_suggest') || question.length < 2) return Response.json({ items: [] });
  return withLanguage(code, true, async () => {
    const { posts } = await searchPosts(question, { perPage: 6 });
    const items = await Promise.all(
      posts.map(async (post) => ({
        title: plain(await titleHtml(post)),
        url: await permalink(post),
        type: own(contentType(post.type)?.singular ?? ''),
      })),
    );
    return Response.json({ items }, { headers: { 'Cache-Control': 'public, max-age=60' } });
  });
};
