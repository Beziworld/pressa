import { all } from './db.ts';
import type { Field } from './fields.ts';
import { archivePath, language } from './i18n.ts';
import { busyTerms, findPost, formatDate, inLanguage, permalink, queryPosts, termLink } from './posts.ts';
import { taxonomies } from './types.ts';
import { escapeHtml } from './util.ts';

/**
 * Lists that are both a block and a widget: their fields and what they find. Each of the two
 * keeps its own frame around the list, because themes style them apart.
 */
export const link = (url: string, label: string): string => `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`;
export const list = (items: string[], name = ''): string =>
  items.length ? `<ul${name && ` class="${name}"`}>${items.map((item) => `<li>${item}</li>`).join('')}</ul>` : '';

/** Read when asked for, because plugins and settings add groups while the site works. */
export const taxonomyField = (): Field => ({
  name: 'taxonomy',
  label: 'Rodzaj',
  type: 'select',
  required: true,
  keep: true,
  default: 'category',
  get options() {
    return Object.fromEntries(taxonomies().map((item) => [item.name, item.label]));
  },
});
export const termFields = (): Field[] => [
  taxonomyField(),
  { name: 'count', label: 'Liczba wpisów', type: 'toggle' },
  {
    name: 'limit',
    label: 'Najwyżej',
    type: 'number',
    default: 20,
    min: 1,
    max: 500,
    help: 'Gdy jest ich więcej, zostaną te z największą liczbą wpisów.',
  },
];
export const termItems = async (settings: Record<string, any>): Promise<string[]> =>
  taxonomies().some((item) => item.name === settings.taxonomy)
    ? (await busyTerms(settings.taxonomy, settings.limit)).map(
        (term) => `${link(termLink(term), term.name)}${settings.count ? ` (${term.posts})` : ''}`,
      )
    : [];

export const archiveFields = (): Field[] => [{ name: 'limit', label: 'Liczba miesięcy', type: 'number', default: 12, min: 1, max: 120 }];
export const archiveItems = async (settings: Record<string, any>): Promise<string[]> =>
  (
    await all(
      `SELECT SUBSTR(published_at, 1, 7) AS month, COUNT(*) AS posts FROM {posts} WHERE type = 'post' AND status = 'publish' AND ${inLanguage('language', language())[0]} GROUP BY SUBSTR(published_at, 1, 7) ORDER BY month DESC LIMIT ?`,
      language(),
      settings.limit,
    )
  ).map((row) =>
    link(
      archivePath(row.month.replace('-', '/')),
      new Intl.DateTimeFormat(language(), { month: 'long', year: 'numeric' }).format(new Date(`${row.month}-15`)),
    ),
  );

export const commentFields = (): Field[] => [{ name: 'count', label: 'Liczba komentarzy', type: 'number', default: 5, min: 1, max: 20 }];
export async function commentItems(settings: Record<string, any>): Promise<string[]> {
  const rows = await all(
    `SELECT c.id, c.author, c.post_id FROM {comments} c JOIN {posts} p ON p.id = c.post_id AND p.status = 'publish' AND ${inLanguage('p.language', language())[0]} WHERE c.status = 'approved' ORDER BY c.id DESC LIMIT ?`,
    language(),
    settings.count,
  );
  const posts = (await Promise.all([...new Set(rows.map((row) => Number(row.post_id)))].map((id) => findPost(id)))).filter(
    (post) => !!post,
  );
  return Promise.all(
    rows.flatMap((row) => {
      const post = posts.find((item) => item.id === row.post_id);
      return post ? [permalink(post).then((url) => `${escapeHtml(row.author)}: ${link(`${url}#komentarz-${row.id}`, post.title)}`)] : [];
    }),
  );
}

export const recentItems = async (settings: Record<string, any>): Promise<string[]> =>
  Promise.all(
    (await queryPosts({ total: false, perPage: settings.count })).posts.map(
      async (post) => `${link(await permalink(post), post.title)}${settings.date ? ` <time>${formatDate(post.published_at)}</time>` : ''}`,
    ),
  );

/** Lists that look the same as a block and as a widget. */
export const SHARED = {
  archives: { label: 'Archiwum miesięczne', fields: archiveFields, items: archiveItems },
  comments: { label: 'Ostatnie komentarze', fields: commentFields, items: commentItems },
  terms: { label: 'Kategorie i tagi', fields: termFields, items: termItems },
};
