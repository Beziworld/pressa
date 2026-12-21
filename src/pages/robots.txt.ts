import type { APIRoute } from 'astro';
import { applyFilters } from '@/core/hooks';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';

export const GET: APIRoute = async () =>
  new Response(await applyFilters('robots', option('discourage_search') ? 'User-agent: *\nDisallow: /\n' : `User-agent: *\nDisallow: /admin/\n\nSitemap: ${siteUrl('/sitemap.xml')}\n`), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
