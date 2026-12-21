import type { APIRoute } from 'astro';
import { applyFilters } from '@/core/hooks';
import { homePath, siteLanguages } from '@/core/i18n';
import { option } from '@/core/options';
import { permalink, queryPosts, termLink, terms } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { contentTypes, taxonomies } from '@/core/types';
import { escapeHtml } from '@/core/util';

export const GET: APIRoute = async () => {
  if (option('discourage_search')) return new Response('Mapa strony jest wyłączona.', { status: 404 });
  const { posts } = await queryPosts({ type: contentTypes().map((type) => type.name), language: null, perPage: 50_000, order: 'updated' });
  const entries = await Promise.all(posts.filter((post) => !post.password).map(async (post) => ({ path: await permalink(post), modified: post.updated_at })));
  if (!option('front_page')) entries.unshift(...siteLanguages().map((code) => ({ path: homePath(code), modified: posts.find((post) => post.language === code)?.updated_at ?? '' })).filter((item) => item.modified));
  const used = (await Promise.all(taxonomies().map((item) => terms(item.name, null)))).flat().filter((term) => term.posts).map((term) => ({ path: termLink(term) }));
  const urls = await applyFilters('sitemap', [...entries, ...used]);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((item) => `<url><loc>${escapeHtml(siteUrl(item.path))}</loc>${item.modified ? `<lastmod>${item.modified}</lastmod>` : ''}</url>`).join('\n')}
</urlset>`, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
