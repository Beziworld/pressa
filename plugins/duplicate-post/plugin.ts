import { CHECKED } from '@/core/checklist';
import { t } from '@/core/i18n';
import type { Plugin } from '@/core/plugins';
import { meta, postTerms, savePost } from '@/core/posts';
import { contentType } from '@/core/types';

export default {
  slug: 'duplicate-post',
  name: 'Duplikowanie treści',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Tworzy szkic z kopią wpisu lub strony razem z polami, obrazem i kategoriami.',
  register(api) {
    api.addPostAction({
      name: 'duplicate',
      label: 'Duplikuj',
      run: async (post, user) => {
        const names = contentType(post.type)?.taxonomies ?? [];
        const terms = Object.fromEntries(
          await Promise.all(names.map(async (name) => [name, (await postTerms(post.id, name)).map((term) => term.id)] as const)),
        );
        await savePost(
          {
            type: post.type,
            status: 'draft',
            title: `${post.title} (${t('kopia')})`,
            content: post.content,
            excerpt: post.excerpt,
            parent_id: post.parent_id,
            position: post.position,
            featured_id: post.featured_id,
            template: post.template,
            comments_open: post.comments_open,
            author_id: user.id,
            published_at: null,
            meta: { ...(await meta(post.id)), [CHECKED]: [] },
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
