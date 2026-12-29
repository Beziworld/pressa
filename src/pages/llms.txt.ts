import type { APIRoute } from 'astro';
import { all } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { mainLanguage, own, withLanguage } from '@/core/i18n';
import { option } from '@/core/options';
import { meta, permalink, queryPosts, type Post } from '@/core/posts';
import { isHidden, siteUrl } from '@/core/render';
import { postTexts } from '@/core/seo/head';
import { seoSettings } from '@/core/seo/settings';
import { listedTypes } from '@/core/types';

/** A short guide to the site for assistants, in the format of llmstxt.org: key content first, then pages and the newest entries. */
export const GET: APIRoute = ({ request }) =>
  withLanguage(mainLanguage(), true, async () => {
    if (isHidden() || !seoSettings().llms || option('ai_off')) return errorResponse(404, { request });
    const line = async (post: Post): Promise<string> => {
      const fields = await meta(post.id);
      if (fields.seo_noindex || post.password) return '';
      const { description } = await postTexts(post, fields);
      return `- [${post.title.replace(/[[\]]/g, '')}](${siteUrl(await permalink(post))})${description ? `: ${description}` : ''}`;
    };
    const section = async (title: string, posts: Post[]): Promise<string> => {
      const lines = (await Promise.all(posts.map(line))).filter(Boolean);
      return lines.length ? `\n## ${title}\n\n${lines.join('\n')}\n` : '';
    };
    const key = new Set(
      (await all("SELECT post_id FROM {post_meta} WHERE name = 'seo_cornerstone' AND value = 'true'")).map((row) => row.post_id as number),
    );
    const types = listedTypes();
    const important = key.size
      ? (await queryPosts({ total: false, type: types.map((type) => type.name), ids: [...key], perPage: 50 })).posts
      : [];
    const rest = await Promise.all(
      types.map(async (type) =>
        section(
          own(type.label),
          (await queryPosts({ total: false, type: type.name, exclude: [...key], perPage: type.name === 'page' ? 50 : 30 })).posts,
        ),
      ),
    );
    const text = `# ${own(option('site_title'))}\n${option('tagline') ? `\n> ${own(option('tagline'))}\n` : ''}\nEvery page listed here is also available as Markdown: add ?format=markdown to its address.\n${await section('Key content', important)}${rest.join('')}`;
    return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
  });
