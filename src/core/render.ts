import { usedNote } from './ai-used.ts';
import { finishText } from './finish-text.ts';
import { embedSource } from './embed.ts';
import { laterFrames } from './frames.ts';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { hasMarkdown } from './markdown.ts';
import { flowAround, renderBlocks } from './blocks.ts';
import { mayRead, openFiles, openPart, wallHtml } from './closed.ts';
import { applyFilters, type PageContext } from './hooks.ts';
import { currentVisit, duringVisit } from './visit.ts';
import type { User } from './users.ts';
import { findMedia, finishPictures, mediaUrl, withCredits } from './media.ts';
import { localPath, own, part, t } from './i18n.ts';
import { encryptionKey, isTest, option, siteAddress } from './options.ts';
import { listFeedPath, listTitle } from './feed.ts';
import { languageLinks, type LanguageLink } from './query.ts';
import { pageTouches } from './page-touches.ts';
import { permalink, type Post } from './posts.ts';
import { seoHead } from './seo/head.ts';
import { doShortcodes } from './shortcodes.ts';
import { trustScripts } from './site-scripts.ts';
import { escapeHtml, forVisitors } from './util.ts';
import { requestBase } from './base.ts';
import { shownNow } from './when.ts';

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
export async function contentHtml(post: Post, user: User | null = currentVisit()?.user ?? null): Promise<string> {
  const visit = currentVisit();
  // Blocks and their conditions look at the visit, so a text made for somebody else is made as during a visit of that person.
  if (visit && (visit.user?.id ?? 0) !== (user?.id ?? 0)) return duringVisit({ ...visit, user }, () => contentHtml(post, user));
  const make = async (text: string): Promise<string> =>
    withCredits(finishText(await doShortcodes(await renderBlocks(await prepareText(text), post), post)));
  const note = await usedNote(post);
  if (!post.closed) return dress((await applyFilters('content', await make(post.content), post)) + note);
  // Every way out of the site leads through here, so this is the one place that decides.
  if (await mayRead(post, user))
    return dress(await openFiles((await applyFilters('content', await make(post.content), post)) + note, !!user));
  return dress(`${await make(openPart(post.content))}${await wallHtml(post, user)}`);
}
/** Touches meant for a browser that shows a page of this site; feeds, letters and other programs get the plain text. */
const dress = async (html: string): Promise<string> =>
  currentVisit()?.page ? evenHeadings(laterFrames(await pageTouches(await finishPictures(html)))) : html;
/**
 * Tells programs that read a page aloud the true level of a heading when the text skips one. The
 * title of the page comes first, so a text that begins with a third level is announced as the second.
 */
export function evenHeadings(html: string): string {
  const given: number[] = [];
  const told: number[] = [];
  return html.replace(/<h([1-6])(\s[^>]*)?>/gi, (tag, digit: string, rest = '') => {
    if (/aria-level=/i.test(rest)) return tag;
    const level = Number(digit);
    while (given.length && given.at(-1)! >= level) {
      given.pop();
      told.pop();
    }
    const now = Math.min(level, (told.at(-1) ?? 1) + 1);
    given.push(level);
    told.push(now);
    return now === level ? tag : `<h${digit}${rest} aria-level="${now}">`;
  });
}
export const titleHtml = (post: Post): Promise<string> => applyFilters('title', escapeHtml(post.title || t('(bez tytułu)')), post);

/** Text of an entry before its blocks are filled in. */
export const prepareText = async (html: string): Promise<string> => flowAround(await expandEmbeds(shownNow(forVisitors(html))));

/** A paragraph holding only a YouTube or Vimeo address becomes a player. */
async function expandEmbeds(html: string): Promise<string> {
  return html.replace(/<p>\s*(?:<a [^>]*>)?(https:\/\/[^\s<]+)(?:<\/a>)?\s*<\/p>/g, (whole, address: string) => {
    const source = embedSource(address);
    return source
      ? `<div class="embed"><iframe src="${source}" title="${t('Film')}" loading="lazy" allowfullscreen></iframe></div>`
      : whole;
  });
}

/** Everything a theme prints inside `<head>`: title, canonical address, feed, data for search engines and plugin output. */
export async function headHtml(context: PageContext): Promise<string> {
  const { query } = context;
  const site = own(option('site_title'));
  const hidden =
    isHidden() || query.kind === 'search' || query.kind === '404' || query.post?.status === 'private' || !!query.post?.password;
  const address =
    query.kind === '404' || query.kind === 'search'
      ? ''
      : siteUrl(
          `${query.post && query.kind !== 'home' ? await permalink(query.post) : query.path}${query.page > 1 ? `${part('page')}/${query.page}/` : ''}`,
        );
  const simple =
    query.root && query.page === 1
      ? [site, own(option('tagline'))].filter(Boolean).join(' - ')
      : `${query.title}${query.page > 1 ? `, ${t('strona {page}', { page: query.page })}` : ''} - ${site}`;
  const seo = await seoHead(context, { title: simple, canonical: address, hidden });
  const canonical = seo.canonical ?? address;
  const icon = await findMedia(option('site_icon'));
  const parts = [
    `<title>${escapeHtml(await applyFilters('document.title', seo.title, context))}</title>`,
    canonical && `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(site)}" href="${localPath('/feed')}">`,
    listFeedPath(query) &&
      `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(listTitle(query))}" href="${escapeHtml(listFeedPath(query))}">`,
    query.post && canonical && !seo.robots.includes('noindex') && (await hasMarkdown(query.post))
      ? `<link rel="alternate" type="text/markdown" href="${escapeHtml(await permalink(query.post))}?format=markdown">`
      : '',
    ...(seo.robots.includes('noindex') || !canonical ? [] : alternates(await languageLinks(query))),
    seo.robots.length > 0 && `<meta name="robots" content="${seo.robots.join(', ')}">`,
    `<link rel="icon" href="${escapeHtml(icon ? mediaUrl(icon, 'thumbnail') : '/favicon.svg')}">`,
    '<meta name="generator" content="Pressa">',
    seo.html,
  ];
  return trustScripts(await applyFilters('head', parts.filter(Boolean).join('\n'), context));
}
/** Addresses of the other language versions, for search engines. */
function alternates(links: LanguageLink[]): string[] {
  const exact = links.filter((link) => link.exact);
  if (exact.length < 2) return [];
  return [
    ...exact.map((link) => `<link rel="alternate" hreflang="${link.language}" href="${escapeHtml(siteUrl(link.url))}">`),
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(siteUrl(exact[0].url))}">`,
  ];
}
export const bodyStartHtml = async (context: PageContext): Promise<string> => trustScripts(await applyFilters('body.start', '', context));
export const footerHtml = async (context: PageContext): Promise<string> => trustScripts(await applyFilters('footer', '', context));

/** Signed values for cookies and preview links; they cannot be forged without the application key. */
export const sign = (value: string): string => createHmac('sha256', encryptionKey()).update(value).digest('base64url');
export function signedEquals(value: string, signature: string | undefined): boolean {
  const expected = Buffer.from(sign(value));
  const actual = Buffer.from(signature ?? '');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
export const unlockCookie = (post: Post): string => `pressa_post_${post.id}`;
export const isUnlocked = (post: Post, cookie: string | undefined): boolean =>
  !post.password || signedEquals(`post:${post.id}:${post.password}`, cookie);
