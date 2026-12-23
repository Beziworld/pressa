import type { APIRoute } from 'astro';
import { t } from '@/core/i18n';
import { askDevice } from '@/core/passkeys';

/** Questions for a device: anybody may ask to sign in, only a signed-in person may add a key. */
export const POST: APIRoute = async ({ request, locals }) => {
  const adding = new URLSearchParams(await request.text()).get('step') === 'add';
  if (adding && !locals.user) return Response.json({ error: t('Sesja wygasła. Zaloguj się ponownie.') }, { status: 401 });
  return Response.json(await askDevice(adding ? locals.user : null), { headers: { 'Cache-Control': 'no-store' } });
};
