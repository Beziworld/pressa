import type { APIRoute } from 'astro';
import { t } from '@/core/i18n';
import { isHidden } from '@/core/render';
import { sitemap } from '@/core/sitemap';

export const GET: APIRoute = async () =>
  isHidden()
    ? new Response(t('Mapa strony jest wyłączona.'), { status: 404 })
    : new Response(await sitemap(), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
