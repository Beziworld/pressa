import { AsyncLocalStorage } from 'node:async_hooks';
import { XMLParser } from 'fast-xml-parser';
import { DomUtils, parseDocument } from 'htmlparser2';
import { t } from '@/core/i18n';
import { requestOutside } from '@/core/outside';
import { JobStop } from '@/core/queue';
import { plain, slugify } from '@/core/util';
import type { OldGroup } from './acf';
import { isMap } from './php';
import { fieldsOf, filesIn, groupFor, rawValues, type Sample } from './rest-fields';

/**
 * Other places content may come from. Each of them is read into the same shape as an export file
 * of WordPress, so one import brings them all: entries, pictures, categories, authors and
 * addresses that lead to the new ones.
 */
export type Channel = Record<string, any>;
export type Origin = 'wordpress' | 'ghost' | 'joomla' | 'drupal' | 'site';
interface Entry {
  id: string;
  type?: string;
  title: string;
  html: string;
  excerpt?: string;
  slug?: string;
  link: string;
  date?: string | null;
  /** Last change on the old site, so that a later import knows what is new. */ modified?: string | null;
  status?: string;
  author?: string;
  parent?: string;
  order?: number;
  image?: string;
  imageAlt?: string;
  sticky?: boolean;
  terms?: { taxonomy: string; slug: string; name: string }[];
  meta?: Record<string, string>;
  comments?: Record<string, string>[];
  language?: string;
  group?: string;
}
const stamp = (value?: string | null): string => {
  const date = value ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 19).replace('T', ' ') : '';
};
/** Builds the shape of an export file out of plain entries. Pictures become attachments once, however many entries use them. */
export class ChannelMaker {
  readonly channel: Channel;
  private readonly files = new Map<string, string>();
  constructor(address: string, title = '') {
    const base = address.replace(/\/+$/, '');
    this.channel = {
      title,
      link: base,
      'wp:base_site_url': base,
      'wp:base_blog_url': base,
      item: [],
      'wp:category': [],
      'wp:tag': [],
      'wp:term': [],
      'wp:author': [],
    };
  }
  file(source: string, alt = '', title = ''): string {
    if (!/^https?:\/\//.test(source)) return '';
    const known = this.files.get(source);
    if (known) return known;
    const id = `f${this.files.size + 1}`;
    this.files.set(source, id);
    this.channel.item.push({
      title,
      'wp:post_id': id,
      'wp:post_type': 'attachment',
      'wp:status': 'inherit',
      'wp:attachment_url': source,
      'wp:post_parent': '0',
      'wp:postmeta': alt ? [{ 'wp:meta_key': '_wp_attachment_image_alt', 'wp:meta_value': alt }] : [],
    });
    return id;
  }
  author(login: string, name: string, email = ''): void {
    if (login && email && !this.channel['wp:author'].some((item: any) => item['wp:author_login'] === login))
      this.channel['wp:author'].push({ 'wp:author_login': login, 'wp:author_email': email, 'wp:author_display_name': name });
  }
  term(taxonomy: string, id: string, slug: string, name: string, parent = '', description = ''): void {
    if (taxonomy === 'category')
      this.channel['wp:category'].push({
        'wp:term_id': id,
        'wp:category_nicename': slug,
        'wp:category_parent': parent,
        'wp:cat_name': name,
        'wp:category_description': description,
      });
    else if (taxonomy === 'post_tag')
      this.channel['wp:tag'].push({ 'wp:term_id': id, 'wp:tag_slug': slug, 'wp:tag_name': name, 'wp:tag_description': description });
    else
      this.channel['wp:term'].push({
        'wp:term_id': id,
        'wp:term_taxonomy': taxonomy,
        'wp:term_slug': slug,
        'wp:term_parent': parent,
        'wp:term_name': name,
        'wp:term_description': description,
      });
  }
  entry(entry: Entry): void {
    for (const [, source] of entry.html.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)) this.file(source.replace(/&amp;/g, '&'));
    const cover = entry.image ? this.file(entry.image, entry.imageAlt) : '';
    const meta = { ...entry.meta, ...(cover ? { _thumbnail_id: cover } : {}) };
    this.channel.item.push({
      title: entry.title,
      link: entry.link,
      guid: entry.link,
      'dc:creator': entry.author ?? '',
      'content:encoded': entry.html,
      'excerpt:encoded': entry.excerpt ?? '',
      'wp:post_id': entry.id,
      'wp:post_date_gmt': stamp(entry.date),
      'wp:post_modified_gmt': stamp(entry.modified),
      'wp:post_name': entry.slug || slugify(entry.title),
      'wp:status': entry.status ?? 'publish',
      'wp:post_parent': entry.parent ?? '0',
      'wp:menu_order': String(entry.order ?? 0),
      'wp:post_type': entry.type ?? 'post',
      'wp:is_sticky': entry.sticky ? '1' : '0',
      'wp:comment_status': 'open',
      category: [
        ...(entry.terms ?? []).map((term) => ({ '@domain': term.taxonomy, '@nicename': term.slug, '#text': term.name })),
        ...(entry.language ? [{ '@domain': 'language', '@nicename': entry.language, '#text': entry.language }] : []),
        ...(entry.group ? [{ '@domain': 'post_translations', '@nicename': entry.group, '#text': entry.group }] : []),
      ],
      'wp:postmeta': Object.entries(meta)
        .filter(([, value]) => value)
        .map(([key, value]) => ({ 'wp:meta_key': key, 'wp:meta_value': value })),
      'wp:comment': entry.comments ?? [],
    });
  }
}
/** Addresses inside of a text of another site, made whole. */
export const absolute = (html: string, page: string): string =>
  html
    .replace(/(\s(?:src|href)=")([^"#][^"]*)"/g, (whole, start: string, address: string) =>
      /^(mailto|tel|data|javascript):/i.test(address) || !URL.canParse(address.replace(/&amp;/g, '&'), page)
        ? whole
        : `${start}${new URL(address.replace(/&amp;/g, '&'), page).href.replace(/&/g, '&amp;')}"`,
    )
    .replace(/\s(srcset|sizes)="[^"]*"/g, '');

export type Progress = (done: number, total: number) => Promise<void>;
export interface Source {
  origin: Origin;
  address: string;
  user?: string;
  key?: string;
  /** Largest number of entries, so that a try does not take the whole site. */ most?: number;
}
const WAIT = 25_000;
interface Answer {
  status: number;
  headers: Record<string, string>;
  text: string;
}
/** Good answers of the old site kept for a while, so that work that was cut short goes on from the same place. */
export interface Memory {
  read: (address: string) => Answer | null;
  keep: (address: string, answer: Answer) => void;
}
const memories = new AsyncLocalStorage<Memory>();
/** Faults that often pass by themselves. */
const PASSING = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
const TURNS = 3;
const pause = (time: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, process.env.VITEST ? 0 : time);
  });
/** Asks the old site. A fault for a moment is waited out, and one that lasts stops the reading, so it never looks like a site with less in it. */
async function ask(address: string, headers: Record<string, string> = {}, turns = TURNS): Promise<Answer> {
  const memory = memories.getStore();
  const known = memory?.read(address);
  if (known) return known;
  for (let turn = 1; ; turn++) {
    let fault = '';
    let wait = turn * 1500;
    try {
      const got = await requestOutside(address, {
        headers: { Accept: '*/*', ...headers },
        signal: AbortSignal.timeout(WAIT),
        limit: 30 * 1048576,
      });
      const answer = { status: got.status, headers: got.headers, text: got.body.toString() };
      if (!PASSING.has(answer.status)) {
        if (answer.status === 200) memory?.keep(address, answer);
        return answer;
      }
      fault = t('Stara strona odpowiada błędem {status}. Spróbuj ponownie za chwilę, zaczniemy od tego miejsca.', {
        status: answer.status,
      });
      wait = Math.min(20, Number(answer.headers['retry-after']) || 0) * 1000 || wait;
    } catch (error) {
      fault = t('Stara strona nie odpowiada: {error}. Spróbuj ponownie za chwilę, zaczniemy od tego miejsca.', {
        error: String((error as Error).message),
      });
    }
    if (turn >= turns) throw new Error(fault);
    await pause(wait);
  }
}
/** The same for places a site may do without; silence means that they are not there. */
const askOnce = (address: string): Promise<Answer | null> => ask(address, {}, 1).catch(() => null);
async function json(
  address: string,
  headers: Record<string, string> = {},
): Promise<{ data: any; headers: Record<string, string>; status: number }> {
  const { status, headers: got, text } = await ask(address, { Accept: 'application/json', ...headers });
  let data: any = null;
  // Some plugins print warnings before the answer.
  try {
    data = JSON.parse(text.slice(Math.max(0, text.search(/[[{]/))));
  } catch {
    /* not an answer of the program */
  }
  return { data, headers: got, status };
}

/** A working WordPress through its REST interface. With an application password it also gives drafts, menus and the texts of blocks. */
async function wordpress({ address, user, key, most = 5000 }: Source, progress: Progress): Promise<Channel> {
  const base = address.replace(/\/+$/, '');
  const secret: Record<string, string> = user && key ? { Authorization: `Basic ${Buffer.from(`${user}:${key}`).toString('base64')}` } : {};
  let api = `${base}/wp-json`;
  let root = await json(`${api}/`);
  if (!root.data?.namespaces) {
    api = `${base}/?rest_route=`;
    root = await json(`${api}/`);
  }
  if (!root.data?.namespaces?.includes('wp/v2'))
    throw new JobStop('Ta strona nie odpowiada jak WordPress. Sprawdź adres albo wczytaj plik eksportu.');
  const at = (path: string, query: Record<string, string | number> = {}): string => {
    const text = new URLSearchParams(Object.entries(query).map(([name, value]) => [name, String(value)])).toString();
    return `${api}/wp/v2/${path}${text ? `${api.includes('?') ? '&' : '?'}${text}` : ''}`;
  };
  if (secret.Authorization && (await json(at('users/me', { context: 'edit' }), secret)).status !== 200)
    throw new JobStop('WordPress odrzucił login albo hasło aplikacji.');
  const context: Record<string, string> = secret.Authorization ? { context: 'edit' } : {};
  const refused: string[] = [];
  const cut: Record<string, number> = {};
  /** A whole list. `name` is given for lists whose absence the person should know of. */
  const pages = async (path: string, query: Record<string, string | number> = {}, limit = Infinity, name = ''): Promise<any[]> => {
    const list: any[] = [];
    for (let page = 1; list.length < limit; page++) {
      const { data, headers, status } = await json(at(path, { per_page: 100, page, ...context, ...query }), secret);
      // Entries may disappear while they are read, and then the last page is no longer there.
      if (status === 400 && page > 1) break;
      if (status !== 200 && page === 1) {
        if (name) refused.push(name);
        break;
      }
      if (status !== 200 || !Array.isArray(data)) throw new Error(t('Stara strona przerwała listę „{name}”.', { name: name || path }));
      list.push(...data);
      const total = Number(headers['x-wp-total'] ?? 0);
      if (name && total > limit) cut[name] = total;
      if (page >= Number(headers['x-wp-totalpages'] ?? 1)) break;
    }
    return list.slice(0, limit);
  };
  const maker = new ChannelMaker(root.data.home || base, root.data.name ?? '');
  const taxonomies = Object.values((await json(at('taxonomies', context), secret)).data ?? {}) as any[];
  const terms = new Map<string, { taxonomy: string; slug: string; name: string }>();
  for (const item of taxonomies.filter(
    (one) => one?.rest_base && !['nav_menu', 'wp_pattern_category', 'link_category'].includes(one.slug),
  )) {
    const list = await pages(item.rest_base);
    const byId = new Map(list.map((term) => [term.id, term]));
    for (const term of list) {
      terms.set(`${item.slug}:${term.id}`, { taxonomy: item.slug, slug: term.slug, name: plain(term.name) });
      maker.term(item.slug, String(term.id), term.slug, plain(term.name), byId.get(term.parent)?.slug ?? '', plain(term.description ?? ''));
    }
  }
  const users = new Map((await pages('users')).map((person) => [person.id, person]));
  for (const person of users.values()) maker.author(person.slug, plain(person.name), person.email ?? '');
  const types = (Object.values((await json(at('types', context), secret)).data ?? {}) as any[]).filter(
    (type) => type?.rest_base && !/^(attachment|nav_menu_item|wp_|product$|shop_)/.test(type.slug),
  );
  const pictures = new Map<number, { url: string; alt: string }>();
  const restNames = new Map<string, string>(taxonomies.map((item) => [item?.rest_base, item?.slug]));
  const groups: OldGroup[] = [];
  let done = 0;
  for (const type of types) {
    const list = await pages(
      type.rest_base,
      secret.Authorization ? { status: 'publish,draft,pending,private,future' } : {},
      most,
      type.slug,
    );
    const samples = new Map<any, Sample>(list.map((entry) => [entry, sampleOf(entry, restNames)]));
    const fields = fieldsOf([...samples.values()]);
    if (fields.length) groups.push(groupFor(type.slug, fields));
    const wanted = [
      ...new Set([...list.map((entry) => entry.featured_media), ...filesIn([...samples.values()])].filter((id) => id && !pictures.has(id))),
    ];
    for (let start = 0; start < wanted.length; start += 100)
      for (const item of await pages('media', { include: wanted.slice(start, start + 100).join(','), context: 'view' }))
        pictures.set(item.id, { url: item.source_url, alt: item.alt_text ?? '' });
    for (const entry of list) {
      const head = entry.yoast_head_json ?? {};
      const cover = pictures.get(entry.featured_media);
      const own = taxonomies.flatMap((item) =>
        (Array.isArray(entry[item.rest_base]) ? entry[item.rest_base] : []).flatMap((id: number) => terms.get(`${item.slug}:${id}`) ?? []),
      );
      const versions = Array.isArray(entry.wpml_translations)
        ? entry.wpml_translations.map((item: any) => Number(item.id))
        : entry.translations && typeof entry.translations === 'object'
          ? Object.values(entry.translations).map(Number)
          : [];
      const language = String(entry.lang ?? entry.wpml_current_locale ?? '')
        .slice(0, 2)
        .toLowerCase();
      maker.entry({
        id: String(entry.id),
        type: type.slug,
        title: plain(entry.title?.raw ?? entry.title?.rendered ?? ''),
        html: absolute(entry.content?.raw ?? entry.content?.rendered ?? '', entry.link ?? base),
        excerpt: plain(entry.excerpt?.raw ?? entry.excerpt?.rendered ?? '').replace(/\s*(\[…\]|\[&hellip;\]|…)\s*$/, ''),
        slug: entry.slug,
        link: entry.link ?? '',
        date: entry.date_gmt,
        modified: entry.modified_gmt,
        status: entry.status ?? 'publish',
        author: users.get(entry.author)?.slug,
        parent: String(entry.parent ?? 0),
        order: entry.menu_order ?? 0,
        sticky: !!entry.sticky,
        image: cover?.url,
        imageAlt: cover?.alt,
        terms: own,
        language,
        group: versions.length ? `t${Math.min(entry.id, ...versions)}` : '',
        meta: {
          ...rawValues(fields, samples.get(entry)!.fields, {
            file: (value) => {
              const known = typeof value === 'string' ? { url: value, alt: '' } : pictures.get(value);
              return known ? maker.file(known.url, known.alt) : '';
            },
            html: (text) => absolute(text, entry.link ?? base),
          }),
          _yoast_wpseo_title:
            head.title && head.title !== `${plain(entry.title?.rendered ?? '')} - ${root.data.name}` ? plain(head.title) : '',
          _yoast_wpseo_metadesc: head.description ?? '',
          '_yoast_wpseo_meta-robots-noindex': head.robots?.index === 'noindex' ? '1' : '',
        },
      });
      done++;
    }
    await progress(done, done);
  }
  for (const comment of await pages('comments', {}, 20_000)) {
    const item = maker.channel.item.find((one: any) => one['wp:post_id'] === String(comment.post) && one['wp:post_type'] !== 'attachment');
    item?.['wp:comment'].push({
      'wp:comment_id': String(comment.id),
      'wp:comment_parent': String(comment.parent ?? 0),
      'wp:comment_author': comment.author_name ?? '',
      'wp:comment_author_email': comment.author_email ?? '',
      'wp:comment_content': plain(comment.content?.raw ?? comment.content?.rendered ?? ''),
      'wp:comment_date_gmt': stamp(comment.date_gmt),
      'wp:comment_approved': comment.status === 'approved' || !comment.status ? '1' : '0',
      'wp:comment_type': '',
    });
  }
  if (secret.Authorization)
    for (const menu of await pages('menus'))
      for (const item of await pages('menu-items', { menus: menu.id })) {
        const facts = {
          _menu_item_type: item.type,
          _menu_item_menu_item_parent: String(item.parent ?? 0),
          _menu_item_object_id: String(item.object_id ?? ''),
          _menu_item_object: item.object ?? '',
          _menu_item_target: item.target ?? '',
          _menu_item_url: item.url ?? '',
        };
        maker.channel.item.push({
          title: plain(item.title?.raw || item.title?.rendered || ''),
          'wp:post_id': `m${item.id}`,
          'wp:post_type': 'nav_menu_item',
          'wp:status': 'publish',
          'wp:menu_order': String(item.menu_order ?? 0),
          category: [{ '@domain': 'nav_menu', '@nicename': menu.slug, '#text': menu.name }],
          'wp:postmeta': Object.entries({ ...facts, _menu_item_menu_item_parent: item.parent ? `m${item.parent}` : '0' }).map(
            ([name, value]) => ({ 'wp:meta_key': name, 'wp:meta_value': value }),
          ),
        });
      }
  if (groups.length) maker.channel['pressa:fields'] = groups;
  if (refused.length) maker.channel['pressa:refused'] = refused;
  if (Object.keys(cut).length) maker.channel['pressa:cut'] = cut;
  return maker.channel;
}
/** Fields of one entry with what they point at. */
function sampleOf(entry: any, restNames: ReadonlyMap<string, string>): Sample {
  const numbers = (rel: string): number[] =>
    [entry._links?.[rel] ?? []].flat().flatMap((link: any) => {
      const id = /\/(\d+)\/?(?:[?#].*)?$/.exec(String(link?.href ?? ''))?.[1];
      return id ? [Number(id)] : [];
    });
  return {
    fields: isMap(entry.acf) ? entry.acf : {},
    files: new Set(numbers('acf:attachment')),
    posts: new Set(numbers('acf:post')),
    users: new Set(numbers('acf:user')),
    terms: new Map(
      [entry._links?.['acf:term'] ?? []].flat().flatMap((link: any): [number, string][] => {
        const [, rest, id] = /\/([\w-]+)\/(\d+)\/?(?:[?#].*)?$/.exec(String(link?.href ?? '')) ?? [];
        return id ? [[Number(id), restNames.get(rest) ?? rest]] : [];
      }),
    ),
  };
}

/** Ghost gives one JSON file with all of its tables. Addresses of pictures there wait for the address of the site. */
export function ghost(source: string, address: string): Channel {
  let data: any;
  try {
    const file = JSON.parse(source);
    data = (file.db?.[0] ?? file).data;
  } catch {
    throw new JobStop('To nie jest plik eksportu Ghosta.');
  }
  if (!Array.isArray(data?.posts)) throw new JobStop('To nie jest plik eksportu Ghosta.');
  const base = address.replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) throw new JobStop('Podaj adres starej strony na Ghoście, bo plik go nie zawiera.');
  const whole = (text: string): string => text.replaceAll('__GHOST_URL__', base);
  const setting = (name: string): string => (data.settings ?? []).find((item: any) => item.key === name)?.value ?? '';
  const maker = new ChannelMaker(base, setting('title'));
  const tags = new Map<string, any>(
    (data.tags ?? []).filter((tag: any) => !String(tag.name).startsWith('#')).map((tag: any) => [tag.id, tag]),
  );
  for (const tag of tags.values()) maker.term('post_tag', String(tag.id), tag.slug, tag.name, '', tag.description ?? '');
  const people = new Map<string, any>((data.users ?? []).map((person: any) => [person.id, person]));
  for (const person of people.values()) maker.author(person.slug, person.name, person.email);
  const more = new Map<string, any>((data.posts_meta ?? []).map((item: any) => [item.post_id, item]));
  for (const post of data.posts) {
    const meta = more.get(post.id) ?? {};
    const html =
      post.html ??
      (typeof post.plaintext === 'string'
        ? post.plaintext
            .split(/\n{2,}/)
            .map((part: string) => `<p>${part.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`)
            .join('')
        : '');
    const writer =
      (data.posts_authors ?? []).filter((item: any) => item.post_id === post.id).sort((a: any, b: any) => a.sort_order - b.sort_order)[0]
        ?.author_id ?? post.author_id;
    maker.entry({
      id: String(post.id),
      type: post.type === 'page' || post.page === 1 ? 'page' : 'post',
      title: post.title,
      html: absolute(whole(html.replace(/<!--kg-card-(?:begin|end)[^>]*-->/g, '')), `${base}/${post.slug}/`),
      excerpt: post.custom_excerpt ?? '',
      slug: post.slug,
      link: `${base}/${post.slug}/`,
      date: post.published_at ?? post.created_at,
      modified: post.updated_at,
      status: { published: 'publish', scheduled: 'future', draft: 'draft', sent: 'publish' }[post.status as string] ?? 'draft',
      author: people.get(writer)?.slug,
      image: post.feature_image ? new URL(whole(post.feature_image), base).href : '',
      imageAlt: meta.feature_image_alt ?? '',
      sticky: !!post.featured,
      terms: (data.posts_tags ?? [])
        .filter((item: any) => item.post_id === post.id)
        .sort((a: any, b: any) => a.sort_order - b.sort_order)
        .flatMap((item: any) => {
          const tag = tags.get(item.tag_id);
          return tag ? [{ taxonomy: 'post_tag', slug: tag.slug, name: tag.name }] : [];
        }),
      meta: {
        _yoast_wpseo_title: meta.meta_title ?? post.meta_title ?? '',
        _yoast_wpseo_metadesc: meta.meta_description ?? post.meta_description ?? '',
        _yoast_wpseo_canonical: post.canonical_url ?? '',
        '_yoast_wpseo_opengraph-title': meta.og_title ?? '',
        '_yoast_wpseo_opengraph-description': meta.og_description ?? '',
      },
    });
  }
  return maker.channel;
}

/** Joomla 4 and newer, through its Web Services with a token of a person. */
async function joomla({ address, key, most = 5000 }: Source, progress: Progress): Promise<Channel> {
  const base = address.replace(/\/+$/, '');
  if (!key) throw new JobStop('Podaj token API. Znajdziesz go w Joomli, w profilu użytkownika.');
  const all = async (path: string): Promise<any[]> => {
    const list: any[] = [];
    for (let next: string | null = `${base}/api/index.php/v1/${path}?page[limit]=100`; next && list.length < most;) {
      const { data, status }: { data: any; status: number } = await json(next, {
        'X-Joomla-Token': key,
        Accept: 'application/vnd.api+json',
      });
      if (status === 401 || status === 403) throw new JobStop('Joomla odrzuciła token albo nie ma on dostępu do treści.');
      if (status !== 200 || !Array.isArray(data?.data))
        throw new JobStop('Ta strona nie odpowiada jak Joomla 4. Włącz w niej wtyczkę Web Services dla treści.');
      list.push(...data.data);
      next = data.links?.next && data.links.next !== next ? data.links.next : null;
      await progress(list.length, Number(data.meta?.['total-pages'] ?? 1) * 100);
    }
    return list;
  };
  const maker = new ChannelMaker(base);
  const categories = new Map((await all('content/categories')).map((item) => [String(item.id), item.attributes]));
  for (const [id, item] of categories)
    if (item.alias !== 'root')
      maker.term(
        'category',
        id,
        item.alias,
        item.title,
        categories.get(String(item.parent_id))?.alias ?? '',
        plain(item.description ?? ''),
      );
  for (const { id, attributes: item, relationships } of await all('content/articles')) {
    const category = String(relationships?.category?.data?.id ?? item.catid ?? '');
    const pictures =
      typeof item.images === 'string'
        ? (() => {
            try {
              return JSON.parse(item.images);
            } catch {
              return {};
            }
          })()
        : (item.images ?? {});
    const cover = String(pictures.image_fulltext || pictures.image_intro || '').replace(/#joomlaImage:.*$/, '');
    const alias = categories.get(category)?.alias;
    // Addresses of Joomla depend on its menu; the most common shape with a category is taken.
    const link = `${base}/${alias ? `${alias}/` : ''}${item.alias}`;
    maker.entry({
      id: String(id),
      title: item.title,
      html: absolute(
        String(item.text ?? `${item.introtext ?? ''}${item.fulltext ?? ''}`)
          .replace(/<hr[^>]*id="system-readmore"[^>]*>/g, '')
          .replace(/#joomlaImage:[^"]*/g, ''),
        `${base}/`,
      ),
      slug: item.alias,
      link,
      date: item.publish_up ?? item.created,
      modified: item.modified,
      status: Number(item.state) === 1 ? 'publish' : 'draft',
      sticky: !!Number(item.featured),
      image: cover ? new URL(cover, `${base}/`).href : '',
      imageAlt: pictures.image_fulltext_alt || pictures.image_intro_alt || '',
      terms: alias ? [{ taxonomy: 'category', slug: alias, name: categories.get(category).title }] : [],
      language: item.language && item.language !== '*' ? String(item.language).slice(0, 2).toLowerCase() : '',
      meta: { _yoast_wpseo_metadesc: item.metadesc ?? '' },
    });
  }
  return maker.channel;
}

/** Drupal 8 and newer, through JSON:API, which is a part of it. */
async function drupal({ address, user, key, most = 5000 }: Source, progress: Progress): Promise<Channel> {
  const base = address.replace(/\/+$/, '');
  const headers: Record<string, string> = {
    Accept: 'application/vnd.api+json',
    ...(user && key ? { Authorization: `Basic ${Buffer.from(`${user}:${key}`).toString('base64')}` } : {}),
  };
  const { data: root } = await json(`${base}/jsonapi`, headers);
  const kinds = Object.keys(root?.links ?? {}).filter((name) => name.startsWith('node--'));
  if (!kinds.length) throw new JobStop('Ta strona nie udostępnia JSON:API. Włącz w Drupalu moduł JSON:API.');
  const maker = new ChannelMaker(base);
  const seen = new Set<string>();
  const refused: string[] = [];
  let done = 0;
  for (const kind of kinds) {
    const { data: probe } = await json(`${base}/jsonapi/node/${kind.slice(6)}?page[limit]=1`, headers);
    const relations = Object.keys(probe?.data?.[0]?.relationships ?? {}).filter((name) => name.startsWith('field_'));
    let first = true;
    const include = [...relations.filter((name) => /image|photo|picture|media|tag|categor/.test(name))];
    for (
      let next: string | null =
        `${base}/jsonapi/node/${kind.slice(6)}?page[limit]=50${include.length ? `&include=${include.join(',')}` : ''}`;
      next && done < most;
    ) {
      const { data, status }: { data: any; status: number } = await json(next, headers);
      // The first page says whether a kind is open to us; a later one has no reason to be missing.
      if (status !== 200 && first) {
        refused.push(kind.slice(6));
        break;
      }
      if (status !== 200 || !Array.isArray(data?.data))
        throw new Error(t('Stara strona przerwała listę „{name}”.', { name: kind.slice(6) }));
      first = false;
      const included = new Map<string, any>((data.included ?? []).map((item: any) => [`${item.type}:${item.id}`, item]));
      for (const node of data.data) {
        const facts = node.attributes;
        const linked = Object.values(node.relationships ?? {})
          .flatMap((item: any) => [item?.data ?? []].flat())
          .map((item: any) => ({ ...included.get(`${item.type}:${item.id}`), about: item.meta }))
          .filter((item) => item.type);
        const file = linked.find((item) => item.type === 'file--file');
        const terms = linked
          .filter((item) => item.type.startsWith('taxonomy_term--'))
          .map((item) => ({
            taxonomy: /tag/.test(item.type) ? 'post_tag' : 'category',
            slug: slugify(item.attributes.name),
            name: item.attributes.name,
          }));
        for (const term of terms)
          if (!seen.has(`${term.taxonomy}:${term.slug}`)) {
            seen.add(`${term.taxonomy}:${term.slug}`);
            maker.term(term.taxonomy, `${term.taxonomy}${seen.size}`, term.slug, term.name);
          }
        const body =
          facts.body?.processed ??
          facts.body?.value ??
          Object.values(facts).find((value: any) => typeof value?.processed === 'string' && value.processed.length > 100) ??
          '';
        const path = facts.path?.alias || `/node/${facts.drupal_internal__nid}`;
        maker.entry({
          id: String(facts.drupal_internal__nid ?? node.id),
          type: kind === 'node--page' ? 'page' : kind === 'node--article' || kind === 'node--blog' ? 'post' : kind.slice(6),
          title: facts.title,
          html: absolute(typeof body === 'string' ? body : (body as any).processed, base + path),
          excerpt: plain(facts.body?.summary ?? ''),
          slug: path.split('/').at(-1),
          link: base + path,
          date: facts.created,
          modified: facts.changed,
          status: facts.status ? 'publish' : 'draft',
          sticky: !!facts.sticky,
          image: file?.attributes?.uri?.url ? new URL(file.attributes.uri.url, base).href : '',
          imageAlt: file?.about?.alt ?? '',
          terms,
          language: String(facts.langcode ?? '').slice(0, 2),
        });
        done++;
      }
      next = data.links?.next?.href ?? null;
      await progress(done, done);
    }
  }
  if (refused.length) maker.channel['pressa:refused'] = refused;
  return maker.channel;
}

type Tag = { name: string; attribs: Record<string, string>; children: any[]; parent: any };
/** The main text of a finished page of any site: what is left without its menus, header and footer. */
export function readPage(source: string, address: string): Entry | null {
  const tree = parseDocument(source);
  const every = (name: string, from: any = tree): Tag[] => DomUtils.getElementsByTagName(name, from, true) as unknown as Tag[];
  const meta = (name: string): string =>
    every('meta')
      .find((item) => item.attribs.property === name || item.attribs.name === name)
      ?.attribs.content?.trim() ?? '';
  if (/noindex/i.test(meta('robots')) && !every('h1').length) return null;
  const facts = every('script')
    .filter((item) => item.attribs.type === 'application/ld+json')
    .flatMap((item) => {
      try {
        const data = JSON.parse(DomUtils.textContent(item as any));
        return [data['@graph'] ?? data].flat();
      } catch {
        return [];
      }
    });
  const article = facts.find((item) => /Article|BlogPosting/.test(String(item?.['@type'])));
  const title =
    plain(DomUtils.textContent((every('h1')[0] ?? []) as any)) ||
    meta('og:title') ||
    plain(DomUtils.textContent((every('title')[0] ?? []) as any));
  const words = (item: Tag): number =>
    DomUtils.textContent(item as any)
      .replace(/\s+/g, ' ')
      .trim().length;
  const role = (value: string): Tag[] =>
    DomUtils.filter(
      (item: any) =>
        item.attribs?.role === value ||
        (value === 'main' && /^(main|content|main-content|site-content|PAGES_CONTAINER)$/i.test(item.attribs?.id ?? '')),
      tree as any,
    ) as unknown as Tag[];
  let main = [...every('main'), ...role('main')].sort((a, b) => words(b) - words(a))[0] as Tag | undefined;
  const single = every('article', main ?? tree).filter((item) => words(item) > 200);
  if (single.length === 1) main = single[0];
  main ??= every('body')[0];
  if (!main) return null;
  for (const item of DomUtils.filter(
    (node: any) =>
      ['script', 'style', 'noscript', 'nav', 'header', 'footer', 'aside', 'form', 'button', 'svg', 'template', 'input'].includes(
        node.name,
      ) ||
      /\b(breadcrumb|share|social|related|comment|cookie|sidebar|menu|newsletter)/i.test(
        `${node.attribs?.class ?? ''} ${node.attribs?.id ?? ''}`,
      ) ||
      node.attribs?.['aria-hidden'] === 'true',
    main.children as any,
    true,
  ) as any[])
    DomUtils.removeElement(item);
  const first = every('h1', main)[0];
  if (first) DomUtils.removeElement(first as any);
  const html = absolute(DomUtils.getInnerHTML(main as any).replace(/\sdata-src="([^"]+)"/g, ' src="$1"'), address);
  if (plain(html).length < 40 && !/<img\b/.test(html)) return null;
  const path = new URL(address).pathname.replace(/\/+$/, '');
  const date = article?.datePublished || meta('article:published_time') || every('time')[0]?.attribs.datetime || '';
  return {
    id: address,
    type: article || meta('og:type') === 'article' || /\/(blog|post|posts|aktualnosci|news|artykuly?)\/[^/]+/.test(path) ? 'post' : 'page',
    title: title || path || 'Strona',
    html,
    excerpt: '',
    slug: decodeURIComponent(path.split('/').at(-1) ?? '') || 'strona-glowna',
    link: address,
    date: date || null,
    image: meta('og:image') ? new URL(meta('og:image'), address).href : '',
    meta: { _yoast_wpseo_metadesc: meta('description') },
  };
}
/** Any other site, for example made with Wix: the pages of its map are read the way visitors see them. */
async function anySite({ address, most = 300 }: Source, progress: Progress): Promise<Channel> {
  const start = new URL(address);
  const parser = new XMLParser({ parseTagValue: false });
  const found = new Set<string>();
  const maps = [new URL('/sitemap.xml', start).href];
  const robots = await askOnce(new URL('/robots.txt', start).href);
  for (const [, map] of robots?.status === 200 ? robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim) : [])
    if (URL.canParse(map)) maps.push(map);
  for (let index = 0; index < maps.length && index < 40; index++) {
    const answer = await askOnce(maps[index]);
    if (answer?.status !== 200 || /<!DOCTYPE|<!ENTITY/i.test(answer.text.slice(0, 1000))) continue;
    let data: any = {};
    try {
      data = parser.parse(answer.text);
    } catch {
      continue;
    }
    for (const item of [data.sitemapindex?.sitemap ?? []].flat())
      if (URL.canParse(item?.loc) && !maps.includes(item.loc)) maps.push(item.loc);
    for (const item of [data.urlset?.url ?? []].flat())
      if (
        URL.canParse(item?.loc) &&
        new URL(item.loc).host.replace(/^www\./, '') === start.host.replace(/^www\./, '') &&
        !/\.(jpe?g|png|gif|webp|pdf|zip|mp4)$/i.test(new URL(item.loc).pathname)
      )
        found.add(item.loc);
  }
  if (!found.size) throw new JobStop('Nie znaleźliśmy mapy tej strony (sitemap.xml), więc nie wiemy, jakie ma podstrony.');
  const maker = new ChannelMaker(start.origin, start.host);
  const list = [...found].slice(0, most);
  let done = 0;
  const refused: string[] = [];
  let silent = 0;
  for (const page of list) {
    const answer = await ask(page).catch((error: Error) => {
      // One broken page is a matter of that page; many in a row mean that the site has gone.
      if (++silent >= 5) throw error;
      return null;
    });
    if (answer) silent = 0;
    if (answer?.status !== 200) refused.push(new URL(page).pathname);
    const entry = answer?.status === 200 && /html/.test(answer.headers['content-type'] ?? 'html') ? readPage(answer.text, page) : null;
    if (entry) maker.entry(entry);
    await progress(++done, list.length);
    // Somebody else's server is asked slowly.
    await new Promise((resolve) => {
      setTimeout(resolve, process.env.VITEST ? 0 : 250);
    });
  }
  if (refused.length) maker.channel['pressa:refused'] = refused;
  if (found.size > most) maker.channel['pressa:cut'] = { [start.host]: found.size };
  return maker.channel;
}

export const readSource = (source: Source, progress: Progress = async () => undefined, memory?: Memory): Promise<Channel> =>
  memory ? memories.run(memory, () => readFrom(source, progress)) : readFrom(source, progress);
async function readFrom(source: Source, progress: Progress): Promise<Channel> {
  if (!URL.canParse(source.address) || !/^https?:$/.test(new URL(source.address).protocol))
    throw new JobStop('Podaj pełny adres starej strony, na przykład https://example.com.');
  if (source.origin === 'wordpress') return wordpress(source, progress);
  if (source.origin === 'joomla') return joomla(source, progress);
  if (source.origin === 'drupal') return drupal(source, progress);
  return anySite(source, progress);
}
