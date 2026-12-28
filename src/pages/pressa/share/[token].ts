import type { APIContext, APIRoute } from 'astro';
import { localPath, t } from '@/core/i18n';
import { addNote, listNotes } from '@/core/notes';
import { plainPage } from '@/core/plain-page';
import { formatDate } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { keepsake, needsPassword, opensLink, shareCookie, sharedEntry } from '@/core/share';
import { escapeHtml, isWithin } from '@/core/util';

const LIMIT = 30;
const written = new Map<string, { count: number; from: number }>();
const NAME = 'pressa_share_name';
const away = (to: string): Response =>
  new Response(null, {
    status: 303,
    headers: { Location: to, 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store' },
  });

/** Turns the key of a link into a cookie and goes on to an address without it. */
async function enter({ params, cookies }: APIContext): Promise<Response> {
  const kept = await keepsake(params.token!);
  const post = await sharedEntry(kept, true);
  if (!post) return away(`${localPath('/')}?shared=0`);
  cookies.set(shareCookie(post.id), kept, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: siteUrl().startsWith('https:'),
    maxAge: 31 * 86400,
  });
  return away(post.shareRole === 'comment' ? `/pressa/share/view?id=${post.id}` : `${localPath('/')}?shared=${post.id}`);
}
const ask = (wrong = ''): Response =>
  plainPage(
    t('Ten dokument jest chroniony hasłem'),
    `${wrong ? `<p class="bad" role="alert">${escapeHtml(wrong)}</p>` : ''}<form method="post"><label for="password">${escapeHtml(t('Hasło'))}</label><input id="password" name="password" type="password" required autofocus autocomplete="off"><button>${escapeHtml(t('Otwórz'))}</button></form>`,
    { status: wrong ? 403 : 200 },
  );
const entryOf = async ({ url, cookies }: APIContext) => {
  const id = Number(url.searchParams.get('id'));
  const post = id ? await sharedEntry(cookies.get(shareCookie(id))?.value) : undefined;
  return post?.id === id && post.shareRole === 'comment' ? post : undefined;
};

/** The entry beside a place for remarks, for somebody without an account. */
async function view(context: APIContext, said = '', kept = ''): Promise<Response> {
  const post = await entryOf(context);
  if (!post) return away(`${localPath('/')}?shared=0`);
  const all = await listNotes(post.id);
  const threads = all.filter((note) => !note.parent_id && note.guest);
  const one = (note: (typeof all)[number]): string =>
    `<strong>${escapeHtml(note.author)}</strong> <small>${escapeHtml(formatDate(note.created_at, { dateStyle: 'medium', timeStyle: 'short' }))}</small>${note.quote ? `<blockquote>${escapeHtml(note.quote)}</blockquote>` : ''}<p>${escapeHtml(note.content)}</p>`;
  const list = threads
    .map(
      (note) =>
        `<div class="note">${one(note)}${note.resolved_at ? `<small>${escapeHtml(t('Załatwione'))}</small>` : ''}${all
          .filter((other) => other.parent_id === note.id)
          .map((other) => `<div class="answer">${one(other)}</div>`)
          .join('')}</div>`,
    )
    .join('');
  return plainPage(
    post.title,
    `<div class="desk"><iframe src="${escapeHtml(`${localPath('/')}?shared=${post.id}`)}" title="${escapeHtml(t('Dokument'))}"></iframe><aside><h1>${escapeHtml(t('Twoje uwagi'))}</h1>${said ? `<p role="status">${escapeHtml(said)}</p>` : `<p class="muted">${escapeHtml(t('Zaznacz fragment dokumentu, a dołączymy go do uwagi.'))}</p>`}
<form method="post"><blockquote id="quoted" hidden></blockquote><input type="hidden" name="quote"><label for="name">${escapeHtml(t('Imię i nazwisko'))}</label><input id="name" name="name" required maxlength="80" autocomplete="name" value="${escapeHtml(context.cookies.get(NAME)?.value ?? '')}"><label for="text">${escapeHtml(t('Uwaga'))}</label><textarea id="text" name="text" rows="5" required maxlength="4000">${escapeHtml(kept)}</textarea><button>${escapeHtml(t('Dodaj uwagę'))}</button></form>${list ? `<h2>${escapeHtml(t('Dotychczasowe uwagi'))}</h2>${list}` : ''}</aside></div>`,
    {
      wide: true,
      script: `(()=>{const f=document.querySelector('iframe'),q=document.querySelector('[name=quote]'),b=document.querySelector('#quoted');const w=()=>{try{const d=f.contentDocument;if(!d)return;d.addEventListener('selectionchange',()=>{const s=String(d.getSelection()).trim().slice(0,500);if(!s)return;q.value=s;b.textContent=s;b.hidden=false})}catch{}};f.addEventListener('load',w);w()})()`,
    },
  );
}
export const GET: APIRoute = async (context) => {
  if (context.params.token === 'view') return view(context);
  return (await needsPassword(context.params.token)) ? ask() : enter(context);
};
export const POST: APIRoute = async (context) => {
  const form = await context.request.formData().catch(() => new FormData());
  const read = (name: string): string => String(form.get(name) ?? '').trim();
  if (context.params.token !== 'view') {
    try {
      return (await opensLink(context.params.token!, String(form.get('password') ?? '')))
        ? await enter(context)
        : ask(t('Hasło jest nieprawidłowe.'));
    } catch (error) {
      return ask(t((error as Error).message));
    }
  }
  const post = await entryOf(context);
  if (!post) return away(`${localPath('/')}?shared=0`);
  // One address may not bury a document under remarks.
  const known = written.get(context.locals.address);
  const past = known && isWithin(known.from, 36e5) ? known : { count: 0, from: Date.now() };
  if (++past.count > LIMIT) return view(context, t('Za dużo uwag naraz. Spróbuj za godzinę.'), read('text'));
  if (written.size > 5000) written.clear();
  written.set(context.locals.address, past);
  const name = read('name').replace(/\s+/g, ' ').slice(0, 80);
  if (!name || !read('text')) return view(context, t('Podaj imię i treść uwagi.'), read('text'));
  context.cookies.set(NAME, name, { path: '/pressa/share', httpOnly: true, sameSite: 'lax', maxAge: 31 * 86400 });
  const { shareRole: _, ...entry } = post;
  await addNote(entry, { id: null, name }, read('text'), null, { quote: read('quote'), others: post.author_id ? [post.author_id] : [] });
  return view(context, t('Dziękujemy, uwaga jest zapisana.'));
};
