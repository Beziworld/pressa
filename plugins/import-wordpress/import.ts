import { JobStop } from '@/core/queue';
import { XMLParser } from 'fast-xml-parser';
import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { all, get, insert, json, now, run, transaction } from '@/core/db';
import { holdActions } from '@/core/hooks';
import { mediaUrl, MIME, storeFile, type Media } from '@/core/media';
import { menus, saveMenu } from '@/core/menus';
import { field, findPost, findTerm, permalink, savePost, saveTerm, termLink, type Status } from '@/core/posts';
import { cleanPath, followMoves } from '@/core/redirects';
import { contentType, taxonomy } from '@/core/types';
import { splitPath, t, withLanguage } from '@/core/i18n';
import { loadOptions, siteAddress } from '@/core/options';
import { isActive, pluginSettings, savePluginSettings } from '@/core/plugins';
import { resolve } from '@/core/query';
import { saveUser } from '@/core/users';
import { guard } from '@/core/archive';
import { plain, slugify } from '@/core/util';
import { convert, dynamic, placeForms, type Picture } from './convert';
import { readContactForm, readElementorForms, readForms, type Maker, type OldForm } from './forms';

/** `waiting` counts files left for the next run, and `review` tells what a person should look at. */
export interface Report { posts: number; pages: number; terms: number; comments: number; files: number; authors: number; forms: number; menus: number; redirects: number; skipped: number; waiting: number; problems: string[]; review: string[] }
const list = (value: any): any[] => (value === undefined || value === '' ? [] : [value].flat());
const text = (value: any): string => String(value && typeof value === 'object' ? (value['#text'] ?? '') : (value ?? ''));
const STATUSES: Record<string, Status> = { publish: 'publish', draft: 'draft', pending: 'pending', private: 'private', future: 'future' };
const TAXONOMIES: Record<string, string> = { category: 'category', post_tag: 'tag' };

const LOCAL = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) LOCAL.addSubnet(net, bits);
for (const [net, bits] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) LOCAL.addSubnet(net, bits, 'ipv6');

/** Address to connect to, or null when it belongs to the server itself or its private network. */
export async function publicAddress(address: URL): Promise<{ address: string; family: number } | null> {
  if (!/^https?:$/.test(address.protocol) || !/^(|80|443)$/.test(address.port)) return null;
  const host = address.hostname.replace(/^\[|\]$/g, '');
  const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  return found.every((item) => !/^::ffff:/i.test(item.address) && !LOCAL.check(item.address, item.family === 6 ? 'ipv6' : 'ipv4')) ? (found[0] ?? null) : null;
}
/** Connects to the checked address, because a second lookup of the name could give another one. */
function open(address: URL, target: { address: string; family: number }, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const lookup: LookupFunction = (_, options, done) => (options.all ? done(null, [target]) : done(null, target.address, target.family));
    (address.protocol === 'https:' ? https : http).get(address, { lookup, agent: false, signal, headers: { 'User-Agent': 'Pressa' } }, resolve).on('error', reject);
  });
}
async function download(source: string, limit: number, signal: AbortSignal): Promise<Buffer> {
  let address = new URL(source);
  for (let hop = 0; hop < 4; hop++) {
    const target = await publicAddress(address);
    if (!target) throw new Error('adres jest niedozwolony');
    const response = await open(address, target, signal);
    const status = response.statusCode ?? 0;
    const next = response.headers.location;
    if (status >= 300 && status < 400 && next) {
      response.destroy();
      address = new URL(next, address);
      continue;
    }
    if (status !== 200) { response.destroy(); throw new Error(t('serwer odpowiedział {status}', { status })); }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response) {
      size += part.length;
      if (size > limit) throw new Error('plik jest za duży');
      parts.push(part);
    }
    return Buffer.concat(parts);
  }
  throw new Error('za dużo przekierowań');
}

/** What an export file may carry besides the entries, and how far a move has got. */
export interface Options { files: boolean; authors: boolean; /** Contents of the files form plugins export, because WordPress leaves their forms out. */ forms?: string[]; /** Milliseconds for downloads in one go; a hosting cuts longer requests off. */ budget?: number }
const PATH = /^https?:\/\/[^/]+/i;
/** Path of an address of the old site without its folder, or null for an address elsewhere. */
export function oldPath(address: string, roots: string[]): string | null {
  const bare = address.replace(/&amp;/g, '&').replace(/^https?:\/\/(www\.)?/i, '');
  for (const root of roots) if (bare === root || bare.startsWith(`${root}/`) || bare.startsWith(`${root}?`) || bare.startsWith(`${root}#`)) return bare.slice(root.length).replace(/^(?=[?#]|$)/, '/');
  return null;
}
/** Yoast and Rank Math name their variables in their own way. */
const VARIABLES: Record<string, string> = { title: 'title', sitename: 'site', sitedesc: 'tagline', sep: 'sep', page: 'page', excerpt: 'excerpt', excerpt_only: 'excerpt', primary_category: 'category', category: 'category', name: 'author', date: 'date', currentyear: 'year' };
export const variables = (value: string): string => value.replace(/%%?([a-z_]+)(?:\([^)]*\))?%%?/gi, (_, name: string) => (VARIABLES[name.toLowerCase()] ? `%${VARIABLES[name.toLowerCase()]}%` : '')).replace(/\s+/g, ' ').trim();
/** Settings of the most common search plugins as the fields used here. */
export function seoFields(read: (key: string) => string, term: (id: string) => number | undefined): Record<string, unknown> {
  const robots = read('rank_math_robots');
  const phrases = (read('_yoast_wpseo_focuskw') || read('rank_math_focus_keyword')).split(',').map((item) => item.trim()).filter(Boolean);
  const fields: Record<string, unknown> = {
    seo_focus: phrases[0], seo_related: phrases.slice(1, 6).join(', '),
    seo_title: variables(read('_yoast_wpseo_title') || read('rank_math_title')), seo_description: variables(read('_yoast_wpseo_metadesc') || read('rank_math_description')),
    seo_social_title: variables(read('_yoast_wpseo_opengraph-title') || read('rank_math_facebook_title')), seo_social_description: variables(read('_yoast_wpseo_opengraph-description') || read('rank_math_facebook_description')),
    seo_noindex: read('_yoast_wpseo_meta-robots-noindex') === '1' || robots.includes('"noindex"'), seo_nofollow: read('_yoast_wpseo_meta-robots-nofollow') === '1' || robots.includes('"nofollow"'),
    seo_cornerstone: read('_yoast_wpseo_is_cornerstone') === '1' || read('rank_math_pillar_content') === 'on', seo_canonical: read('_yoast_wpseo_canonical') || read('rank_math_canonical_url'),
    seo_primary: term(read('_yoast_wpseo_primary_category') || read('rank_math_primary_category')),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
}

/** Longest download of one file, and how long those under way may run past the budget. */
const FILE_TIME = 90_000;
const GRACE = 30_000;

/** Runs work for a few items at a time. */
async function each<T>(items: T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: width }, async () => { for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item); }));
}

function readChannel(xml: string): any {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml.slice(0, 2000))) throw new JobStop('Plik zawiera niedozwolone deklaracje.');
  const channel = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false }).parse(xml)?.rss?.channel;
  if (!channel?.item && !channel?.['wp:category']) throw new JobStop('To nie jest plik eksportu WordPressa.');
  return channel;
}
/** Refuses files that cannot be imported before the work begins. */
export function checkFiles(xml: string, forms: string[]): void { readChannel(xml); forms.forEach(readForms); }

/**
 * Imports an export file (WXR). What was brought earlier is recognised and skipped, so a move that
 * was cut short continues when the same file is sent again.
 */
export async function importFile(xml: string, author: number, options: Options): Promise<Report> {
  const channel = readChannel(xml);
  await guard();
  const separate = (options.forms ?? []).flatMap(readForms);
  const report: Report = { posts: 0, pages: 0, terms: 0, comments: 0, files: 0, authors: 0, forms: 0, menus: 0, redirects: 0, skipped: 0, waiting: 0, problems: [], review: [] };
  const problem = (label: string, error: unknown): void => { if (report.problems.length < 30) report.problems.push(`${label}: ${t((error as Error).message)}`); };
  const roots = [...new Set([channel['wp:base_blog_url'], channel['wp:base_site_url'], channel.link].map((address) => text(address).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '')).filter(Boolean))];
  const items = list(channel.item);
  const kind = (item: any): string => text(item['wp:post_type']);
  const metaOf = (item: any): Map<string, string> => new Map(list(item['wp:postmeta']).map((entry) => [text(entry['wp:meta_key']), text(entry['wp:meta_value'])]));

  const media = new Map<string, Media>();
  const addresses = new Map<string, string>();
  const attached = new Map<string, string[]>();
  const attachments = items.filter((item) => kind(item) === 'attachment');
  for (const item of attachments) { const parent = text(item['wp:post_parent']); attached.set(parent, [...(attached.get(parent) ?? []), text(item['wp:post_id'])]); }
  const stem = (address: string): string => address.replace(/[?#].*$/, '').replace(/^https?:/, '').replace(/\.\w+$/, '');
  if (options.files) {
    const until = Date.now() + (options.budget ?? 180_000);
    await each(attachments, 4, async (item) => {
      const source = text(item['wp:attachment_url']);
      const started = Date.now();
      try {
        const earlier = await get<Media>('SELECT * FROM {media} WHERE source_url = ?', source);
        if (!earlier && Date.now() > until) { report.waiting++; return; }
        const name = decodeURIComponent(new URL(source).pathname.split('/').pop() ?? '');
        if (!earlier && !MIME[name.split('.').pop()!.toLowerCase()]) throw new Error('rodzaj pliku jest niedozwolony');
        const stored = earlier ?? (await storeFile(name, await download(source, 50 * 1048576, AbortSignal.timeout(Math.min(FILE_TIME, Math.max(1, until + GRACE - started)))), author, { title: plain(text(item.title)), alt: plain(metaOf(item).get('_wp_attachment_image_alt') ?? ''), caption: plain(text(item['excerpt:encoded'])), source_url: source }));
        if (!earlier) report.files++;
        media.set(text(item['wp:post_id']), stored);
        addresses.set(stem(source), mediaUrl(stored));
      } catch (error) {
        // One the budget has cut off gets a whole turn next time; one that is simply too slow does not.
        if (Date.now() >= until + GRACE && Date.now() - started < FILE_TIME) report.waiting++;
        else problem(source, error);
      }
    });
    // Entries come after their files, so that every picture in them already has its new address.
    if (report.waiting) return report;
  }

  const people = new Map<string, number>();
  if (options.authors) for (const person of list(channel['wp:author'])) {
    const [old, email, name] = [text(person['wp:author_login']), text(person['wp:author_email']), plain(text(person['wp:author_display_name']))];
    try {
      let id = (await get('SELECT id FROM {users} WHERE email = ?', email))?.id as number | undefined;
      if (!id) {
        const base = (old.normalize('NFKD').replace(/[^\w.@-]/g, '') || 'autor').slice(0, 50).padEnd(3, '0');
        let login = base;
        for (let suffix = 2; await get('SELECT 1 AS found FROM {users} WHERE login = ?', login); suffix++) login = `${base}-${suffix}`;
        // Nobody knows this password. The person sets their own one with "forgotten password".
        id = await saveUser({ login, email, name: name || old, role: 'author', password: randomBytes(24).toString('base64url') });
        report.authors++;
      }
      people.set(old, id);
    } catch (error) {
      problem(name || old, error);
    }
  }

  const known = new Map<string, number>();
  const numbers = new Map<string, number>();
  const moves: [string, string][] = [];
  const ensureTerm = async (name: string, slug: string, label: string, description = ''): Promise<number> => {
    const key = `${name}:${slug}`;
    if (!known.has(key)) {
      const readable = decodeURIComponent(slug);
      const found = await get('SELECT id FROM {terms} WHERE taxonomy = ? AND slug = ?', name, slugify(readable) || readable);
      if (!found) report.terms++;
      known.set(key, found?.id ?? (await saveTerm({ taxonomy: name, name: plain(label) || readable, slug: readable, description: plain(description) })));
    }
    return known.get(key)!;
  };
  const definitions = [
    ...list(channel['wp:category']).map((item) => ({ name: 'category', slug: text(item['wp:category_nicename']), label: text(item['wp:cat_name']), about: text(item['wp:category_description']), parent: text(item['wp:category_parent']), id: text(item['wp:term_id']) })),
    ...list(channel['wp:tag']).map((item) => ({ name: 'tag', slug: text(item['wp:tag_slug']), label: text(item['wp:tag_name']), about: text(item['wp:tag_description']), parent: '', id: text(item['wp:term_id']) })),
    ...list(channel['wp:term']).map((item) => { const name = text(item['wp:term_taxonomy']); return { name: TAXONOMIES[name] ?? name, slug: text(item['wp:term_slug']), label: text(item['wp:term_name']), about: text(item['wp:term_description']), parent: text(item['wp:term_parent']), id: text(item['wp:term_id']) }; }),
  ].filter((item) => item.slug && taxonomy(item.name));
  for (const item of definitions) {
    try { numbers.set(item.id, await ensureTerm(item.name, item.slug, item.label, item.about)); } catch (error) { problem(plain(item.label), error); }
  }
  for (const item of definitions) {
    const [id, parent] = [known.get(`${item.name}:${item.slug}`), known.get(`${item.name}:${item.parent}`)];
    const term = id ? await findTerm(id) : undefined;
    if (term && parent && parent !== id && !term.parent_id) await saveTerm({ ...term, parent_id: parent, seo: undefined }, id).catch((error) => problem(term.name, error));
    if (!term || !['category', 'tag'].includes(item.name)) continue;
    const trail = [item.slug];
    for (let above = item.parent; above && trail.length < 10 && item.name === 'category'; above = definitions.find((other) => other.name === item.name && other.slug === above)?.parent ?? '') trail.unshift(above);
    moves.push([`/${item.name}/${trail.join('/')}/`, termLink(term)]);
  }

  const withMedia = (html: string): string => html.replace(/(?:https?:)?\/\/(?:(?!&quot;|\\)[^\s"'<>)])+/g, (address) => {
    const file = stem(address);
    return addresses.get(file) ?? addresses.get(file.replace(/(-\d+x\d+|-scaled)$/, '')) ?? address;
  });
  const localise = (html: string): string => withMedia(html).replace(/(\shref=")([^"]+)"/g, (whole, before: string, address: string) => { const path = PATH.test(address) ? oldPath(address, roots) : null; return path === null || /^\/wp-(content|admin|includes)\//.test(path) ? whole : `${before}${path.replace(/&/g, '&amp;')}"`; });

  const forms = new Map<string, string>();
  const rough: string[] = [];
  const old: { source: string; keys: string[]; form: OldForm }[] = [
    ...items.filter((entry) => kind(entry) === 'wpcf7_contact_form' && text(entry['wp:status']) === 'publish').map((item) => {
      const data = metaOf(item);
      const label = plain(text(item.title)) || 'Formularz';
      const number = text(item['wp:post_id']);
      return { source: text(item.guid) || `contact-form-7:${number}`, keys: [number, (data.get('_hash') ?? '').slice(0, 7), `title:${label}`].filter(Boolean).map((key) => `contact-form-7:${key}`), form: readContactForm(label, data.get('_form') ?? '', data.get('_mail') ?? '') };
    }),
    ...separate.map(({ maker, id, form }) => ({ source: `${maker}:${roots[0] ?? ''}:${id}`, keys: id ? [`${maker}:${id}`] : [], form })),
    ...items.filter((item) => STATUSES[text(item['wp:status'])] && contentType(kind(item))).flatMap((item) => readElementorForms(metaOf(item).get('_elementor_data') ?? '').map(({ id, form }) => ({ source: `elementor:${roots[0] ?? ''}:${text(item['wp:post_id'])}:${id}`, keys: [`elementor:${text(item['wp:post_id'])}:${id}`], form }))),
  ];
  for (const { source, keys, form } of old) {
    if (!form.inputs.length) { problem(form.title, new Error('formularz nie ma pól, które potrafimy odczytać')); continue; }
    const { slug, made } = await keepForm(source, form);
    if (made) { report.forms++; rough.push(...form.lost.map((line) => `${form.title}: ${line}`)); }
    for (const key of keys) forms.set(key, slug);
  }
  const formOf = (id: string, maker: Maker): string | undefined => forms.get(`${maker}:${id}`) ?? (maker === 'contact-form-7' ? forms.get(`${maker}:${id.slice(0, 7)}`) : undefined);
  if (report.forms && !isActive('forms')) report.review.push(t('Włącz wtyczkę Formularze, aby przeniesione formularze pojawiły się na stronach.'));
  if (rough.length) report.review.push(t('Pola formularzy bez odpowiednika: {list}.', { list: rough.slice(0, 20).join(', ') }));

  const imported = new Map<string, number>();
  const unknown = new Map<string, number>();
  const absent = new Map<string, number>();
  for (const item of items) {
    const type = kind(item);
    if (['attachment', 'nav_menu_item', 'wpcf7_contact_form', 'wpforms'].includes(type)) continue;
    const old = text(item['wp:post_id']);
    const status = STATUSES[text(item['wp:status'])];
    const link = text(item.guid) || `${text(channel.link)}#${old}`;
    const earlier = await get("SELECT post_id FROM {post_meta} WHERE name = 'import_source' AND value = ?", JSON.stringify(link));
    if (earlier) imported.set(old, earlier.post_id);
    if (earlier || !status || !contentType(type)) {
      if (!earlier && status && !INTERNAL.test(type)) unknown.set(type, (unknown.get(type) ?? 0) + 1);
      report.skipped++;
      continue;
    }
    try {
      const chosen: Record<string, number[]> = {};
      for (const term of list(item.category)) {
        const name = TAXONOMIES[term['@domain']] ?? term['@domain'];
        if (name && taxonomy(name)) (chosen[name] ??= []).push(await ensureTerm(name, term['@nicename'], text(term)));
      }
      const data = metaOf(item);
      const own = [...data].filter(([key, value]) => /^[a-z][\w-]{0,60}$/i.test(key) && !/^(rank_math_|enclosure$|import_source$|seo_)/.test(key) && !/^(a|O|s):\d+:/.test(value));
      const pictures = (ids: string[]): Picture[] => (ids.length ? ids : (attached.get(old) ?? [])).flatMap((id) => {
        const stored = media.get(id);
        const source = attachments.find((entry) => text(entry['wp:post_id']) === id);
        const url = stored ? mediaUrl(stored) : text(source?.['wp:attachment_url']);
        return url && /\.(jpe?g|png|gif|webp|avif)$/i.test(url) ? [{ url, alt: stored?.alt ?? '', caption: stored?.caption ?? '' }] : [];
      });
      const html = convert(text(item['content:encoded']), { pictures, form: (id, title, maker) => formOf(id, maker) ?? forms.get(`${maker}:title:${plain(title)}`), missing: (name) => absent.set(name, (absent.get(name) ?? 0) + 1) });
      // Elementor keeps the place of a form apart from the text, so its forms close the page.
      const built = [...forms].filter(([key]) => key.startsWith(`elementor:${old}:`)).map(([, form]) => dynamic('form', { form })).join('\n');
      if (built) report.review.push(t('Formularz ze strony „{title}” jest na jej końcu. Przesuń go we właściwe miejsce.', { title: plain(text(item.title)) }));
      const date = text(item['wp:post_date_gmt']);
      const search = seoFields((key) => data.get(key) ?? '', (id) => numbers.get(id));
      const canonical = oldPath(String(search.seo_canonical ?? ''), roots);
      // An entry that names itself needs no such address here, and one that names another moves with it.
      if (canonical !== null) { if (canonical === oldPath(text(item.link), roots)) delete search.seo_canonical; else search.seo_canonical = canonical; }
      // An entry and its comments come together or not at all, and are marked until the last phase is done.
      await holdActions(() => transaction(async () => {
      const post = await savePost({
        type, status, title: plain(text(item.title)), slug: decodeURIComponent(text(item['wp:post_name'])), content: localise(built ? `${html}\n${built}` : html), excerpt: plain(text(item['excerpt:encoded'])),
        author_id: people.get(text(item['dc:creator'])) ?? author, featured_id: media.get(data.get('_thumbnail_id') ?? '')?.id ?? null, published_at: /^[1-9]/.test(date) ? new Date(`${date.replace(' ', 'T')}Z`).toISOString() : null,
        comments_open: Number(text(item['wp:comment_status']) === 'open'), sticky: Number(text(item['wp:is_sticky'])) || 0,
        password: text(item['wp:post_password']) || null, position: Number(text(item['wp:menu_order'])) || 0,
        meta: { ...Object.fromEntries(own), ...search, import_source: link, import_id: old, import_pending: true }, terms: chosen,
      }, undefined, author);
      imported.set(old, post.id);
      report[type === 'page' ? 'pages' : 'posts']++;
      const answers = new Map<string, number>();
      for (const comment of list(item['wp:comment'])) {
        const read = (name: string): string => text(comment[`wp:comment_${name}`]);
        if (!['', 'comment'].includes(read('type')) || !['0', '1'].includes(read('approved'))) continue;
        answers.set(read('id'), await insert('comments', {
          post_id: post.id, parent_id: answers.get(read('parent')) ?? null, user_id: null, author: plain(read('author')).slice(0, 100) || 'Anonim', email: read('author_email').slice(0, 190), url: '',
          content: plain(read('content')).slice(0, 10_000), status: read('approved') === '1' ? 'approved' : 'pending', created_at: new Date(`${read('date_gmt').replace(' ', 'T')}Z`).toISOString(),
        }));
        report.comments++;
      }
      }));
    } catch (error) {
      problem(plain(text(item.title)) || old, error);
    }
  }
  // Marked entries may also come from a run that was cut off, so this phase never depends on what happened just now.
  const pending = new Set((await all("SELECT post_id FROM {post_meta} WHERE name = 'import_pending'")).map((row) => row.post_id as number));
  const entries = items.flatMap((item) => { const id = imported.get(text(item['wp:post_id'])); return id && kind(item) !== 'attachment' ? [{ item, id }] : []; });
  const fresh = entries.filter(({ id }) => pending.has(id));
  for (const { item, id } of fresh) {
    const parent = imported.get(text(item['wp:post_parent']));
    if (parent) await savePost({ parent_id: parent }, id, author).catch((error) => problem(plain(text(item.title)), error));
  }
  // Pictures and forms that came only now are put into entries that were waiting for them.
  if (media.size || forms.size) for (const { item, id } of entries.filter((entry) => !pending.has(entry.id))) {
    const post = await findPost(id);
    const cover = media.get(metaOf(item).get('_thumbnail_id') ?? '')?.id;
    const content = post ? placeForms(withMedia(post.content), formOf) : '';
    if (post && (content !== post.content || (cover && !post.featured_id))) await savePost({ content, featured_id: post.featured_id ?? cover ?? null }, id, author).catch((error) => problem(post.title, error));
  }

  // Addresses are known only now, when every entry has its parent and its categories.
  for (const { item, id } of fresh) {
    const post = await findPost(id);
    const path = oldPath(text(item.link), roots);
    if (post?.status === 'publish' && path && !path.includes('?')) moves.push([path, await permalink(post)]);
  }
  const taken = new Set(moves.map(([, to]) => cleanPath(to)));
  const changed = moves.filter(([from, to]) => cleanPath(from) !== '/' && cleanPath(from) !== cleanPath(to) && !taken.has(cleanPath(from)));
  const goals = new Map(changed.map(([from, to]) => [cleanPath(from), to]));
  const goal = async (address: string): Promise<string | null> => {
    const number = /^\/\?(?:[^#]*&(?:amp;)?)?(?:p|page_id)=(\d+)/.exec(address)?.[1];
    if (number) { const post = await findPost(imported.get(number)); return post ? permalink(post) : null; }
    const [, path, rest] = /^([^?#]*)(.*)$/s.exec(address)!;
    return goals.has(cleanPath(path)) ? goals.get(cleanPath(path))! + rest : null;
  };
  if (fresh.length || report.terms) {
    const manual = new Set((await all('SELECT source FROM {redirects} WHERE auto = 0')).map((row) => cleanPath(row.source).toLowerCase()));
    const busy: string[] = [];
    const free: [string, string][] = [];
    for (const move of changed) { if (manual.has(cleanPath(move[0]).toLowerCase()) || (await isLive(move[0]))) busy.push(move[0]); else free.push(move); }
    await followMoves(free);
    report.redirects = free.length;
    if (busy.length) report.review.push(t('Adresy zajęte przez obecne treści albo przekierowania, więc zostały bez zmian: {list}.', { list: busy.slice(0, 20).join(', ') }));
    // Links inside of texts go straight to the new addresses instead of through a redirect.
    for (const { id } of fresh) {
      const post = await findPost(id);
      if (!post) continue;
      let content = post.content;
      for (const [whole, before, address] of post.content.matchAll(/(\shref=")(\/(?!\/)[^"]*)"/g)) { const next = await goal(address); if (next) content = content.replace(whole, () => `${before}${next}"`); }
      const canonical = String((await field('seo_canonical', post, '')) ?? '');
      const proper = canonical.startsWith('/') ? await goal(canonical) : null;
      if (content !== post.content || proper) await savePost({ content, ...(proper ? { meta: { seo_canonical: proper } } : {}) }, id, author).catch((error) => problem(post.title, error));
    }
  }
  const lost: string[] = [];
  report.menus = await importMenus(items.filter((item) => kind(item) === 'nav_menu_item'), metaOf, (type, id) => (type === 'post_type' ? imported.get(id) : numbers.get(id)), async (address) => { const path = oldPath(address, roots); return path === null ? address : ((await goal(path)) ?? path); }, lost);
  if (lost.length) report.review.push(t('Pozycje menu bez treści, do której prowadziły: {list}.', { list: lost.slice(0, 20).join(', ') }));
  for (const { id } of fresh) await run("DELETE FROM {post_meta} WHERE name = 'import_pending' AND post_id = ?", id);

  for (const [type, count] of unknown) report.review.push(t('Nieznany typ treści {type}: {count}. Utwórz go w Typach treści i zaimportuj plik ponownie.', { type, count }));
  if (absent.size) report.review.push(t('Elementy bez odpowiednika w Pressie: {list}.', { list: [...absent].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([name, count]) => `${name} (${count})`).join(', ') }));
  return report;
}
/** Whether something of this site already answers at a path. */
const isLive = (path: string): Promise<boolean> => withLanguage(splitPath(cleanPath(path)).language, true, async () => {
  const query = await resolve(new URL(`${encodeURI(cleanPath(path))}/`, new URL(siteAddress()).origin));
  return query.kind !== '404' && !query.redirect;
});
/** Address of an entry by the number it had in WordPress, for links such as `/?p=42`. */
export async function byOldNumber(number: string): Promise<string | null> {
  const row = await get("SELECT m.post_id FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id AND p.status = 'publish' WHERE m.name = 'import_id' AND m.value = ?", JSON.stringify(number));
  const post = row && (await findPost(row.post_id));
  return post ? permalink(post) : null;
}
/** Adds a form to those of the forms plugin, once for every form of the old site. */
const keepForm = (source: string, form: OldForm): Promise<{ slug: string; made: boolean }> => transaction(async () => {
  const ref = source.slice(-190);
  const earlier = await get("SELECT data FROM {plugin_records} WHERE plugin = 'import-wordpress' AND kind = 'form' AND ref = ?", ref);
  const settings = pluginSettings('forms');
  const present = (settings.forms as { title: string; slug: string }[]).map((item) => slugify(item.slug || item.title));
  const known = json<string>(earlier?.data, '');
  if (known && present.includes(known)) return { slug: known, made: false };
  // Room is left for the number, because identifiers have a greatest length.
  const base = slugify(form.title).slice(0, 160).replace(/-+$/, '') || 'formularz';
  let slug = base;
  for (let suffix = 2; present.includes(slug); suffix++) slug = `${base}-${suffix}`;
  const { lost: _, ...values } = form;
  await savePluginSettings('forms', { ...settings, forms: [...settings.forms, { ...values, slug, thanks: '' }] });
  if (earlier) await run("DELETE FROM {plugin_records} WHERE plugin = 'import-wordpress' AND kind = 'form' AND ref = ?", ref);
  await insert('plugin_records', { plugin: 'import-wordpress', kind: 'form', ref, data: JSON.stringify(slug), created_at: now() });
  return { slug, made: true };
}).catch(async (error) => { await loadOptions(); throw error; });
/** Records WordPress keeps for itself. */
const INTERNAL = /^(revision|custom_css|customize_changeset|oembed_cache|user_request|wp_|acf-|elementor_|e-|jp_|amp_)/;

/** Menus of the old site under their names; one that already exists here is left alone. */
async function importMenus(items: any[], metaOf: (item: any) => Map<string, string>, find: (type: string, id: string) => number | undefined, local: (address: string) => Promise<string>, lost: string[]): Promise<number> {
  const groups = new Map<string, any[]>();
  for (const item of items) for (const term of list(item.category)) if (term['@domain'] === 'nav_menu') groups.set(text(term), [...(groups.get(text(term)) ?? []), item]);
  const existing = new Map((await menus()).map((menu) => [menu.name, menu]));
  let made = 0;
  for (const [name, members] of groups) {
    const rows = members.map((item) => ({ item, id: text(item['wp:post_id']), data: metaOf(item), order: Number(text(item['wp:menu_order'])) || 0 })).sort((a, b) => a.order - b.order);
    const result: Record<string, unknown>[] = [];
    const add = async (parent: string, depth: number): Promise<void> => {
      for (const { item, id, data } of rows.filter((row) => (rows.some((other) => other.id === row.data.get('_menu_item_menu_item_parent')) ? row.data.get('_menu_item_menu_item_parent') : '0') === parent)) {
        const type = data.get('_menu_item_type') ?? '';
        const ref = type === 'custom' ? undefined : find(type, data.get('_menu_item_object_id') ?? '');
        const label = plain(text(item.title));
        const known = type === 'custom' || ref !== undefined;
        if (known) result.push({ kind: type === 'custom' ? 'url' : type === 'taxonomy' ? 'term' : 'post', ref: ref ?? null, url: type === 'custom' ? await local(data.get('_menu_item_url') ?? '') : '', label, blank: data.get('_menu_item_target') === '_blank', depth });
        else lost.push(label || `${plain(name)} (${id})`);
        if (depth < 20) await add(id, known ? depth + 1 : depth);
      }
    };
    await add('0', 0);
    if (!result.length) continue;
    const earlier = existing.get(plain(name).trim());
    if (earlier) {
      // A menu nobody has changed since gets the items that were missing; any other one is left alone.
      const key = (item: any): string => JSON.stringify([item.kind, item.ref, item.url, item.label, item.blank]);
      let at = 0;
      for (const item of result) if (at < earlier.items.length && key(item) === key(earlier.items[at])) at++;
      if (at < earlier.items.length || result.length === earlier.items.length) continue;
    }
    await saveMenu(plain(name), result, earlier?.id);
    made++;
  }
  return made;
}
