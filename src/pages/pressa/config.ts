import type { APIRoute } from 'astro';
import { guard } from '@/core/archive';
import { compareConfig, exportConfig, importConfig } from '@/core/config';
import { errorResponse } from '@/core/error-page';
import { isSigned } from '@/core/signed';

/** Settings as files for the command line. Plugins and themes, which know the meaning of their settings, live only in the running server. */
export const POST: APIRoute = async ({ request, url }) => {
  const body = await request.text();
  if (!isSigned(request, `config:${url.searchParams.get('mode') ?? ''}:${body}`)) return errorResponse(404, { request });
  try {
    if (url.searchParams.get('mode') === 'export') return Response.json(await exportConfig());
    const files = JSON.parse(body);
    if (url.searchParams.get('mode') === 'compare') return Response.json({ changes: await compareConfig(files) });
    await guard();
    return Response.json({ remarks: await importConfig(files) });
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 422 });
  }
};
export const ALL: APIRoute = ({ request }) => errorResponse(404, { request });
