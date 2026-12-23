import type { APIRoute } from 'astro';
import { deploySettings, deployToTest, isFromRepository } from '@/core/deploy';

/** A repository says here that something has changed. What has changed is then read from the repository itself. */
export const POST: APIRoute = async ({ request }) => {
  const deploy = deploySettings();
  const size = Number(request.headers.get('content-length'));
  if (!deploy?.on || !(size > 0) || size > 5_000_000) return new Response(null, { status: 404 });
  const body = Buffer.from(await request.arrayBuffer());
  if (!isFromRepository(deploy, request.headers, body)) return new Response(null, { status: 403 });
  void deployToTest().catch((error) => console.error('[deploy]', error.message));
  return new Response(null, { status: 202 });
};
