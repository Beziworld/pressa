import { canEdit } from '@/core/access';
import { mainLanguage, t } from '@/core/i18n';
import { matchesPattern } from '@/core/facts';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { findPost, meta, permalink, postTerms, savePost, terms, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { EMAIL, go, say } from '../shared/entry';
import type { PublicForms, Read } from '../shared/public-form';
import { addressOf, COMPANY, GROUP, keyFor, opens, ownerMail, settingsOf } from './model';

/**
 * Companies look after their own data. The owner proves to be one with a link sent to the address
 * of the company, or with an account chosen by the editors, and the changes wait for a look
 * unless the site lets them in at once.
 */
interface Change {
  before: Record<string, string>;
  after: Record<string, string>;
}
const LABELS: Record<string, () => string> = {
  title: () => t('Nazwa firmy'),
  group: () => t('Branża'),
  about: () => t('Krótki opis'),
  dr_address: () => t('Adres'),
  dr_phone: () => t('Telefon'),
  dr_mail: () => t('E-mail'),
  dr_www: () => t('Strona'),
  dr_hours: () => t('Godziny otwarcia'),
  dr_nip: () => t('NIP'),
};
const NAMES = Object.keys(LABELS);
const LONG: Record<string, number> = { title: 200, about: 1000, dr_address: 300, dr_phone: 40, dr_www: 300, dr_hours: 1000, dr_nip: 20 };
const letters = (html: string): string => escapeHtml(html).replace(/\n/g, '<br>');

async function dataOf(post: Post, values: Record<string, any>): Promise<Record<string, string>> {
  const text = (name: string): string => String(values[name] ?? '').trim();
  return {
    ...Object.fromEntries(NAMES.filter((name) => name.startsWith('dr_')).map((name) => [name, text(name)])),
    dr_address: addressOf(values),
    title: post.title,
    about: post.excerpt ?? '',
    group: String((await postTerms(post.id, GROUP))[0]?.id ?? ''),
  };
}
/** Saves only what the owner has changed, so a correction made meanwhile by an editor stays. */
async function apply(post: Post, after: Record<string, string>, actor?: number): Promise<void> {
  const { title, about, group, ...fields } = after;
  await savePost(
    {
      ...(title === undefined ? {} : { title }),
      ...(about === undefined ? {} : { excerpt: about }),
      ...(group ? { terms: { [GROUP]: [Number(group)] } } : {}),
      // The point on the map belongs to the old address, and a wrong one is worse than none.
      meta: { ...fields, ...(fields.dr_address === undefined ? {} : { dr_place: null }) },
    },
    post.id,
    actor,
  );
}
const lets = (): 'no' | 'review' | 'live' => (['review', 'live'].includes(settingsOf().edit) ? settingsOf().edit : 'no');
const isOwner = (values: Record<string, any>): boolean => {
  const user = currentVisit()?.user;
  return !!user && Number(values.dr_owner) === user.id;
};

export function addOwners(api: PluginApi, forms: PublicForms): (post: Post, values: Record<string, any>) => Promise<string> {
  const waiting = async (id: number): Promise<{ id: number; data: Change } | undefined> =>
    (await api.records.list<Change>('change', { ref: String(id), perPage: 1 }))[0];
  const forget = async (id: number): Promise<void> => {
    for (const one of await api.records.list('change', { ref: String(id) })) await api.records.remove(one.id);
  };
  const tell = (values: Record<string, any>, subject: string, html: string): Promise<unknown> =>
    ownerMail(values)
      ? sendMail({ to: ownerMail(values), subject, html }).catch((error) => console.error('[directory]', error.message))
      : Promise.resolve();

  api.addRoute('key', async ({ request, address }) => {
    if (request.method !== 'POST' || lets() === 'no') return go('/');
    const { read, problem } = await forms.open(request, address);
    const post = await findPost(Number(read('post')) || null);
    if (post?.type !== COMPANY || post.status !== 'publish') return go('/');
    const back = await permalink(post);
    if (problem || !EMAIL.test(read('email'))) return forms.refuse(back, problem || 'data', read, ['email']);
    const values = await meta(post.id);
    const since = new Date(Date.now() - 36e5).toISOString();
    // The answer is the same for a right and a wrong address, so it tells nothing about the owner.
    if (read('email').toLowerCase() === ownerMail(values) && (await api.records.count('key', { ref: String(post.id), since })) < 3) {
      await api.records.add('key', {}, String(post.id));
      const link = `${siteUrl(back)}?klucz=${keyFor(post.id, values)}#dane`;
      await sendMail({
        to: ownerMail(values),
        subject: t('Zmiana danych firmy {title}', { title: post.title }),
        html: `<p>${say('Pod tym linkiem zmienisz dane firmy w katalogu. Działa przez dobę.')}</p><p><a href="${escapeHtml(link)}">${say('Zmień dane firmy')}</a></p><p>${say('Jeśli o to nie prosisz, nic nie rób.')}</p>`,
        private: true,
      }).catch((error) => console.error('[directory]', error.message));
    }
    return go(`${back}?problem=key`);
  });
  /** What was sent, or a problem with it. */
  async function readData(read: Read): Promise<Record<string, string> | null> {
    const data = Object.fromEntries(NAMES.map((name) => [name, read(name, LONG[name])]));
    const known = (await terms(GROUP)).some((term) => String(term.id) === data.group);
    return data.title &&
      (!data.dr_mail || EMAIL.test(data.dr_mail)) &&
      (!data.dr_www || /^https?:\/\/[^\s]+$/.test(data.dr_www)) &&
      (!data.dr_nip || matchesPattern('nip', data.dr_nip)) &&
      (!data.group || known)
      ? data
      : null;
  }
  api.addRoute('edit', async ({ request, address, user }) => {
    if (request.method !== 'POST' || lets() === 'no') return go('/');
    const { read, problem } = await forms.open(request, address);
    const post = await findPost(Number(read('post')) || null);
    if (post?.type !== COMPANY || post.status !== 'publish') return go('/');
    const values = await meta(post.id);
    const back = await permalink(post);
    const key = read('klucz');
    if (!opens(key, post.id, values) && !(user && Number(values.dr_owner) === user.id)) return go(`${back}?problem=old`);
    const data = await readData(read);
    if (problem || !data)
      return forms.refuse(key ? `${back}?klucz=${encodeURIComponent(key)}` : back, problem || 'company', read, NAMES, '#dane');
    const old = await dataOf(post, values);
    // A browser sends lines divided in its own way, which is not a change.
    const tidy = (text: string): string => text.replace(/\r\n/g, '\n').trim();
    const names = NAMES.filter((name) => tidy(data[name]) !== tidy(old[name]) && !(name === 'group' && !data.group));
    await forget(post.id);
    if (!names.length) return go(`${back}?problem=same`);
    const pick = (from: Record<string, string>): Record<string, string> =>
      Object.fromEntries(names.map((name) => [name, tidy(from[name])]));
    if (lets() === 'live') {
      await apply(post, pick(data), user?.id);
      return go(`${await permalink((await findPost(post.id))!)}?problem=saved`);
    }
    await api.records.add('change', { before: pick(old), after: pick(data) } satisfies Change, String(post.id));
    await sendMail({
      to: option('admin_email'),
      topic: 'directory',
      subject: t('Firma zmieniła swoje dane: {title}', { title: post.title }, mainLanguage()),
      html: `<p><a href="${siteUrl('/admin/x/directory/changes')}">${escapeHtml(t('Sprawdź zmiany', {}, mainLanguage()))}</a></p>`,
    }).catch((error) => console.error('[directory]', error.message));
    return go(`${back}?problem=waits`);
  });

  /* The panel */
  api.addScreen({
    slug: 'changes',
    label: 'Zmiany od firm',
    icon: 'edit',
    group: 'content',
    capability: `publish.${COMPANY}`,
    render: async ({ user, params }) => {
      const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
      const [list, total] = await Promise.all([api.records.list<Change>('change', { page, perPage: 20 }), api.records.count('change')]);
      const names = new Map((await terms(GROUP)).map((term) => [String(term.id), term.name]));
      const shown = (name: string, text = ''): string =>
        letters(name === 'group' ? (names.get(text) ?? '') : text) || '<span class="muted">-</span>';
      const cards = await Promise.all(
        list.map(async ({ id, ref, data }) => {
          const post = await findPost(Number(ref));
          if (!post) return '';
          const now = await dataOf(post, await meta(post.id));
          return `<form method="post" class="panel"><input type="hidden" name="id" value="${id}"><input type="hidden" name="post" value="${post.id}"><h2><a href="/admin/content/${COMPANY}/${post.id}">${escapeHtml(post.title)}</a></h2><div class="table-wrap"><table class="list"><thead><tr><th>${say('Pole')}</th><th>${say('Teraz')}</th><th>${say('Po zmianie')}</th></tr></thead><tbody>${Object.keys(
            data.after,
          )
            .filter((name) => Object.hasOwn(LABELS, name))
            .map(
              (name) =>
                `<tr><th scope="row">${escapeHtml(LABELS[name]())}</th><td>${shown(name, now[name])}</td><td><strong>${shown(name, data.after[name])}</strong></td></tr>`,
            )
            .join(
              '',
            )}</tbody></table></div>${data.after.dr_address === undefined || !(await meta(post.id)).dr_place ? '' : `<p class="muted">${say('Adres się zmienia, więc punkt na mapie zniknie. Ustaw nowy we wpisie firmy.')}</p>`}${
            canEdit(user, post)
              ? `<div class="fields"><div><label class="label" for="c_why_${id}">${say('Powód odrzucenia, dla firmy')}</label><input id="c_why_${id}" name="why" maxlength="500"></div></div><div class="form-foot"><button class="primary" name="_action" value="accept">${say('Przyjmij zmiany')}</button><button name="_action" value="reject">${say('Odrzuć')}</button></div>`
              : `<p class="muted">${say('Nie możesz zmieniać tej firmy.')}</p>`
          }</form>`;
        }),
      );
      const link = (to: number): string => `/admin/x/directory/changes?page=${to}`;
      return `${lets() === 'review' ? '' : `<div class="notice warning"><p>${lets() === 'live' ? say('Zmiany firm trafiają od razu na stronę.') : say('Firmy nie mogą teraz zmieniać swoich danych.')} <a href="/admin/plugins/directory">${say('Ustawienia')}</a></p></div>`}${cards.join('') || `<div class="panel empty">${say('Żadna zmiana nie czeka na sprawdzenie.')}</div>`}${total > 20 ? `<nav class="pager">${page > 1 ? `<a href="${link(page - 1)}">${say('Poprzednia')}</a>` : ''}<span>${say('Strona {page} z {pages}', { page, pages: Math.ceil(total / 20) })}</span>${page * 20 < total ? `<a href="${link(page + 1)}">${say('Następna')}</a>` : ''}</nav>` : ''}`;
    },
    actions: Object.fromEntries(
      (['accept', 'reject'] as const).map((what) => [
        what,
        async (form: FormData, { user }: { user: Parameters<typeof canEdit>[0] }) => {
          const post = await findPost(Number(form.get('post')) || null);
          const change = post && (await waiting(post.id));
          if (!post || !change || change.id !== Number(form.get('id')))
            throw new Error('Tych zmian już nie ma. Firma mogła wysłać nowsze.');
          if (!canEdit(user, post)) throw new Error('Nie możesz zmieniać tej firmy.');
          const values = await meta(post.id);
          if (what === 'accept') await apply(post, change.data.after, user!.id);
          await forget(post.id);
          const why = String(form.get('why') ?? '')
            .trim()
            .slice(0, 500);
          await tell(
            values,
            what === 'accept'
              ? t('Zmiany są już na stronie: {title}', { title: post.title })
              : t('Nie przyjęliśmy zmian: {title}', { title: post.title }),
            `${why && what === 'reject' ? `<p>${letters(why)}</p>` : ''}<p><a href="${escapeHtml(siteUrl(await permalink(post)))}">${escapeHtml(post.title)}</a></p>`,
          );
          return what === 'accept' ? t('Zmiany są na stronie.') : t('Zmiany odrzucone.');
        },
      ]),
    ),
  });
  /* On the page of a company */
  return async (post, values) => {
    if (lets() === 'no') return '';
    const typed = await forms.typed();
    const key = currentVisit()?.url.searchParams.get('klucz') ?? '';
    if (!opens(key, post.id, values) && !isOwner(values))
      return ownerMail(values)
        ? `<details><summary>${say('To Twoja firma? Zmień jej dane')}</summary><form class="kit-form" method="post" action="/pressa/directory/key"><p>${say('Podaj adres e-mail firmy. Wyślemy na niego link do zmiany danych.')}</p><label>${say('E-mail')}<input name="email" type="email" required maxlength="200" autocomplete="email" value="${typed('email')}"></label>${forms.guard()}<input type="hidden" name="post" value="${post.id}"><button>${say('Wyślij link')}</button></form></details>`
        : '';
    const change = await waiting(post.id);
    const now = { ...(await dataOf(post, values)), ...change?.data.after };
    const field = (name: string, type = 'text', more = ''): string =>
      `<label>${escapeHtml(LABELS[name]())}<input name="${name}" type="${type}" maxlength="${LONG[name] ?? 200}" value="${typed(name, now[name])}"${more}></label>`;
    const area = (name: string): string =>
      `<label>${escapeHtml(LABELS[name]())}<textarea name="${name}" rows="4" maxlength="${LONG[name]}">${typed(name, now[name])}</textarea></label>`;
    const chosen = typed('group', now.group);
    return `<section id="dane"><h2>${say('Dane Twojej firmy')}</h2>${change ? `<p class="kit-note">${say('Ostatnie zmiany czekają na sprawdzenie. Możesz je jeszcze poprawić.')}</p>` : ''}<form class="kit-form" method="post" action="/pressa/directory/edit"><div class="kit-two">${field('title', 'text', ' required')}<label>${say('Branża')}<select name="group"><option value="">${say('Wybierz')}</option>${(await terms(GROUP)).map((term) => `<option value="${term.id}"${String(term.id) === chosen ? ' selected' : ''}>${escapeHtml(term.name)}</option>`).join('')}</select></label>${field('dr_address')}${field('dr_phone', 'tel')}${field('dr_mail', 'email')}${field('dr_www', 'url', ' placeholder="https://"')}${field('dr_nip')}</div>${area('about')}${area('dr_hours')}<p>${lets() === 'live' ? say('Zmiany pojawią się od razu. Zdjęcie i dłuższy opis zmienia redakcja.') : say('Zmiany pojawią się po sprawdzeniu. Zdjęcie i dłuższy opis zmienia redakcja.')}</p>${forms.guard()}<input type="hidden" name="post" value="${post.id}"><input type="hidden" name="klucz" value="${escapeHtml(key)}"><button>${say('Zapisz dane')}</button></form></section>`;
  };
}

/** A way to write to a company without showing its address to programs that collect them. */
export function addMessages(api: PluginApi, forms: PublicForms): (post: Post, values: Record<string, any>) => Promise<string> {
  const reachable = (values: Record<string, any>): string =>
    settingsOf().talk && EMAIL.test(String(values.dr_mail ?? '')) ? values.dr_mail : '';
  const FORM = ['from', 'reply', 'words'];
  api.addRoute('message', async ({ request, address }) => {
    if (request.method !== 'POST') return go('/');
    const { read, problem } = await forms.open(request, address);
    const post = await findPost(Number(read('post')) || null);
    if (post?.type !== COMPANY || post.status !== 'publish' || post.password || post.closed) return go('/');
    const back = await permalink(post);
    const to = reachable(await meta(post.id));
    if (!to) return go(back);
    const words = read('words', 5000);
    const since = new Date(Date.now() - 864e5).toISOString();
    const crowd = (await api.records.count('message', { ref: String(post.id), since })) >= 30;
    if (problem || crowd || !read('from') || !words || !EMAIL.test(read('reply')))
      return forms.refuse(back, problem || (crowd ? 'crowd' : 'data'), read, FORM, '#napisz');
    try {
      await sendMail({
        to,
        replyTo: read('reply'),
        subject: t(
          'Wiadomość ze strony {site}: {name}',
          { site: option('site_title'), name: read('from').replace(/\s+/g, ' ') },
          mainLanguage(),
        ),
        html: `<p>${letters(words)}</p><p>${letters(read('from'))}<br>${letters(read('reply'))}</p><p><small>${escapeHtml(t('Wiadomość napisano na stronie Twojej firmy w katalogu. Odpowiedz na nią zwykłym listem.', {}, mainLanguage()))} <a href="${escapeHtml(siteUrl(back))}">${escapeHtml(post.title)}</a></small></p>`,
      });
    } catch (error) {
      console.error('[directory]', (error as Error).message);
      return forms.refuse(back, 'mail', read, FORM, '#napisz');
    }
    // A record without any content, for the limit.
    await api.records.add('message', {}, String(post.id));
    return go(`${back}?problem=told#napisz`);
  });
  return async (post, values) => {
    if (!reachable(values)) return '';
    const typed = await forms.typed();
    return `<section id="napisz"><h2>${say('Napisz do firmy')}</h2><form class="kit-form" method="post" action="/pressa/directory/message"><div class="kit-two"><label>${say('Imię i nazwisko')}<input name="from" required maxlength="200" autocomplete="name" value="${typed('from')}"></label><label>${say('Twój e-mail')}<input name="reply" type="email" required maxlength="200" autocomplete="email" value="${typed('reply')}"></label></div><label>${say('Wiadomość')}<textarea name="words" rows="6" required maxlength="5000">${typed('words')}</textarea></label><p>${say('Wiadomość trafi na adres tej firmy, a Twój e-mail posłuży do odpowiedzi.')}</p>${forms.guard()}<input type="hidden" name="post" value="${post.id}"><button>${say('Wyślij wiadomość')}</button></form></section>`;
  };
}
