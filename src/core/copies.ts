import { canCreate, canEdit } from './access.ts';
import { applyFilters } from './hooks.ts';
import { mainLanguage, t } from './i18n.ts';
import { isStale, markCurrent, sourceOf } from './language-versions.ts';
import { LOCK } from './layout-lock.ts';
import { deletePost, meta, postTerms, savePost, translations, type Post } from './posts.ts';
import { contentType } from './types.ts';
import type { User } from './users.ts';
import { forVisitors } from './util.ts';

/** Fields that belong to one entry only: its own address for search engines would send readers of the copy back. */
const OWN = ['seo_canonical'];
/** Values of an entry that make sense in a copy. Notes the system keeps about an entry stay with it. */
async function copiedMeta(post: Post): Promise<Record<string, any>> {
  const values = Object.entries(await meta(post.id)).filter(([name]) => name === LOCK || (!name.startsWith('_') && !OWN.includes(name)));
  return applyFilters('post.copy', Object.fromEntries(values), post);
}
async function copyOne(post: Post, user: User, translates?: number): Promise<Post> {
  const names = contentType(post.type)?.taxonomies ?? [];
  const terms = Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, (await postTerms(post.id, name)).map((term) => term.id)] as const)),
  );
  return savePost(
    {
      type: post.type,
      status: 'draft',
      published_at: null,
      title: t('{title} (kopia)', { title: post.title || t('(bez tytułu)') }),
      content: forVisitors(post.content),
      excerpt: post.excerpt,
      language: post.language || mainLanguage(),
      translates,
      author_id: user.id,
      parent_id: post.parent_id,
      position: post.position,
      featured_id: post.featured_id,
      template: post.template ?? '',
      comments_open: post.comments_open,
      password: post.password,
      closed: post.closed,
      meta: await copiedMeta(post),
      terms,
    },
    undefined,
    user.id,
  );
}
/**
 * Makes a draft with the text, fields, picture, categories and access of an entry. With `languages`
 * every version of it is copied and the copies are joined like the originals. The first of the
 * result is the copy of the entry itself.
 */
export async function copyPost(post: Post, user: User, languages = false): Promise<Post[]> {
  if (post.status === 'trash') throw new Error('Ta treść jest w koszu. Najpierw ją przywróć.');
  if (!canCreate(user, post.type) || !canEdit(user, post)) throw new Error('Nie masz uprawnień do tej operacji.');
  const others = languages
    ? (await translations(post)).filter((item) => item.id !== post.id && item.status !== 'trash' && canEdit(user, item))
    : [];
  const made = new Map<number, Post>();
  try {
    const first = await copyOne(post, user);
    made.set(post.id, first);
    for (const item of others) made.set(item.id, await copyOne(item, user, first.id));
    // A version made from another one goes on being compared with the copy of its original.
    for (const item of others.length ? [post, ...others] : []) {
      const from = await sourceOf(item);
      const source = from && made.get(from.source.id);
      if (source && from.version !== null && !(await isStale(item))) await markCurrent(made.get(item.id)!, source);
    }
  } catch (error) {
    for (const copy of made.values()) await deletePost(copy.id).catch(() => undefined);
    throw error;
  }
  return [...made.values()];
}
