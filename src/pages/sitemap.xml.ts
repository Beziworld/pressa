import { openPart } from '@/core/closed';
import type { APIRoute } from 'astro';
import { applyFilters } from '@/core/hooks';
import { homePath, siteLanguages, t } from '@/core/i18n';
import { all, json } from '@/core/db';
import { mediaUrl, type Media } from '@/core/media';
import { option } from '@/core/options';
import { permalink, queryPosts, termLink, terms, type Post } from '@/core/posts';
import { seoSettings, type TermSeo } from '@/core/seo/settings';
import { isHidden, siteUrl } from '@/core/render';
import { contentTypes, taxonomies } from '@/core/types';
import { escapeHtml } from '@/core/util';

export const GET: APIRoute = async () => {
  if (isHidden()) return new Response(t('Mapa strony jest wyłączona.'), { status: 404 });
  const { posts } = await queryPosts({ type: contentTypes().map((type) => type.name), language: null, perPage: 50_000, order: 'updated' });
  // Entries kept out of search engines, and those whose proper place is elsewhere, do not belong here.
  const absent = new Set((await all("SELECT post_id FROM {post_meta} WHERE (name = 'seo_noindex' AND value = 'true') OR (name = 'seo_canonical' AND value NOT IN ('\"\"', 'null'))")).map((row) => row.post_id as number));
  const covers = new Map((await all<Media>("SELECT m.* FROM {media} m JOIN {posts} p ON p.featured_id = m.id WHERE p.status = 'publish'")).map((media) => [media.id, media]));
  const shown = seoSettings().enabled ? posts.filter((post) => !absent.has(post.id)) : posts;
  const entries = await Promise.all(shown.filter((post) => !post.password).map(async (post) => ({ path: await permalink(post), modified: post.updated_at, images: imagesOf(post.closed ? { ...post, content: openPart(post.content) } : post, covers.get(post.featured_id ?? 0)) })));
  if (!option('front_page')) entries.unshift(...siteLanguages().map((code) => ({ path: homePath(code), modified: posts.find((post) => post.language === code)?.updated_at ?? '', images: [] })).filter((item) => item.modified));
  const used = (await Promise.all(taxonomies().map((item) => terms(item.name, null)))).flat().filter((term) => term.posts && !json<TermSeo>(term.seo, {}).noindex).map((term) => ({ path: termLink(term) }));
  const urls: { path: string; modified?: string; images?: string[] }[] = await applyFilters('sitemap', [...entries, ...used]);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.map((item) => `<url><loc>${escapeHtml(siteUrl(item.path))}</loc>${item.modified ? `<lastmod>${item.modified}</lastmod>` : ''}${(item.images ?? []).map((image) => `<image:image><image:loc>${escapeHtml(image)}</image:loc></image:image>`).join('')}</url>`).join('\n')}
</urlset>`, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
/** Pictures of an entry: the cover and those in the text. */
const imagesOf = (post: Post, cover?: Media): string[] => [...new Set([...(cover ? [siteUrl(mediaUrl(cover))] : []), ...[...post.content.matchAll(/<img\b[^>]*\ssrc="([^"?]+)/g)].map((match) => (match[1].startsWith('/') ? siteUrl(match[1]) : match[1]))])].slice(0, 100);
