import { all, count, now } from './db.ts';
import { contentHtml } from './render.ts';
import { withLanguage, mainLanguage } from './i18n.ts';
import { mediaUrl, type Media } from './media.ts';
import { blocksOf } from './merge.ts';
import { menus } from './menus.ts';
import { option, siteAddress } from './options.ts';
import { meta, permalink, type Post, type Term } from './posts.ts';
import { plainHtml } from './plain-site.ts';
import { allTypes, contentType, taxonomies } from './types.ts';

/**
 * The whole content in WXR, the format WordPress reads with its own importer. Leaving Pressa has
 * to be as easy as coming to it. Texts become blocks of its editor, blocks made on the server
 * become finished HTML, and fields and search settings travel as custom fields.
 */
// eslint-disable-next-line no-control-regex
const clean = (value: unknown): string => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
const cdata = (value: unknown): string => `<![CDATA[${clean(value).replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
const text = (value: unknown): string => clean(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stamp = (value: string | null): string => (value ? value.slice(0, 19).replace('T', ' ') : '0000-00-00 00:00:00');
/** The same moment on the clock of the site, which WordPress keeps next to the universal one. */
const local = (value: string | null): string =>
  value ? new Date(value).toLocaleString('sv-SE', { timeZone: option('timezone') }) : '0000-00-00 00:00:00';
/** Numbers of pictures and menus stand far from those of entries, because WordPress keeps all of them in one list. */
const [MEDIA, MENU] = [10_000_000, 20_000_000];

/** Files with the whole address, so that WordPress can fetch them and other sites can show them. */
const whole = (html: string): string =>
  html
    .replace(
      /(\s(?:src|href|poster)=")(\/uploads\/[^"?]*)(?:\?[^"]*)?"/g,
      (_, start: string, path: string) => `${start}${siteAddress()}${path}"`,
    )
    .replace(/\ssrcset="[^"]*"/g, '');
const wrap = (name: string, html: string, attributes: object = {}): string => {
  const settings = Object.keys(attributes).length
    ? ` ${JSON.stringify(attributes)
        .replace(/--/g, '\\u002d\\u002d')
        .replace(/[<>&]/g, (sign) => `\\u00${sign.charCodeAt(0).toString(16)}`)}`
    : '';
  return `<!-- wp:${name}${settings} -->\n${html}\n<!-- /wp:${name} -->`;
};
/** One outermost element as a block of WordPress. What has no counterpart stays as HTML, which looks the same. */
export function wordpressBlock(source: string): string {
  const html = whole(source).trim();
  const [, tag, attributes] = /^<([a-z][a-z0-9]*)([^>]*)>/i.exec(html) ?? [];
  const bare = !!tag && !/\sclass=/.test(attributes);
  if (tag === 'p' && bare) return wrap('paragraph', html);
  if (/^h[1-6]$/.test(tag ?? '')) {
    const level = Number(tag![1]);
    return wrap(
      'heading',
      html.replace(/^<h\d[^>]*>/, (open) => `<${tag} class="wp-block-heading"${/\sid="[^"]*"/.exec(open)?.[0] ?? ''}>`),
      level === 2 ? {} : { level },
    );
  }
  if ((tag === 'ul' || tag === 'ol') && bare && !/<(ul|ol)\b/.test(html.slice(4)))
    return wrap(
      'list',
      html
        .replace(/^<([uo]l)[^>]*>/, '<$1 class="wp-block-list">')
        .replace(/<li[^>]*>(?:<p[^>]*>)?([\s\S]*?)(?:<\/p>)?<\/li>/g, (_, inner: string) => wrap('list-item', `<li>${inner}</li>`)),
      tag === 'ol' ? { ordered: true } : {},
    );
  if (tag === 'blockquote' && /^<blockquote[^>]*>(?:\s*<p>[\s\S]*?<\/p>)+\s*<\/blockquote>$/.test(html))
    return wrap(
      'quote',
      html
        .replace(/^<blockquote[^>]*>/, '<blockquote class="wp-block-quote">')
        .replace(/<p>[\s\S]*?<\/p>/g, (inner) => wrap('paragraph', inner)),
    );
  if (tag === 'pre') return wrap('code', html.replace(/^<pre[^>]*>/, '<pre class="wp-block-code">'));
  if (tag === 'hr') return wrap('separator', '<hr class="wp-block-separator has-alpha-channel-opacity"/>');
  if (tag === 'table') return wrap('table', `<figure class="wp-block-table">${html}</figure>`);
  const picture = /^<figure\b[^>]*>\s*<img\b([^>]*)>\s*(?:<figcaption[^>]*>([\s\S]*?)<\/figcaption>)?\s*<\/figure>$/.exec(html);
  if (picture) {
    const [src, alt] = ['src', 'alt'].map((name) => new RegExp(`\\s${name}="([^"]*)"`).exec(picture[1])?.[1] ?? '');
    return wrap(
      'image',
      `<figure class="wp-block-image"><img src="${src}" alt="${alt}"/>${picture[2] ? `<figcaption class="wp-element-caption">${picture[2]}</figcaption>` : ''}</figure>`,
    );
  }
  return wrap('html', html);
}
/** Blocks filled in on the server and shortcodes are finished first; anything else stays as it was written. */
async function bodyOf(post: Post): Promise<string> {
  if (!post.content.trim()) return '';
  const html = /data-block="|\[[a-z]/.test(post.content)
    ? plainHtml(await withLanguage(post.language || mainLanguage(), true, () => contentHtml({ ...post, closed: '' }, null)))
    : post.content;
  return blocksOf(html)
    .filter((block) => block.trim())
    .map(wordpressBlock)
    .join('\n\n');
}
const extra = (name: string, value: unknown): string =>
  `\t\t<wp:postmeta><wp:meta_key>${cdata(name)}</wp:meta_key><wp:meta_value>${cdata(value)}</wp:meta_value></wp:postmeta>\n`;
/** Search settings under the names Yoast SEO reads. */
const YOAST: Record<string, string> = {
  seo_title: '_yoast_wpseo_title',
  seo_description: '_yoast_wpseo_metadesc',
  seo_focus: '_yoast_wpseo_focuskw',
  seo_canonical: '_yoast_wpseo_canonical',
  seo_social_title: '_yoast_wpseo_opengraph-title',
  seo_social_description: '_yoast_wpseo_opengraph-description',
};
const STATUSES: Partial<Record<Post['status'], string>> = {
  publish: 'publish',
  draft: 'draft',
  pending: 'pending',
  revise: 'pending',
  future: 'future',
  private: 'private',
};
/** Names WordPress knows; every other type and taxonomy keeps its own and needs a plugin that declares it there. */
const taxonomyName = (name: string): string => (name === 'tag' ? 'post_tag' : name);

export async function* wordpressExport(): AsyncGenerator<string> {
  const site = siteAddress();
  const users = await all<{ id: number; login: string; email: string; name: string }>(
    'SELECT id, login, email, name FROM {users} WHERE id IN (SELECT author_id FROM {posts}) ORDER BY id',
  );
  const logins = new Map(users.map((user) => [user.id, user.login]));
  yield `<?xml version="1.0" encoding="UTF-8" ?>\n<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wfw="http://wellformedweb.org/CommentAPI/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/">\n<channel>\n\t<title>${text(option('site_title'))}</title>\n\t<link>${text(site)}</link>\n\t<description>${text(option('tagline'))}</description>\n\t<pubDate>${new Date().toUTCString()}</pubDate>\n\t<language>${mainLanguage()}</language>\n\t<wp:wxr_version>1.2</wp:wxr_version>\n\t<wp:base_site_url>${text(site)}</wp:base_site_url>\n\t<wp:base_blog_url>${text(site)}</wp:base_blog_url>\n`;
  for (const user of users)
    yield `\t<wp:author><wp:author_id>${user.id}</wp:author_id><wp:author_login>${cdata(user.login)}</wp:author_login><wp:author_email>${cdata(user.email)}</wp:author_email><wp:author_display_name>${cdata(user.name)}</wp:author_display_name><wp:author_first_name>${cdata('')}</wp:author_first_name><wp:author_last_name>${cdata('')}</wp:author_last_name></wp:author>\n`;

  const kinds = taxonomies().map((item) => item.name);
  const terms = kinds.length
    ? await all<Term>(`SELECT * FROM {terms} WHERE taxonomy IN (${kinds.map(() => '?').join(', ')}) ORDER BY id`, ...kinds)
    : [];
  const byId = new Map(terms.map((term) => [term.id, term]));
  // A parent has to stand before its children, or the importer loses the connection.
  const ordered: Term[] = [];
  const add = (term: Term, depth = 0): void => {
    if (ordered.includes(term) || depth > 20) return;
    const parent = term.parent_id ? byId.get(term.parent_id) : undefined;
    if (parent) add(parent, depth + 1);
    ordered.push(term);
  };
  terms.forEach((term) => add(term));
  for (const term of ordered) {
    const parent = term.parent_id ? (byId.get(term.parent_id)?.slug ?? '') : '';
    if (term.taxonomy === 'category')
      yield `\t<wp:category><wp:term_id>${term.id}</wp:term_id><wp:category_nicename>${cdata(term.slug)}</wp:category_nicename><wp:category_parent>${cdata(parent)}</wp:category_parent><wp:cat_name>${cdata(term.name)}</wp:cat_name><wp:category_description>${cdata(term.description)}</wp:category_description></wp:category>\n`;
    else if (term.taxonomy === 'tag')
      yield `\t<wp:tag><wp:term_id>${term.id}</wp:term_id><wp:tag_slug>${cdata(term.slug)}</wp:tag_slug><wp:tag_name>${cdata(term.name)}</wp:tag_name><wp:tag_description>${cdata(term.description)}</wp:tag_description></wp:tag>\n`;
    else
      yield `\t<wp:term><wp:term_id>${term.id}</wp:term_id><wp:term_taxonomy>${cdata(term.taxonomy)}</wp:term_taxonomy><wp:term_slug>${cdata(term.slug)}</wp:term_slug><wp:term_parent>${cdata(parent)}</wp:term_parent><wp:term_name>${cdata(term.name)}</wp:term_name></wp:term>\n`;
  }
  const lists = await menus();
  for (const menu of lists)
    yield `\t<wp:term><wp:term_id>${MENU + menu.id}</wp:term_id><wp:term_taxonomy>nav_menu</wp:term_taxonomy><wp:term_slug>${cdata(`menu-${menu.id}`)}</wp:term_slug><wp:term_name>${cdata(menu.name)}</wp:term_name></wp:term>\n`;

  interface Item {
    id: number;
    type: string;
    title: string;
    link: string;
    date: string | null;
    content?: string;
    excerpt?: string;
    status: string;
    slug?: string;
    parent?: number;
    order?: number;
    author?: string;
    password?: string | null;
    sticky?: number;
    comments?: boolean;
    url?: string;
    more?: string;
  }
  const item = (one: Item): string =>
    `\t<item>\n\t\t<title>${cdata(one.title)}</title>\n\t\t<link>${text(one.link)}</link>\n\t\t<pubDate>${one.date ? new Date(one.date).toUTCString() : ''}</pubDate>\n\t\t<dc:creator>${cdata(one.author ?? '')}</dc:creator>\n\t\t<guid isPermaLink="false">${text(`${site}/?pressa=${one.id}`)}</guid>\n\t\t<description></description>\n\t\t<content:encoded>${cdata(one.content)}</content:encoded>\n\t\t<excerpt:encoded>${cdata(one.excerpt)}</excerpt:encoded>\n\t\t<wp:post_id>${one.id}</wp:post_id>\n\t\t<wp:post_date>${cdata(local(one.date))}</wp:post_date>\n\t\t<wp:post_date_gmt>${cdata(stamp(one.date))}</wp:post_date_gmt>\n\t\t<wp:comment_status>${cdata(one.comments ? 'open' : 'closed')}</wp:comment_status>\n\t\t<wp:ping_status>${cdata('closed')}</wp:ping_status>\n\t\t<wp:post_name>${cdata(one.slug ?? '')}</wp:post_name>\n\t\t<wp:status>${cdata(one.status)}</wp:status>\n\t\t<wp:post_parent>${one.parent ?? 0}</wp:post_parent>\n\t\t<wp:menu_order>${one.order ?? 0}</wp:menu_order>\n\t\t<wp:post_type>${cdata(one.type)}</wp:post_type>\n\t\t<wp:post_password>${cdata(one.password)}</wp:post_password>\n\t\t<wp:is_sticky>${one.sticky ?? 0}</wp:is_sticky>\n${one.url ? `\t\t<wp:attachment_url>${cdata(one.url)}</wp:attachment_url>\n` : ''}${one.more ?? ''}\t</item>\n`;

  for (let last = 0; ;) {
    const files = await all<Media>(
      "SELECT * FROM {media} WHERE id > ? AND trashed_at IS NULL AND (access IS NULL OR access = '') ORDER BY id LIMIT 200",
      last,
    );
    for (const file of files) {
      last = file.id;
      yield item({
        id: MEDIA + file.id,
        type: 'attachment',
        title: file.title || file.name,
        link: site + mediaUrl(file),
        date: file.created_at,
        content: '',
        excerpt: file.caption,
        status: 'inherit',
        slug: file.file
          .split('/')
          .at(-1)!
          .replace(/\.\w+$/, ''),
        author: logins.get(file.user_id ?? 0),
        url: site + mediaUrl(file),
        more: file.alt ? extra('_wp_attachment_image_alt', file.alt) : '',
      });
    }
    if (files.length < 200) break;
  }
  const types = allTypes()
    .filter((type) => !type.name.startsWith('pressa__'))
    .map((type) => type.name);
  const marks = types.map(() => '?').join(', ');
  for (let last = 0; ;) {
    const posts = await all<Post>(
      `SELECT * FROM {posts} WHERE id > ? AND type IN (${marks}) AND status != 'trash' ORDER BY id LIMIT 100`,
      last,
      ...types,
    );
    for (const post of posts) {
      last = post.id;
      const values = await meta(post.id);
      const links = (await all<{ term_id: number }>('SELECT term_id FROM {term_links} WHERE post_id = ?', post.id))
        .map((row) => byId.get(row.term_id))
        .filter((term) => !!term);
      const comments = await all("SELECT * FROM {comments} WHERE post_id = ? AND status IN ('approved', 'pending') ORDER BY id", post.id);
      const more = [
        ...links.map(
          (term) => `\t\t<category domain="${taxonomyName(term.taxonomy)}" nicename="${text(term.slug)}">${cdata(term.name)}</category>\n`,
        ),
        ...(post.featured_id ? [extra('_thumbnail_id', MEDIA + post.featured_id)] : []),
        ...Object.entries(values)
          .filter(([name, value]) => !name.startsWith('_') && value !== null && value !== '' && value !== false)
          .map(([name, value]) =>
            name === 'seo_noindex'
              ? extra('_yoast_wpseo_meta-robots-noindex', '1')
              : extra(YOAST[name] ?? name, typeof value === 'object' ? JSON.stringify(value) : value),
          ),
        ...comments.map(
          (comment) =>
            `\t\t<wp:comment><wp:comment_id>${comment.id}</wp:comment_id><wp:comment_author>${cdata(comment.author)}</wp:comment_author><wp:comment_author_email>${cdata(comment.email)}</wp:comment_author_email><wp:comment_author_url>${text(comment.url)}</wp:comment_author_url><wp:comment_author_IP></wp:comment_author_IP><wp:comment_date>${cdata(local(comment.created_at))}</wp:comment_date><wp:comment_date_gmt>${cdata(stamp(comment.created_at))}</wp:comment_date_gmt><wp:comment_content>${cdata(comment.content)}</wp:comment_content><wp:comment_approved>${cdata(comment.status === 'approved' ? 1 : 0)}</wp:comment_approved><wp:comment_type>${cdata('comment')}</wp:comment_type><wp:comment_parent>${comment.parent_id ?? 0}</wp:comment_parent><wp:comment_user_id>0</wp:comment_user_id></wp:comment>\n`,
        ),
      ].join('');
      yield item({
        id: post.id,
        type: post.type,
        title: post.title,
        link: site + (await permalink(post)),
        date: post.published_at ?? post.created_at,
        content: await bodyOf(post),
        excerpt: post.excerpt,
        status: post.closed ? 'private' : (STATUSES[post.status] ?? 'draft'),
        slug: post.slug,
        parent: post.parent_id ?? 0,
        order: post.position,
        author: logins.get(post.author_id ?? 0),
        password: post.password,
        sticky: post.sticky,
        comments: !!post.comments_open && !!contentType(post.type)?.supports.includes('comments'),
        more,
      });
    }
    if (posts.length < 100) break;
  }
  let number = MENU;
  for (const menu of lists) {
    const parents: number[] = [];
    for (const [index, entry] of menu.items.entries()) {
      const id = ++number;
      parents.length = entry.depth;
      const kind = entry.kind === 'post' ? 'post_type' : entry.kind === 'term' ? 'taxonomy' : 'custom';
      const target =
        entry.kind === 'post'
          ? (await all<{ type: string }>('SELECT type FROM {posts} WHERE id = ?', entry.ref))[0]?.type
          : entry.kind === 'term'
            ? taxonomyName(byId.get(entry.ref ?? 0)?.taxonomy ?? '')
            : 'custom';
      if (!target) {
        parents[entry.depth] = parents[entry.depth - 1] ?? 0;
        continue;
      }
      const facts = {
        _menu_item_type: kind,
        _menu_item_menu_item_parent: parents[entry.depth - 1] ?? 0,
        _menu_item_object_id: entry.ref ?? id,
        _menu_item_object: target,
        _menu_item_target: entry.blank ? '_blank' : '',
        _menu_item_classes: 'a:1:{i:0;s:0:"";}',
        _menu_item_xfn: '',
        _menu_item_url: kind === 'custom' ? (entry.url.startsWith('/') ? site + entry.url : entry.url) : '',
      };
      yield item({
        id,
        type: 'nav_menu_item',
        title: entry.label,
        link: site,
        date: now(),
        status: 'publish',
        order: index + 1,
        author: users[0]?.login,
        more: `\t\t<category domain="nav_menu" nicename="menu-${menu.id}">${cdata(menu.name)}</category>\n${Object.entries(facts)
          .map(([name, value]) => extra(name, value))
          .join('')}`,
      });
      parents[entry.depth] = id;
    }
  }
  yield '</channel>\n</rss>\n';
}
/** What an owner should know before moving: types WordPress will not show without a plugin that declares them. */
export async function foreignTypes(): Promise<string[]> {
  const names: string[] = [];
  for (const type of allTypes())
    if (
      !['post', 'page'].includes(type.name) &&
      !type.name.startsWith('pressa__') &&
      (await count("SELECT COUNT(*) FROM {posts} WHERE type = ? AND status != 'trash'", type.name))
    )
      names.push(type.label);
  return names;
}
