import { openText } from './when.ts';
import { openPart } from './closed.ts';
import { all, json } from './db.ts';
import { applyFilters } from './hooks.ts';
import { homePath, mainLanguage, siteLanguages } from './i18n.ts';
import { mediaUrl, type Media } from './media.ts';
import { rememberedText } from './memo.ts';
import { option } from './options.ts';
import { permalink, termLink, terms, type Post } from './posts.ts';
import { siteUrl } from './render.ts';
import { seoSettings, type TermSeo } from './seo/settings.ts';
import { videosOf, type Video } from './seo/videos.ts';
import { listedTypes, taxonomies } from './types.ts';
import { escapeHtml } from './util.ts';

/**
 * The map of the site for search engines. A site with many entries gets a list of maps instead of
 * one file, because a map may hold fifty thousand addresses and each of them is read whole.
 */
export const PART = 10_000;
interface Entry {
  path: string;
  modified?: string;
  images?: string[];
  videos?: Video[];
}
const types = (): string[] => listedTypes().map((type) => type.name);
const marks = (list: unknown[]): string => list.map(() => '?').join(', ');
/** The last number of each part. The numbers never change, so an old entry stays in the same part. */
const bounds = (): Promise<{ last: number; modified: string }[]> =>
  rememberedText('sitemap parts', async () => {
    const rows = await all<{ id: number; updated_at: string }>(
      `SELECT id, updated_at FROM {posts} WHERE type IN (${marks(types())}) AND status = 'publish' ORDER BY id`,
      ...types(),
    );
    const parts: { last: number; modified: string }[] = [];
    for (let start = 0; start < rows.length; start += PART) {
      const part = rows.slice(start, start + PART);
      parts.push({
        last: Number(part.at(-1)!.id),
        modified: part.reduce((newest, row) => (row.updated_at > newest ? row.updated_at : newest), ''),
      });
    }
    return parts;
  });
/** Pictures of an entry: the cover and those in the text. */
const imagesOf = (post: Post, cover?: Media): string[] =>
  [
    ...new Set([
      ...(cover ? [siteUrl(mediaUrl(cover))] : []),
      ...[...openText(post.content).matchAll(/<img\b[^>]*\ssrc="([^"?]+)/g)].map((match) =>
        match[1].startsWith('/') ? siteUrl(match[1]) : match[1],
      ),
    ]),
  ].slice(0, 100);
async function entries(after: number, last: number): Promise<Entry[]> {
  const range = [after, last];
  const posts = await all<Post>(
    `SELECT * FROM {posts} WHERE id > ? AND id <= ? AND type IN (${marks(types())}) AND status = 'publish' ORDER BY updated_at DESC, id DESC`,
    ...range,
    ...types(),
  );
  // Entries kept out of search engines, and those whose proper place is elsewhere, do not belong here.
  const absent = new Set(
    (
      await all(
        "SELECT post_id FROM {post_meta} WHERE post_id > ? AND post_id <= ? AND ((name = 'seo_noindex' AND value = 'true') OR (name = 'seo_canonical' AND value NOT IN ('\"\"', 'null')))",
        ...range,
      )
    ).map((row) => row.post_id as number),
  );
  const covers = new Map(
    (
      await all<Media>(
        "SELECT m.* FROM {media} m WHERE m.id IN (SELECT featured_id FROM {posts} WHERE id > ? AND id <= ? AND status = 'publish')",
        ...range,
      )
    ).map((media) => [media.id, media]),
  );
  const shown = seoSettings().enabled ? posts.filter((post) => !absent.has(post.id)) : posts;
  return Promise.all(
    shown
      .filter((post) => !post.password)
      .map(async (post) => ({
        path: await permalink(post),
        modified: post.updated_at,
        images: imagesOf(post.closed ? { ...post, content: openPart(post.content) } : post, covers.get(post.featured_id ?? 0)),
        videos: await videosOf(post.closed ? { ...post, content: openPart(post.content) } : post),
      })),
  );
}
/** Addresses that are not entries: the front pages with a list and the archives of terms. */
async function others(): Promise<Entry[]> {
  const fronts = option('front_page')
    ? []
    : (
        await Promise.all(
          siteLanguages().map(async (code) => ({
            path: homePath(code),
            modified:
              (
                await all<{ newest: string | null }>(
                  `SELECT MAX(updated_at) AS newest FROM {posts} WHERE type IN (${marks(types())}) AND status = 'publish' AND language = ?`,
                  ...types(),
                  code,
                )
              )[0]?.newest ?? '',
          })),
        )
      ).filter((item) => item.modified);
  const used = (await Promise.all(taxonomies().map((item) => terms(item.name, null))))
    .flat()
    .filter((term) => term.posts && !json<TermSeo>(term.seo, {}).noindex)
    .map((term) => ({ path: termLink(term) }));
  return [...fronts, ...used];
}
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const mapOf = (
  list: Entry[],
): string => `${HEAD}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${list.map((item) => `<url><loc>${escapeHtml(siteUrl(item.path))}</loc>${item.modified ? `<lastmod>${item.modified}</lastmod>` : ''}${(item.images ?? []).map((image) => `<image:image><image:loc>${escapeHtml(image)}</image:loc></image:image>`).join('')}${(item.videos ?? []).map((video) => `<video:video><video:thumbnail_loc>${escapeHtml(video.thumbnail)}</video:thumbnail_loc><video:title>${escapeHtml(video.title)}</video:title><video:description>${escapeHtml(video.description)}</video:description>${video.file ? `<video:content_loc>${escapeHtml(video.file)}</video:content_loc>` : `<video:player_loc>${escapeHtml(video.player!)}</video:player_loc>`}</video:video>`).join('')}</url>`).join('\n')}
</urlset>`;
/** The whole map, or the list of its parts when there are many entries. */
export async function sitemap(): Promise<string> {
  const parts = await bounds();
  if (parts.length < 2) {
    // Kept without what plugins add, because their own data may change at any time.
    const [home, rest] = (await rememberedText('sitemap', async () => [await entries(0, parts[0]?.last ?? 0), await others()])).map(
      (list) => list.map((item) => ({ ...item })),
    );
    const fronts = rest.filter((item) => item.modified);
    return mapOf(await applyFilters('sitemap', [...fronts, ...home, ...rest.filter((item) => !item.modified)]));
  }
  return `${HEAD}<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<sitemap><loc>${escapeHtml(siteUrl('/sitemap-0.xml'))}</loc></sitemap>
${parts.map((part, index) => `<sitemap><loc>${escapeHtml(siteUrl(`/sitemap-${index + 1}.xml`))}</loc><lastmod>${part.modified}</lastmod></sitemap>`).join('\n')}
</sitemapindex>`;
}
/** One part: zero holds what is not an entry, with everything plugins add. */
export async function sitemapPart(number: number): Promise<string | null> {
  const parts = await bounds();
  if (parts.length < 2) return null;
  if (number === 0)
    return mapOf(
      await applyFilters(
        'sitemap',
        (await rememberedText('sitemap others', others)).map((item) => ({ ...item })),
      ),
    );
  const part = parts[number - 1];
  return part ? rememberedText(`sitemap ${number}`, async () => mapOf(await entries(parts[number - 2]?.last ?? 0, part.last))) : null;
}
/** Entries of the last two days for Google News, or null when the owner does not want the map. */
export async function newsMap(): Promise<string | null> {
  if (!seoSettings().news) return null;
  const names = listedTypes()
    .filter((type) => type.name !== 'page' && type.supports.includes('editor'))
    .map((type) => type.name);
  const since = new Date(Date.now() - 2 * 864e5).toISOString();
  const posts = await all<Post>(
    `SELECT p.* FROM {posts} p WHERE p.type IN (${marks(names)}) AND p.status = 'publish' AND p.published_at >= ? AND p.id NOT IN (SELECT post_id FROM {post_meta} WHERE name = 'seo_noindex' AND value = 'true') ORDER BY p.published_at DESC LIMIT 1000`,
    ...names,
    since,
  );
  const urls = await Promise.all(
    posts
      .filter((post) => !post.password)
      .map(
        async (post) =>
          `<url><loc>${escapeHtml(siteUrl(await permalink(post)))}</loc><news:news><news:publication><news:name>${escapeHtml(option('site_title'))}</news:name><news:language>${escapeHtml((post.language || mainLanguage()).slice(0, 2))}</news:language></news:publication><news:publication_date>${post.published_at}</news:publication_date><news:title>${escapeHtml(post.title)}</news:title></news:news></url>`,
      ),
  );
  return `${HEAD}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n${urls.join('\n')}\n</urlset>`;
}
