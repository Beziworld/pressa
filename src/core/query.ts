import { all, get, json } from './db.ts';
import {
  archivePath,
  authorPath,
  baseSlug,
  homePath,
  isMultilingual,
  language,
  mainLanguage,
  LANGUAGES,
  localPath,
  own,
  part,
  searchPath,
  siteLanguages,
  splitPath,
  t,
} from './i18n.ts';
import { applyFilters } from './hooks.ts';
import { option } from './options.ts';
import {
  findPost,
  findTerm,
  inLanguage,
  permalink,
  queryPosts,
  termLink,
  translationOf,
  translations,
  type Post,
  type QueryArgs,
  type QueryResult,
  type Term,
} from './posts.ts';
import { hasFilters, readFilters, recordSearch, searchPosts, type Facet, type SearchFilters } from './search.ts';
import { contentTypes, taxonomies, type ContentType, type Taxonomy } from './types.ts';
import { userBySlug, type User } from './users.ts';

export type QueryKind = 'front' | 'home' | 'single' | 'page' | 'archive' | 'term' | 'author' | 'date' | 'search' | '404';
export interface SiteQuery {
  /** `path` is the full address with the language prefix; `root` marks the start page of a language. */
  kind: QueryKind;
  title: string;
  path: string;
  root: boolean;
  result: QueryResult;
  page: number;
  post?: Post;
  term?: Term;
  taxonomy?: Taxonomy;
  type?: ContentType;
  author?: User;
  search?: string;
  /** What narrows the results of a search, and what is there to choose from. */ filters?: SearchFilters;
  facets?: Facet[];
  period?: string;
  redirect?: string;
}

/** How the list of a type is arranged, as chosen in its settings. */
const listOrder = ({ order, per_page }: ContentType): QueryArgs => ({
  ...(per_page ? { perPage: Math.min(200, per_page) } : {}),
  ...(order === 'title' || order === 'position' || order === 'updated' ? { order } : order === 'oldest' ? { direction: 'asc' } : {}),
});
const EMPTY: QueryResult = { posts: [], total: 0, pages: 0, page: 1 };
const notFound = (path: string): SiteQuery => ({
  kind: '404',
  title: t('Nie znaleziono strony'),
  path,
  root: false,
  result: EMPTY,
  page: 1,
});
const listing = (query: Omit<SiteQuery, 'page' | 'root'> & { root?: boolean }, page: number): SiteQuery =>
  page > 1 && page > query.result.pages ? notFound(query.path) : { root: false, ...query, page };

/** Statuses a visitor may open directly; staff also sees private entries. */
const visible = (staff: boolean) => (staff ? (['publish', 'private'] as const) : (['publish'] as const));

/** Decides what an address shows, in the current language. Archives and types take precedence over pages, pages over posts. */
export async function resolve(url: URL, staff = false): Promise<SiteQuery> {
  let segments: string[];
  try {
    segments = splitPath(url.pathname).path.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return notFound('/');
  }
  const made = await applyFilters('page.query', null, url);
  if (made) return made;
  let page = 1;
  if (segments.at(-2) === part('page') && /^[1-9]\d{0,5}$/.test(segments.at(-1)!)) {
    page = Number(segments.at(-1));
    segments = segments.slice(0, -2);
  }
  const path = localPath(segments.length ? `/${segments.join('/')}/` : '/');
  const [first, second] = segments;

  if (!segments.length) {
    const front = await published((await translationOf(option('front_page'), language()))?.id ?? null, staff);
    if (front) return page > 1 ? notFound(path) : { kind: 'front', title: front.title, path, root: true, post: front, result: EMPTY, page };
    return listing(
      { kind: 'home', title: own(option('site_title')), path, root: true, result: await queryPosts({ page, sticky: true }) },
      page,
    );
  }
  if (first === part('search') && segments.length === 1) {
    const search = (url.searchParams.get('q') ?? '').trim().slice(0, 200);
    const filters = readFilters(url.searchParams);
    const result = search ? await searchPosts(search, { page, filters, facets: true }) : { ...EMPTY, facets: [] };
    if (search && page === 1 && !hasFilters(filters))
      void recordSearch(search, result.total).catch((error) => console.error('[search]', error));
    return listing(
      {
        kind: 'search',
        title: search ? t('Wyniki wyszukiwania: {search}', { search }) : t('Szukaj'),
        path,
        search,
        filters,
        facets: result.facets,
        result,
      },
      page,
    );
  }
  if (first === part('author') && segments.length === 2) {
    const author = await userBySlug(second);
    const result = author ? await queryPosts({ author: author.id, page }) : EMPTY;
    return author && result.total ? listing({ kind: 'author', title: author.name, path, author, result }, page) : notFound(path);
  }
  if (
    first === part('archive') &&
    /^\d{4}$/.test(second ?? '') &&
    segments.length <= 3 &&
    (!segments[2] || /^(0[1-9]|1[0-2])$/.test(segments[2]))
  ) {
    const [, year, month] = segments;
    const title = month
      ? new Intl.DateTimeFormat(language(), { month: 'long', year: 'numeric' }).format(new Date(Number(year), Number(month) - 1, 15))
      : year;
    const result = await queryPosts({ year: Number(year), month: month ? Number(month) : undefined, page });
    return result.total ? listing({ kind: 'date', title, path, period: segments.slice(1).join('/'), result }, page) : notFound(path);
  }
  const taxonomy = taxonomies().find((item) => baseSlug(item.slug) === first);
  if (taxonomy && segments.length === 2) {
    const [filter, params] = inLanguage('language', language());
    const row = await get(`SELECT id FROM {terms} WHERE taxonomy = ? AND slug = ? AND ${filter}`, taxonomy.name, second, ...params);
    const term = row && (await findTerm(row.id));
    if (!term) return notFound(path);
    const type = contentTypes()
      .filter((item) => item.taxonomies.includes(taxonomy.name))
      .map((item) => item.name);
    return listing(
      { kind: 'term', title: term.name, path, term, taxonomy, result: await queryPosts({ type, term: term.id, page, main: true }) },
      page,
    );
  }
  const type = contentTypes().find((item) => item.slug && baseSlug(item.slug) === first);
  // A page made under the address of a list takes its place, because somebody has arranged it on purpose.
  if (type && segments.length === 1 && type.archive !== false && !(await pageByPath(segments, staff)))
    return listing(
      {
        kind: 'archive',
        title: own(type.label),
        path,
        type,
        result: await queryPosts({ type: type.name, ...listOrder(type), page, main: true }),
      },
      page,
    );
  if (type && segments.length === 2) {
    const post = await bySlug(second, [type.name], staff);
    if (post && page === 1) return { kind: 'single', title: post.title, path, root: false, post, type, result: EMPTY, page };
  }

  const found = await pageByPath(segments, staff);
  if (found) {
    if (await isPageOf('posts_page', found))
      return listing({ kind: 'home', title: found.title, path, post: found, result: await queryPosts({ page, sticky: true }) }, page);
    if (page > 1) return notFound(path);
    return {
      kind: 'page',
      title: found.title,
      path,
      root: false,
      post: found,
      result: EMPTY,
      page,
      redirect: (await isPageOf('front_page', found)) ? homePath() : undefined,
    };
  }
  const last = segments.at(-1)!;
  const post =
    (await bySlug(last, ['post'], staff)) ??
    (option('permalink').includes('%id%') && /^\d+$/.test(last) ? await published(Number(last), staff, 'post') : undefined);
  if (post && page === 1) {
    const canonical = await permalink(post);
    return {
      kind: 'single',
      title: post.title,
      path,
      root: false,
      post,
      result: EMPTY,
      page,
      redirect: decodeURI(canonical) === path ? undefined : canonical,
    };
  }
  return { ...notFound(path), redirect: await formerAddress(last) };
}
const isPageOf = async (name: 'posts_page' | 'front_page', post: Post): Promise<boolean> =>
  !!option(name) && (await translationOf(option(name), post.language))?.id === post.id;

async function published(id: number | null, staff: boolean, type?: string): Promise<Post | undefined> {
  const post = await findPost(id);
  return post && (visible(staff) as readonly string[]).includes(post.status) && (!type || post.type === type) ? post : undefined;
}
async function bySlug(slug: string, types: string[], staff: boolean, parent?: number | null): Promise<Post | undefined> {
  const statuses = visible(staff);
  const [filter, params] = inLanguage('language', language());
  const under = parent === undefined ? '' : 'AND COALESCE(parent_id, 0) = ?';
  return get<Post>(
    `SELECT * FROM {posts} WHERE slug = ? AND type IN (${types.map(() => '?').join(', ')}) AND status IN (${statuses.map(() => '?').join(', ')}) AND ${filter} ${under}`,
    slug,
    ...types,
    ...statuses,
    ...params,
    ...(parent === undefined ? [] : [parent ?? 0]),
  );
}
async function pageByPath(segments: string[], staff: boolean): Promise<Post | undefined> {
  let parent: Post | undefined;
  for (const segment of segments) {
    parent = await bySlug(segment, ['page'], staff, parent?.id ?? null);
    if (!parent) return undefined;
  }
  return parent;
}
/** Finds the current address of a published entry whose slug was changed. */
async function formerAddress(slug: string): Promise<string | undefined> {
  const rows = await all(
    "SELECT post_id, value FROM {post_meta} WHERE name = '_old_slugs' AND value LIKE ?",
    `%"${slug.replace(/[%_"\\]/g, '')}"%`,
  );
  for (const row of rows.filter((item) => json<string[]>(item.value, []).includes(slug))) {
    const post = await published(row.post_id, false);
    if (post && post.language === language()) return permalink(post);
  }
  return undefined;
}

/** Address of the shown content in another language; `exact` is false when only the start page can be offered. */
export interface LanguageLink {
  language: string;
  label: string;
  url: string;
  exact: boolean;
  current: boolean;
}
export async function languageLinks(query: SiteQuery): Promise<LanguageLink[]> {
  if (!isMultilingual()) return [];
  const posts = query.post ? (await translations(query.post)).filter((post) => post.status === 'publish') : [];
  return Promise.all(
    siteLanguages().map(async (code) => {
      let url: string | undefined;
      if (code === language()) url = query.path;
      else if (query.root) url = homePath(code);
      else if (query.kind === 'term') {
        const term = await translationOf(query.term!, code, 'terms');
        url = term && termLink(term);
      } else if (query.kind === 'author') url = authorPath(query.author!.slug, code);
      else if (query.kind === 'date') url = archivePath(query.period!, code);
      else if (query.kind === 'archive') url = localPath(`/${baseSlug(query.type!.slug, code)}/`, code);
      else if (query.kind === 'search') url = `${searchPath(code)}${query.search ? `?q=${encodeURIComponent(query.search)}` : ''}`;
      else {
        const post = posts.find((item) => (item.language || mainLanguage()) === code);
        url = post && (await permalink(post));
      }
      return { language: code, label: LANGUAGES[code], url: url ?? homePath(code), exact: !!url, current: code === language() };
    }),
  );
}
