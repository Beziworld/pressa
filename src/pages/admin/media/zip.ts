import type { APIRoute } from 'astro';
import { existsSync } from 'node:fs';
import { t } from '@/core/i18n';
import { findMedia, type Media } from '@/core/media';
import { localFile } from '@/core/file-store';
import { can } from '@/core/users';
import { zipOf } from '@/core/zip-stream';

const MOST = 500;
/** Chosen files of the library in one archive. It is packed while it is being sent, so its size does not matter for the memory. */
export const POST: APIRoute = async ({ request, locals }) => {
  const refuse = (text: string, status: number): Response =>
    new Response(t(text), { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  if (!can(locals.user, 'upload')) return refuse('Brak uprawnień.', 403);
  const ids = [...new Set((await request.formData()).getAll('ids[]').map(Number))].filter((id) => id > 0).slice(0, MOST);
  const files = (await Promise.all(ids.map((id) => findMedia(id)))).filter((item): item is Media => !!item);
  if (!files.length) return refuse('Zaznacz co najmniej jeden plik.', 422);
  const list = [];
  for (const file of files) {
    const path = await localFile(file).catch(() => '');
    if (path && existsSync(path)) list.push({ name: file.name, path });
  }
  if (!list.length) return refuse('Nie ma tych plików na serwerze.', 404);
  const parts = zipOf(list);
  const body = new ReadableStream<Uint8Array>({
    pull: async (out) => {
      const { value, done } = await parts.next();
      if (done) out.close();
      else out.enqueue(new Uint8Array(value));
    },
    cancel: async () => void (await parts.return(undefined)),
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="media-${new Date().toISOString().slice(0, 10)}.zip"`,
      'Cache-Control': 'private, no-store',
    },
  });
};
