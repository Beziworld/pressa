import { XMLParser } from 'fast-xml-parser';
import { lookup } from 'node:dns/promises';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { get, insert } from '@/core/db';
import { mediaUrl, MIME, storeFile, type Media } from '@/core/media';
import { savePost, saveTerm, type Status } from '@/core/posts';
import { contentType, taxonomy } from '@/core/types';
import { t } from '@/core/i18n';
import { plain } from '@/core/util';

export interface Report { posts: number; pages: number; terms: number; comments: number; files: number; skipped: number; problems: string[] }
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
function open(address: URL, target: { address: string; family: number }): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const lookup: LookupFunction = (_, options, done) => (options.all ? done(null, [target]) : done(null, target.address, target.family));
    (address.protocol === 'https:' ? https : http).get(address, { lookup, agent: false, signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'Pressa' } }, resolve).on('error', reject);
  });
}
async function download(source: string, limit: number): Promise<Buffer> {
  let address = new URL(source);
  for (let hop = 0; hop < 4; hop++) {
    const target = await publicAddress(address);
    if (!target) throw new Error('adres jest niedozwolony');
    const response = await open(address, target);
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

/** Turns bare lines of the classic editor into paragraphs and drops block comments. */
export function toHtml(source: string): string {
  const blocks = source.includes('<!-- wp:');
  const html = source.replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n/g, '\n').trim();
  if (blocks || /<p[\s>]/.test(html)) return html;
  return html.split(/\n{2,}/).map((part) => (/^\s*<(h\d|ul|ol|div|figure|table|blockquote|pre|hr|iframe|section)/i.test(part) ? part : `<p>${part.trim().replace(/\n/g, '<br>')}</p>`)).join('\n');
}

/** Imports an export file (WXR). Entries imported earlier are recognised by their old address and skipped. */
export async function importFile(xml: string, author: number, withFiles: boolean): Promise<Report> {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml.slice(0, 2000))) throw new Error('Plik zawiera niedozwolone deklaracje.');
  const channel = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false }).parse(xml)?.rss?.channel;
  if (!channel?.item && !channel?.['wp:category']) throw new Error('To nie jest plik eksportu WordPressa.');
  const report: Report = { posts: 0, pages: 0, terms: 0, comments: 0, files: 0, skipped: 0, problems: [] };
  const problem = (label: string, error: unknown): void => { if (report.problems.length < 30) report.problems.push(`${label}: ${(error as Error).message}`); };

  const known = new Map<string, number>();
  const ensureTerm = async (name: string, slug: string, label: string, description = ''): Promise<number> => {
    const key = `${name}:${slug}`;
    if (!known.has(key)) {
      const found = await get('SELECT id FROM {terms} WHERE taxonomy = ? AND slug = ?', name, slug);
      if (!found) report.terms++;
      known.set(key, found?.id ?? (await saveTerm({ taxonomy: name, name: label || slug, slug, description })));
    }
    return known.get(key)!;
  };
  for (const item of list(channel['wp:category'])) await ensureTerm('category', text(item['wp:category_nicename']), text(item['wp:cat_name']), text(item['wp:category_description']));
  for (const item of list(channel['wp:tag'])) await ensureTerm('tag', text(item['wp:tag_slug']), text(item['wp:tag_name']), text(item['wp:tag_description']));

  const items = list(channel.item);
  const media = new Map<string, number>();
  const addresses = new Map<string, string>();
  if (withFiles) for (const item of items.filter((entry) => text(entry['wp:post_type']) === 'attachment')) {
    const source = text(item['wp:attachment_url']);
    try {
      const earlier = await get<Media>('SELECT * FROM {media} WHERE source_url = ?', source);
      const name = decodeURIComponent(new URL(source).pathname.split('/').pop() ?? '');
      if (!earlier && !MIME[name.split('.').pop()!.toLowerCase()]) throw new Error('rodzaj pliku jest niedozwolony');
      const stored = earlier ?? (await storeFile(name, await download(source, 50 * 1048576), author, { title: text(item.title), source_url: source }));
      if (!earlier) report.files++;
      media.set(text(item['wp:post_id']), stored.id);
      addresses.set(source.replace(/\.\w+$/, ''), mediaUrl(stored));
    } catch (error) {
      problem(source, error);
    }
  }
  const localise = (html: string): string => html.replace(/https?:\/\/[^\s"'<>)]+/g, (address) => addresses.get(address.replace(/\.\w+$/, '')) ?? addresses.get(address.replace(/(-\d+x\d+|-scaled)?\.\w+$/, '')) ?? address);

  const imported = new Map<string, number>();
  const parents: [number, string][] = [];
  for (const item of items) {
    const type = text(item['wp:post_type']);
    if (type === 'attachment') continue;
    const old = text(item['wp:post_id']);
    const status = STATUSES[text(item['wp:status'])];
    const link = text(item.guid) || `${text(channel.link)}#${old}`;
    const earlier = await get("SELECT post_id FROM {post_meta} WHERE name = 'import_source' AND value = ?", JSON.stringify(link));
    if (earlier) imported.set(old, earlier.post_id);
    if (earlier || !status || !contentType(type)) {
      report.skipped++;
      continue;
    }
    try {
      const chosen: Record<string, number[]> = {};
      for (const term of list(item.category)) {
        const name = TAXONOMIES[term['@domain']] ?? term['@domain'];
        if (name && taxonomy(name)) (chosen[name] ??= []).push(await ensureTerm(name, term['@nicename'], text(term)));
      }
      const fields: Record<string, unknown> = { import_source: link };
      let featured: number | null = null;
      for (const entry of list(item['wp:postmeta'])) {
        const key = text(entry['wp:meta_key']);
        const value = text(entry['wp:meta_value']);
        if (key === '_thumbnail_id') featured = media.get(value) ?? null;
        if (key === '_yoast_wpseo_title' && !value.includes('%%')) fields.seo_title = value;
        if (key === '_yoast_wpseo_metadesc') fields.seo_description = value;
        if (/^[a-z][\w-]{0,60}$/i.test(key) && !/^(a|O|s):\d+:/.test(value)) fields[key] = value;
      }
      const date = text(item['wp:post_date_gmt']);
      const post = await savePost({
        type, status, title: plain(text(item.title)), slug: decodeURIComponent(text(item['wp:post_name'])), content: localise(toHtml(text(item['content:encoded']))), excerpt: plain(text(item['excerpt:encoded'])),
        author_id: author, featured_id: featured, published_at: /^[1-9]/.test(date) ? new Date(`${date.replace(' ', 'T')}Z`).toISOString() : null,
        comments_open: Number(text(item['wp:comment_status']) === 'open'), sticky: Number(text(item['wp:is_sticky'])) || 0,
        password: text(item['wp:post_password']) || null, position: Number(text(item['wp:menu_order'])) || 0, meta: fields, terms: chosen,
      }, undefined, author);
      imported.set(old, post.id);
      if (Number(text(item['wp:post_parent']))) parents.push([post.id, text(item['wp:post_parent'])]);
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
    } catch (error) {
      problem(plain(text(item.title)) || old, error);
    }
  }
  for (const [id, parent] of parents) if (imported.has(parent)) await savePost({ parent_id: imported.get(parent) }, id, author).catch((error) => problem(`Strona ${id}`, error));
  return report;
}
