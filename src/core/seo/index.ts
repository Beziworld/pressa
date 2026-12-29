import { randomBytes } from 'node:crypto';
import { all, count, json, now, run } from '../db.ts';
import { addAction } from '../hooks.ts';
import { mainLanguage, withLanguage } from '../i18n.ts';
import { DEFAULTS, isTest, option, setOption, siteAddress } from '../options.ts';
import { field, meta, permalink, setMeta, type Post } from '../posts.ts';
import { followMoves, freeAddress } from '../redirects.ts';
import { basesOf, followBases } from '../rename-type.ts';
import { isHidden } from '../render.ts';
import { contentType, contentTypes, isPublicType } from '../types.ts';
import { analyse, type Result, type Subject } from './analysis.ts';
import { postTexts } from './head.ts';
import { indexLinks, phraseUsers } from './links.ts';
import { seoSettings } from './settings.ts';

const split = (value: unknown): string[] =>
  String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
/** An entry as the analysis needs it. */
export async function subjectOf(post: Post, fields: Record<string, any>): Promise<Subject> {
  const code = post.language || mainLanguage();
  const texts = await withLanguage(code, true, () => postTexts(post, fields, 1, post.id === option('front_page')));
  const phrase = String(fields.seo_focus ?? '');
  return {
    title: texts.title,
    description: texts.description,
    slug: post.slug,
    html: post.content,
    language: code,
    phrase,
    synonyms: split(fields.seo_synonyms),
    related: split(fields.seo_related),
    cornerstone: !!fields.seo_cornerstone,
    host: new URL(siteAddress()).host,
    usedIn: phrase ? (await phraseUsers(phrase, post.id)).length : 0,
  };
}
export const analysePost = async (post: Post): Promise<Result> => analyse(await subjectOf(post, await meta(post.id)));
/** Keeps the scores for the lists; a score without a phrase says nothing, so it is zero. */
async function rate(post: Post): Promise<void> {
  if (!contentType(post.type)?.supports.includes('editor')) return;
  const result = await analysePost(post);
  await setMeta(post.id, '_seo_score', (await field('seo_focus', post, '')) ? result.seoScore : 0);
  await setMeta(post.id, '_seo_reading', result.readingScore);
}

const isLive = (post: Post | null): boolean => post?.status === 'publish' && !post.password && !post.closed;
/** Address of an entry as it was; an entry keeps its row in `previous`, while its parents may have moved since. */
async function moved(post: Post, previous: Post, before: string | undefined): Promise<void> {
  if (previous.status !== 'publish' || post.status !== 'publish') return;
  const [from, to] = [before ?? (await permalink(previous)), await permalink(post)];
  if (from === to) return;
  const moves: [string, string][] = [[from, to]];
  // Pages below carry the address of this one in theirs, so they have moved as well.
  const queue = contentType(post.type)?.hierarchical ? [post.id] : [];
  for (let parent = queue.shift(); parent && moves.length < 500; parent = queue.shift()) {
    for (const child of await all<Post>('SELECT * FROM {posts} WHERE parent_id = ?', parent)) {
      queue.push(child.id);
      const address = await permalink(child);
      if (child.status === 'publish' && address.startsWith(to)) moves.push([from + address.slice(to.length), address]);
    }
  }
  await followMoves(moves);
}

const KEY = 'indexnow_key';
/** File name that proves to IndexNow who owns the site. */
export const indexKey = (): string => option(KEY, '');
/** Tells search engines about changed addresses. The live site does it only when its owner has asked for it. */
export async function announce(urls: string[]): Promise<void> {
  const site = siteAddress();
  if (!seoSettings().indexnow || isTest() || isHidden() || !site.startsWith('https:') || !urls.length) return;
  if (!indexKey()) await setOption(KEY, randomBytes(16).toString('hex'));
  const response = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      host: new URL(site).host,
      key: indexKey(),
      keyLocation: `${site}/${indexKey()}.txt`,
      urlList: urls.map((url) => site + url),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  await setOption('indexnow_state', { at: now(), status: response.status, count: urls.length });
}

/** Sends an address in the background, so nobody waits for it. */
function submit(post: Post): void {
  if (!isLive(post)) return;
  void (async () => {
    if (!(await field('seo_noindex', post, false))) await announce([await permalink(post)]);
  })().catch((error) => console.error('[indexnow]', error.message));
}

const store = globalThis as unknown as { __pressaSeo?: boolean };
/** Connects the search features to events of the content; runs once in a process. */
export function startSeo(): void {
  if (store.__pressaSeo) return;
  store.__pressaSeo = true;
  addAction('option.saved', async (name, value, before) => {
    if (name !== 'category_base' && name !== 'tag_base') return;
    const former = String(before ?? DEFAULTS[name]);
    if (former === value || !seoSettings().auto_redirects) return;
    // A new site has nobody to lead anywhere.
    if (!(await count('SELECT COUNT(*) FROM {terms} WHERE taxonomy = ?', name === 'tag_base' ? 'tag' : 'category'))) return;
    await followBases(basesOf(former), basesOf(String(value)));
  });
  addAction(
    'post.saved',
    async (post, previous, address) => {
      if (!isPublicType(post.type)) return;
      if (previous && seoSettings().auto_redirects) await moved(post, previous, address);
      await indexLinks(post);
      await rate(post);
      // A first publication is announced by its own event, which also comes from the schedule.
      if (previous?.status === 'publish') submit(isLive(post) ? post : previous);
    },
    5,
    'core',
  );
  addAction(
    'post.published',
    async (post) => {
      if (!isPublicType(post.type)) return;
      await freeAddress(await permalink(post));
      await indexLinks(post);
      submit(post);
    },
    5,
    'core',
  );
  addAction(
    'post.trashed',
    async (post) => {
      await run('DELETE FROM {links} WHERE post_id = ?', post.id);
    },
    5,
    'core',
  );
}

export interface Scores {
  seo: number;
  reading: number;
  cornerstone: boolean;
  phrase: string;
}
/** Stored scores of many entries at once, for lists. */
export async function scoresOf(ids: number[]): Promise<Map<number, Scores>> {
  const map = new Map<number, Scores>(ids.map((id) => [id, { seo: 0, reading: 0, cornerstone: false, phrase: '' }]));
  if (!ids.length) return map;
  for (const row of await all(
    `SELECT post_id, name, value FROM {post_meta} WHERE name IN ('_seo_score', '_seo_reading', 'seo_cornerstone', 'seo_focus') AND post_id IN (${ids.map(() => '?').join(', ')})`,
    ...ids,
  )) {
    const scores = map.get(row.post_id)!;
    const value = json<any>(row.value, null);
    if (row.name === '_seo_score') scores.seo = Number(value) || 0;
    else if (row.name === '_seo_reading') scores.reading = Number(value) || 0;
    else if (row.name === 'seo_focus') scores.phrase = String(value ?? '');
    else scores.cornerstone = !!value;
  }
  return map;
}
/** Rates entries that were never rated, for example right after an update. */
export async function rateMissing(limit = 200): Promise<number> {
  const types = contentTypes()
    .filter((type) => type.supports.includes('editor'))
    .map((type) => type.name);
  const posts = await all<Post>(
    `SELECT * FROM {posts} p WHERE p.status != 'trash' AND p.type IN (${types.map(() => '?').join(', ')}) AND NOT EXISTS (SELECT 1 FROM {post_meta} m WHERE m.post_id = p.id AND m.name = '_seo_reading') ORDER BY p.id DESC LIMIT ?`,
    ...types,
    limit,
  );
  for (const post of posts) {
    await rate(post);
    if (post.status === 'publish') await indexLinks(post);
  }
  return posts.length;
}
