import { all } from '@/core/db';
import { applyFilters } from '@/core/hooks';
import { language, own, t } from '@/core/i18n';
import { imageTag } from '@/core/media';
import { option } from '@/core/options';
import { excerpt, formatDate, meta, permalink, type Post } from '@/core/posts';
import { titleHtml } from '@/core/render';
import { contentTypes } from '@/core/types';
import { escapeHtml } from '@/core/util';

/** Front page of a newsroom: some places are filled by hand, and rules fill the rest. */
export type Look = 'lead' | 'grid' | 'list' | 'line';
export interface Section {
  name: string;
  look: Look;
  /** How many texts. */ count: number;
  /** Texts chosen by hand, each in its own place; zero leaves the place to the rule. */ pins: number[];
  /** Rule for free places. */ type: string;
  term: number;
  order: 'new' | 'changed' | 'old';
  /** Only texts younger than this many hours; zero for all. */ hours: number;
}
/** One arrangement, valid from a moment until the next one begins. */
export interface Front {
  id: string;
  from: string;
  by: string;
  sections: Section[];
}
/** An arrangement being worked on, which visitors do not see. It has the number of the one it is going to replace, or a new one. */
export interface Draft {
  id: string;
  /** Empty: from the moment it is published. */ from: string;
  by: string;
  at: string;
  sections: Section[];
}
export const OPTION = 'nr_fronts';
export const DRAFTS = 'nr_drafts';
export const LOOKS: Look[] = ['lead', 'grid', 'list', 'line'];
export const frontsOf = (): Front[] => [...option<Front[]>(OPTION, [])].sort((a, b) => a.from.localeCompare(b.from));
export const draftsOf = (): Draft[] => [...option<Draft[]>(DRAFTS, [])].sort((a, b) => a.at.localeCompare(b.at));
export const frontAt = (at: string): Front | null =>
  frontsOf()
    .filter((front) => front.from <= at)
    .at(-1) ?? null;
export const FIRST: Section[] = [
  { name: '', look: 'lead', count: 1, pins: [], type: '', term: 0, order: 'new', hours: 0 },
  { name: '', look: 'grid', count: 6, pins: [], type: '', term: 0, order: 'new', hours: 0 },
];
const types = (chosen: string): string[] => {
  const names = contentTypes()
    .filter((type) => type.name !== 'page' && type.supports.includes('editor'))
    .map((type) => type.name);
  return chosen && names.includes(chosen) ? [chosen] : names.includes('post') && !chosen ? ['post'] : names;
};
/**
 * Texts of every section, none of them twice. `at` may lie in the future: then texts planned until
 * that moment are counted as published, so an editor sees tomorrow today.
 */
export async function fill(sections: Section[], at: string, code = language()): Promise<Post[][]> {
  const shown = new Set<number>();
  const open = "p.password IS NULL AND ((p.status = 'publish' AND p.published_at <= ?) OR (p.status = 'future' AND p.published_at <= ?))";
  const now = new Date().toISOString();
  const [published, planned] = [at, at > now ? at : '0000'];
  const pins = [...new Set(sections.flatMap((section) => section.pins.slice(0, section.count)).filter(Boolean))];
  const byHand = new Map(
    (pins.length
      ? await all<Post>(
          `SELECT p.* FROM {posts} p WHERE p.id IN (${pins.map(() => '?').join(', ')}) AND ${open}`,
          ...pins,
          published,
          planned,
        )
      : []
    ).map((post) => [post.id, post]),
  );
  // Hand-picked texts are taken first, so a rule of an earlier section does not use them up.
  for (const id of byHand.keys()) shown.add(id);
  const used = new Set<number>();
  const result: Post[][] = [];
  for (const section of sections) {
    const count = Math.min(40, Math.max(1, section.count));
    const names = types(section.type);
    const order =
      { new: 'p.published_at DESC, p.id DESC', changed: 'p.updated_at DESC, p.id DESC', old: 'p.published_at, p.id' }[section.order] ??
      'p.published_at DESC, p.id DESC';
    const rows = await all<Post>(
      `SELECT p.* FROM {posts} p WHERE p.type IN (${names.map(() => '?').join(', ')}) AND ${open} AND p.language IN (?, '') ${section.term ? 'AND p.id IN (SELECT post_id FROM {term_links} WHERE term_id = ?)' : ''} ${section.hours ? 'AND p.published_at >= ?' : ''} ORDER BY ${order} LIMIT ?`,
      ...names,
      published,
      planned,
      code,
      ...(section.term ? [section.term] : []),
      ...(section.hours ? [new Date(Date.parse(at) - section.hours * 36e5).toISOString()] : []),
      count + shown.size,
    );
    const rest = rows.filter((post) => !shown.has(post.id));
    const list: Post[] = [];
    for (let place = 0; place < count; place++) {
      const pinned = byHand.get(section.pins[place] ?? 0);
      const post = pinned && !used.has(pinned.id) ? pinned : rest.shift();
      if (!post) continue;
      used.add(post.id);
      shown.add(post.id);
      list.push(post);
    }
    result.push(list);
  }
  return result;
}
async function item(post: Post, look: Look, level: number): Promise<string> {
  const card = look === 'grid' ? await applyFilters('entry.card', '', post) : '';
  if (card) return `<li>${card}</li>`;
  const url = escapeHtml(await permalink(post));
  const picture =
    look !== 'line' && post.featured_id
      ? `<a class="nr-picture" href="${url}" tabindex="-1" aria-hidden="true">${await imageTag(post.featured_id, { size: look === 'lead' ? 'large' : 'medium', alt: '', ...(look === 'lead' ? {} : { sizes: '(min-width: 800px) 380px, 100vw' }) })}</a>`
      : '';
  return `<li>${picture}<div><h${level}><a href="${url}">${await titleHtml(post)}</a></h${level}>${look === 'lead' || look === 'grid' ? `<p>${escapeHtml(await excerpt(post, look === 'lead' ? 40 : 20))}</p>` : ''}<small>${escapeHtml(formatDate(post.published_at ?? post.created_at, look === 'line' ? { timeStyle: 'short' } : { dateStyle: 'medium' }))}</small></div></li>`;
}
export async function frontHtml(front: Pick<Front, 'sections'> | null, at: string): Promise<string> {
  const sections = front?.sections ?? FIRST;
  const lists = await fill(sections, at);
  const parts = await Promise.all(
    sections.map(async (section, index) =>
      lists[index].length
        ? `<div class="nr-section is-${section.look}">${section.name ? `<h2>${escapeHtml(own(section.name))}</h2>` : ''}<ul>${(await Promise.all(lists[index].map((post) => item(post, section.look, section.name ? 3 : 2)))).join('')}</ul></div>`
        : '',
    ),
  );
  return parts.join('') ? `<div class="nr-front">${parts.join('')}</div>` : '';
}

/* Urgent news across the top of every page */
export interface Bar {
  text: string;
  url: string;
  until: string;
  /** Set for a warning, which is read out at once. */ loud: boolean;
}
export const BAR = 'nr_bar';
export const barNow = (): Bar | null => {
  const bar = option<Bar | null>(BAR, null);
  return bar?.text && (!bar.until || bar.until > new Date().toISOString()) ? bar : null;
};
export const barHtml = (bar: Bar): string =>
  `<div class="nr-bar${bar.loud ? ' is-loud' : ''}" role="region" aria-label="${escapeHtml(t('Pilne'))}"><p><strong>${escapeHtml(t('Pilne'))}</strong> ${bar.url ? `<a href="${escapeHtml(bar.url)}">${escapeHtml(own(bar.text))}</a>` : escapeHtml(own(bar.text))}</p></div>`;

/* Series */
export const SERIES = 'seria';
export async function partsOf(term: number): Promise<Post[]> {
  const rows = await all<Post>(
    "SELECT p.* FROM {posts} p JOIN {term_links} l ON l.post_id = p.id WHERE l.term_id = ? AND p.status = 'publish' AND p.password IS NULL ORDER BY p.published_at, p.id LIMIT 300",
    term,
  );
  const place = new Map(
    await Promise.all(rows.map(async (post): Promise<[number, number]> => [post.id, Number((await meta(post.id)).nr_part) || 0])),
  );
  // Parts with a number go by it, and the others by the day they came out.
  return rows.every((post) => place.get(post.id)) ? [...rows].sort((a, b) => place.get(a.id)! - place.get(b.id)!) : rows;
}
