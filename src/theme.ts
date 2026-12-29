/** Public kit for theme authors: `import { ... } from '@/theme'`. */
import type { PageContext } from './core/hooks.ts';
import type { SiteQuery } from './core/query.ts';

export { default as Breadcrumbs } from './components/Breadcrumbs.astro';
export { default as Comments } from './components/Comments.astro';
export { default as Content } from './components/Content.astro';
export { default as Head } from './components/Head.astro';
export { default as Foot } from './components/Foot.astro';
export { default as Image } from './components/Image.astro';
export { default as Logo } from './components/Logo.astro';
export { default as ModeSwitch } from './components/ModeSwitch.astro';
export { default as Menu } from './components/Menu.astro';
export { default as ListTop } from './components/ListTop.astro';
export { default as Windows } from './components/Windows.astro';
export { default as Pagination } from './components/Pagination.astro';
export { default as SearchFilters } from './components/SearchFilters.astro';
export { default as Widgets } from './components/Widgets.astro';
export { authorsOf, linksOf } from './core/authors.ts';
export { closestTo } from './core/closest.ts';
export { commentCount } from './core/comments.ts';
export { creditHtml, imageTag, findMedia, mediaUrl } from './core/media.ts';
export { authorPath, homePath, language, localPath, own, searchPath, siteLanguages, t } from './core/i18n.ts';
export { applyFilters } from './core/hooks.ts';
export { languageLinks } from './core/query.ts';
export { default as Languages } from './components/Languages.astro';
export { menuTree } from './core/menus.ts';
export { partFor, pieces, placeHtml } from './core/parts.ts';
export { option } from './core/options.ts';
export {
  excerpt,
  field,
  findPost,
  formatDate,
  mainTerm,
  permalink,
  postTerms,
  queryPosts,
  termLink,
  terms,
  type Post,
  type Term,
} from './core/posts.ts';
export { contentHtml, siteUrl, titleHtml } from './core/render.ts';
export { styleSheets, themeMarks, type Theme } from './core/themes.ts';
export { findUser } from './core/users.ts';
export { plain } from './core/util.ts';

/** Props that every template receives. */
export interface TemplateProps<O extends Record<string, any> = Record<string, any>> {
  query: SiteQuery;
  context: PageContext;
  options: O;
  notice: { ok: boolean; text: string } | null;
  /** HTML of a layout made in the editor; only the template `part` gets it. */
  made?: string;
}
export { errorArt } from './core/error-page.ts';
