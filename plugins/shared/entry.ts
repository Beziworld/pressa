import { baseSlug, language, siteLanguages, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { imageTag } from '@/core/media';
import { touchContent } from '@/core/page-cache';
import type { PluginApi } from '@/core/plugins';
import { meta, permalink, queryPosts, type Post, type QueryArgs } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { fieldHtml } from '@/core/show-field';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';

/** What small plugins for one kind of business have in common: facts of an entry, its lists, and data for search engines. */
export const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
/** Whether the page being made belongs to this very entry, and not to a list that shows its text. */
export async function isOwnPage(post: Post): Promise<boolean> {
  const visit = currentVisit();
  return (
    !!visit &&
    !post.password &&
    decodeURI(new URL(siteUrl(await permalink(post))).pathname) === decodeURI(new URL(siteUrl(visit.url.pathname)).pathname)
  );
}
/** Whether an address belongs to types with these bases, such as `kursy`, in any language of the site. */
export function underTypes(url: URL, bases: string[]): boolean {
  const parts = decodeURI(url.pathname).split('/');
  return siteLanguages().some((code) => bases.some((base) => parts.includes(baseSlug(base, code))));
}
/** Adds a part to the page of every entry of a type, before its text or after it. */
export function around(
  api: PluginApi,
  type: string,
  make: (post: Post, values: Record<string, any>) => Promise<{ before?: string; after?: string }>,
): void {
  api.addFilter(
    'content',
    async (html, post) => {
      if (post?.type !== type || !(await isOwnPage(post))) return html;
      const { before = '', after = '' } = await make(post, await meta(post.id));
      return `${before}${html}${after}`;
    },
    50,
  );
}
/** Values of fields as a list of facts. Empty ones are left out. */
export async function facts(fields: Field[], values: Record<string, any>, names = fields.map((field) => field.name)): Promise<string> {
  const rows = await Promise.all(
    names.map(async (name) => {
      const field = fields.find((item) => item.name === name);
      const html = field && !field.inner ? await fieldHtml(field, values[name]) : '';
      return html ? `<div><dt>${say(field!.label)}</dt><dd>${html}</dd></div>` : '';
    }),
  );
  return rows.some(Boolean) ? `<dl class="kit-facts">${rows.join('')}</dl>` : '';
}
export async function gallery(ids: unknown): Promise<string> {
  const list = [ids]
    .flat()
    .flatMap((item) => String(item ?? '').split(','))
    .map(Number)
    .filter(Boolean);
  const pictures = (
    await Promise.all(list.slice(0, 60).map((id) => imageTag(id, { size: 'medium', sizes: '(min-width: 900px) 33vw, 50vw' })))
  ).filter(Boolean);
  return pictures.length ? `<div class="block-gallery cols-3">${pictures.join('')}</div>` : '';
}
export interface Entry {
  post: Post;
  values: Record<string, any>;
}
export const withValues = (posts: Post[]): Promise<Entry[]> =>
  Promise.all(posts.map(async (post) => ({ post, values: await meta(post.id) })));
/** All published entries of a type in an order of their own, with their fields. */
export async function entries(type: string, limit = 300, more: QueryArgs = {}): Promise<Entry[]> {
  const { posts } = await queryPosts({ type, open: true, perPage: limit, order: 'position', direction: 'asc', total: false, ...more });
  return withValues(posts);
}
export const today = (zone: string): string => new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date());
export const isDay = (value: unknown): value is string =>
  /^\d{4}-\d\d-\d\d$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(String(value)));
export const dayText = (day: string, style: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' }): string =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(language(), { ...style, timeZone: 'UTC' });
export const mondayOf = (day: string): string => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
};
export const later = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
/** Tells search engines what an entry is. The page of a closed entry says nothing. */
export function describe(
  api: PluginApi,
  type: string,
  make: (
    post: Post,
    values: Record<string, any>,
    url: string,
    image: string,
  ) => Record<string, unknown> | null | Promise<Record<string, unknown> | null>,
): void {
  api.addFilter('seo.graph', async (graph, post, image) => {
    if (post?.type !== type) return graph;
    const made = await make(post, await meta(post.id), siteUrl(await permalink(post)), image);
    return made ? [...graph, made] : graph;
  });
}
export const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
export const go = (to: string): Response => new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store' } });
export const reader =
  (form: FormData) =>
  (name: string, most = 200): string => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim().slice(0, most) : '';
  };
/** Pages that speak of today are made anew when a new day begins, although nobody has changed them. */
export function newDay(api: PluginApi): void {
  api.schedule('day', 'Nowy dzień na stronach', () => touchContent()).dailyAt('00:02');
}
/** Styles shared by these plugins; whichever of them comes first puts them on the page. */
const CSS = `.kit-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:1px;margin:0 0 1.6em;border:1px solid var(--line,#d9dde5);border-radius:var(--radius,8px);overflow:hidden;background:var(--line,#d9dde5)}.kit-facts div{padding:.7em 1em;background:var(--bg,#fff)}.kit-facts dt{font-size:.84em;opacity:.78}.kit-facts dd{margin:0;font-weight:600;overflow-wrap:anywhere}.kit-table{width:100%;border-collapse:collapse}.kit-table :is(th,td){padding:.55em .7em;border-bottom:1px solid var(--line,#d9dde5);text-align:start;vertical-align:top}.kit-table .is-own{font-weight:700}.kit-scroll{overflow-x:auto}.kit-form{display:grid;gap:14px;margin:1.6em 0}.kit-form label{display:grid;gap:5px;font-weight:600}.kit-form :is(input:not([type=checkbox],[type=radio]),select,textarea){width:100%;min-height:44px;padding:9px 12px;border:1px solid currentColor;border-radius:var(--radius,8px);background:transparent;color:inherit;font:inherit}.kit-form select option{color:#111;background:#fff}.kit-form fieldset{display:grid;gap:10px;margin:0;padding:14px 16px;border:1px solid var(--line,#d9dde5);border-radius:var(--radius,8px)}.kit-form legend{padding:0 6px;font-weight:700}.kit-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:14px}.kit-tick{display:flex!important;align-items:flex-start;gap:9px!important;font-weight:400!important}.kit-tick input{width:20px;height:20px;margin:2px 0 0;flex:none}.kit-form button,.kit-button{justify-self:start;min-height:44px;padding:10px 20px;border:0;border-radius:var(--radius,8px);background:var(--accent,#2145d6);color:var(--on-accent,#fff);font:600 1em/1.4 inherit;font-family:inherit;cursor:pointer;text-decoration:none;display:inline-block}.kit-form textarea{min-height:120px}.kit-go,.kit-pager{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;margin:0}.kit-pager{margin:1.6em 0}.kit-pager a,.kit-go a{display:inline-flex;align-items:center;min-height:44px}.kit-note{padding:.8em 1em;border-inline-start:4px solid var(--accent,#2145d6);background:color-mix(in srgb,var(--accent,#2145d6) 8%,transparent)}.kit-tag{display:inline-block;padding:.15em .6em;border:1px solid currentColor;border-radius:1em;font-size:.82em;font-weight:600}.kit-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr));gap:22px;padding:0;list-style:none}.kit-cards img{width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;border-radius:var(--radius,8px)}.kit-files{display:grid;gap:8px;padding:0;list-style:none}.kit-files small{opacity:.78}:is(.kit-cards,.kit-files,.rs-dishes,.pf-grid){margin-inline:0!important;padding:0!important}:is(.kit-cards,.kit-files,.rs-dishes,.pf-grid)>li{margin:0}`;
export function styled(api: PluginApi, own = ''): void {
  api.addFilter(
    'head',
    (html) => `${html.includes('id="kit-css"') ? html : `${html}<style id="kit-css">${CSS}</style>`}${own && `<style>${own}</style>`}`,
  );
}
