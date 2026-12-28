import type { APIRoute } from 'astro';
import { report } from '@/core/vitals';

/** Takes the speed measured by the browsers of visitors. The answer is the same for good and bad reports. */
export const POST: APIRoute = async ({ request }) => {
  const text = (await request.text()).slice(0, 2000);
  try {
    report(JSON.parse(text));
  } catch {
    /* not a report */
  }
  return new Response(null, { status: 204 });
};
export const ALL: APIRoute = () => new Response(null, { status: 405, headers: { Allow: 'POST' } });
