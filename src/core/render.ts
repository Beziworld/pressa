import { createHmac, timingSafeEqual } from 'node:crypto';
import { renderBlocks } from './blocks.ts';
import { applyFilters, type PageContext } from './hooks.ts';
import { findMedia, mediaUrl } from './media.ts';
import { localPath, own, part, t } from './i18n.ts';
import { encryptionKey, isTest, option, siteAddress } from './options.ts';
import { languageLinks, type LanguageLink } from './query.ts';
import { permalink, type Post } from './posts.ts';
import { seoHead } from './seo/head.ts';
import { doShortcodes } from './shortcodes.ts';
import { escapeHtml } from './util.ts';
import { requestBase } from './base.ts';

export const siteUrl = (path = ''): string => siteAddress() + path;
/** Whether search engines are asked to stay away from the whole site. */
export const isHidden = (): boolean => option('discourage_search') || isTest();

/** Address under which the visitor opened the site. A trusted proxy names the protocol. */
export function visitedUrl(request: Request): string {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:' || (process.env.TRUST_PROXY === '1' && request.headers.get('x-forwarded-proto') === 'https');
  return `${secure ? 'https' : 'http'}://${request.headers.get('host') ?? url.host}${requestBase(request)}`;
}

/** Body of an entry with shortcodes and plugin filters applied. */
export const contentHtml = async (post: Post): Promise<string> => applyFilters('content', await doShortcodes(await renderBlocks(await expandEmbeds(post.content), post), post), post);
export const titleHtml = (post: Post): Promise<string> => applyFilters('title', escapeHtml(post.title || t('(bez tytułu)')), post);

/** A paragraph holding only a YouTube or Vimeo address becomes a player. */
async function expandEmbeds(html: string): Promise<string> {
  return html.replace(/<p>\s*(?:<a [^>]*>)?(https:\/\/[^\s<]+)(?:<\/a>)?\s*<\/p>/g, (whole, address: string) => {
    const youtube = address.match(/^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?(?:[^#]*&(?:amp;)?)?v=|youtu\.be\/)([\w-]{11})/)?.[1];
    const vimeo = address.match(/^https:\/\/vimeo\.com\/(\d+)/)?.[1];
    const source = youtube ? `https://www.youtube-nocookie.com/embed/${youtube}` : vimeo ? `https://player.vimeo.com/video/${vimeo}` : '';
    return source ? `<div class="embed"><iframe src="${source}" title="${t('Film')}" loading="lazy" allowfullscreen></iframe></div>` : whole;
  });
}

/** Everything a theme prints inside `<head>`: title, canonical address, feed, data for search engines and plugin output. */
export async function headHtml(context: PageContext): Promise<string> {
  const { query } = context;
  const site = own(option('site_title'));
  const hidden = isHidden() || query.kind === 'search' || query.kind === '404' || query.post?.status === 'private' || !!query.post?.password;
  const address = query.kind === '404' || query.kind === 'search' ? '' : siteUrl(`${query.post && query.kind !== 'home' ? await permalink(query.post) : query.path}${query.page > 1 ? `${part('page')}/${query.page}/` : ''}`);
  const simple = query.root && query.page === 1 ? [site, own(option('tagline'))].filter(Boolean).join(' - ') : `${query.title}${query.page > 1 ? `, ${t('strona {page}', { page: query.page })}` : ''} - ${site}`;
  const seo = await seoHead(context, { title: simple, canonical: address, hidden });
  const canonical = seo.canonical ?? address;
  const icon = await findMedia(option('site_icon'));
  const parts = [
    `<title>${escapeHtml(await applyFilters('document.title', seo.title, context))}</title>`,
    canonical && `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(site)}" href="${localPath('/feed')}">`,
    ...(seo.robots.includes('noindex') || !canonical ? [] : alternates(await languageLinks(query))),
    seo.robots.length > 0 && `<meta name="robots" content="${seo.robots.join(', ')}">`,
    `<link rel="icon" href="${escapeHtml(icon ? mediaUrl(icon, 'thumbnail') : '/favicon.svg')}">`,
    '<meta name="generator" content="Pressa">', seo.html,
  ];
  return applyFilters('head', parts.filter(Boolean).join('\n'), context);
}
/** Addresses of the other language versions, for search engines. */
function alternates(links: LanguageLink[]): string[] {
  const exact = links.filter((link) => link.exact);
  if (exact.length < 2) return [];
  return [...exact.map((link) => `<link rel="alternate" hreflang="${link.language}" href="${escapeHtml(siteUrl(link.url))}">`), `<link rel="alternate" hreflang="x-default" href="${escapeHtml(siteUrl(exact[0].url))}">`];
}
export const bodyStartHtml = (context: PageContext): Promise<string> => applyFilters('body.start', '', context);
export const footerHtml = (context: PageContext): Promise<string> => applyFilters('footer', '', context);

/** Signed values for cookies and preview links; they cannot be forged without the application key. */
export const sign = (value: string): string => createHmac('sha256', encryptionKey()).update(value).digest('base64url');
export function signedEquals(value: string, signature: string | undefined): boolean {
  const expected = Buffer.from(sign(value));
  const actual = Buffer.from(signature ?? '');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
export const unlockCookie = (post: Post): string => `pressa_post_${post.id}`;
export const isUnlocked = (post: Post, cookie: string | undefined): boolean => !post.password || signedEquals(`post:${post.id}:${post.password}`, cookie);
