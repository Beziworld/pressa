import type { APIRoute } from 'astro';
import { canEdit } from '@/core/access';
import { t } from '@/core/i18n';
import { dropLive, exchange, type Message } from '@/core/live';
import { mergeText } from '@/core/merge';
import { findPost } from '@/core/posts';

/** Changes of a text written together, sent and fetched in one small request. */
export const POST: APIRoute = async ({ request, locals }) => {
  const refuse = (error: string, status: number): Response => Response.json({ error: t(error) }, { status });
  const form = await request.formData();
  const post = await findPost(Number(form.get('post')));
  if (!locals.user || !post || !canEdit(locals.user, post) || post.status === 'trash') return refuse('Brak uprawnień.', 403);
  try {
    if (form.get('action') === 'drop') { await dropLive(post); return Response.json({ ok: true }); }
    if (form.get('action') === 'merge') {
      const [base, mine, theirs] = ['base', 'mine', 'theirs'].map((name) => String(form.get(name) ?? ''));
      const { clashes } = mergeText(base, mine, theirs);
      return Response.json({ html: mergeText(base, mine, theirs, Object.fromEntries(clashes.map(({ key }) => [key, 'both' as const]))).value });
    }
    const message = JSON.parse(String(form.get('message') ?? '{}')) as Message;
    return Response.json(await exchange(locals.user, post.id, message), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return refuse(error instanceof SyntaxError ? 'Nieprawidłowe dane.' : (error as Error).message, 422);
  }
};
