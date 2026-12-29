import { secret, type Field } from '@/core/fields';
import { mainLanguage, t } from '@/core/i18n';
import { findMedia, mediaUrl } from '@/core/media';
import type { Plugin } from '@/core/plugins';
import { excerpt, findPost, meta, permalink, setMeta, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { canEdit } from '@/core/access';
import { sendMail } from '@/core/mail';
import { option, setOption } from '@/core/options';
import { formatDate, queryPosts, STATUS } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { lengthOf, NETWORKS, type SocialPost } from './networks';

const SENT = '_social_sent';
/** When the token of LinkedIn was given and whether the owner has heard that it ends. */
const TOKEN = 'social_linkedin';
interface TokenNote {
  since: string;
  told?: boolean;
}
/** Tokens of this network work for sixty days, and only its partners may renew them without a person. */
const LINKEDIN_DAYS = 60;
const EARLY_DAYS = 10;
interface Published {
  key: string;
  url: string;
}
const names = Object.fromEntries(Object.entries(NETWORKS).map(([key, network]) => [key, network.name]));
const fields = (key: string): Field[] =>
  NETWORKS[key].fields.map((field): Field => ({
    name: field.name,
    label: field.label,
    type: field.secret ? 'secret' : 'text',
    help: field.help,
    placeholder: field.placeholder,
  }));

export default {
  slug: 'social',
  name: 'Media społecznościowe',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Gdy wpis się ukaże, także zaplanowany, publikuje o nim post na Facebooku, Instagramie, LinkedIn, X, Threads, Mastodonie, Bluesky i w Telegramie.',
  liveOnly: true,
  needs: { network: ['*'], mail: true, schedule: true },
  options: [TOKEN],
  settings: [
    {
      title: 'Publikowanie',
      fields: [
        { name: 'auto', label: 'Zaznaczone od razu przy nowym wpisie', type: 'checkbox', options: names },
        { name: 'types', label: 'Rodzaje treści', type: 'text', default: 'post', help: 'Nazwy techniczne, po przecinku.' },
        {
          name: 'text',
          label: 'Tekst, gdy autor nie wpisze własnego',
          type: 'textarea',
          default: '%title%\n\n%excerpt%',
          help: 'Zmienne: %title%, %excerpt%. Adres dodamy sami.',
        },
      ],
    },
    ...Object.keys(NETWORKS).map((key) => ({ title: NETWORKS[key].name, fields: fields(key) })),
  ],
  register(api) {
    const keysOf = (key: string): Record<string, string> =>
      Object.fromEntries(
        NETWORKS[key].fields.map((field) => {
          const value = String(api.settings()[field.name] ?? '');
          return [field.name, field.secret ? secret(value) : value.trim()];
        }),
      );
    const isReady = (key: string): boolean => Object.hasOwn(NETWORKS, key) && Object.values(keysOf(key)).every(Boolean);
    const types = (): string[] =>
      String(api.settings().types ?? 'post')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    api.addPostFields(
      'Media społecznościowe',
      [
        {
          name: 'social_to',
          label: 'Opublikuj też tutaj',
          type: 'checkbox',
          options: names,
          get default() {
            return api.settings().auto ?? [];
          },
          help: 'Raz, w chwili publikacji. Bez wyboru nic nie wyślemy.',
        },
        {
          name: 'social_text',
          label: 'Tekst posta',
          type: 'textarea',
          help: 'Puste: tekst z ustawień. Adres wpisu dodamy sami. Podgląd znajdziesz po zapisaniu w menu „Media społecznościowe”.',
        },
        ...Object.entries(NETWORKS).map(([key, network]): Field => ({
          name: `social_text_${key}`,
          label: `Inny tekst: ${network.name}`,
          type: 'textarea',
          when: { field: 'social_to', is: [key] },
          help: 'Puste: tekst posta.',
        })),
      ],
      { types: ['post', ...types().filter((name) => name !== 'post')] },
    );

    async function postFor(post: Post, key: string, values: Record<string, any>): Promise<SocialPost> {
      const own = String(values[`social_text_${key}`] ?? '').trim() || String(values.social_text ?? '');
      const media = await findMedia(post.featured_id);
      const about = await excerpt(post);
      const text = (
        own.trim() ||
        String(api.settings().text ?? '%title%')
          .replaceAll('%title%', post.title)
          .replaceAll('%excerpt%', about)
      ).trim();
      return {
        text,
        url: siteUrl(await permalink(post)),
        title: post.title,
        about,
        image: media?.mime.startsWith('image/') ? new URL(mediaUrl(media), siteUrl('/')).href : '',
        language: post.language || 'pl',
        mark: `pressa-${post.uuid}`,
      };
    }
    api.addAction('post.published', async (post) => {
      if (!types().includes(post.type) || post.password || post.closed) return;
      const values = await meta(post.id);
      const done: string[] = values[SENT] ?? [];
      const wanted: string[] = (values.social_to ?? api.settings().auto ?? []).filter((key: string) => isReady(key) && !done.includes(key));
      if (!wanted.length) return;
      // Written down first: an entry hidden and shown again must not be announced twice.
      await setMeta(post.id, SENT, [...done, ...wanted]);
      for (const key of wanted) await api.send('post', `${NETWORKS[key].name}: ${post.title}`, { key, id: post.id });
    });
    api.addChannel('post', async ({ key, id }: { key: string; id: number }) => {
      const post = await findPost(id);
      // Withdrawn while it waited, so nobody should be sent to it.
      if (!post || post.status !== 'publish' || !isReady(key)) return;
      let address = '';
      try {
        address = await NETWORKS[key].send(await postFor(post, key, await meta(id)), keysOf(key));
      } catch (error) {
        if (key === 'linkedin' && /HTTP 401\b/.test((error as Error).message)) await tellToken(true);
        throw error;
      }
      await api.records
        .add('sent', { key, url: /^https?:\/\//.test(address) ? address : '' } satisfies Published, String(id))
        .catch((error) => console.error('[social]', error));
    });
    api.addAction('type.renamed', async (kind, from, to) => {
      const settings = option<Record<string, any>>('plugin_social', {});
      if (kind !== 'type' || !types().includes(from)) return;
      const list = types().map((name) => (name === from ? to : name));
      await setOption('plugin_social', { ...settings, types: list.join(', ') });
    });
    api.addAction('option.saved', async (name, value: any, before: any) => {
      if (name !== 'plugin_social' || !value?.linkedin_token || value.linkedin_token === before?.linkedin_token) return;
      await setOption(TOKEN, { since: new Date().toISOString() } satisfies TokenNote);
      api.notice(null);
    });
    async function tellToken(refused = false): Promise<void> {
      const note = option<TokenNote | null>(TOKEN, null);
      if (!isReady('linkedin') || (!note && !refused)) return;
      const end = note ? Date.parse(note.since) + LINKEDIN_DAYS * 864e5 : 0;
      if (!refused && end - Date.now() > EARLY_DAYS * 864e5) return;
      const text = refused
        ? 'LinkedIn odrzucił token. Utwórz nowy i wklej go w ustawieniach wtyczki „Media społecznościowe”.'
        : 'Token LinkedIn niedługo wygaśnie. Utwórz nowy i wklej go w ustawieniach wtyczki „Media społecznościowe”.';
      api.notice({ type: 'warning', text });
      if (note?.told) return;
      await setOption(TOKEN, { since: note?.since ?? new Date(0).toISOString(), told: true } satisfies TokenNote);
      const to = option('admin_email');
      if (!to) return;
      const say = (words: string): string => t(words, {}, mainLanguage());
      await sendMail({
        to,
        subject: say('Odnów połączenie z LinkedIn'),
        html: `<p>${escapeHtml(say(text))}</p>${end ? `<p>${escapeHtml(say('Ważny do:'))} ${formatDate(new Date(end).toISOString())}</p>` : ''}<p><a href="${siteUrl('/admin/plugins/social')}">${escapeHtml(say('Otwórz ustawienia'))}</a></p>`,
      }).catch((error) => console.error('[social]', error.message));
    }
    api.schedule('token', 'Sprawdzanie ważności tokenu LinkedIn', () => tellToken()).dailyAt('08:10');
    api
      .schedule('prune', 'Usuwanie starych zapisów publikacji w mediach', () =>
        api.records.prune('sent', new Date(Date.now() - 365 * 864e5).toISOString()),
      )
      .dailyAt('04:35');
    api.addScreen({
      slug: 'posts',
      label: 'Media społecznościowe',
      icon: 'external',
      group: 'reach',
      capability: 'edit.post',
      render: async ({ params, user }) => {
        const e = escapeHtml;
        const asked = await findPost(Number(params.get('post')) || null);
        const head = `<p class="muted">${t('Posty wychodzą raz, w chwili publikacji. Tu sprawdzisz, jak będą wyglądać, i otworzysz te już wysłane.')}</p>`;
        if (asked && types().includes(asked.type) && canEdit(user, asked)) {
          const values = await meta(asked.id);
          const chosen: string[] = values.social_to ?? api.settings().auto ?? [];
          const cards = await Promise.all(
            Object.entries(NETWORKS)
              .filter(([key]) => chosen.includes(key) || isReady(key))
              .map(async ([key, network]) => {
                const post = await postFor(asked, key, values);
                const text = network.shape(post);
                const count = lengthOf(text) - (network.link && text.includes(post.url) ? lengthOf(post.url) - network.link : 0);
                const notes = [
                  !isReady(key) && t('Uzupełnij dane tego serwisu w ustawieniach wtyczki.'),
                  !chosen.includes(key) && t('Przy tej treści serwis nie jest zaznaczony, więc nic tam nie wyślemy.'),
                  key === 'instagram' && !post.image && t('Instagram wymaga obrazu wyróżniającego.'),
                  !text.startsWith(post.text) && t('Tekst jest za długi, więc go skrócimy.'),
                ].filter(Boolean) as string[];
                return `<section class="panel"><div class="panel-head"><h2>${e(network.name)}</h2><small>${t('Znaki: {count} z {limit}', { count, limit: network.limit })}</small></div>${notes.map((note) => `<p class="notice warning">${e(note)}</p>`).join('')}<p>${e(text).replace(/\n/g, '<br>')}</p>${text.includes(post.url) ? '' : `<p class="muted">${t('Pod tekstem będzie karta z odnośnikiem:')} ${e(post.title)}<br>${e(post.url)}</p>`}</section>`;
              }),
          );
          return `${head}<h2>${e(asked.title || t('(bez tytułu)'))}</h2><p><a class="button" href="/admin/open/${asked.id}">${t('Edytuj')}</a> <a class="button" href="?">${t('Wróć do listy')}</a></p><div class="stack">${cards.join('') || `<div class="panel empty">${t('Najpierw uzupełnij dane serwisów w ustawieniach wtyczki.')}</div>`}</div>`;
        }
        const lists = await Promise.all(
          types().map((type) => queryPosts({ type, status: ['publish', 'future', 'pending', 'draft'], perPage: 30, order: 'updated' })),
        );
        const list = lists
          .flatMap((one) => one.posts)
          .filter((post) => canEdit(user, post))
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .slice(0, 30);
        if (!list.length) return `${head}<div class="panel empty">${t('Nie ma jeszcze treści do pokazania.')}</div>`;
        const rows = await Promise.all(
          list.map(async (post) => {
            const sent = await api.records.list<Published>('sent', { ref: String(post.id), perPage: 20 });
            const links = sent.map(({ data, created_at }) => {
              const label = e(NETWORKS[data.key]?.name ?? data.key);
              return `${data.url ? `<a href="${e(data.url)}" target="_blank" rel="noopener">${label}</a>` : label} <small>${formatDate(created_at)}</small>`;
            });
            return `<tr><td><a href="?post=${post.id}">${e(post.title || t('(bez tytułu)'))}</a></td><td>${e(STATUS[post.status as keyof typeof STATUS] ?? post.status)}</td><td>${links.join('<br>') || '-'}</td></tr>`;
          }),
        );
        return `${head}<div class="table-wrap"><table class="list"><thead><tr><th>${t('Treść')}</th><th>${t('Status')}</th><th>${t('Wysłane')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
      },
    });
    api.addPostAction({
      name: 'again',
      label: 'Opublikuj w mediach społecznościowych',
      run: async (post) => {
        if (post.status !== 'publish') throw new Error('Najpierw opublikuj tę treść.');
        const wanted = ((await meta(post.id)).social_to ?? api.settings().auto ?? []).filter(isReady);
        if (!wanted.length) throw new Error('Wybierz serwisy przy wpisie i uzupełnij ich dane w ustawieniach wtyczki.');
        for (const key of wanted) await api.send('post', `${NETWORKS[key].name}: ${post.title}`, { key, id: post.id });
        return t('Wysyłamy: {list}.', { list: wanted.map((key: string) => NETWORKS[key].name).join(', ') });
      },
    });
  },
} satisfies Plugin;
