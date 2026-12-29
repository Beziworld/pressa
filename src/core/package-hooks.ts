import type { PackageNeeds } from '../box/package.ts';
import { mergeHtml } from '../box/merge-html.ts';
import { safeHtml } from '../box/safe-html.ts';
import { safeUrl } from './links.ts';

/** Moments a packaged plugin may listen to, with what it learns. Addresses of people need the consent to accounts. */
const person = (user: any, needs: PackageNeeds): Record<string, unknown> => ({
  id: user?.id,
  name: user?.name,
  role: user?.role,
  ...(needs.accounts ? { email: user?.email } : {}),
});
const comment = (item: any, needs: PackageNeeds): Record<string, unknown> => ({
  id: item?.id,
  post_id: item?.post_id,
  author: item?.author,
  content: item?.content,
  status: item?.status,
  created_at: item?.created_at,
  ...(needs.accounts ? { email: item?.email } : {}),
});
const post = (item: any): Record<string, unknown> | null =>
  item
    ? {
        id: item.id,
        type: item.type,
        status: item.status,
        title: item.title,
        slug: item.slug,
        content: item.content,
        excerpt: item.excerpt,
        author_id: item.author_id,
        language: item.language,
        published_at: item.published_at,
        updated_at: item.updated_at,
      }
    : null;
type Shape = (args: any[], needs: PackageNeeds) => unknown[];
export const ACTIONS: Record<string, Shape> = {
  'post.saved': ([item, before, address]) => [post(item), post(before), address],
  'post.published': ([item]) => [post(item)],
  'post.trashed': ([item]) => [post(item)],
  'post.deleted': ([item]) => [post(item)],
  'term.saved': (args) => args,
  'term.deleted': (args) => args,
  'comment.created': ([item], needs) => [comment(item, needs)],
  'comment.status': ([item, before], needs) => [comment(item, needs), before],
  'comment.deleted': ([item], needs) => [comment(item, needs)],
  'media.added': ([item]) => [{ id: item.id, file: item.file, mime: item.mime, title: item.title }],
  'media.replaced': ([item]) => [{ id: item.id, file: item.file, mime: item.mime, title: item.title }],
  'media.deleted': ([item]) => [{ id: item.id, file: item.file }],
  'menu.saved': (args) => args,
  'theme.switched': (args) => args,
  'update.installed': (args) => args,
  'user.created': ([user], needs) => [person(user, needs)],
  'user.updated': ([user, before], needs) => [person(user, needs), person(before, needs)],
  'user.login': ([user], needs) => [person(user, needs)],
  'user.deleted': ([user], needs) => [person(user, needs)],
  'plugin.activated': (args) => args,
  'plugin.deactivated': (args) => args,
};
type Accept = (made: any, before: any, html: (text: string) => string) => any;
const words: Accept = (made, before) => (typeof made === 'string' ? made.replace(/[<>]/g, '') : before);
const markup: Accept = (made, before, html) => (typeof made === 'string' ? html(made) : before);
const plainObject = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
/** A menu made again from what a plugin gave, with addresses and pictures checked. */
const menuOf = (list: unknown, depth = 0): any[] =>
  Array.isArray(list) && depth < 5
    ? list
        .filter((node) => plainObject(node) && typeof node.label === 'string')
        .slice(0, 200)
        .map((node) => ({
          label: node.label,
          url: safeUrl(String(node.url ?? '')) || '#',
          blank: !!node.blank,
          current: !!node.current,
          children: menuOf(node.children, depth + 1),
          ...(node.wide ? { wide: true } : {}),
          ...(typeof node.image === 'string' ? { image: safeHtml(node.image) } : {}),
          ...(typeof node.text === 'string' ? { text: node.text } : {}),
        }))
    : [];
/** Values a packaged plugin may change, and how its answer is taken. Whatever is not here stays with the application. */
export const FILTERS: Record<string, { accept: Accept; scripts?: boolean; content?: boolean }> = {
  content: { accept: markup },
  title: { accept: markup },
  'block.html': { accept: markup },
  'entry.card': { accept: markup },
  'list.before': { accept: markup },
  excerpt: { accept: words },
  'document.title': { accept: words },
  robots: { accept: (made, before) => (typeof made === 'string' ? made : before) },
  sitemap: {
    accept: (made, before) =>
      Array.isArray(made) ? made.filter((item) => typeof item?.path === 'string' && item.path.startsWith('/')) : before,
  },
  'comment.status': { accept: (made, before) => (['approved', 'pending', 'spam'].includes(made) ? made : before) },
  'menu.items': { accept: (made, before) => (Array.isArray(made) ? menuOf(made) : before) },
  'list.params': {
    accept: (made, before) =>
      Array.isArray(made) && made.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((one) => typeof one === 'string'))
        ? made
        : before,
  },
  'seo.graph': { accept: (made, before) => (Array.isArray(made) && made.every(plainObject) ? made : before) },
  // A plugin may only say that a page differs from visit to visit, never the opposite.
  'cache.page': { accept: (made, before) => before && made !== false },
  'post.data': {
    content: true,
    accept: (made, before) => {
      if (!plainObject(made)) return before;
      const changed = { ...before };
      for (const name of ['title', 'excerpt', 'slug'])
        if (typeof made[name] === 'string' && made[name] !== before[name]) changed[name] = made[name].replace(/[<>]/g, '');
      if (typeof made.content === 'string' && made.content !== before.content)
        changed.content = mergeHtml(String(before.content ?? ''), made.content);
      return changed;
    },
  },
  'report.rows': {
    accept: (made, before) =>
      Array.isArray(made) ? made.filter((row) => typeof row?.label === 'string' && typeof row?.value === 'string') : before,
  },
  head: { accept: markup, scripts: true },
  'body.start': { accept: markup, scripts: true },
  footer: { accept: markup, scripts: true },
};
