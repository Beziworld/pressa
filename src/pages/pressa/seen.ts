import type { APIRoute } from 'astro';
import { noteSeen } from '@/core/seen';

/** Hears from browsers about pages handed out by the web server. The answer is the same for good and bad reports. */
export const POST: APIRoute = async ({ request, locals }) => {
  const text = (await request.text()).slice(0, 3000);
  try {
    if (!locals.user) await noteSeen(JSON.parse(text), request, locals.address);
  } catch {
    /* not a report */
  }
  return new Response(null, { status: 204 });
};
export const ALL: APIRoute = () => new Response(null, { status: 405, headers: { Allow: 'POST' } });
