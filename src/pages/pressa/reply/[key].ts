import type { APIRoute } from 'astro';
import { mainLanguage, t, withLanguage } from '@/core/i18n';
import { addNote, listNotes, noteBehind, resolveNote } from '@/core/notes';
import { plainPage } from '@/core/plain-page';
import { formatDate } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';

const gone = (): Response =>
  plainPage(
    t('Ten link już nie działa'),
    `<p>${escapeHtml(t('Uwaga mogła zostać usunięta albo nie masz już dostępu do dokumentu.'))}</p>`,
    { status: 404 },
  );
/** An answer to a remark straight from a letter, without signing in. The address belongs to one person and one talk. */
const page = async (key: string, form: FormData | null): Promise<Response> => {
  const found = await noteBehind(key);
  if (!found) return withLanguage(mainLanguage(), true, gone);
  const { note, post, user } = found;
  return withLanguage(user.language || mainLanguage(), false, async () => {
    let said = '';
    if (form) {
      const text = String(form.get('text') ?? '').trim();
      if (text) await addNote(post, user, text, note.id);
      if (form.get('do') === 'done') await resolveNote(post, note.id, true);
      said = form.get('do') === 'done' ? t('Uwaga jest załatwiona.') : text ? t('Odpowiedź jest zapisana.') : t('Napisz treść uwagi.');
    }
    const thread = (await listNotes(post.id)).filter((item) => item.id === note.id || item.parent_id === note.id);
    const resolved = !!thread.find((item) => item.id === note.id)?.resolved_at;
    return plainPage(
      post.title,
      `${said ? `<p role="status"><strong>${escapeHtml(said)}</strong></p>` : ''}${thread.map((item) => `<div class="note"><strong>${escapeHtml(item.author)}</strong> <small>${escapeHtml(formatDate(item.created_at, { dateStyle: 'medium', timeStyle: 'short' }))}</small>${item.quote ? `<blockquote>${escapeHtml(item.quote)}</blockquote>` : ''}<p>${escapeHtml(item.content)}</p></div>`).join('')}
<form method="post"><label for="text">${escapeHtml(t('Odpowiedz jako {name}', { name: user.name }))}</label><textarea id="text" name="text" rows="4" maxlength="4000"></textarea><p><button name="do" value="answer">${escapeHtml(t('Wyślij odpowiedź'))}</button>${resolved ? '' : ` <button name="do" value="done" style="background:none;color:var(--accent)">${escapeHtml(t('Załatwione'))}</button>`}</p></form><p><a href="${escapeHtml(siteUrl(`/admin/content/${post.type}/${post.id}#note-${note.id}`))}">${escapeHtml(t('Otwórz dokument'))}</a></p>`,
    );
  });
};
export const GET: APIRoute = ({ params }) => page(params.key!, null);
export const POST: APIRoute = async ({ params, request }) => page(params.key!, await request.formData().catch(() => new FormData()));
