import { openText } from '../when.ts';
import { applyFilters } from '../hooks.ts';
import { authorsOf, linksOf } from '../authors.ts';
import { AI_USED, sourceType } from '../ai-used.ts';
import { json } from '../db.ts';
import type { PageContext } from '../hooks.ts';
import { authorPath, homePath, language, localPath, own, t } from '../i18n.ts';
import { findMedia, mediaUrl } from '../media.ts';
import { option, siteAddress } from '../options.ts';
import { excerpt, findPost, formatDate, mainTerm, meta, permalink, termLink, type Post } from '../posts.ts';
import type { SiteQuery } from '../query.ts';
import { contentType, taxonomy } from '../types.ts';
import { findUser, type User } from '../users.ts';
import { escapeHtml, plain } from '../util.ts';
import { branchesOf, branchFacts } from './local.ts';
import { seoSettings, type TermSeo } from './settings.ts';
import { videoFacts, videosOf } from './videos.ts';

const absolute = (address: string): string => (address.startsWith('/') ? siteAddress() + address : address);

/** Fills a template and tidies up what empty values leave behind. */
export function fillTemplate(template: string, values: Record<string, string>): string {
  const separator = values.sep ?? '-';
  const text = template
    .replace(/%(\w+)%/g, (_, name: string) => values[name] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const sign = separator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text
    .replace(new RegExp(`(?:\\s${sign})+(?=\\s${sign}\\s|\\s${sign}$)`, 'g'), '')
    .replace(new RegExp(`^(?:${sign}\\s)+|(?:\\s${sign})+$`, 'g'), '')
    .trim();
}
export interface PostTexts {
  title: string;
  description: string;
  socialTitle: string;
  socialDescription: string;
}
async function valuesFor(post: Post, page = 1): Promise<Record<string, string>> {
  const category = await mainTerm(post);
  return {
    title: post.title,
    site: own(option('site_title')),
    tagline: own(option('tagline')),
    sep: seoSettings().separator,
    page: page > 1 ? t('strona {page}', { page }) : '',
    category: category?.name ?? '',
    author: (await findUser(post.author_id))?.name ?? '',
    date: formatDate(post.published_at ?? post.created_at),
    year: String(new Date().getFullYear()),
    excerpt: await excerpt(post, 26),
    description: post.password ? '' : post.excerpt,
  };
}
/** Title and descriptions of an entry as search engines and social media see them. */
export async function postTexts(post: Post, fields: Record<string, any>, page = 1, front = false): Promise<PostTexts> {
  const settings = seoSettings();
  const values = await valuesFor(post, page);
  const home = front ? [settings.home_title || `${values.site} %sep% ${values.tagline}`, settings.home_description] : ['', ''];
  const title = fillTemplate(fields.seo_title || home[0] || settings[`title_${post.type}`] || '%title% %page% %sep% %site%', values);
  const description = post.password
    ? ''
    : fillTemplate(fields.seo_description || home[1] || settings[`description_${post.type}`] || '%excerpt%', values).slice(0, 320);
  return {
    title,
    description,
    socialTitle: fields.seo_social_title ? fillTemplate(fields.seo_social_title, values) : title,
    socialDescription: fields.seo_social_description && !post.password ? fillTemplate(fields.seo_social_description, values) : description,
  };
}

export interface Crumb {
  label: string;
  url: string;
}
/** Way from the start page to the shown one, for people and for search engines. */
export async function breadcrumbs(query: SiteQuery): Promise<Crumb[]> {
  if (query.root) return [];
  const trail: Crumb[] = [{ label: t('Strona główna'), url: homePath() }];
  const { post, term, type } = query;
  if (post && query.kind !== 'home') {
    if (post.type === 'page') {
      const above: Post[] = [];
      for (let parent = await findPost(post.parent_id); parent && above.length < 20; parent = await findPost(parent.parent_id))
        above.unshift(parent);
      for (const parent of above) if (parent.status === 'publish') trail.push({ label: parent.title, url: await permalink(parent) });
    } else {
      if (type) trail.push({ label: own(type.label), url: localPath(`/${query.path.replace(/^\/[a-z]{2}(?=\/)/, '').split('/')[1]}/`) });
      const category = await mainTerm(post);
      if (category) trail.push(...(await termTrail(category.id)));
    }
    trail.push({ label: post.title || t('(bez tytułu)'), url: await permalink(post) });
  } else if (term) trail.push(...(await termTrail(term.id)));
  else trail.push({ label: query.title, url: query.path });
  return trail;
}
async function termTrail(id: number): Promise<Crumb[]> {
  const { findTerm } = await import('../posts.ts');
  const trail: Crumb[] = [];
  for (let term = await findTerm(id); term && trail.length < 20; term = term.parent_id ? await findTerm(term.parent_id) : undefined)
    trail.unshift({ label: term.name, url: termLink(term) });
  return trail;
}

/** Questions with answers, and instructions with steps, read from the blocks of the same names. */
export function blockSchemas(html: string, title: string): Record<string, any>[] {
  const found: Record<string, any>[] = [];
  const questions = [...html.matchAll(/<div class="(?![^"]*\bis-tabs\b)[^"]*\bblock-faq\b[^"]*"[^>]*>([\s\S]*?)<\/details>\s*<\/div>/g)]
    .flatMap(([whole]) => [
      ...whole.matchAll(/<summary>([\s\S]*?)<\/summary>\s*<div class="block-details-body">([\s\S]*?)<\/div>\s*<\/details>/g),
    ])
    .map(([, question, answer]) => ({
      '@type': 'Question',
      name: plain(question),
      acceptedAnswer: { '@type': 'Answer', text: plain(answer) },
    }))
    .filter((item) => item.name && item.acceptedAnswer.text);
  if (questions.length) found.push({ '@type': 'FAQPage', mainEntity: questions });
  for (const [, body] of html.matchAll(/<section class="[^"]*\bblock-howto\b[^"]*"[^>]*>([\s\S]*?)<\/section>/g)) {
    const steps = [...(body.match(/<ol[^>]*>([\s\S]*)<\/ol>/)?.[1] ?? '').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)]
      .map(([, step], index) => {
        const name = plain(step.match(/<strong>([\s\S]*?)<\/strong>/)?.[1] ?? '');
        const text = plain(step);
        return { '@type': 'HowToStep', position: index + 1, name: (name || text).slice(0, 110), text };
      })
      .filter((step) => step.text);
    if (steps.length)
      found.push({ '@type': 'HowTo', name: plain(body.match(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/)?.[1] ?? '') || title, step: steps });
  }
  return found;
}

export interface SeoHead {
  title: string;
  canonical?: string;
  robots: string[];
  html: string;
}
/** Everything the core knows about a page for search engines, social media and assistants. */
export async function seoHead({ query }: PageContext, base: { title: string; canonical: string; hidden: boolean }): Promise<SeoHead> {
  const settings = seoSettings();
  if (!settings.enabled) return { title: base.title, robots: base.hidden ? ['noindex'] : [], html: '' };
  const { post, term, author, page } = query;
  const single = post && query.kind !== 'home' ? post : undefined;
  const fields = post ? await meta(post.id) : {};
  const about = json<TermSeo>(term?.seo, {});
  const kind = single ? contentType(single.type) : query.type;
  const site = own(option('site_title'));
  const values = {
    title: query.title,
    site,
    tagline: own(option('tagline')),
    sep: settings.separator,
    page: page > 1 ? t('strona {page}', { page }) : '',
    year: String(new Date().getFullYear()),
    description: term ? plain(term.description) : author ? author.bio : own(query.type?.description ?? ''),
    excerpt: '',
    category: term?.name ?? '',
    author: author?.name ?? '',
    date: '',
  };
  let texts: PostTexts = { title: '', description: '', socialTitle: '', socialDescription: '' };
  if (post) texts = await postTexts(post, fields, page, query.root);
  else {
    const template = query.root
      ? settings.home_title || `${values.site} %sep% ${values.tagline}`
      : term
        ? about.title || settings[`title_tax_${term.taxonomy}`]
        : query.kind === 'author'
          ? settings.title_author
          : query.kind === 'date'
            ? settings.title_date
            : '';
    const words = query.root
      ? settings.home_description || values.tagline
      : term
        ? about.description || settings[`description_tax_${term.taxonomy}`]
        : (author?.bio ?? own(query.type?.description ?? ''));
    texts.title = fillTemplate(template || '%title% %page% %sep% %site%', values);
    texts.description = fillTemplate(words ?? '', values).slice(0, 320);
    Object.assign(texts, { socialTitle: texts.title, socialDescription: texts.description });
  }
  const noindex =
    base.hidden ||
    !!kind?.unlisted ||
    !!fields.seo_noindex ||
    !!about.noindex ||
    (settings.hide_archives && ['date', 'author'].includes(query.kind));
  const robots = [...(noindex ? ['noindex'] : ['max-image-preview:large', 'max-snippet:-1']), ...(fields.seo_nofollow ? ['nofollow'] : [])];
  const canonical = fields.seo_canonical ? absolute(String(fields.seo_canonical)) : base.canonical;
  const image = await findMedia(fields.seo_image || post?.featured_id || settings.image);
  const tag = (name: string, content: unknown, key = 'name'): string =>
    content ? `<meta ${key}="${name}" content="${escapeHtml(content)}">` : '';
  const parts = [
    tag('description', texts.description),
    ...(query.root
      ? [tag('google-site-verification', settings.google), tag('msvalidate.01', settings.bing), tag('p:domain_verify', settings.pinterest)]
      : []),
  ];
  if (query.kind !== '404' && query.kind !== 'search') {
    const article = query.kind === 'single';
    parts.push(
      tag('og:locale', language(), 'property'),
      tag('og:site_name', site, 'property'),
      tag('og:type', article ? 'article' : 'website', 'property'),
      tag('og:title', texts.socialTitle, 'property'),
      tag('og:description', texts.socialDescription, 'property'),
      tag('og:url', canonical, 'property'),
    );
    if (article && !post!.password)
      parts.push(tag('article:published_time', post!.published_at, 'property'), tag('article:modified_time', post!.updated_at, 'property'));
    if (image)
      parts.push(
        tag('og:image', absolute(mediaUrl(image, 'large')), 'property'),
        tag('og:image:width', image.width, 'property'),
        tag('og:image:height', image.height, 'property'),
        tag('og:image:alt', image.alt, 'property'),
      );
    parts.push(tag('twitter:card', image ? 'summary_large_image' : 'summary'));
    const graph = await applyFilters(
      'seo.graph',
      await schemaGraph(query, single, fields, texts, canonical, settings, image ? absolute(mediaUrl(image, 'large')) : ''),
      post && !post.password && !post.closed ? post : undefined,
      image ? absolute(mediaUrl(image, 'large')) : '',
    );
    if (graph.length)
      parts.push(
        `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`,
      );
  }
  return { title: texts.title || base.title, canonical, robots, html: parts.filter(Boolean).join('\n') };
}

/** A person in structured data. */
const person = (user: User): Record<string, unknown> => ({
  '@type': 'Person',
  name: user.name,
  url: absolute(authorPath(user.slug)),
  jobTitle: user.job || undefined,
  sameAs: linksOf(user).length ? linksOf(user).map((link) => link.url) : undefined,
});
async function schemaGraph(
  query: SiteQuery,
  post: Post | undefined,
  fields: Record<string, any>,
  texts: PostTexts,
  canonical: string,
  settings: Record<string, any>,
  image: string,
): Promise<Record<string, any>[]> {
  const home = absolute(homePath());
  const site = own(option('site_title'));
  const logo = await findMedia(settings.logo ?? option('site_icon'));
  const organization = {
    '@type': 'Organization',
    '@id': `${home}#organization`,
    name: settings.organization || site,
    url: home,
    ...(logo ? { logo: absolute(mediaUrl(logo)) } : {}),
    sameAs: String(settings.profiles ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^https?:\/\//.test(line)),
  };
  const website = {
    '@type': 'WebSite',
    '@id': `${home}#website`,
    name: site,
    url: home,
    inLanguage: language(),
    publisher: { '@id': organization['@id'] },
  };
  const graph: Record<string, any>[] = [organization, website];
  // A place with a page of its own is described there; the front page tells about all of them.
  for (const [index, branch] of branchesOf(settings).entries())
    if (query.root || (post && Number(branch.page) === post.id)) graph.push(await branchFacts(branch, index, String(organization['@id'])));
  const kind = String(fields.seo_schema ?? '');
  if (kind === 'none') return graph;
  const crumbs = await breadcrumbs(query);
  const isArticle = /Article|BlogPosting/.test(kind) || (!kind && !!post && post.type !== 'page');
  graph.push({
    '@type':
      isArticle || !kind
        ? query.kind === 'term' || query.kind === 'home' || query.kind === 'archive'
          ? 'CollectionPage'
          : query.kind === 'author'
            ? 'ProfilePage'
            : 'WebPage'
        : kind,
    '@id': canonical,
    url: canonical,
    name: texts.title,
    description: texts.description || undefined,
    inLanguage: language(),
    isPartOf: { '@id': website['@id'] },
    ...(query.author
      ? {
          mainEntity: {
            ...person(query.author),
            description: query.author.bio || undefined,
            ...(await findMedia(query.author.avatar_id).then((photo) => (photo ? { image: absolute(mediaUrl(photo)) } : {}))),
          },
        }
      : {}),
    ...(image ? { primaryImageOfPage: image } : {}),
    ...(post ? { datePublished: post.published_at, dateModified: post.updated_at } : {}),
    ...(crumbs.length ? { breadcrumb: { '@id': `${canonical}#breadcrumb` } } : {}),
  });
  if (crumbs.length)
    graph.push({
      '@type': 'BreadcrumbList',
      '@id': `${canonical}#breadcrumb`,
      itemListElement: crumbs.map((crumb, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: crumb.label,
        item: absolute(crumb.url),
      })),
    });
  if (post && !post.password) {
    // Search engines are told that a part is not free, or they would take the page for a trick.
    const free = post.closed ? { isAccessibleForFree: false } : {};
    if (isArticle) {
      const authors = (await authorsOf(post)).map(person);
      const category = await mainTerm(post);
      graph.push({
        '@type': /Article|BlogPosting/.test(kind) ? kind : 'Article',
        '@id': `${canonical}#article`,
        headline: post.title.slice(0, 110),
        ...free,
        digitalSourceType: sourceType(fields[AI_USED]),
        description: texts.description || undefined,
        datePublished: post.published_at,
        dateModified: post.updated_at,
        inLanguage: language(),
        mainEntityOfPage: { '@id': canonical },
        publisher: { '@id': organization['@id'] },
        ...(image ? { image } : {}),
        ...(category ? { articleSection: category.name } : {}),
        ...(authors.length ? { author: authors.length > 1 ? authors : authors[0] } : {}),
      });
    }
    if (!post.closed)
      graph.push(...blockSchemas(openText(post.content), post.title), ...(await videosOf(post)).map((video) => videoFacts(video, post)));
  }
  return graph;
}
export const termTitle = (name: string): string => own(taxonomy(name)?.singular ?? name);
