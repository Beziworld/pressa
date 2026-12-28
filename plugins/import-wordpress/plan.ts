import { all } from '@/core/db';
import { isLanguage } from '@/core/i18n';
import { contentType } from '@/core/types';
import { groupsFromRows } from './acf';
import { convert } from './convert';
import { builderOf, INTERNAL, layOut, list, seoFields, SHOP, STATUSES, text, type Extras } from './import';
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
  const done = new Set((await all("SELECT value FROM {post_meta} WHERE name = 'import_source'")).map((row) => row.value as string));
  const plan: Plan = {
    title: text(channel.title),
    address: text(channel['wp:base_blog_url']) || text(channel.link),
    types: [],
    left: 0,
    here: 0,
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
    groups: extras.groups.length,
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
    if (done.has(JSON.stringify(text(item.guid) || `${text(channel.link)}#${text(item['wp:post_id'])}`))) {
      plan.here++;
      continue;
    }
    if (SHOP.test(type) && !contentType(type)) continue;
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
