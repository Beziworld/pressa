import { authorsOf } from '@/core/authors';
import type { APIRoute } from 'astro';
import { homePath, language, localPath, own } from '@/core/i18n';
import { option } from '@/core/options';
import { excerpt, permalink, queryPosts } from '@/core/posts';
import { contentHtml, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';

const cdata = (value: string): string => `<![CDATA[${value.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;

export const GET: APIRoute = async () => {
  const { posts } = await queryPosts({ total: false, perPage: option('feed_items') });
  const items = await Promise.all(
    posts.map(async (post) => {
      const link = escapeHtml(siteUrl(await permalink(post)));
      return `<item><title>${escapeHtml(post.title)}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><pubDate>${new Date(post.published_at!).toUTCString()}</pubDate>${(await authorsOf(post)).map((author) => `<dc:creator>${cdata(author.name)}</dc:creator>`).join('')}<description>${cdata(await excerpt(post))}</description>${post.password ? '' : `<content:encoded>${cdata(await contentHtml(post))}</content:encoded>`}</item>`;
    }),
  );
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${escapeHtml(own(option('site_title')))}</title><link>${escapeHtml(siteUrl(homePath()))}</link><description>${escapeHtml(own(option('tagline')))}</description><language>${escapeHtml(language())}</language>
<atom:link href="${escapeHtml(siteUrl(localPath('/feed')))}" rel="self" type="application/rss+xml"/>
${items.join('\n')}
</channel></rss>`,
    { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } },
  );
};
