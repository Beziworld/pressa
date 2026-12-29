import { isLanguage, t } from '@/core/i18n';
import { contentType } from '@/core/types';
import { cleanHtml, escapeHtml, plain } from '@/core/util';
import { groupsFromRows } from './acf';
import { convert, type Picture } from './convert';
import { broughtBefore, builderOf, changeOf, INTERNAL, layOut, list, seoFields, SHOP, STATUSES, text, type Extras } from './import';
import { readElementorForms } from './forms';
import type { Channel } from './sources';

/** What an import will bring and what it will not, before anything is saved. */
export interface Plan {
  title: string;
  address: string;
  types: { name: string; count: number; fate: 'known' | 'new' | 'shop' }[];
  /** Entries in the trash of the old site, revisions and records of other plugins. */
  left: number;
  /** Entries an earlier import has already brought. */
  here: number;
  /** Entries changed on the old site since they came, and names of those changed here as well. */ changed: number;
  both: string[];
  /** Entries to look at before the import: numbers and titles of the old site. */ pages: Page[];
  /** Lists the old site has refused, and lists too long to be taken whole. */ refused: string[];
  cut: Record<string, number>;
  files: number;
  comments: number;
  authors: number;
  terms: number;
  menus: number;
  forms: number;
  groups: number;
  seo: number;
  rules: number;
  builders: Record<string, number>;
  languages: string[];
  missing: [string, number][];
}
export interface Page {
  id: string;
  title: string;
  type: string;
  link: string;
}
/** Longest list of entries offered for a look. */
const SHOWN = 300;
/** Beginnings of addresses of the old site, without the protocol. */
const rootsOf = (channel: Channel): string[] => [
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
const kindOf = (item: any): string => text(item['wp:post_type']);
const metaFrom = (item: any): Map<string, string> =>
  new Map(list(item['wp:postmeta']).map((entry) => [text(entry['wp:meta_key']), text(entry['wp:meta_value'])]));

/** One entry the way it will look, made by the same conversion as in the import. Pictures still come from the old site. */
export function previewEntry(channel: Channel, id: string): { title: string; type: string; excerpt: string; content: string } | null {
  const items = list(channel.item);
  const item = items.find((one) => text(one['wp:post_id']) === id && STATUSES[text(one['wp:status'])]);
  if (!item || ['attachment', 'nav_menu_item'].includes(kindOf(item))) return null;
  const files = items.filter((one) => kindOf(one) === 'attachment');
  const picture = (one: any): Picture[] => {
    const url = text(one?.['wp:attachment_url']);
    return /^https?:\/\/.*\.(jpe?g|png|gif|webp|avif)$/i.test(url)
      ? [{ url, alt: plain(metaFrom(one).get('_wp_attachment_image_alt') ?? ''), caption: plain(text(one['excerpt:encoded'])) }]
      : [];
  };
  const place = `<p><em>${escapeHtml(t('Tu będzie formularz.'))}</em></p>`;
  const html = convert(
    layOut(text(item['content:encoded']), metaFrom(item), {
      picture: (number) => picture(files.find((one) => text(one['wp:post_id']) === number))[0],
      form: () => place,
      missing: () => undefined,
    }),
    {
      pictures: (ids) =>
        ids.length
          ? ids.flatMap((number) => picture(files.find((one) => text(one['wp:post_id']) === number)))
          : files.filter((one) => text(one['wp:post_parent']) === id).flatMap(picture),
      form: () => 'preview',
      missing: () => undefined,
    },
  ).replace(/<div class="block-dynamic" data-block="form"[^>]*><\/div>/g, place);
  return {
    title: plain(text(item.title)),
    type: kindOf(item),
    excerpt: plain(text(item['excerpt:encoded'])),
    content: cleanHtml(html),
  };
}
export async function planImport(channel: Channel, extras: Extras): Promise<Plan> {
  const items = list(channel.item);
  const kind = (item: any): string => text(item['wp:post_type']);
  const metaOf = (item: any): Map<string, string> =>
    new Map(list(item['wp:postmeta']).map((entry) => [text(entry['wp:meta_key']), text(entry['wp:meta_value'])]));
  const [types, missing, builders, languages] = [
    new Map<string, number>(),
    new Map<string, number>(),
    {} as Record<string, number>,
    new Set<string>(),
  ];
  const before = await broughtBefore(rootsOf(channel));
  const plan: Plan = {
    title: text(channel.title),
    address: text(channel['wp:base_blog_url']) || text(channel.link),
    types: [],
    left: 0,
    here: 0,
    changed: 0,
    both: [],
    pages: [],
    refused: channel['pressa:refused'] ?? [],
    cut: channel['pressa:cut'] ?? {},
    files: 0,
    comments: 0,
    authors: list(channel['wp:author']).length,
    terms:
      list(channel['wp:category']).length +
      list(channel['wp:tag']).length +
      list(channel['wp:term']).filter((term) => !/^(nav_menu|language|post_translations|term_)/.test(text(term['wp:term_taxonomy'])))
        .length,
    menus: new Set(
      items
        .filter((item) => kind(item) === 'nav_menu_item')
        .flatMap((item) =>
          list(item.category)
            .filter((term) => term['@domain'] === 'nav_menu')
            .map((term) => String(term['@nicename'])),
        ),
    ).size,
    forms: extras.forms.length,
    groups: extras.groups.length + (extras.groups.length ? 0 : list(channel['pressa:fields']).length),
    seo: 0,
    rules: extras.rules.length,
    builders,
    languages: [],
    missing: [],
  };
  const fields: any[] = [];
  const note = (name: string): void => void missing.set(name, (missing.get(name) ?? 0) + 1);
  for (const item of items) {
    const type = kind(item);
    if (type === 'attachment') {
      plan.files++;
      continue;
    }
    if (type === 'nav_menu_item') continue;
    if (type === 'wpcf7_contact_form') {
      plan.forms++;
      continue;
    }
    if (/^acf-field/.test(type)) {
      fields.push(item);
      continue;
    }
    if (!STATUSES[text(item['wp:status'])] || (INTERNAL.test(type) && !contentType(type))) {
      plan.left++;
      continue;
    }
    types.set(type, (types.get(type) ?? 0) + 1);
    const earlier = before.find(text(item.guid) || `${text(channel.link)}#${text(item['wp:post_id'])}`, text(item['wp:post_id']));
    const change = earlier ? changeOf(item, earlier) : 'none';
    if (earlier) plan.here++;
    if (change !== 'none') plan.changed++;
    if (change === 'both') plan.both.push(plain(text(item.title)) || text(item['wp:post_id']));
    if (earlier && change === 'none') continue;
    if (SHOP.test(type) && !contentType(type)) continue;
    if (plan.pages.length < SHOWN)
      plan.pages.push({ id: text(item['wp:post_id']), title: plain(text(item.title)), type, link: text(item.link) });
    // The counts below speak of what is new; an entry that only changes brings no comments with it.
    if (earlier) continue;
    const data = metaOf(item);
    plan.comments += list(item['wp:comment']).length;
    if (
      Object.keys(
        seoFields(
          (key) => data.get(key) ?? '',
          () => undefined,
        ),
      ).length
    )
      plan.seo++;
    for (const term of list(item.category))
      if (term['@domain'] === 'language' && isLanguage(String(term['@nicename']).slice(0, 2)))
        languages.add(String(term['@nicename']).slice(0, 2));
    const written = text(item['content:encoded']);
    const builder = builderOf(written, data);
    if (builder) builders[builder] = (builders[builder] ?? 0) + 1;
    plan.forms += readElementorForms(data.get('_elementor_data') ?? '').length;
    // The same conversion as in the import tells what it cannot translate.
    convert(layOut(written, data, { picture: () => undefined, form: () => '<p></p>', missing: note }), {
      pictures: () => [],
      form: () => 'x',
      missing: note,
    });
  }
  plan.groups += groupsFromRows(
    fields.map((item) => ({
      id: text(item['wp:post_id']),
      parent: text(item['wp:post_parent']),
      type: kind(item),
      title: '',
      key: text(item['wp:post_name']),
      name: '',
      order: 0,
      content: text(item['content:encoded']),
    })),
  ).length;
  plan.types = [...types]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count, fate: contentType(name) ? 'known' : SHOP.test(name) ? 'shop' : 'new' }));
  plan.languages = [...languages];
  plan.missing = [...missing].sort((a, b) => b[1] - a[1]).slice(0, 40);
  return plan;
}
