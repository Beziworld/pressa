import { authorsOf } from './authors.ts';
import { homePath, language, localPath, own } from './i18n.ts';
import { option } from './options.ts';
import { excerpt, permalink, queryPosts, type QueryArgs } from './posts.ts';
import type { SiteQuery } from './query.ts';
import { contentHtml, siteUrl } from './render.ts';
import { contentTypes } from './types.ts';
import { escapeHtml } from './util.ts';

const cdata = (value: string): string => `<![CDATA[${value.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
interface Channel {
  title: string;
  link: string;
  about: string;
  /** Address of the feed itself. */ self: string;
}
export async function feedResponse(channel: Channel, args: QueryArgs = {}): Promise<Response> {
  const { posts } = await queryPosts({ ...args, total: false, page: 1, perPage: option('feed_items') });
  const items = await Promise.all(
    posts.map(async (post) => {
      const link = escapeHtml(siteUrl(await permalink(post)));
      return `<item><title>${escapeHtml(post.title)}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><pubDate>${new Date(post.published_at!).toUTCString()}</pubDate>${(await authorsOf(post)).map((author) => `<dc:creator>${cdata(author.name)}</dc:creator>`).join('')}<description>${cdata(await excerpt(post))}</description>${post.password ? '' : `<content:encoded>${cdata(await contentHtml(post))}</content:encoded>`}</item>`;
    }),
  );
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${escapeHtml(channel.title)}</title><link>${escapeHtml(channel.link)}</link><description>${escapeHtml(channel.about)}</description><language>${escapeHtml(language())}</language>
<atom:link href="${escapeHtml(channel.self)}" rel="self" type="application/rss+xml"/>
${items.join('\n')}
</channel></rss>`,
    { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } },
  );
}
export const siteFeed = (): Promise<Response> =>
  feedResponse({
    title: own(option('site_title')),
    link: siteUrl(homePath()),
    about: own(option('tagline')),
    self: siteUrl(localPath('/feed')),
  });

/** What the feed of a list holds, or null when the page is no list of entries. */
function listOf({ kind, term, taxonomy, author, type }: SiteQuery): QueryArgs | null {
  if (kind === 'term' && term && taxonomy)
    return {
      type: contentTypes()
        .filter((item) => item.taxonomies.includes(taxonomy.name))
        .map((item) => item.name),
      term: term.id,
      main: true,
    };
  if (kind === 'author' && author) return { author: author.id };
  return kind === 'archive' && type ? { type: type.name, main: true } : null;
}
/** Path of the feed of a category, a tag, an author or a type of content. */
export const listFeedPath = (query: SiteQuery): string => (listOf(query) ? `${query.path.replace(/\/$/, '')}/feed` : '');
export const listTitle = (query: SiteQuery): string => `${query.title} - ${own(option('site_title'))}`;
export async function listFeed(query: SiteQuery): Promise<Response | null> {
  const args = listOf(query);
  if (!args) return null;
  return feedResponse(
    {
      title: listTitle(query),
      link: siteUrl(query.path),
      about: query.term?.description || own(option('tagline')),
      self: siteUrl(listFeedPath(query)),
    },
    args,
  );
}
