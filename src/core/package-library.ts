import { addComment, deleteComment, setCommentStatus, type Comment, type CommentStatus } from './comments.ts';
import { all, count, get } from './db.ts';
import { EVENTS } from './happenings.ts';
import { t } from './i18n.ts';
import { findMedia, listMedia, mediaUrl, storeFile, updateMedia, type Media } from './media.ts';
import { deleteTerm, findPost, findTerm, saveTerm, setTerms, termLink, terms, postTerms, type Term } from './posts.ts';
import { siteUrl } from './render.ts';
import { taxonomies } from './types.ts';
import type { PackageNeeds } from '../box/package.ts';

/**
 * Categories, files and comments for packaged plugins. Whatever visitors of the site can see is
 * open to every plugin; the rest and all changes wait for the consent of the administrator.
 */
const seenTerm = (term: Term): Record<string, unknown> => ({
  id: term.id,
  taxonomy: term.taxonomy,
  name: term.name,
  slug: term.slug,
  description: term.description,
  parent_id: term.parent_id,
  language: term.language,
  posts: term.posts ?? null,
  url: siteUrl(termLink(term)),
});
const seenFile = (media: Media): Record<string, unknown> => ({
  id: media.id,
  name: media.name,
  mime: media.mime,
  bytes: media.bytes,
  width: media.width,
  height: media.height,
  alt: media.alt,
  title: media.title,
  caption: media.caption,
  created_at: media.created_at,
  url: siteUrl(mediaUrl(media)),
  small: media.mime.startsWith('image/') ? siteUrl(mediaUrl(media, 'medium')) : null,
});
const seenComment = (item: Comment, needs: PackageNeeds): Record<string, unknown> => ({
  id: item.id,
  post_id: item.post_id,
  parent_id: item.parent_id,
  author: item.author,
  content: item.content,
  status: item.status,
  created_at: item.created_at,
  ...(needs.accounts ? { email: item.email } : {}),
});
const STATUSES = ['approved', 'pending', 'spam', 'trash'];
const LARGEST = 8 * 1048576;
export type LibraryNeed = 'content' | 'media' | 'comments' | 'events' | 'tools';
/** What each need means, in words for the administrator. */
export const libraryNeed = (kind: LibraryNeed, needs: PackageNeeds = {}): string =>
  kind === 'content'
    ? t('zmiany treści, kategorii i szkice')
    : kind === 'media'
      ? t('dodawanie i zmiany plików w bibliotece')
      : kind === 'comments'
        ? t('czytanie wszystkich komentarzy i ich moderowanie')
        : kind === 'tools'
          ? t('narzędzia dla asystentów AI')
          : t('wiadomości o zdarzeniach: {list}', {
              list: (needs.events ?? []).map((name) => (EVENTS as Record<string, string>)[name] ?? name).join(', '),
            });

export function libraryWork(needs: () => PackageNeeds, may: (kind: LibraryNeed) => void): Record<string, (...args: any[]) => unknown> {
  const publicTaxonomy = (name: unknown): string => {
    if (!taxonomies().some((item) => item.name === name)) throw new Error('Nieznana taksonomia.');
    return String(name);
  };
  const words = (data: any, names: string[]): Record<string, string> =>
    Object.fromEntries(names.filter((name) => data?.[name] !== undefined).map((name) => [name, String(data[name]).slice(0, 5000)]));
  return {
    'terms.list': async (name, code) => (await terms(publicTaxonomy(name), code ? String(code) : null)).map(seenTerm),
    'terms.of': async (id) => {
      const post = await findPost(Number(id));
      if (!post || (!needs().content && post.status !== 'publish')) return [];
      return (await Promise.all(taxonomies().map((item) => postTerms(post.id, item.name)))).flat().map(seenTerm);
    },
    'terms.save': async (data, id) => {
      may('content');
      const before = id ? await findTerm(Number(id)) : undefined;
      if (id && !before) throw new Error('Nie znaleziono kategorii.');
      const saved = await saveTerm(
        {
          taxonomy: before?.taxonomy ?? publicTaxonomy(data?.taxonomy),
          name: String(data?.name ?? before?.name ?? '').slice(0, 200),
          slug: String(data?.slug ?? before?.slug ?? ''),
          description: String(data?.description ?? before?.description ?? '').slice(0, 5000),
          parent_id: data?.parent_id === undefined ? (before?.parent_id ?? null) : Number(data.parent_id) || null,
          ...(data?.language ? { language: String(data.language) } : {}),
        },
        before?.id,
      );
      return seenTerm((await findTerm(saved))!);
    },
    'terms.assign': async (id, name, list) => {
      may('content');
      const post = await findPost(Number(id));
      if (!post) throw new Error('Nie znaleziono wpisu.');
      await setTerms(post.id, publicTaxonomy(name), [list].flat().map(Number));
    },
    'terms.remove': async (id) => {
      may('content');
      await deleteTerm(Number(id));
    },
    'media.list': async (query) => {
      const { items, total, pages } = await listMedia({
        search: String(query?.search ?? ''),
        kind: String(query?.kind ?? ''),
        page: Math.max(1, Number(query?.page) || 1),
        perPage: Math.min(100, Math.max(1, Number(query?.perPage) || 20)),
      });
      return { items: items.filter((item) => needs().media || !item.access).map(seenFile), total, pages };
    },
    'media.get': async (id) => {
      const media = await findMedia(Number(id));
      return media && !media.trashed_at && (needs().media || !media.access) ? seenFile(media) : null;
    },
    'media.add': async (name, data, extra) => {
      may('media');
      const bytes = Buffer.from(String(data), 'base64');
      if (bytes.length > LARGEST) throw new Error('Wtyczka może dodać plik do 8 MB.');
      return seenFile(await storeFile(String(name).slice(0, 300), bytes, null, words(extra, ['alt', 'title', 'caption'])));
    },
    'media.update': async (id, data) => {
      may('media');
      const media = await findMedia(Number(id));
      if (!media) throw new Error('Nie znaleziono pliku.');
      await updateMedia(media.id, {
        alt: media.alt,
        title: media.title,
        caption: media.caption,
        ...words(data, ['alt', 'title', 'caption']),
      });
      return seenFile((await findMedia(media.id))!);
    },
    'comments.list': async (query) => {
      const { post, status = 'approved', page = 1, perPage = 30 } = query ?? {};
      if (!STATUSES.includes(status)) throw new Error('Nieznany stan komentarza.');
      if (status !== 'approved') may('comments');
      // Comments below an entry that is not open to everybody are as closed as the entry.
      const open = needs().comments ? '1 = 1' : "p.status = 'publish' AND COALESCE(p.password, '') = ''";
      const where = `FROM {comments} c JOIN {posts} p ON p.id = c.post_id WHERE c.status = ? AND ${open}${post ? ' AND c.post_id = ?' : ''}`;
      const params = [status, ...(post ? [Number(post)] : [])];
      const many = Math.min(100, Math.max(1, Number(perPage) || 30));
      const total = await count(`SELECT COUNT(*) ${where}`, ...params);
      const items = await all<Comment>(
        `SELECT c.* ${where} ORDER BY c.id DESC LIMIT ? OFFSET ?`,
        ...params,
        many,
        (Math.max(1, Number(page) || 1) - 1) * many,
      );
      return { items: items.map((item) => seenComment(item, needs())), total, pages: Math.ceil(total / many) };
    },
    'comments.add': async (data) => {
      may('comments');
      const post = await findPost(Number(data?.post_id));
      if (!post) throw new Error('Nie znaleziono wpisu.');
      return seenComment(
        await addComment(
          post,
          {
            author: String(data?.author ?? ''),
            email: String(data?.email ?? ''),
            url: '',
            content: String(data?.content ?? ''),
            parent_id: Number(data?.parent_id) || null,
          },
          null,
        ),
        needs(),
      );
    },
    'comments.status': async (id, status) => {
      may('comments');
      if (!STATUSES.includes(status)) throw new Error('Nieznany stan komentarza.');
      if (!(await get('SELECT 1 AS found FROM {comments} WHERE id = ?', Number(id)))) throw new Error('Nie znaleziono komentarza.');
      await setCommentStatus(Number(id), status as CommentStatus);
    },
    'comments.remove': async (id) => {
      may('comments');
      await deleteComment(Number(id));
    },
  };
}
