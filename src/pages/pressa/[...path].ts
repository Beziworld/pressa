import type { APIRoute } from 'astro';
import { errorResponse } from '@/core/error-page';
import { pluginRoute } from '@/core/plugins';
import { signedEquals } from '@/core/render';
import { runDue, runNow, tasks } from '@/core/schedule';

const SIGNED_FOR = 60_000;
/**
 * Lets the command line work with tasks, which live in the running server. The command signs
 * the time and the task with the key of the site, so the address is of no use to anyone else.
 */
const schedule: APIRoute = async ({ request, url }) => {
  const stamp = request.headers.get('x-pressa-time') ?? '';
  const task = url.searchParams.get('task') ?? '';
  const fresh = Math.abs(Date.now() - Number(stamp)) < SIGNED_FOR;
  if (request.method !== 'POST' || !fresh || !signedEquals(`schedule:${stamp}:${task}`, request.headers.get('x-pressa-signature') ?? '')) return errorResponse(404, { request });
  if (task === 'list') return Response.json(tasks().map((item) => ({ name: item.name, label: item.label, expression: item.expression, next: item.next() })));
  if (!task) return Response.json({ done: await runDue() });
  try {
    return Response.json(await runNow(task));
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 422 });
  }
};

/** Public addresses registered by plugins with `api.addRoute()`. */
export const ALL: APIRoute = (context) => {
  const { params, request, url, locals } = context;
  if (params.path === 'schedule') return schedule(context);
  return pluginRoute(params.path ?? '')?.({ request, url, user: locals.user, address: locals.address }) ?? errorResponse(404, { request });
};
