import { secret, type Field } from '@/core/fields';
import { t } from '@/core/i18n';
import { findMedia, mediaUrl } from '@/core/media';
import type { Plugin } from '@/core/plugins';
import { excerpt, findPost, meta, permalink, setMeta, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { NETWORKS, type SocialPost } from './networks';

const SENT = '_social_sent';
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
  needs: { network: ['*'] },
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
        { name: 'social_text', label: 'Tekst posta', type: 'textarea', help: 'Puste: tekst z ustawień. Adres wpisu dodamy sami.' },
      ],
      { types: ['post', ...types().filter((name) => name !== 'post')] },
    );

    async function postFor(post: Post, own: string): Promise<SocialPost> {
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
      await NETWORKS[key].send(await postFor(post, String((await meta(id)).social_text ?? '')), keysOf(key));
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
