import { CHECKED } from '@/core/checklist';
import { entryFields } from '@/core/entry-fields';
import { labels, t } from '@/core/i18n';
import { LOCK } from '@/core/layout-lock';
import type { Plugin } from '@/core/plugins';
import { meta, postTerms, savePost, workingText } from '@/core/posts';
import { contentType } from '@/core/types';

const PARTS: Record<string, string> = labels({
  text: 'Treść',
  excerpt: 'Zajawka',
  picture: 'Obraz wyróżniający',
  terms: 'Kategorie i tagi',
  fields: 'Pola dodatkowe',
  seo: 'Ustawienia SEO',
  place: 'Miejsce, szablon i komentarze',
});

export default {
  slug: 'duplicate-post',
  name: 'Duplikowanie treści',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Tworzy szkic z kopią wpisu lub strony razem z polami, obrazem i kategoriami.',
  settings: [
    {
      title: 'Kopia wpisu',
      help: 'Tytuł, język i to, kto może czytać, przechodzą na kopię zawsze. Historia oryginału nigdy.',
      fields: [{ name: 'parts', label: 'Co kopiować', type: 'checkbox', options: PARTS, default: Object.keys(PARTS) }],
    },
  ],
  register(api) {
    api.addPostAction({
      name: 'duplicate',
      label: 'Duplikuj',
      run: async (post, user) => {
        const parts = new Set<string>(api.settings().parts ?? []);
        const names = parts.has('terms') ? (contentType(post.type)?.taxonomies ?? []) : [];
        const terms = Object.fromEntries(
          await Promise.all(names.map(async (name) => [name, (await postTerms(post.id, name)).map((term) => term.id)] as const)),
        );
        // A value that may stand in one entry only would stop the copy from being saved.
        const single = new Set(
          (await entryFields(post.type, post.id, post.template ?? '')).filter((field) => field.unique).map((field) => field.name),
        );
        /**
         * Names with an underscore hold what happened to the original: networks it was sent to, its
         * former addresses, the day it became public. A copy that carried them would be taken for
         * an entry already sent, or would answer at the addresses of the original.
         */
        const values = Object.fromEntries(
          Object.entries(await meta(post.id)).filter(([name]) =>
            name.startsWith('_')
              ? name === LOCK && parts.has('text')
              : !single.has(name) && parts.has(name.startsWith('seo_') ? 'seo' : 'fields'),
          ),
        );
        await savePost(
          {
            type: post.type,
            status: 'draft',
            title: `${post.title} (${t('kopia')})`,
            language: post.language,
            password: post.password,
            closed: post.closed,
            author_id: user.id,
            published_at: null,
            ...(parts.has('text') ? { content: workingText(post) } : {}),
            ...(parts.has('excerpt') ? { excerpt: post.excerpt } : {}),
            ...(parts.has('picture') ? { featured_id: post.featured_id } : {}),
            ...(parts.has('place')
              ? { parent_id: post.parent_id, position: post.position, template: post.template, comments_open: post.comments_open }
              : {}),
            meta: { ...values, [CHECKED]: [] },
            terms,
          },
          undefined,
          user.id,
        );
        return 'Kopia jest gotowa jako szkic.';
      },
    });
  },
} satisfies Plugin;
