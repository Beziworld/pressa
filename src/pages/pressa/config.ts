import type { APIRoute } from 'astro';
import { guard } from '@/core/archive';
import { compareConfig, exportConfig, importConfig } from '@/core/config';
import { installPackage, propose } from '@/core/packages';
import { errorResponse } from '@/core/error-page';
import { isSigned } from '@/core/signed';

/** Settings as files for the command line. Plugins and themes, which know the meaning of their settings, live only in the running server. */
export const POST: APIRoute = async ({ request, url }) => {
  const body = await request.text();
  if (!isSigned(request, `config:${url.searchParams.get('mode') ?? ''}:${body}`)) return errorResponse(404, { request });
  try {
    if (url.searchParams.get('mode') === 'export') return Response.json(await exportConfig());
    if (url.searchParams.get('mode') === 'plugin') {
      const { archive, yes } = JSON.parse(body) as { archive: string; yes: boolean };
      const data = Buffer.from(archive, 'base64');
      const { manifest, key, needs, newKey, problem, from } = propose(data);
      const about = [
        `${manifest.name} ${manifest.version}, ${manifest.author}`,
        `Klucz: ${key}${newKey ? ' (INNY niż dotąd)' : ''}`,
        ...(from ? [`Teraz jest: ${from}`] : []),
        `Potrzebuje: ${needs.join(', ') || 'niczego poza własnymi danymi'}`,
      ];
      if (problem) return Response.json({ error: problem });
      if (!yes) return Response.json({ done: false, text: [...about, 'Dodaj --yes, aby się zgodzić i zainstalować.'].join('\n') });
      await installPackage(data, { agreedKey: key, agreedNeeds: true });
      return Response.json({ done: true, text: [...about, 'Zainstalowana. Włączysz ją w panelu, na ekranie Wtyczki.'].join('\n') });
    }
    const files = JSON.parse(body);
    if (url.searchParams.get('mode') === 'compare') return Response.json({ changes: await compareConfig(files) });
    await guard();
    return Response.json({ remarks: await importConfig(files) });
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 422 });
  }
};
export const ALL: APIRoute = ({ request }) => errorResponse(404, { request });
