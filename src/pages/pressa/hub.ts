import type { APIRoute } from 'astro';
import { record } from '@/core/activity';
import { errorResponse } from '@/core/error-page';
import { Frozen } from '@/core/freeze';
import { answerHub, isFromHub } from '@/core/hub';

const LIMIT = 5 * 1048576;
/** Calls of the panel that looks after this site. Everybody else gets the page for a wrong address. */
export const POST: APIRoute = async ({ request, locals }) => {
  if (Number(request.headers.get('content-length') ?? 0) > LIMIT) return errorResponse(404, { request });
  const body = await request.text();
  if (body.length > LIMIT || !isFromHub(request.headers, body)) return errorResponse(404, { request });
  const { action, data } = JSON.parse(body) as { action: string; data?: unknown };
  try {
    const answer = await answerHub(action, data);
    if (!['status', 'config-get'].includes(action))
      await record({ id: null, name: 'Panel witryn' }, `Panel witryn: ${action}.`, '/admin/hub', locals.address);
    return Response.json(answer, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return Response.json({ message: (error as Error).message }, { status: error instanceof Frozen ? error.status : 422 });
  }
};
export const ALL: APIRoute = ({ request }) => errorResponse(404, { request });
