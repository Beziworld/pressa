import type { APIRoute } from 'astro';
import { readNoticeKey, reportComment, setNotices } from '@/core/comments';
import { errorResponse } from '@/core/error-page';
import { t } from '@/core/i18n';
import { escapeHtml, innerPath } from '@/core/util';

const page = (title: string, text: string, key: string, on: boolean): Response =>
  new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>body{display:grid;place-content:center;justify-items:start;gap:12px;min-height:90vh;max-width:520px;margin:auto;padding:24px;font:17px/1.6 system-ui,sans-serif;color-scheme:light dark}h1{font-size:26px;line-height:1.25;margin:0}p{margin:0}button{font:inherit;padding:10px 18px}</style></head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p><form method="post" action="/pressa/comment"><input type="hidden" name="key" value="${escapeHtml(key)}"><button name="notices" value="${on ? 'off' : 'on'}">${escapeHtml(on ? t('Wypisz mnie') : t('Włącz powiadomienia z powrotem'))}</button></form></body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } },
  );
const answer = async (key: string, on: boolean, request: Request): Promise<Response> => {
  const id = readNoticeKey(key);
  if (!id || !(await setNotices(id, on)))
    return errorResponse(404, {
      request,
      title: t('Ten link już nie działa'),
      text: t('Twój adres mógł już zostać usunięty z tej strony.'),
    });
  return on
    ? page(t('Powiadomienia włączone'), t('Napiszemy, gdy ktoś odpowie na Twój komentarz.'), key, true)
    : page(t('Nie napiszemy więcej'), t('Nie dostaniesz już wiadomości o odpowiedziach na Twoje komentarze.'), key, false);
};
/** The link in a message works at once, without a second question. */
export const GET: APIRoute = ({ url, request }) => answer(url.searchParams.get('stop') ?? '', false, request);
export const POST: APIRoute = async ({ url, request, locals }) => {
  const form = await request.formData().catch(() => new FormData());
  // The button that mail programs show next to the sender.
  if (url.searchParams.has('stop')) return answer(url.searchParams.get('stop')!, false, request);
  if (form.has('key')) return answer(String(form.get('key')), form.get('notices') === 'on', request);
  const done = await reportComment(Number(form.get('comment')), locals.address);
  if (!done) return errorResponse(404, { request });
  return new Response(null, { status: 303, headers: { Location: `${innerPath(form.get('back'))}?komentarz=zgloszony#komentarze` } });
};
