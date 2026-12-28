import type { APIRoute } from 'astro';
import { errorResponse } from '@/core/error-page';
import { sureLeft } from '@/admin/page';
import { pluginRoute } from '@/core/plugins';
import { isSigned } from '@/core/signed';
import { runDue, runNow, tasks } from '@/core/schedule';

/** Lets the command line work with tasks, which live in the running server. */
const schedule: APIRoute = async ({ request, url }) => {
  const task = url.searchParams.get('task') ?? '';
  if (!isSigned(request, `schedule:${task}`)) return errorResponse(404, { request });
  if (task === 'list')
    return Response.json(tasks().map((item) => ({ name: item.name, label: item.label, expression: item.expression, next: item.next() })));
  if (!task) return Response.json({ done: await runDue() });
  try {
    return Response.json(await runNow(task));
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 422 });
  }
};

/** Public addresses registered by plugins with `api.addRoute()`. */
export const ALL: APIRoute = (context) => {
  const { params, request, url, locals, cookies } = context;
  if (params.path === 'schedule') return schedule(context);
  return (
    pluginRoute(params.path ?? '')?.({ request, url, user: locals.user, address: locals.address, sure: sureLeft({ cookies }) > 0 }) ??
    errorResponse(404, { request })
  );
};
