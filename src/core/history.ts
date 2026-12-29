import { all, get, insert, json, now, run } from './db.ts';
import { t } from './i18n.ts';
import { bringFragment, compareText, fragmentsOf, type Fragment } from './merge.ts';
import { revision, revisions, savePost, workingText, type Post } from './posts.ts';
import { findUser, type User } from './users.ts';
import { cleanHtml, forVisitors, isWithin } from './util.ts';
import { wordsIn } from './words-in.ts';
import { giveWords, paintWriters, writersOf, type Run } from './writers.ts';

/**
 * The past of a text: every save, moments kept between saves and versions with a name. The
 * number of a moment is below zero, of a save above, and zero stands for the present text.
 */
export interface Point {
  id: number;
  name: string;
  author: string;
  at: string;
  kind: 'now' | 'save' | 'moment';
  /** Whether a restore brings the fields back as well. */ whole: boolean;
}
const KEPT = 60;
const EVERY = 10 * 60_000;
const AGE = 30 * 864e5;

export async function pointsOf(post: Post): Promise<Point[]> {
  const saves = (await revisions(post.id)).map((row): Point => ({
    id: Number(row.id),
    name: '',
    author: row.author as string,
    at: row.saved_at as string,
    kind: 'save',
    whole: true,
  }));
  const moments = (
    await all(
      "SELECT m.id, m.name, m.created_at, COALESCE(u.name, '') AS author FROM {moments} m LEFT JOIN {users} u ON u.id = m.user_id WHERE m.post_id = ?",
      post.id,
    )
  ).map((row): Point => ({
    id: -Number(row.id),
    name: row.name as string,
    author: row.author as string,
    at: row.created_at as string,
    kind: 'moment',
    whole: false,
  }));
  return [
    {
      id: 0,
      name: '',
      author: (await findUser(post.editor_id ?? post.author_id))?.name ?? '',
      at: post.updated_at,
      kind: 'now',
      whole: false,
    },
    ...[...saves, ...moments].sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id),
  ];
}
export interface State {
  title: string;
  content: string;
  runs: Run[];
}
export async function stateAt(post: Post, id: number): Promise<State | null> {
  if (!id) return { title: post.title, content: workingText(post), runs: await writersOf(post) };
  const row = id > 0 ? await revision(post.id, id) : await get('SELECT * FROM {moments} WHERE id = ? AND post_id = ?', -id, post.id);
  return row ? { title: row.title, content: row.content, runs: json<Run[]>(row.writers, []) } : null;
}
/** Keeps the present state of a text. Without a name only when the last one is old enough and something has changed. */
export async function keepMoment(
  post: Post,
  user: User,
  { name = '', title, content: html }: { name?: string; title: string; content: string },
): Promise<boolean> {
  const content = cleanHtml(html);
  const label = name.replace(/\s+/g, ' ').trim().slice(0, 120);
  const last = await get(
    'SELECT title, content, created_at FROM {moments} WHERE post_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    post.id,
  );
  if (
    !label &&
    ((last && (isWithin(Date.parse(last.created_at), EVERY) || (last.content === content && last.title === title))) ||
      content === workingText(post))
  )
    return false;
  const present = await stateAt(post, 0);
  const people = present!.runs.flatMap(([by, length]) => Array<number | null>(length).fill(by));
  const words = giveWords(
    content,
    wordsIn(present!.content).map((text, index) => ({ text, by: people[index] ?? null })),
    user.id,
  );
  const runs: Run[] = [];
  for (const { by } of words) {
    const end = runs.at(-1);
    if (end && end[0] === by) end[1]++;
    else runs.push([by, 1]);
  }
  await insert('moments', {
    post_id: post.id,
    user_id: user.id,
    name: label,
    title: title.slice(0, 500),
    content,
    writers: JSON.stringify(runs),
    created_at: now(),
  });
  const [limit] = await all("SELECT id FROM {moments} WHERE post_id = ? AND name = '' ORDER BY id DESC LIMIT 1 OFFSET ?", post.id, KEPT);
  if (limit) await run("DELETE FROM {moments} WHERE post_id = ? AND name = '' AND id <= ?", post.id, limit.id);
  return true;
}
/** Gives a state a name, so that it is easy to find and never goes away by itself. An empty name takes it back. */
export async function namePoint(post: Post, id: number, text: string): Promise<void> {
  const name = text.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (id < 0) {
    await run('UPDATE {moments} SET name = ? WHERE id = ? AND post_id = ?', name, -id, post.id);
    return;
  }
  if (!name) throw new Error('Podaj nazwę wersji.');
  const state = await stateAt(post, id);
  if (!state) throw new Error('Nie ma takiej wersji.');
  const point = (await pointsOf(post)).find((item) => item.id === id)!;
  const row = id ? await revision(post.id, id) : undefined;
  await insert('moments', {
    post_id: post.id,
    user_id: (id ? row?.author_id : (post.editor_id ?? post.author_id)) ?? null,
    name,
    title: state.title,
    content: state.content,
    writers: JSON.stringify(state.runs),
    created_at: point.at,
  });
}
export const pruneMoments = async (): Promise<number> =>
  (await run("DELETE FROM {moments} WHERE name = '' AND created_at < ?", new Date(Date.now() - AGE).toISOString())).changes;

/** Brings back the text of a moment. A save is brought back with its fields by `restoreRevision`. */
export async function restoreMoment(post: Post, id: number, user: User): Promise<Post> {
  const state = await stateAt(post, id);
  if (!state) throw new Error('Nie ma takiej wersji.');
  return savePost({ title: state.title, content: state.content }, post.id, user.id);
}
export async function piecesOf(post: Post, id: number): Promise<Fragment[]> {
  const state = id ? await stateAt(post, id) : null;
  return state ? fragmentsOf(workingText(post), state.content) : [];
}
/** Brings back one fragment as it was then. What others have written elsewhere since stays. */
export async function restorePiece(post: Post, id: number, index: number, was: string, user: User): Promise<Post> {
  const state = await stateAt(post, id);
  const piece = state && fragmentsOf(workingText(post), state.content).find((item) => item.index === index);
  if (!state || piece?.was !== was) throw new Error('Nie ma już tego fragmentu. Odśwież stronę.');
  return savePost({ content: bringFragment(workingText(post), state.content, index) }, post.id, user.id, post.version);
}
/** A new draft with the text of the chosen state. */
export async function copyPoint(post: Post, id: number, user: User): Promise<Post> {
  const state = await stateAt(post, id);
  if (!state) throw new Error('Nie ma takiej wersji.');
  return savePost(
    {
      type: post.type,
      status: 'draft',
      title: t('{title} (kopia)', { title: state.title }),
      content: forVisitors(state.content),
      language: post.language,
      author_id: user.id,
      // The text may be meant for some people only, so its copy is as closed as the entry.
      password: post.password,
      closed: post.closed,
    },
    undefined,
    user.id,
  );
}
export async function paintedAt(post: Post, id: number): Promise<Awaited<ReturnType<typeof paintWriters>> | null> {
  const state = await stateAt(post, id);
  return state && paintWriters(state.content, state.runs);
}
export async function compareTexts(post: Post, from: number, to: number): Promise<{ html: string; changes: number } | null> {
  const [before, after] = await Promise.all([stateAt(post, from), stateAt(post, to)]);
  return before && after ? compareText(forVisitors(before.content), forVisitors(after.content)) : null;
}
