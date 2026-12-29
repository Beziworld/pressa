import { get } from './db.ts';
import { addAction } from './hooks.ts';
import { dropOption, option, optionNames, setOption } from './options.ts';
import { touchContent, touchPages } from './page-cache.ts';
import type { Post } from './posts.ts';
import { indexPost } from './search.ts';
import { PART } from './types.ts';
import { clockNow, readWhen } from './when.ts';

const KEPT = 'when_';
/** Moments still to come at which a block of the text appears or goes away. */
export const momentsOf = (html: string, now = clockNow()): string[] =>
  [
    ...new Set(
      [...html.matchAll(/\sdata-when="([^"]*)"/g)].flatMap((match) => {
        const { from, until } = readWhen(match[1]);
        return [from, until].filter((time): time is string => !!time && time > now);
      }),
    ),
  ].sort();
async function keepMoments(post: Post): Promise<void> {
  const list = momentsOf(post.content);
  const name = `${KEPT}${post.id}`;
  const before = option<string[] | null>(name, null);
  if (!list.length) return before ? dropOption(name) : undefined;
  if (before?.join() !== list.join()) await setOption(name, list);
}
const store = globalThis as unknown as { __pressaMoments?: boolean };
export function watchMoments(): void {
  if (store.__pressaMoments) return;
  store.__pressaMoments = true;
  addAction('post.saved', keepMoments, 100, 'core');
  addAction('post.deleted', (post) => (option(`${KEPT}${post.id}`, null) ? dropOption(`${KEPT}${post.id}`) : undefined), 100, 'core');
}
/** Renews kept pages and the search when the moment of a block has come. Without such blocks it asks the database about nothing. */
export async function passMoments(): Promise<number> {
  const now = clockNow();
  let passed = 0;
  for (const name of optionNames().filter((item) => /^when_\d+$/.test(item))) {
    const list = option<string[] | null>(name, null) ?? [];
    if (list.length && list[0] > now) continue;
    const post = await get<Post>('SELECT * FROM {posts} WHERE id = ?', Number(name.slice(KEPT.length)));
    const rest = list.filter((time) => time > now);
    await (post && rest.length ? setOption(name, rest) : dropOption(name));
    if (!post) continue;
    passed++;
    await indexPost(post);
    // A part of the site stands on pages that do not name it.
    await (post.type === PART ? touchContent() : touchPages([`post:${post.id}`]));
  }
  return passed;
}
