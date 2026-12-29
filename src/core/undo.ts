import { all, count, get, insert, json, now, run } from './db.ts';
import { t } from './i18n.ts';
import type { MenuItem } from './menus.ts';
import { option, setOption } from './options.ts';
import { findPost, restorePost, savePost, trashPost, type PostInput } from './posts.ts';

/**
 * A way back from everyday operations. Before a change its author's program writes down what was
 * there, and for a day one button brings it back. What somebody has changed since then stays,
 * because the way back must never destroy newer work.
 */
export type Step =
  | { what: 'post'; id: number; /** Version right after the operation. */ version: number; before: PostInput }
  | { what: 'trash'; id: number }
  | { what: 'untrash'; id: number }
  | { what: 'made'; id: number; /** Version of the copy; one that somebody has worked on since stays. */ version: number }
  | { what: 'media'; id: number }
  | { what: 'menu'; id: number; name: string; items: MenuItem[]; /** Items after the operation. */ after: MenuItem[] }
  | { what: 'term'; row: Record<string, string | number | null>; posts: number[] }
  | {
      what: 'merged';
      id: number;
      into: number;
      /** Entries it has given to the term that stayed. */ added: number[];
      below: number[];
      from: string;
    }
  | { what: 'option'; name: string; value: unknown; /** The value after the operation. */ after: unknown }
  | { what: 'comment'; id: number; status: string; after: string };
export interface Undo {
  id: number;
  label: string;
  at: string;
  count: number;
}
const DAY = 864e5;
const KEPT = 30;

export async function offerUndo(userId: number, label: string, steps: Step[]): Promise<number | undefined> {
  if (!steps.length) return undefined;
  const id = await insert('plugin_records', {
    plugin: 'core',
    kind: 'undo',
    ref: String(userId),
    data: JSON.stringify({ label, steps }),
    created_at: now(),
  });
  const old = (
    await all(
      "SELECT id FROM {plugin_records} WHERE plugin = 'core' AND kind = 'undo' AND ref = ? ORDER BY id DESC LIMIT 100",
      String(userId),
    )
  ).slice(KEPT);
  for (const row of old) await run('DELETE FROM {plugin_records} WHERE id = ?', row.id);
  return id;
}
export const pruneUndo = async (): Promise<number> =>
  (
    await run(
      "DELETE FROM {plugin_records} WHERE plugin = 'core' AND kind = 'undo' AND created_at < ?",
      new Date(Date.now() - DAY).toISOString(),
    )
  ).changes;
export async function listUndo(userId: number): Promise<Undo[]> {
  return (
    await all(
      "SELECT id, data, created_at FROM {plugin_records} WHERE plugin = 'core' AND kind = 'undo' AND ref = ? AND created_at > ? ORDER BY id DESC",
      String(userId),
      new Date(Date.now() - DAY).toISOString(),
    )
  ).map((row) => {
    const { label = '', steps = [] } = json<{ label?: string; steps?: Step[] }>(row.data, {});
    return { id: row.id, label, at: row.created_at, count: steps.length };
  });
}
/** What brings a term back together with its entries. To be read before the term goes. */
export async function termStep(id: number): Promise<Step | undefined> {
  const row = await get('SELECT * FROM {terms} WHERE id = ?', id);
  if (!row) return undefined;
  const posts = (await all('SELECT post_id FROM {term_links} WHERE term_id = ?', id)).map((item) => item.post_id as number);
  return { what: 'term', row, posts };
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Takes one step back; false when somebody has changed the same thing since. */
export async function goBack(step: Step, userId: number): Promise<boolean> {
  if (step.what === 'post') {
    const post = await findPost(step.id);
    if (!post || post.version !== step.version || post.status === 'trash') return false;
    await savePost(step.before, step.id, userId, step.version);
    return true;
  }
  if (step.what === 'trash') {
    const post = await findPost(step.id);
    if (post?.status !== 'trash') return false;
    await restorePost(step.id, true);
    return true;
  }
  if (step.what === 'media') {
    const { restoreMedia } = await import('./media.ts');
    const row = await get('SELECT trashed_at FROM {media} WHERE id = ?', step.id);
    if (!row?.trashed_at) return false;
    await restoreMedia(step.id);
    return true;
  }
  if (step.what === 'menu') {
    const { findMenu, saveMenu } = await import('./menus.ts');
    const menu = await findMenu(step.id);
    if (!menu || !same(menu.items, step.after)) return false;
    await saveMenu(step.name, step.items, step.id);
    return true;
  }
  if (step.what === 'term') {
    const { id, taxonomy, slug } = step.row;
    // The number or the address may have been taken by another term in the meantime.
    if (await get('SELECT id FROM {terms} WHERE id = ? OR (taxonomy = ? AND slug = ?)', id, taxonomy, slug)) return false;
    if (step.row.parent_id && !(await get('SELECT id FROM {terms} WHERE id = ?', step.row.parent_id))) step.row.parent_id = null;
    await run(
      `INSERT INTO {terms} (${Object.keys(step.row).join(', ')}) VALUES (${Object.keys(step.row)
        .map(() => '?')
        .join(', ')})`,
      ...Object.values(step.row),
    );
    for (const post of step.posts)
      if (await findPost(post)) await run('INSERT INTO {term_links} (post_id, term_id) VALUES (?, ?)', post, id).catch(() => undefined);
    return true;
  }
  if (step.what === 'merged') return (await import('./term-merge.ts')).unmerge(step);
  if (step.what === 'made') {
    const post = await findPost(step.id);
    if (!post || post.status === 'trash' || post.version !== step.version) return false;
    await trashPost(step.id);
    return true;
  }
  if (step.what === 'untrash') {
    const post = await findPost(step.id);
    if (!post || post.status === 'trash') return false;
    await trashPost(step.id);
    return true;
  }
  if (step.what === 'option') {
    if (!same(option(step.name as 'site_title'), step.after)) return false;
    await setOption(step.name, step.value);
    return true;
  }
  const { setCommentStatus } = await import('./comments.ts');
  const row = await get('SELECT status FROM {comments} WHERE id = ?', step.id);
  if (row?.status !== step.after) return false;
  await setCommentStatus(step.id, step.status as 'approved');
  return true;
}
/** Settings as they are now, to go with `optionSteps` after a change. */
export const optionsNow = (names: string[]): Map<string, unknown> =>
  new Map(names.map((name) => [name, structuredClone(option(name as 'site_title'))]));
export const optionSteps = (before: Map<string, unknown>): Step[] =>
  [...before].flatMap(([name, value]) => {
    const after = option(name as 'site_title') as unknown;
    return same(value, after) ? [] : [{ what: 'option' as const, name, value, after }];
  });

/** Takes steps back, the newest first, and says what has come of it. */
async function takeBack(steps: Step[], userId: number): Promise<string> {
  let done = 0;
  for (const step of steps.toReversed())
    if (
      await goBack(step, userId).catch((error) => {
        console.error('[undo]', error);
        return false;
      })
    )
      done++;
  if (!done) throw new Error('Nic nie cofnęliśmy, bo ktoś zmienił to później.');
  return done === steps.length ? t('Cofnięto.') : t('Cofnięto {done} z {all}. Resztę ktoś zmienił później.', { done, all: steps.length });
}
/** Takes an operation back once. Returns how many of its changes could be undone. */
export async function undo(id: number, userId: number): Promise<string> {
  const row = await get(
    "SELECT data FROM {plugin_records} WHERE id = ? AND plugin = 'core' AND kind = 'undo' AND ref = ?",
    id,
    String(userId),
  );
  // Taken out first, so two clicks never undo twice.
  if (!row || !(await run('DELETE FROM {plugin_records} WHERE id = ?', id)).changes) throw new Error('Tej operacji nie da się już cofnąć.');
  return takeBack(json<{ steps: Step[] }>(row.data, { steps: [] }).steps, userId);
}

/**
 * What assistants have done with the key of an account. The list belongs to the site and not to
 * one person, and a step can be taken back as long as the log is kept.
 */
export interface AssistantAct {
  id: number;
  name: string;
  tool: string;
  label: string;
  at: string;
  /** Whether there is a way back; it is gone once it has been used. */ back: boolean;
  undone: string;
}
interface ActData {
  name: string;
  tool: string;
  label: string;
  steps: Step[];
  undone?: string;
}
export async function noteAssistant(user: { id: number; name: string }, tool: string, label: string, steps: Step[]): Promise<void> {
  await insert('plugin_records', {
    plugin: 'core',
    kind: 'assistant',
    ref: String(user.id),
    data: JSON.stringify({ name: user.name, tool, label: label.slice(0, 400), steps } satisfies ActData),
    created_at: now(),
  });
}
export async function listAssistant(page = 1, perPage = 50): Promise<{ items: AssistantAct[]; pages: number }> {
  const total = await count("SELECT COUNT(*) FROM {plugin_records} WHERE plugin = 'core' AND kind = 'assistant'");
  const rows = await all(
    "SELECT id, data, created_at FROM {plugin_records} WHERE plugin = 'core' AND kind = 'assistant' ORDER BY id DESC LIMIT ? OFFSET ?",
    perPage,
    (page - 1) * perPage,
  );
  return {
    pages: Math.ceil(total / perPage),
    items: rows.map((row) => {
      const data = json<Partial<ActData>>(row.data, {});
      return {
        id: row.id,
        name: data.name ?? '',
        tool: data.tool ?? '',
        label: data.label ?? '',
        at: row.created_at,
        back: !data.undone && !!data.steps?.length,
        undone: data.undone ?? '',
      };
    }),
  };
}
/** Takes back one act of an assistant. The entry in the log stays, with the name of the person who did it. */
export async function undoAssistant(id: number, user: { id: number; name: string }): Promise<string> {
  const row = await get("SELECT data FROM {plugin_records} WHERE id = ? AND plugin = 'core' AND kind = 'assistant'", id);
  const data = json<ActData | null>(row?.data, null);
  if (!data || data.undone || !data.steps.length) throw new Error('Tej operacji nie da się już cofnąć.');
  const taken = await run(
    'UPDATE {plugin_records} SET data = ? WHERE id = ? AND data = ?',
    JSON.stringify({ ...data, undone: user.name }),
    id,
    row!.data,
  );
  if (!taken.changes) throw new Error('Tej operacji nie da się już cofnąć.');
  try {
    return await takeBack(data.steps, user.id);
  } catch (error) {
    await run('UPDATE {plugin_records} SET data = ? WHERE id = ?', row!.data, id);
    throw error;
  }
}
export const pruneAssistant = async (): Promise<number> =>
  (
    await run(
      "DELETE FROM {plugin_records} WHERE plugin = 'core' AND kind = 'assistant' AND created_at < ?",
      new Date(Date.now() - option('activity_days') * DAY).toISOString(),
    )
  ).changes;
