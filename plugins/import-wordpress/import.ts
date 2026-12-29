import { JobStop } from '@/core/queue';
import { XMLParser } from 'fast-xml-parser';
import { createHash, randomBytes } from 'node:crypto';
import { all, get, insert, json, now, run, transaction } from '@/core/db';
import { holdActions } from '@/core/hooks';
import { mediaUrl, MIME, storeFile, type Media } from '@/core/media';
import { menus, saveMenu } from '@/core/menus';
import { touchContent } from '@/core/page-cache';
import { field, findPost, findTerm, permalink, savePost, saveTerm, setMeta, termLink, type Post, type Status } from '@/core/posts';
import { download } from '@/core/outside';
import { cleanPath, followMoves, isEnd, saveRedirect } from '@/core/redirects';
import { contentType, taxonomy, type ContentType, type Taxonomy } from '@/core/types';
import { isLanguage, mainLanguage, siteLanguages, splitPath, t, withLanguage } from '@/core/i18n';
import { loadOptions, option, setOption, siteAddress } from '@/core/options';
import { isActive, pluginSettings, savePluginSettings } from '@/core/plugins';
import { resolve } from '@/core/query';
import { saveUser } from '@/core/users';
import { guard } from '@/core/archive';
import { plain, slugify } from '@/core/util';
import { groupsFromFile, groupsFromRows, holds, nameOf, toGroup, valuesOf, type OldField, type OldGroup } from './acf';
import { fromBakery, fromDivi, fromElementor, isBakery, isDivi, type Building } from './builders';
import { convert, dynamic, placeForms, type Picture } from './convert';
import { isMap, unserialize } from './php';
import type { Channel } from './sources';
import { readContactForm, readElementorForms, readForms, type Maker, type OldForm } from './forms';

/** `waiting` counts files left for the next run, and `review` tells what a person should look at. */
export interface Report {
  /** Types, groups of fields and redirects of plugins made on the way. */ types?: number;
  groups?: number;
  rules?: number;
  languages?: number;
  /** Old addresses with the new ones, for the comparison of both sites. */ pairs?: [string, string][];
  posts: number;
  pages: number;
  terms: number;
  comments: number;
  files: number;
  authors: number;
  forms: number;
  menus: number;
  redirects: number;
  skipped: number;
  updated?: number;
  waiting: number;
  problems: string[];
  review: string[];
}
export const list = (value: any): any[] => (value === undefined || value === '' ? [] : [value].flat());
export const text = (value: any): string => String(value && typeof value === 'object' ? (value['#text'] ?? '') : (value ?? ''));
export const STATUSES: Record<string, Status> = {
  publish: 'publish',
  draft: 'draft',
  pending: 'pending',
  private: 'private',
  future: 'future',
};
const TAXONOMIES: Record<string, string> = { category: 'category', post_tag: 'tag' };

/** What an export file may carry besides the entries, and how far a move has got. */
export interface Options {
  files: boolean;
  /** What to do with entries that have changed on the old site since they came: nothing, take those nobody has changed here, or take all. */
  update?: 'safe' | 'all';
  authors: boolean;
  /** Makes types of content, taxonomies and groups of fields that do not exist here yet. */ types?: boolean;
  /** Contents of the files form plugins export, because WordPress leaves their forms out. */ forms?: string[];
  /** Milliseconds for downloads in one go; a hosting cuts longer requests off. */ budget?: number;
}
const PATH = /^https?:\/\/[^/]+/i;
/** Path of an address of the old site without its folder, or null for an address elsewhere. */
export function oldPath(address: string, roots: string[]): string | null {
  const bare = address.replace(/&amp;/g, '&').replace(/^https?:\/\/(www\.)?/i, '');
  for (const root of roots)
    if (bare === root || bare.startsWith(`${root}/`) || bare.startsWith(`${root}?`) || bare.startsWith(`${root}#`))
      return bare.slice(root.length).replace(/^(?=[?#]|$)/, '/');
  return null;
}
/** Yoast and Rank Math name their variables in their own way. */
const VARIABLES: Record<string, string> = {
  title: 'title',
  sitename: 'site',
  sitedesc: 'tagline',
  sep: 'sep',
  page: 'page',
  excerpt: 'excerpt',
  excerpt_only: 'excerpt',
  primary_category: 'category',
  category: 'category',
  name: 'author',
  date: 'date',
  currentyear: 'year',
};
export const variables = (value: string): string =>
  value
    .replace(/%%?([a-z_]+)(?:\([^)]*\))?%%?/gi, (_, name: string) =>
      VARIABLES[name.toLowerCase()] ? `%${VARIABLES[name.toLowerCase()]}%` : '',
    )
    .replace(/\s+/g, ' ')
    .trim();
/** Settings of the most common search plugins as the fields used here. */
export function seoFields(read: (key: string) => string, term: (id: string) => number | undefined): Record<string, unknown> {
  const robots = read('rank_math_robots');
  const phrases = (read('_yoast_wpseo_focuskw') || read('rank_math_focus_keyword'))
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const fields: Record<string, unknown> = {
    seo_focus: phrases[0] || read('_seopress_analysis_target_kw').split(',')[0]?.trim(),
    seo_related: phrases.slice(1, 6).join(', '),
    seo_title: variables(
      read('_yoast_wpseo_title') ||
        read('rank_math_title') ||
        read('_seopress_titles_title') ||
        read('_aioseo_title') ||
        read('_aioseop_title'),
    ),
    seo_description: variables(
      read('_yoast_wpseo_metadesc') ||
        read('rank_math_description') ||
        read('_seopress_titles_desc') ||
        read('_aioseo_description') ||
        read('_aioseop_description'),
    ),
    seo_social_title: variables(
      read('_yoast_wpseo_opengraph-title') ||
        read('rank_math_facebook_title') ||
        read('_seopress_social_fb_title') ||
        read('_aioseo_og_title'),
    ),
    seo_social_description: variables(
      read('_yoast_wpseo_opengraph-description') ||
        read('rank_math_facebook_description') ||
        read('_seopress_social_fb_desc') ||
        read('_aioseo_og_description'),
    ),
    seo_noindex:
      read('_yoast_wpseo_meta-robots-noindex') === '1' ||
      robots.includes('"noindex"') ||
      read('_seopress_robots_index') === 'yes' ||
      read('_aioseop_noindex') === 'on',
    seo_nofollow:
      read('_yoast_wpseo_meta-robots-nofollow') === '1' ||
      robots.includes('"nofollow"') ||
      read('_seopress_robots_follow') === 'yes' ||
      read('_aioseop_nofollow') === 'on',
    seo_cornerstone: read('_yoast_wpseo_is_cornerstone') === '1' || read('rank_math_pillar_content') === 'on',
    seo_canonical:
      read('_yoast_wpseo_canonical') ||
      read('rank_math_canonical_url') ||
      read('_seopress_robots_canonical') ||
      read('_aioseop_custom_link'),
    seo_primary: term(read('_yoast_wpseo_primary_category') || read('rank_math_primary_category') || read('_seopress_robots_primary_cat')),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
}

/** Longest download of one file, and how long those under way may run past the budget. */
const FILE_TIME = 90_000;
const GRACE = 30_000;

/** Downloads a file and tries again at once after a fault, because most of them pass in a moment. */
async function fetchFile(source: string, signal: () => AbortSignal, until: number): Promise<Buffer> {
  for (let turn = 1; ; turn++)
    try {
      return await download(source, 50 * 1048576, signal());
    } catch (error) {
      // Only a busy server and a broken connection are worth another turn; a file that is not there will not appear a second later.
      const passing = /\b(429|5\d\d)\b/.test((error as Error).message) || typeof (error as { code?: unknown }).code === 'string';
      if (turn === 3 || Date.now() >= until || !passing) throw error;
      await new Promise((resolve) => {
        setTimeout(resolve, process.env.VITEST ? 0 : turn * 1000);
      });
    }
}

/** Which page builder has made an entry, if any. */
export const builderOf = (written: string, data: ReadonlyMap<string, string>): 'Elementor' | 'Divi' | 'WPBakery' | '' =>
  data.get('_elementor_edit_mode') === 'builder' || (!written.trim() && data.has('_elementor_data'))
    ? 'Elementor'
    : isDivi(written)
      ? 'Divi'
      : isBakery(written)
        ? 'WPBakery'
        : '';
/** Text of an entry for the conversion, whatever has laid it out. */
export function layOut(written: string, data: ReadonlyMap<string, string>, building: Building): string {
  const builder = builderOf(written, data);
  return (
    (builder === 'Elementor'
      ? fromElementor(data.get('_elementor_data') ?? '', building)
      : builder === 'Divi'
        ? fromDivi(written, building)
        : builder === 'WPBakery'
          ? fromBakery(written, building)
          : '') || written
  );
}

/** Runs work for a few items at a time. */
async function each<T>(items: T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: width }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

export function readChannel(xml: string | Channel): Channel {
  if (typeof xml !== 'string') return xml;
  if (/<!DOCTYPE|<!ENTITY/i.test(xml.slice(0, 2000))) throw new JobStop('Plik zawiera niedozwolone deklaracje.');
  const channel = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false }).parse(xml)?.rss?.channel;
  if (!channel?.item && !channel?.['wp:category']) throw new JobStop('To nie jest plik eksportu WordPressa.');
  return channel;
}
/** Files that may come next to an export: forms, groups of fields and lists of redirects. */
export interface Extras {
  forms: string[];
  groups: OldGroup[];
  rules: Rule[];
}
export interface Rule {
  source: string;
  target: string;
  code: number;
}
/** Redirects of the plugin Redirection (JSON or CSV) and of Yoast SEO Premium (CSV). */
export function readRules(source: string): Rule[] | null {
  const code = (value: unknown): number => ([301, 302, 307, 410, 451].includes(Number(value)) ? Number(value) : 301);
  if (/^\s*[[{]/.test(source)) {
    let data: any;
    try {
      data = JSON.parse(source);
    } catch {
      return null;
    }
    if (!Array.isArray(data?.redirects)) return null;
    // Rules with conditions, such as a browser or a language, have no counterpart.
    return data.redirects
      .filter((item: any) => item.enabled !== false && item.match_type === 'url' && ['url', 'error'].includes(item.action_type))
      .map((item: any) => ({
        source: item.regex ? star(String(item.url)) : String(item.url),
        target: item.action_type === 'error' ? '' : String(item.action_data?.url ?? ''),
        code: item.action_type === 'error' ? (Number(item.action_code) === 451 ? 451 : 410) : code(item.action_code),
      }))
      .filter((rule: Rule) => rule.source && (rule.target || isEnd(rule.code)));
  }
  const lines = source
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  const cells = (line: string): string[] =>
    [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((match) => (match[1] ?? match[2] ?? '').replace(/""/g, '"').trim());
  const head = cells(lines[0] ?? '').map((name) => name.toLowerCase());
  const place = (...names: string[]): number => head.findIndex((name) => names.includes(name));
  const [from, to, kind, regex] = [
    place('source', 'origin', 'old url'),
    place('target', 'new url'),
    place('code', 'type', 'http code'),
    place('regex', 'format'),
  ];
  if (from < 0 || to < 0) return null;
  return lines
    .slice(1)
    .map(cells)
    .map((row) => ({
      source: ['1', 'true', 'regex'].includes((row[regex] ?? '').toLowerCase()) ? star(row[from]) : (row[from] ?? ''),
      target: row[to] ?? '',
      code: code(row[kind]),
    }))
    .filter((rule) => rule.source && (rule.target || isEnd(rule.code)));
}
/** The most common expressions only say "everything that begins like this"; others are left for a person. */
const star = (pattern: string): string => {
  const simple = /^\^?(\/[\w/.-]*?)\/?(?:\(?\.\*\)?|\(\.\*\))\$?$/.exec(pattern.replace(/\\\//g, '/'));
  return simple ? `${simple[1]}/*` : /^\^?\/[\w/.-]*\/?\$?$/.test(pattern) ? pattern.replace(/^\^|\$$/g, '') : '';
};
/** Sorts files that came with an export by what is in them. */
export function sortExtras(files: string[]): Extras {
  const result: Extras = { forms: [], groups: [], rules: [] };
  for (const file of files) {
    const groups = groupsFromFile(file);
    if (groups) {
      result.groups.push(...groups);
      continue;
    }
    const rules = readRules(file);
    if (rules) {
      result.rules.push(...rules);
      continue;
    }
    readForms(file);
    result.forms.push(file);
  }
  return result;
}
/** Refuses files that cannot be imported before the work begins. */
export function checkFiles(xml: string, extra: string[]): void {
  readChannel(xml);
  sortExtras(extra);
}

/**
 * Imports an export file (WXR). What was brought earlier is recognised and skipped, so a move that
 * was cut short continues when the same file is sent again.
 */
export async function importFile(xml: string | Channel, author: number, options: Options): Promise<Report> {
  const channel = readChannel(xml);
  await guard();
  const extras = sortExtras(options.forms ?? []);
  const separate = extras.forms.flatMap(readForms);
  const report: Report = {
    posts: 0,
    pages: 0,
    terms: 0,
    comments: 0,
    files: 0,
    authors: 0,
    forms: 0,
    menus: 0,
    redirects: 0,
    skipped: 0,
    waiting: 0,
    problems: [],
    review: [],
  };
  const problem = (label: string, error: unknown): void => {
    if (report.problems.length < 30) report.problems.push(`${label}: ${t((error as Error).message)}`);
  };
  const roots = [
    ...new Set(
      [channel['wp:base_blog_url'], channel['wp:base_site_url'], channel.link]
        .map((address) =>
          text(address)
            .replace(/^https?:\/\/(www\.)?/i, '')
            .replace(/\/+$/, ''),
        )
        .filter(Boolean),
    ),
  ];
  const items = list(channel.item);
  const kind = (item: any): string => text(item['wp:post_type']);
  const metaOf = (item: any): Map<string, string> =>
    new Map(list(item['wp:postmeta']).map((entry) => [text(entry['wp:meta_key']), text(entry['wp:meta_value'])]));

  /** Types and taxonomies of the old site under the names they have here. */
  const typeNames = new Map<string, string>();
  const typeName = (old: string): string => typeNames.get(old) ?? old;
  const kinds = new Map<string, string>(Object.entries(TAXONOMIES));
  const groupName = (old: string): string => kinds.get(old) ?? old;
  if (options.types) {
    const made = await makeTypes(
      items.filter((item) => STATUSES[text(item['wp:status'])]),
      list(channel['wp:term']),
      kind,
      roots,
      typeNames,
      kinds,
    );
    if (made) report.types = made;
  }
  const given = extras.groups.flatMap((group) => group.fields.map((item) => item.name));
  const groups = [
    ...extras.groups,
    // Definitions worked out from values step back before those that came in a file.
    ...((channel['pressa:fields'] ?? []) as OldGroup[]).map((group) => ({
      ...group,
      fields: group.fields.filter((item) => !given.includes(item.name)),
    })),
    ...groupsFromRows(
      items
        .filter((item) => /^acf-field/.test(kind(item)))
        .map((item) => ({
          id: text(item['wp:post_id']),
          parent: text(item['wp:post_parent']),
          type: kind(item),
          title: plain(text(item.title)),
          key: text(item['wp:post_name']),
          name: text(item['excerpt:encoded']),
          order: Number(text(item['wp:menu_order'])) || 0,
          content: text(item['content:encoded']),
        })),
    ),
  ];
  if (options.types) {
    const made = await makeGroups(groups, typeName);
    if (made) report.groups = made;
  }
  const allFields = groups.flatMap((group) => group.fields);
  // Values are read for the groups of the type, so that two groups may hold a field of the same name.
  const fieldsFor = (type: string): OldField[] =>
    groups
      .filter(
        (group) =>
          !group.location.length ||
          group.location.some((rules) =>
            rules.some((rule) =>
              rule.param === 'post_type'
                ? rule.value === type
                : type === 'page'
                  ? /^page/.test(rule.param)
                  : type === 'post' && /^post/.test(rule.param),
            ),
          ),
      )
      .flatMap((group) => group.fields);

  const media = new Map<string, Media>();
  const addresses = new Map<string, string>();
  const attached = new Map<string, string[]>();
  const attachments = items.filter((item) => kind(item) === 'attachment');
  for (const item of attachments) {
    const parent = text(item['wp:post_parent']);
    attached.set(parent, [...(attached.get(parent) ?? []), text(item['wp:post_id'])]);
  }
  const stem = (address: string): string =>
    address
      .replace(/[?#].*$/, '')
      .replace(/^https?:/, '')
      .replace(/\.\w+$/, '');
  if (options.files) {
    const until = Date.now() + (options.budget ?? 180_000);
    await each(attachments, 4, async (item) => {
      const source = text(item['wp:attachment_url']);
      const started = Date.now();
      try {
        const earlier = await get<Media>('SELECT * FROM {media} WHERE source_url = ?', source);
        if (!earlier && Date.now() > until) {
          report.waiting++;
          return;
        }
        const name = decodeURIComponent(new URL(source).pathname.split('/').pop() ?? '');
        if (!earlier && !MIME[name.split('.').pop()!.toLowerCase()]) throw new Error('rodzaj pliku jest niedozwolony');
        const stored =
          earlier ??
          (await storeFile(
            name,
            await fetchFile(source, () => AbortSignal.timeout(Math.min(FILE_TIME, Math.max(1, until + GRACE - Date.now()))), until),
            author,
            {
              title: plain(text(item.title)),
              alt: plain(metaOf(item).get('_wp_attachment_image_alt') ?? ''),
              caption: plain(text(item['excerpt:encoded'])),
              source_url: source,
            },
          ));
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
  if (options.authors)
    for (const person of list(channel['wp:author'])) {
      const [old, email, name] = [
        text(person['wp:author_login']),
        text(person['wp:author_email']),
        plain(text(person['wp:author_display_name'])),
      ];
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
  const termGroups = new Map<string, number>();
  const ensureTerm = async (
    name: string,
    slug: string,
    label: string,
    description = '',
    partner?: { code: string; group: string },
  ): Promise<number> => {
    const key = `${name}:${slug}`;
    if (!known.has(key)) {
      const readable = decodeURIComponent(slug);
      const found = await get('SELECT id FROM {terms} WHERE taxonomy = ? AND slug = ?', name, slugify(readable) || readable);
      if (!found) report.terms++;
      const code = partner && siteLanguages().includes(partner.code) ? partner.code : undefined;
      const first = partner ? termGroups.get(partner.group) : undefined;
      const id =
        found?.id ??
        (await saveTerm({
          taxonomy: name,
          name: plain(label) || readable,
          slug: readable,
          description: plain(description),
          ...(code ? { language: code, translates: first ?? null } : {}),
        }));
      if (partner && !first) termGroups.set(partner.group, id);
      known.set(key, id);
    }
    return known.get(key)!;
  };
  /** Versions of one entry or term in several languages, as Polylang keeps them: the language and the numbers. */
  const partners = (name: string): Map<string, { code: string; group: string }> =>
    new Map(
      list(channel['wp:term'])
        .filter((item) => text(item['wp:term_taxonomy']) === name)
        .flatMap((item) => {
          const data = unserialize(text(item['wp:term_description']));
          return isMap(data)
            ? Object.entries(data)
                .filter(([code, id]) => isLanguage(code.slice(0, 2)) && Number(id) > 0)
                .map(([code, id]) => [String(id), { code: code.slice(0, 2), group: text(item['wp:term_slug']) }] as const)
            : [];
        }),
    );
  const [postPartners, termPartners] = [partners('post_translations'), partners('term_translations')];
  const spoken = new Set(
    [...postPartners.values(), ...termPartners.values()]
      .map((item) => item.code)
      .concat(
        items.flatMap((item) =>
          list(item.category)
            .filter((term) => term['@domain'] === 'language')
            .map((term) => String(term['@nicename']).slice(0, 2)),
        ),
      )
      .filter(isLanguage),
  );
  const fresh_ = [...spoken].filter((code) => !siteLanguages().includes(code));
  if (options.types && spoken.size > 1 && fresh_.length) {
    await setOption('languages', [...option('languages'), ...fresh_]);
    report.languages = fresh_.length;
  }
  const speaks = (code: string | undefined): string | undefined => (code && siteLanguages().includes(code) ? code : undefined);
  const definitions = [
    ...list(channel['wp:category']).map((item) => ({
      name: 'category',
      slug: text(item['wp:category_nicename']),
      label: text(item['wp:cat_name']),
      about: text(item['wp:category_description']),
      parent: text(item['wp:category_parent']),
      id: text(item['wp:term_id']),
    })),
    ...list(channel['wp:tag']).map((item) => ({
      name: 'tag',
      slug: text(item['wp:tag_slug']),
      label: text(item['wp:tag_name']),
      about: text(item['wp:tag_description']),
      parent: '',
      id: text(item['wp:term_id']),
    })),
    ...list(channel['wp:term']).map((item) => {
      const name = text(item['wp:term_taxonomy']);
      return {
        name: groupName(name),
        slug: text(item['wp:term_slug']),
        label: text(item['wp:term_name']),
        about: text(item['wp:term_description']),
        parent: text(item['wp:term_parent']),
        id: text(item['wp:term_id']),
      };
    }),
  ].filter((item) => item.slug && taxonomy(item.name));
  for (const item of definitions) {
    try {
      numbers.set(item.id, await ensureTerm(item.name, item.slug, item.label, item.about, termPartners.get(item.id)));
    } catch (error) {
      problem(plain(item.label), error);
    }
  }
  for (const item of definitions) {
    const [id, parent] = [known.get(`${item.name}:${item.slug}`), known.get(`${item.name}:${item.parent}`)];
    const term = id ? await findTerm(id) : undefined;
    if (term && parent && parent !== id && !term.parent_id)
      await saveTerm({ ...term, parent_id: parent, seo: undefined }, id).catch((error) => problem(term.name, error));
    if (!term || !['category', 'tag'].includes(item.name)) continue;
    const trail = [item.slug];
    for (
      let above = item.parent;
      above && trail.length < 10 && item.name === 'category';
      above = definitions.find((other) => other.name === item.name && other.slug === above)?.parent ?? ''
    )
      trail.unshift(above);
    moves.push([`/${item.name}/${trail.join('/')}/`, termLink(term)]);
  }

  const withMedia = (html: string): string =>
    html.replace(/(?:https?:)?\/\/(?:(?!&quot;|\\)[^\s"'<>)])+/g, (address) => {
      const file = stem(address);
      return addresses.get(file) ?? addresses.get(file.replace(/(-\d+x\d+|-scaled)$/, '')) ?? address;
    });
  const localise = (html: string): string =>
    withMedia(html).replace(/(\shref=")([^"]+)"/g, (whole, before: string, address: string) => {
      const path = PATH.test(address) ? oldPath(address, roots) : null;
      return path === null || /^\/wp-(content|admin|includes)\//.test(path) ? whole : `${before}${path.replace(/&/g, '&amp;')}"`;
    });

  const forms = new Map<string, string>();
  const rough: string[] = [];
  const old: { source: string; keys: string[]; form: OldForm }[] = [
    ...items
      .filter((entry) => kind(entry) === 'wpcf7_contact_form' && text(entry['wp:status']) === 'publish')
      .map((item) => {
        const data = metaOf(item);
        const label = plain(text(item.title)) || 'Formularz';
        const number = text(item['wp:post_id']);
        return {
          source: text(item.guid) || `contact-form-7:${number}`,
          keys: [number, (data.get('_hash') ?? '').slice(0, 7), `title:${label}`].filter(Boolean).map((key) => `contact-form-7:${key}`),
          form: readContactForm(label, data.get('_form') ?? '', data.get('_mail') ?? ''),
        };
      }),
    ...separate.map(({ maker, id, form }) => ({ source: `${maker}:${roots[0] ?? ''}:${id}`, keys: id ? [`${maker}:${id}`] : [], form })),
    ...items
      .filter((item) => STATUSES[text(item['wp:status'])] && contentType(kind(item)))
      .flatMap((item) =>
        readElementorForms(metaOf(item).get('_elementor_data') ?? '').map(({ id, form }) => ({
          source: `elementor:${roots[0] ?? ''}:${text(item['wp:post_id'])}:${id}`,
          keys: [`elementor:${text(item['wp:post_id'])}:${id}`],
          form,
        })),
      ),
  ];
  for (const { source, keys, form } of old) {
    if (!form.inputs.length) {
      problem(form.title, new Error('formularz nie ma pól, które potrafimy odczytać'));
      continue;
    }
    const { slug, made } = await keepForm(source, form);
    if (made) {
      report.forms++;
      rough.push(...form.lost.map((line) => `${form.title}: ${line}`));
    }
    for (const key of keys) forms.set(key, slug);
  }
  const formOf = (id: string, maker: Maker): string | undefined =>
    forms.get(`${maker}:${id}`) ?? (maker === 'contact-form-7' ? forms.get(`${maker}:${id.slice(0, 7)}`) : undefined);
  if (report.forms && !isActive('forms'))
    report.review.push(t('Włącz wtyczkę Formularze, aby przeniesione formularze pojawiły się na stronach.'));
  if (rough.length) report.review.push(t('Pola formularzy bez odpowiednika: {list}.', { list: rough.slice(0, 20).join(', ') }));

  const imported = new Map<string, number>();
  const versionGroups = new Map<string, number>();
  const before = await broughtBefore(roots);
  const both: string[] = [];
  const unknown = new Map<string, number>();
  const absent = new Map<string, number>();
  for (const item of items) {
    const type = kind(item);
    if (['attachment', 'nav_menu_item', 'wpcf7_contact_form', 'wpforms', 'acf-field', 'acf-field-group'].includes(type)) continue;
    const here = typeName(type);
    const old = text(item['wp:post_id']);
    const status = STATUSES[text(item['wp:status'])];
    const link = text(item.guid) || `${text(channel.link)}#${old}`;
    const earlier = before.find(link, old);
    if (earlier) imported.set(old, earlier.id);
    const change = earlier && options.update && status ? changeOf(item, earlier) : 'none';
    if (change === 'both' && options.update === 'safe') both.push(plain(text(item.title)) || old);
    const renew = earlier && (change === 'there' || (change === 'both' && options.update === 'all')) ? earlier : undefined;
    if ((earlier && !renew) || !status || !contentType(here)) {
      if (!earlier && status && !INTERNAL.test(type)) unknown.set(type, (unknown.get(type) ?? 0) + 1);
      report.skipped++;
      continue;
    }
    try {
      const chosen: Record<string, number[]> = {};
      for (const term of list(item.category)) {
        const name = groupName(term['@domain']);
        if (name && taxonomy(name)) (chosen[name] ??= []).push(await ensureTerm(name, term['@nicename'], text(term)));
      }
      const data = metaOf(item);
      const own = [...data].filter(
        ([key, value]) =>
          /^[a-z][\w-]{0,60}$/i.test(key) &&
          !/^(rank_math_|enclosure$|import_source$|seo_)/.test(key) &&
          !/^(a|O|s):\d+:/.test(value) &&
          !holds(allFields, key),
      );
      const pictures = (ids: string[]): Picture[] =>
        (ids.length ? ids : (attached.get(old) ?? [])).flatMap((id) => {
          const stored = media.get(id);
          const source = attachments.find((entry) => text(entry['wp:post_id']) === id);
          const url = stored ? mediaUrl(stored) : text(source?.['wp:attachment_url']);
          return url && /\.(jpe?g|png|gif|webp|avif)$/i.test(url) ? [{ url, alt: stored?.alt ?? '', caption: stored?.caption ?? '' }] : [];
        });
      const placed = new Set<string>();
      const building: Building = {
        picture: (id) => {
          const [one] = id ? pictures([id]) : [];
          return one && { url: one.url, alt: one.alt };
        },
        form: (id) => {
          const slug = forms.get(`elementor:${old}:${id}`);
          if (slug) placed.add(slug);
          return slug && dynamic('form', { form: slug });
        },
        missing: (name) => absent.set(name, (absent.get(name) ?? 0) + 1),
      };
      const written = text(item['content:encoded']);
      const html = convert(layOut(written, data, building), {
        pictures,
        form: (id, title, maker) => formOf(id, maker) ?? forms.get(`${maker}:title:${plain(title)}`),
        missing: (name) => absent.set(name, (absent.get(name) ?? 0) + 1),
      });
      // Elementor keeps the place of a form apart from the text, so its forms close the page.
      const built = [...forms]
        .filter(([key, form]) => key.startsWith(`elementor:${old}:`) && !placed.has(form))
        .map(([, form]) => dynamic('form', { form }))
        .join('\n');
      if (built)
        report.review.push(
          t('Formularz ze strony „{title}” jest na jej końcu. Przesuń go we właściwe miejsce.', { title: plain(text(item.title)) }),
        );
      const date = text(item['wp:post_date_gmt']);
      const search = seoFields(
        (key) => data.get(key) ?? '',
        (id) => numbers.get(id),
      );
      const canonical = oldPath(String(search.seo_canonical ?? ''), roots);
      // An entry that names itself needs no such address here, and one that names another moves with it.
      if (canonical !== null) {
        if (canonical === oldPath(text(item.link), roots)) delete search.seo_canonical;
        else search.seo_canonical = canonical;
      }
      // An entry and its comments come together or not at all, and are marked until the last phase is done.
      const mark = (domain: string): string => String(list(item.category).find((term) => term['@domain'] === domain)?.['@nicename'] ?? '');
      const partner =
        postPartners.get(old) ?? (mark('language') ? { code: mark('language').slice(0, 2), group: mark('post_translations') } : undefined);
      const code = speaks(partner?.code);
      await holdActions(() =>
        transaction(async () => {
          const post = await savePost(
            {
              type: here,
              status,
              title: plain(text(item.title)),
              slug: decodeURIComponent(text(item['wp:post_name'])),
              content: localise(built ? `${html}\n${built}` : html),
              excerpt: plain(text(item['excerpt:encoded'])),
              ...(renew ? {} : { author_id: people.get(text(item['dc:creator'])) ?? author }),
              featured_id: media.get(data.get('_thumbnail_id') ?? '')?.id ?? null,
              published_at: /^[1-9]/.test(date) ? new Date(`${date.replace(' ', 'T')}Z`).toISOString() : null,
              comments_open: Number(text(item['wp:comment_status']) === 'open'),
              sticky: Number(text(item['wp:is_sticky'])) || 0,
              password: text(item['wp:post_password']) || null,
              position: Number(text(item['wp:menu_order'])) || 0,
              meta: {
                ...Object.fromEntries(own),
                ...search,
                import_source: link,
                import_id: old,
                import_pending: true,
                import_change: markOf(item),
                // Entries that move are no news, so nobody hears of them in social media.
                ...(renew ? {} : { social_to: [] }),
              },
              terms: chosen,
              ...(code
                ? {
                    language: code,
                    ...(partner?.group && versionGroups.has(partner.group) ? { translates: versionGroups.get(partner.group) } : {}),
                  }
                : {}),
            },
            renew?.id,
            author,
          );
          if (renew) {
            report.updated = (report.updated ?? 0) + 1;
            return;
          }
          imported.set(old, post.id);
          if (partner && !versionGroups.has(partner.group)) versionGroups.set(partner.group, post.id);
          report[type === 'page' ? 'pages' : 'posts']++;
          const answers = new Map<string, number>();
          for (const comment of list(item['wp:comment'])) {
            const read = (name: string): string => text(comment[`wp:comment_${name}`]);
            if (!['', 'comment'].includes(read('type')) || !['0', '1'].includes(read('approved'))) continue;
            answers.set(
              read('id'),
              await insert('comments', {
                post_id: post.id,
                parent_id: answers.get(read('parent')) ?? null,
                user_id: null,
                author: plain(read('author')).slice(0, 100) || 'Anonim',
                email: read('author_email').slice(0, 190),
                url: '',
                content: plain(read('content')).slice(0, 10_000),
                status: read('approved') === '1' ? 'approved' : 'pending',
                created_at: new Date(`${read('date_gmt').replace(' ', 'T')}Z`).toISOString(),
              }),
            );
            report.comments++;
          }
        }),
      );
    } catch (error) {
      problem(plain(text(item.title)) || old, error);
    }
  }
  // Marked entries may also come from a run that was cut off, so this phase never depends on what happened just now.
  const pending = new Set((await all("SELECT post_id FROM {post_meta} WHERE name = 'import_pending'")).map((row) => row.post_id as number));
  const entries = items.flatMap((item) => {
    const id = imported.get(text(item['wp:post_id']));
    return id && kind(item) !== 'attachment' ? [{ item, id }] : [];
  });
  const fresh = entries.filter(({ id }) => pending.has(id));
  for (const { item, id } of fresh) {
    const parent = imported.get(text(item['wp:post_parent']));
    if (parent) await savePost({ parent_id: parent }, id, author).catch((error) => problem(plain(text(item.title)), error));
  }
  // Fields may point at entries that came later than their own, so they wait until everything is here.
  const look = {
    media: (id: string) => media.get(id)?.id,
    post: (id: string) => imported.get(id),
    term: (id: string) => numbers.get(id),
    html: (source: string) => localise(convert(source)),
  };
  if (groups.length)
    for (const { item, id } of fresh) {
      const values = valuesOf(fieldsFor(kind(item)), metaOf(item), look);
      if (Object.keys(values).length)
        await savePost({ meta: values }, id, author).catch((error) => problem(plain(text(item.title)), error));
    }
  const settled: number[] = [];
  // Pictures and forms that came only now are put into entries that were waiting for them.
  if (media.size || forms.size)
    for (const { item, id } of entries.filter((entry) => !pending.has(entry.id))) {
      const post = await findPost(id);
      const cover = media.get(metaOf(item).get('_thumbnail_id') ?? '')?.id;
      const content = post ? placeForms(withMedia(post.content), formOf) : '';
      if (post && (content !== post.content || (cover && !post.featured_id))) {
        if (before.touched(post)) settled.push(id);
        await savePost({ content, featured_id: post.featured_id ?? cover ?? null }, id, author).catch((error) =>
          problem(post.title, error),
        );
      }
    }

  // Addresses are known only now, when every entry has its parent and its categories.
  for (const { item, id } of fresh) {
    const post = await findPost(id);
    const path = oldPath(text(item.link), roots);
    if (post?.status === 'publish' && path && !path.includes('?')) moves.push([path, await permalink(post)]);
  }
  report.pairs = [];
  for (const { item, id } of entries) {
    const post = await findPost(id);
    if (post?.status === 'publish' && report.pairs.length < 3000 && /^https?:/.test(text(item.link)))
      report.pairs.push([text(item.link), await permalink(post)]);
  }
  const taken = new Set(moves.map(([, to]) => cleanPath(to)));
  const changed = moves.filter(([from, to]) => cleanPath(from) !== '/' && cleanPath(from) !== cleanPath(to) && !taken.has(cleanPath(from)));
  const goals = new Map(changed.map(([from, to]) => [cleanPath(from), to]));
  const goal = async (address: string): Promise<string | null> => {
    const number = /^\/\?(?:[^#]*&(?:amp;)?)?(?:p|page_id)=(\d+)/.exec(address)?.[1];
    if (number) {
      const post = await findPost(imported.get(number));
      return post ? permalink(post) : null;
    }
    const [, path, rest] = /^([^?#]*)(.*)$/s.exec(address)!;
    return goals.has(cleanPath(path)) ? goals.get(cleanPath(path))! + rest : null;
  };
  if (fresh.length || report.terms) {
    const manual = new Set((await all('SELECT source FROM {redirects} WHERE auto = 0')).map((row) => cleanPath(row.source).toLowerCase()));
    const busy: string[] = [];
    const free: [string, string][] = [];
    for (const move of changed) {
      if (manual.has(cleanPath(move[0]).toLowerCase()) || (await isLive(move[0]))) busy.push(move[0]);
      else free.push(move);
    }
    await followMoves(free);
    report.redirects = free.length;
    if (busy.length)
      report.review.push(
        t('Adresy zajęte przez obecne treści albo przekierowania, więc zostały bez zmian: {list}.', { list: busy.slice(0, 20).join(', ') }),
      );
    // Links inside of texts go straight to the new addresses instead of through a redirect.
    for (const { id } of fresh) {
      const post = await findPost(id);
      if (!post) continue;
      let content = post.content;
      for (const [whole, before, address] of post.content.matchAll(/(\shref=")(\/(?!\/)[^"]*)"/g)) {
        const next = await goal(address);
        if (next) content = content.replace(whole, () => `${before}${next}"`);
      }
      const canonical = String((await field('seo_canonical', post, '')) ?? '');
      const proper = canonical.startsWith('/') ? await goal(canonical) : null;
      if (content !== post.content || proper)
        await savePost({ content, ...(proper ? { meta: { seo_canonical: proper } } : {}) }, id, author).catch((error) =>
          problem(post.title, error),
        );
    }
  }
  if (extras.rules.length) {
    let made = 0;
    for (const rule of extras.rules) {
      const from = oldPath(rule.source, roots) ?? rule.source;
      const to = oldPath(rule.target, roots) ?? rule.target;
      if (!from.startsWith('/')) continue;
      try {
        await saveRedirect({ source: from, target: isEnd(rule.code) ? '' : ((await goal(to)) ?? to), code: rule.code }, undefined, true);
        made++;
      } catch {
        /* the address is taken or leads to itself */
      }
    }
    report.rules = made;
    if (made) await touchContent();
    if (made < extras.rules.length)
      report.review.push(
        t('Przekierowania wtyczek, których nie dało się przenieść: {count}. Najczęściej to wyrażenia regularne albo adresy już zajęte.', {
          count: extras.rules.length - made,
        }),
      );
  }
  const lost: string[] = [];
  report.menus = await importMenus(
    items.filter((item) => kind(item) === 'nav_menu_item'),
    metaOf,
    (type, id) => (type === 'post_type' ? imported.get(id) : numbers.get(id)),
    async (address) => {
      const path = oldPath(address, roots);
      return path === null ? address : ((await goal(path)) ?? path);
    },
    lost,
  );
  if (lost.length) report.review.push(t('Pozycje menu bez treści, do której prowadziły: {list}.', { list: lost.slice(0, 20).join(', ') }));
  // The moment of the last save here tells a later run whether somebody has changed the entry since.
  for (const id of new Set([...fresh.map((entry) => entry.id), ...settled])) {
    const post = await findPost(id);
    if (post) await setMeta(id, 'import_touched', post.updated_at);
    await run("DELETE FROM {post_meta} WHERE name = 'import_pending' AND post_id = ?", id);
  }
  if (both.length)
    report.review.push(
      t('Zmienione i tu, i na starej stronie, więc zostawiliśmy Twoją wersję: {list}.', { list: both.slice(0, 20).join(', ') }),
    );

  for (const [type, count] of unknown)
    report.review.push(t('Nieznany typ treści {type}: {count}. Utwórz go w Typach treści i zaimportuj plik ponownie.', { type, count }));
  if (absent.size)
    report.review.push(
      t('Elementy bez odpowiednika w Pressie: {list}.', {
        list: [...absent]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 20)
          .map(([name, count]) => `${name} (${count})`)
          .join(', '),
      }),
    );
  return report;
}
/** An entry an earlier import has brought. */
export interface Brought {
  id: number;
  created: string;
  /** Mark of the last change on the old site when the entry came. */ change: string;
  /** Whether nobody has changed the entry here since then. */ kept: boolean;
  /** Whether it lies in the trash here, where it stays. */ gone: boolean;
}
export interface Before {
  find: (source: string, old: string) => Brought | undefined;
  touched: (post: Pick<Post, 'id'>) => boolean;
}
/** Everything earlier imports have brought. The same site read in another way is recognised by the numbers of its entries. */
export async function broughtBefore(roots: string[]): Promise<Before> {
  const rows = await all(
    "SELECT m.post_id, m.name, m.value, p.created_at, p.updated_at, p.status FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id WHERE m.name IN ('import_source', 'import_id', 'import_change', 'import_touched')",
  );
  const facts = new Map<number, { row: any; values: Record<string, string> }>();
  for (const row of rows) {
    const known = facts.get(row.post_id) ?? { row, values: {} };
    known.values[row.name] = String(json(row.value, '') ?? '');
    facts.set(row.post_id, known);
  }
  const [bySource, byNumber, byId] = [new Map<string, Brought>(), new Map<string, Brought>(), new Map<number, Brought>()];
  for (const [id, { row, values }] of facts) {
    if (!values.import_source) continue;
    const brought = {
      id,
      created: row.created_at,
      change: values.import_change ?? '',
      kept: values.import_touched === row.updated_at,
      gone: row.status === 'trash',
    };
    byId.set(id, brought);
    bySource.set(values.import_source, brought);
    if (values.import_id && oldPath(values.import_source, roots) !== null) byNumber.set(values.import_id, brought);
  }
  return {
    find: (source, old) => bySource.get(source) ?? byNumber.get(old),
    touched: (post) => byId.get(post.id)?.kept ?? false,
  };
}
const CHANGED = 'wp:post_modified_gmt';
/** The date of the last change of an entry of the old site, or a mark of its text where the site gives no dates. */
export function markOf(item: any): string {
  const date = text(item[CHANGED]);
  if (/^[1-9]/.test(date)) return date;
  return createHash('sha256')
    .update(JSON.stringify([text(item.title), text(item['content:encoded']), text(item['excerpt:encoded']), text(item['wp:status'])]))
    .digest('hex')
    .slice(0, 32);
}
/** Where an entry has changed since it came. One brought before marks were kept is compared by the day it came. */
export function changeOf(item: any, earlier: Brought): 'none' | 'there' | 'both' {
  if (earlier.gone) return 'none';
  const mark = markOf(item);
  const dated = mark.includes(' ');
  const changed = earlier.change
    ? earlier.change.includes(' ') === dated && mark !== earlier.change
    : dated && new Date(`${mark.replace(' ', 'T')}Z`).toISOString() > earlier.created;
  return !changed ? 'none' : earlier.kept ? 'there' : 'both';
}
/** Whether something of this site already answers at a path. */
const isLive = (path: string): Promise<boolean> =>
  withLanguage(splitPath(cleanPath(path)).language, true, async () => {
    const query = await resolve(new URL(`${encodeURI(cleanPath(path))}/`, new URL(siteAddress()).origin));
    return query.kind !== '404' && !query.redirect;
  });
/** Address of an entry by the number it had in WordPress, for links such as `/?p=42`. */
export async function byOldNumber(number: string): Promise<string | null> {
  const row = await get(
    "SELECT m.post_id FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id AND p.status = 'publish' WHERE m.name = 'import_id' AND m.value = ?",
    JSON.stringify(number),
  );
  const post = row && (await findPost(row.post_id));
  return post ? permalink(post) : null;
}
/** Adds a form to those of the forms plugin, once for every form of the old site. */
const keepForm = (source: string, form: OldForm): Promise<{ slug: string; made: boolean }> =>
  transaction(async () => {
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
  }).catch(async (error) => {
    await loadOptions();
    throw error;
  });
/** Records WordPress keeps for itself. */
export const INTERNAL = /^(revision|custom_css|customize_changeset|oembed_cache|user_request|wp_|acf-|elementor_|e-|jp_|amp_)/;

/** Menus of the old site under their names; one that already exists here is left alone. */
async function importMenus(
  items: any[],
  metaOf: (item: any) => Map<string, string>,
  find: (type: string, id: string) => number | undefined,
  local: (address: string) => Promise<string>,
  lost: string[],
): Promise<number> {
  const groups = new Map<string, any[]>();
  for (const item of items)
    for (const term of list(item.category))
      if (term['@domain'] === 'nav_menu') groups.set(text(term), [...(groups.get(text(term)) ?? []), item]);
  const existing = new Map((await menus()).map((menu) => [menu.name, menu]));
  let made = 0;
  for (const [name, members] of groups) {
    const rows = members
      .map((item) => ({ item, id: text(item['wp:post_id']), data: metaOf(item), order: Number(text(item['wp:menu_order'])) || 0 }))
      .sort((a, b) => a.order - b.order);
    const result: Record<string, unknown>[] = [];
    const add = async (parent: string, depth: number): Promise<void> => {
      for (const { item, id, data } of rows.filter(
        (row) =>
          (rows.some((other) => other.id === row.data.get('_menu_item_menu_item_parent'))
            ? row.data.get('_menu_item_menu_item_parent')
            : '0') === parent,
      )) {
        const type = data.get('_menu_item_type') ?? '';
        const ref = type === 'custom' ? undefined : find(type, data.get('_menu_item_object_id') ?? '');
        const label = plain(text(item.title));
        const known = type === 'custom' || ref !== undefined;
        if (known)
          result.push({
            kind: type === 'custom' ? 'url' : type === 'taxonomy' ? 'term' : 'post',
            ref: ref ?? null,
            url: type === 'custom' ? await local(data.get('_menu_item_url') ?? '') : '',
            label,
            blank: data.get('_menu_item_target') === '_blank',
            depth,
          });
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

/** Names a type may have here. */
const NAME = /^[a-z][a-z0-9_]{0,38}$/;
const safeName = (old: string): string => {
  const name = slugify(old).replace(/-/g, '_').slice(0, 39);
  return NAME.test(name) ? name : `t_${name}`.slice(0, 39);
};
const wordOf = (name: string): string => {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toLocaleUpperCase() + words.slice(1);
};
/** Taxonomies other plugins use for their own work. */
const INNER_TERMS =
  /^(nav_menu|language|post_translations|term_language|term_translations|translation_priority|post_format|link_category|wp_|elementor_|product_|pa_|action-group)/;
/** Records of shops, which have an import of their own. */
export const SHOP = /^(product|product_variation|shop_|scheduled-action)/;
export function unknownTypes(items: any[], kind: (item: any) => string): Map<string, number> {
  const found = new Map<string, number>();
  for (const item of items) {
    const type = kind(item);
    if (
      !contentType(type) &&
      !['attachment', 'nav_menu_item', 'wpcf7_contact_form', 'wpforms'].includes(type) &&
      !INTERNAL.test(type) &&
      !SHOP.test(type)
    )
      found.set(type, (found.get(type) ?? 0) + 1);
  }
  return found;
}
/** Makes the types of content and the taxonomies the old site had, with the addresses they had there. */
async function makeTypes(
  items: any[],
  terms: any[],
  kind: (item: any) => string,
  roots: string[],
  typeNames: Map<string, string>,
  kinds: Map<string, string>,
): Promise<number> {
  const [types, groups] = [[...option('content_types')], [...option('taxonomies')]];
  let made = 0;
  const used = new Map<string, Set<string>>();
  for (const item of items)
    for (const term of list(item.category)) {
      const name = String(term['@domain'] ?? '');
      if (name && !INNER_TERMS.test(name)) used.set(name, (used.get(name) ?? new Set()).add(kind(item)));
    }
  for (const name of new Set([
    ...used.keys(),
    ...terms.map((term) => text(term['wp:term_taxonomy'])).filter((item) => item && !INNER_TERMS.test(item)),
  ])) {
    if (kinds.has(name)) continue;
    const here = safeName(name);
    kinds.set(name, here);
    if (taxonomy(here)) continue;
    const label = wordOf(name);
    groups.push({
      name: here,
      label,
      singular: label,
      slug: slugify(name),
      hierarchical: terms.some((term) => text(term['wp:term_taxonomy']) === name && text(term['wp:term_parent'])),
    } satisfies Taxonomy);
    made++;
  }
  for (const [name] of unknownTypes(items, kind)) {
    const here = safeName(name);
    typeNames.set(name, here);
    if (contentType(here)) continue;
    const mine = items.filter((item) => kind(item) === name);
    // The first part of an address says how the type was called there.
    const parts = mine
      .map((item) => (oldPath(text(item.link), roots) ?? '').split(/[/?]/).filter(Boolean))
      .filter((path) => path.length >= 2)
      .map((path) => path[0]);
    const slug = parts.length && parts.every((part) => part === parts[0]) ? slugify(decodeURIComponent(parts[0])) : slugify(name);
    const label = wordOf(name);
    types.push({
      name: here,
      label,
      singular: label,
      slug: types.some((type) => type.slug === slug) || ['kategoria', 'tag', 'category'].includes(slug) ? slugify(name) : slug,
      hierarchical: mine.some((item) => Number(text(item['wp:post_parent'])) > 0),
      archive: true,
      supports: [
        'editor',
        'excerpt',
        'thumbnail',
        'revisions',
        ...(mine.some((item) => list(item['wp:comment']).length) ? ['comments' as const] : []),
      ],
      taxonomies: [...used].filter(([, by]) => by.has(name)).map(([group]) => kinds.get(group) ?? group),
    } satisfies ContentType);
    made++;
  }
  if (groups.length !== option('taxonomies').length) await setOption('taxonomies', groups);
  if (types.length !== option('content_types').length) await setOption('content_types', types);
  return made;
}
/** Groups of fields under the names of the old ones; one that is already here stays as it is. */
async function makeGroups(groups: OldGroup[], typeName: (old: string) => string): Promise<number> {
  let made = 0;
  for (const group of groups) {
    const values = toGroup(group, typeName);
    if (!values.fields.length || (await get('SELECT id FROM {field_groups} WHERE name = ?', nameOf(group.key)))) continue;
    await insert('field_groups', { ...values, location: JSON.stringify(values.location), fields: JSON.stringify(values.fields) });
    made++;
  }
  return made;
}
