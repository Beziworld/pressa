import type { APIRoute } from 'astro';
import { t } from '@/core/i18n';
import { siteUrl } from '@/core/render';
import { option } from '@/core/options';

/** Lets a phone or a computer install the panel like an application. */
export const GET: APIRoute = () => {
  const home = new URL(siteUrl('/admin')).pathname;
  return Response.json(
    {
      name: option('panel_name') || `${option('site_title')}: ${t('panel')}`,
      short_name: (option('panel_name') || option('site_title')).slice(0, 14),
      start_url: home,
      scope: home,
      id: home,
      display: 'standalone',
      background_color: '#f7f8fb',
      theme_color: option('panel_color') || '#2145d6',
      icons: [192, 512].flatMap((size) => [
        { src: `${home}/app-icon?size=${size}`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any' },
        { src: `${home}/app-icon?size=${size}&full`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'maskable' },
      ]),
      shortcuts: [
        { name: t('Napisz wpis'), url: `${home}/content/post/new` },
        { name: t('Dodaj zdjęcia'), url: `${home}/media` },
      ],
    },
    { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'private, max-age=3600' } },
  );
};
