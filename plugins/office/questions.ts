import { canEdit } from '@/core/access';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { touchContent } from '@/core/page-cache';
import type { Plugin, PluginApi } from '@/core/plugins';
import { findPost, formatDate, permalink, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { EMAIL, go, isDay, say } from '../shared/entry';
import { publicForms } from '../shared/public-form';

/** Questions about a tender. Everybody sees the answers, and nobody but the office sees who asked. */
export const QUESTION_TABLES: NonNullable<Plugin['tables']> = {
  questions: {
    columns: {
      tender: 'int',
      words: 'long',
      answer: 'long',
      email: 'text',
      language: 'text',
      status: 'text',
      created_at: 'date',
      answered_at: 'date',
    },
    index: ['tender', 'status', 'email'],
  },
};
interface Question {
  id: number;
  tender: number;
  words: string;
  answer: string;
  email: string;
  language: string;
  status: 'new' | 'public' | 'closed';
  created_at: string;
  answered_at: string | null;
}
const lines = (text: string): string => escapeHtml(text).replace(/\n/g, '<br>');
export function addQuestions(
  api: PluginApi,
  type: string,
  /** Whether the tender still takes offers, and the present day there. */ isOpen: (values: Record<string, any>) => boolean,
  day: () => string,
  valuesOf: (id: number) => Promise<Record<string, any>>,
): (post: Post, values: Record<string, any>) => Promise<string> {
  const table = () => api.table('questions');
  const forms = publicForms(api, 'office', {
    asked: () => say('Pytanie dotarło. Odpowiedź pojawi się na tej stronie i przyjdzie do Ciebie e-mailem.'),
  });
  forms.uncached([], ['przetargi']);
  const takes = (values: Record<string, any>): boolean => isOpen(values) && isDay(values.of_ask) && values.of_ask >= day();

  api.addRoute('ask', async ({ request, address }) => {
    if (request.method !== 'POST') return go('/');
    const { read, problem } = await forms.open(request, address);
    const post = await findPost(Number(read('post')) || null);
    if (post?.type !== type || post.status !== 'publish' || post.password || post.closed) return go('/');
    const back = await permalink(post);
    if (!takes(await valuesOf(post.id))) return go(back);
    const [words, email] = [read('words', 5000), read('email').toLowerCase()];
    if (problem || !words || !EMAIL.test(email)) return forms.refuse(back, problem || 'data', read, ['words', 'email'], '#pytania');
    await table().insert({
      tender: post.id,
      words,
      answer: '',
      email,
      language: language(),
      status: 'new',
      created_at: new Date().toISOString(),
      answered_at: null,
    });
    await sendMail({
      to: String(api.settings().ask_to || option('admin_email')),
      topic: 'office',
      subject: t('Pytanie do przetargu: {title}', { title: post.title }, mainLanguage()),
      html: `<p>${lines(words)}</p><p><a href="${siteUrl('/admin/x/office/questions')}">${escapeHtml(t('Odpowiedz', {}, mainLanguage()))}</a></p>`,
    }).catch((error) => console.error('[office]', error.message));
    return go(`${back}?problem=asked#pytania`);
  });

  const find = async (id: unknown): Promise<Question> => {
    const [one] = (await table().find({ id: Number(id) || 0 }, { limit: 1 })) as unknown as Question[];
    if (!one) throw new Error('Nie ma już tego pytania.');
    return one;
  };
  api.addScreen({
    slug: 'questions',
    label: 'Pytania do przetargów',
    icon: 'comments',
    group: 'content',
    capability: `publish.${type}`,
    render: async ({ user, params }) => {
      const old = params.get('show') === 'old';
      const where = { status: old ? ['public', 'closed'] : 'new' };
      const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
      const [list, total] = await Promise.all([
        table().find(where, { down: old, limit: 20, offset: (page - 1) * 20 }) as unknown as Promise<Question[]>,
        table().count(where),
      ]);
      const cards = await Promise.all(
        list.map(async (one) => {
          const post = await findPost(one.tender);
          const may = !!post && canEdit(user, post);
          return `<form method="post" class="panel" data-guard><input type="hidden" name="id" value="${one.id}"><h2>${post ? `<a href="/admin/content/${type}/${post.id}">${escapeHtml(post.title)}</a>` : say('Usunięty przetarg')}</h2><p class="muted">${escapeHtml([formatDate(one.created_at, { dateStyle: 'medium', timeStyle: 'short' }), one.email].filter(Boolean).join(', '))}${one.status === 'closed' ? ` <span class="status off">${say('Bez publikacji')}</span>` : one.status === 'public' ? ` <span class="status ok">${say('Na stronie')}</span>` : ''}</p>${
            may
              ? `<div class="fields"><div><label class="label" for="q_words_${one.id}">${say('Pytanie na stronie')}</label><textarea id="q_words_${one.id}" name="words" rows="4" maxlength="5000" required>${escapeHtml(one.words)}</textarea><p class="help">${say('Usuń z niego wszystko, co zdradza, kto pyta.')}</p></div><div><label class="label" for="q_answer_${one.id}">${say('Odpowiedź')}</label><textarea id="q_answer_${one.id}" name="answer" rows="6" maxlength="20000">${escapeHtml(one.answer)}</textarea></div></div><div class="form-foot"><button class="primary" name="_action" value="answer">${say('Opublikuj odpowiedź')}</button>${one.status === 'closed' ? '' : `<button name="_action" value="close" formnovalidate>${one.status === 'public' ? say('Zdejmij ze strony') : say('Zamknij bez publikacji')}</button>`}<button class="danger" name="_action" value="remove" formnovalidate data-confirm-text="${say('Usunąć to pytanie na zawsze?')}">${say('Usuń')}</button></div>`
              : `<p>${lines(one.words)}</p><p class="muted">${say('Nie możesz zmieniać tego przetargu.')}</p>`
          }</form>`;
        }),
      );
      const link = (to: number): string => `/admin/x/office/questions?${old ? 'show=old&amp;' : ''}page=${to}`;
      return `<nav class="tabs"><a href="/admin/x/office/questions"${old ? '' : ' aria-current="page"'}>${say('Czekające')}</a><a href="/admin/x/office/questions?show=old"${old ? ' aria-current="page"' : ''}>${say('Zamknięte')}</a></nav>${cards.join('') || `<div class="panel empty">${old ? say('Nie ma jeszcze pytań z odpowiedzią.') : say('Żadne pytanie nie czeka. Goście zadają je na stronie przetargu, który ma wypełnione pole „Pytania do dnia”.')}</div>`}${total > 20 ? `<nav class="pager">${page > 1 ? `<a href="${link(page - 1)}">${say('Poprzednia')}</a>` : ''}<span>${say('Strona {page} z {pages}', { page, pages: Math.ceil(total / 20) })}</span>${page * 20 < total ? `<a href="${link(page + 1)}">${say('Następna')}</a>` : ''}</nav>` : ''}`;
    },
    actions: Object.fromEntries(
      (['answer', 'close', 'remove'] as const).map((what) => [
        what,
        async (form: FormData, { user }: { user: Parameters<typeof canEdit>[0] }) => {
          const one = await find(form.get('id'));
          const post = await findPost(one.tender);
          // Questions of a tender that is gone may still be thrown away.
          if (post ? !canEdit(user, post) : what !== 'remove') throw new Error('Nie możesz zmieniać tego przetargu.');
          if (what === 'remove') await table().remove({ id: one.id });
          else if (what === 'close') await table().update({ id: one.id }, { status: 'closed' });
          else {
            const [words, answer] = [
              String(form.get('words') ?? '')
                .trim()
                .slice(0, 5000),
              String(form.get('answer') ?? '')
                .trim()
                .slice(0, 20000),
            ];
            if (!words || !answer) throw new Error('Wpisz pytanie i odpowiedź.');
            await table().update({ id: one.id }, { status: 'public', words, answer, answered_at: new Date().toISOString() });
            // A correction of a published answer changes the page, and does not send the letter again.
            if (one.email && one.status !== 'public')
              await withLanguage(one.language || mainLanguage(), true, async () =>
                sendMail({
                  to: one.email,
                  subject: t('Odpowiedź na pytanie do przetargu: {title}', { title: post!.title }),
                  html: `<blockquote>${lines(words)}</blockquote><p>${lines(answer)}</p><p><a href="${escapeHtml(siteUrl(await permalink(post!)))}">${escapeHtml(post!.title)}</a></p>`,
                }).catch((error) => console.error('[office]', error.message)),
              );
          }
          await touchContent();
          return what === 'answer'
            ? t('Odpowiedź jest na stronie przetargu.')
            : what === 'close'
              ? t('Pytanie zamknięte.')
              : t('Pytanie usunięte.');
        },
      ]),
    ),
  });
  api.addFilter('personal.export', async (data, email) => ({
    ...data,
    tender_questions: await table().find({ email }, { limit: 1000 }),
  }));
  // The published question names nobody, so it stays with its answer.
  api.addAction('personal.erase', async (email, removed) =>
    removed((await table().remove({ email, status: ['new', 'closed'] })) + (await table().update({ email }, { email: '' }))),
  );

  return async (post, values) => {
    const list = (await table().find({ tender: post.id, status: 'public' }, { limit: 1000 })) as unknown as Question[];
    const open = takes(values);
    if (!open && !list.length && !forms.note()) return '';
    const typed = await forms.typed();
    return `<section id="pytania"><h2>${say('Pytania i odpowiedzi')}</h2>${forms.note()}${list
      .map(
        (one) =>
          `<details open><summary>${lines(one.words)}</summary><p>${lines(one.answer)}</p>${one.answered_at ? `<p><small>${say('odpowiedź z {date}', { date: formatDate(one.answered_at, { dateStyle: 'long' }) })}</small></p>` : ''}</details>`,
      )
      .join(
        '',
      )}${open ? `<form class="kit-form" method="post" action="/pressa/office/ask"><label>${say('Twoje pytanie')}<textarea name="words" rows="5" required maxlength="5000">${typed('words')}</textarea></label><label>${say('E-mail')}<input name="email" type="email" required maxlength="200" autocomplete="email" value="${typed('email')}"></label><p>${say('Pytania przyjmujemy do {date}. Treść pytania i odpowiedź zobaczą wszyscy, Twojego adresu nikt.', { date: formatDate(`${values.of_ask}T12:00:00.000Z`, { dateStyle: 'long' }) })}</p>${forms.guard()}<input type="hidden" name="post" value="${post.id}"><button>${say('Zadaj pytanie')}</button></form>` : ''}</section>`;
  };
}
