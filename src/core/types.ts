import { t } from './i18n.ts';
import { option } from './options.ts';

export type Feature = 'editor' | 'excerpt' | 'thumbnail' | 'comments' | 'revisions' | 'template';
export interface ContentType {
  name: string;
  label: string;
  singular: string;
  slug: string;
  hierarchical?: boolean;
  archive?: boolean;
  supports: Feature[];
  taxonomies: string[];
  builtin?: boolean;
  /** Part of the menu of the panel; with the other content when it is left out. */
  group?: 'content' | 'shop';
  /** Name of an icon in the panel. */
  icon?: string;
  /** Introduction above the list of the type, also its description for search engines. */
  description?: string;
  /** Entries on one page of the list; zero or nothing follows the settings of the site. */
  per_page?: number;
  order?: Order;
  /** Keeps the type out of the search of the site, the site map and search engines. The addresses still work. */
  unlisted?: boolean;
  /** Technical names the type had before. */
  was?: string[];
}
/** Order of entries on the list of a type. */
export type Order = 'newest' | 'oldest' | 'updated' | 'title' | 'position';
export interface Taxonomy {
  name: string;
  label: string;
  singular: string;
  slug: string;
  hierarchical: boolean;
  builtin?: boolean;
  /** Types that get the taxonomy besides those that name it themselves: a list, or `texts` for everything written in the editor except pages. */
  types?: string[] | 'texts';
  /** Technical names the taxonomy had before. */
  was?: string[];
}

const store = globalThis as unknown as { __pressaTypes?: Map<string, ContentType>; __pressaTax?: Map<string, Taxonomy> };
const codeTypes = (): Map<string, ContentType> => (store.__pressaTypes ??= new Map());
const codeTaxonomies = (): Map<string, Taxonomy> => (store.__pressaTax ??= new Map());

/** Names from code are translated each time they are read, because one process serves people with different languages. */
const named = <T extends { label: string; singular: string }>(item: T): T => ({
  ...item,
  builtin: true,
  get label() {
    return t(item.label);
  },
  get singular() {
    return t(item.singular);
  },
});
export const registerType = (type: ContentType): void => void codeTypes().set(type.name, named(type));
export const registerTaxonomy = (item: Taxonomy): void => void codeTaxonomies().set(item.name, named(item));
export const resetTypes = (): void => {
  codeTypes().clear();
  codeTaxonomies().clear();
};

/** A name no site could have given to a type of its own, because names there start with a letter and never hold a double underscore. */
export const PATTERN = 'pressa__pattern';
/** Parts of a site, such as a header, laid out in the editor. */
export const PART = 'pressa__part';
/** A working text that is not a part of the site: notes, plans, drafts of anything. It can become an entry later. */
export const DOCUMENT = 'pressa__document';
/** Content people edit in the panel that has no pages of its own, so nothing that lists the site ever sees it. */
const INNER = (): ContentType[] => [
  { name: PATTERN, label: t('Wzory'), singular: t('Wzór'), slug: '', supports: ['editor', 'revisions'], taxonomies: [], builtin: true },
  {
    name: PART,
    label: t('Części witryny'),
    singular: t('Część witryny'),
    slug: '',
    supports: ['editor', 'revisions'],
    taxonomies: [],
    builtin: true,
  },
  {
    name: DOCUMENT,
    label: t('Dokumenty'),
    singular: t('Dokument'),
    slug: '',
    supports: ['editor', 'revisions'],
    taxonomies: [],
    builtin: true,
  },
];
/** Adds taxonomies registered for types somebody else has made. */
function join(types: ContentType[]): ContentType[] {
  const added = [...codeTaxonomies().values()].filter((item) => item.types);
  if (!added.length) return types;
  return types.map((type) => {
    const names = added
      .filter(
        (item) =>
          !type.taxonomies.includes(item.name) &&
          (item.types === 'texts' ? type.name !== 'page' && type.supports.includes('editor') : item.types!.includes(type.name)),
      )
      .map((item) => item.name);
    return names.length ? { ...type, taxonomies: [...type.taxonomies, ...names] } : type;
  });
}
/** Types with pages on the site. */
export const contentTypes = (): ContentType[] =>
  join([
    {
      name: 'post',
      label: t('Wpisy'),
      singular: t('Wpis'),
      slug: '',
      supports: ['editor', 'excerpt', 'thumbnail', 'comments', 'revisions'],
      taxonomies: ['category', 'tag'],
      builtin: true,
    },
    {
      name: 'page',
      label: t('Strony'),
      singular: t('Strona'),
      slug: '',
      hierarchical: true,
      supports: ['editor', 'thumbnail', 'comments', 'revisions', 'template'],
      taxonomies: [],
      builtin: true,
    },
    ...codeTypes().values(),
    ...option('content_types'),
  ]);
export const taxonomies = (): Taxonomy[] => [
  { name: 'category', label: t('Kategorie'), singular: t('Kategoria'), slug: option('category_base'), hierarchical: true, builtin: true },
  { name: 'tag', label: t('Tagi'), singular: t('Tag'), slug: option('tag_base'), hierarchical: false, builtin: true },
  ...codeTaxonomies().values(),
  ...option('taxonomies'),
];
export const allTypes = (): ContentType[] => [...contentTypes(), ...INNER()];
export const contentType = (name: string): ContentType | undefined => allTypes().find((type) => type.name === name);
/** Types that the search, the site map and guides for machines may show. */
export const listedTypes = (): ContentType[] => contentTypes().filter((type) => !type.unlisted);
/** Whether people set the order of entries of a type by hand. */
export const hasPlaces = (type: ContentType): boolean => !!type.hierarchical || type.order === 'position';
export const isPublicType = (name: string): boolean => contentTypes().some((type) => type.name === name);
export const taxonomy = (name: string): Taxonomy | undefined => taxonomies().find((item) => item.name === name);
