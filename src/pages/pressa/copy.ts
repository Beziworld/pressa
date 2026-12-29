import type { APIRoute } from 'astro';
import { createPassing } from '@/core/archive';
import { importConfig } from '@/core/config';
import { applyFiles, type DeployFiles } from '@/core/deploy';
import { frozenText, isFrozen } from '@/core/freeze';
import { t } from '@/core/i18n';
import { isLetIn } from '@/core/test-copy';

/** Orders for a copy for tests, given by the site it belongs to. Any other installation has nothing here. */
export const POST: APIRoute = async ({ request }) => {
  if (!process.env.PRESSA_COPY_SECRET || !isLetIn(request)) return new Response(null, { status: 404 });
  try {
    const { do: what, body } = (await request.json()) as { do: string; body?: unknown };
    if (what === 'backup') return Response.json({ name: await createPassing() });
    if (isFrozen()) return Response.json({ error: frozenText() }, { status: 503 });
    if (what === 'config') return Response.json({ remarks: await importConfig(body as Record<string, unknown>) });
    if (what === 'deploy') return Response.json({ remarks: await applyFiles(body as DeployFiles) });
    return Response.json({ error: t('Nieznana operacja.') }, { status: 422 });
  } catch (error) {
    console.error('[copy]', error);
    return Response.json({ error: t((error as Error).message) }, { status: 422 });
  }
};
