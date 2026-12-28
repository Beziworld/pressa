import type { APIRoute } from 'astro';
import { levelOf } from '@/core/doc-access';
import { keepMoment } from '@/core/history';
import { t } from '@/core/i18n';
import { dropLive, exchange, joinedOutside, joinOutside, type Message } from '@/core/live';
import { mergeText } from '@/core/merge';
import { findPost } from '@/core/posts';
import { cleanHtml } from '@/core/util';

/** Changes of a text written together, sent and fetched in one small request. */
export const POST: APIRoute = async ({ request, locals }) => {
  const refuse = (error: string, status: number): Response => Response.json({ error: t(error) }, { status });
  const form = await request.formData();
  const post = await findPost(Number(form.get('post')));
  const role = post && post.status !== 'trash' ? await levelOf(locals.user, post) : null;
  if (!locals.user || !post || !role) return refuse('Brak uprawnień.', 403);
  try {
    if (['drop', 'merge', 'moment', 'outside', 'joined'].includes(String(form.get('action'))) && role !== 'edit')
      return refuse('Brak uprawnień.', 403);
    if (form.get('action') === 'drop') {
      await dropLive(post);
      return Response.json({ ok: true });
    }
    if (form.get('action') === 'moment')
      return Response.json({
        kept: await keepMoment(post, locals.user, {
          name: String(form.get('name') ?? ''),
          title: String(form.get('title') ?? ''),
          content: String(form.get('html') ?? '').slice(0, 4_000_000),
        }),
      });
    if (form.get('action') === 'outside')
      return Response.json(await joinOutside(post, Number(form.get('epoch')), cleanHtml(String(form.get('mine') ?? ''))));
    if (form.get('action') === 'joined') {
      await joinedOutside(post, Number(form.get('epoch')), Number(form.get('version')));
      return Response.json({ ok: true });
    }
    if (form.get('action') === 'merge') {
      const [base, mine, theirs] = ['base', 'mine', 'theirs'].map((name) => String(form.get(name) ?? ''));
      const { clashes } = mergeText(base, mine, theirs);
      return Response.json({
        html: mergeText(base, mine, theirs, Object.fromEntries(clashes.map(({ key }) => [key, 'both' as const]))).value,
      });
    }
    const message = JSON.parse(String(form.get('message') ?? '{}')) as Message;
    return Response.json(await exchange(locals.user, post.id, message, role), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return refuse(error instanceof SyntaxError ? 'Nieprawidłowe dane.' : (error as Error).message, 422);
  }
};
