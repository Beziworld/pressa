import { groupsFor, type Field } from './fields.ts';
import { isActive, postBoxes } from './plugins.ts';
import { seoEntryFields } from './seo/settings.ts';

/** Every custom field declared for an entry: by field groups, by plugins and for search engines. */
export async function entryFields(type: string, id: number | '', template: string): Promise<Field[]> {
  const groups = isActive('fields') ? await groupsFor({ type, page: String(id), template }) : [];
  return [...[...groups, ...postBoxes(type, template)].flatMap((box) => box.fields), ...seoEntryFields(type)];
}
