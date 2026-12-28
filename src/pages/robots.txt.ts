import type { APIRoute } from 'astro';
import { robotsRules } from '@/core/bots';
import { applyFilters } from '@/core/hooks';
import { isHidden, siteUrl } from '@/core/render';
import { seoSettings } from '@/core/seo/settings';

export const GET: APIRoute = async () =>
  new Response(
    await applyFilters(
      'robots',
      isHidden()
        ? 'User-agent: *\nDisallow: /\n'
        : `${robotsRules()}User-agent: *\nDisallow: /admin/\n\nSitemap: ${siteUrl('/sitemap.xml')}\n${seoSettings().news ? `Sitemap: ${siteUrl('/sitemap-news.xml')}\n` : ''}`,
    ),
    { headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
  );
