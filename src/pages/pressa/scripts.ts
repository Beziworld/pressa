import type { APIRoute } from 'astro';
import { noteBlocked } from '@/core/scripts';

/** Takes reports of browsers about scripts they have stopped. */
export const POST: APIRoute = async ({ request }) => {
  const text = (await request.text()).slice(0, 20_000);
  try {
    const data = JSON.parse(text);
    for (const report of [data].flat().slice(0, 5)) await noteBlocked(report);
  } catch {
    /* Not a report. */
  }
  return new Response(null, { status: 204 });
};
