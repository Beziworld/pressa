import type { APIRoute } from 'astro';
import { record } from '@/core/activity';
import { giveSite } from '@/core/relocate';
import { t } from '@/core/i18n';

/** Gives the whole site to another server that shows the code made in the panel. */
export const POST: APIRoute = async ({ request, locals }) => {
  const secret = /^Bearer\s+([\w-]{32})$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  const site = secret ? await giveSite(secret) : null;
  if (!site) return new Response(null, { status: 403 });
  await record({ id: null, name: t('Przenosiny') }, t('Nowy serwer pobrał całą stronę.'), '/pressa/move', locals.address);
  return new Response(site, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
};
