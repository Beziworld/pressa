import { all, get, insert, json, now, run } from './db.ts';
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
  | { what: 'media'; id: number }
  | { what: 'menu'; id: number; name: string; items: MenuItem[]; /** Items after the operation. */ after: MenuItem[] }
  | { what: 'term'; row: Record<string, string | number | null>; posts: number[] }
  | { what: 'option'; name: string; value: unknown; /** The value after the operation. */ after: unknown }
  | { what: 'comment'; id: number; status: string; after: string };
export interface Undo { id: number; label: string; at: string; count: number }
const DAY = 864e5;
const KEPT = 30;

export async function offerUndo(userId: number, label: string, steps: Step[]): Promise<number | undefined> {
  if (!steps.length) return undefined;
  const id = await insert('plugin_records', { plugin: 'core', kind: 'undo', ref: String(userId), data: JSON.stringify({ label, steps }), created_at: now() });
  const old = (await all("SELECT id FROM {plugin_records} WHERE plugin = 'core' AND kind = 'undo' AND ref = ? ORDER BY id DESC LIMIT 100", String(userId))).slice(KEPT);
  for (const row of old) await run('DELETE FROM {plugin_records} WHERE id = ?', row.id);
  return id;
}
export const pruneUndo = async (): Promise<number> => (await run("DELETE FROM {plugin_records} WHERE plugin = 'core' AND kind = 'undo' AND created_at < ?", new Date(Date.now() - DAY).toISOString())).changes;
export async function listUndo(userId: number): Promise<Undo[]> {
  return (await all("SELECT id, data, created_at FROM {plugin_records} WHERE plugin = 'core' AND kind = 'undo' AND ref = ? AND created_at > ? ORDER BY id DESC", String(userId), new Date(Date.now() - DAY).toISOString()))
    .map((row) => { const { label = '', steps = [] } = json<{ label?: string; steps?: Step[] }>(row.data, {}); return { id: row.id, label, at: row.created_at, count: steps.length }; });
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
async function goBack(step: Step, userId: number): Promise<boolean> {
  if (step.what === 'post') { const post = await findPost(step.id); if (!post || post.version !== step.version || post.status === 'trash') return false; await savePost(step.before, step.id, userId, step.version); return true; }
  if (step.what === 'trash') { const post = await findPost(step.id); if (post?.status !== 'trash') return false; await restorePost(step.id); return true; }
  if (step.what === 'media') { const { restoreMedia } = await import('./media.ts'); const row = await get('SELECT trashed_at FROM {media} WHERE id = ?', step.id); if (!row?.trashed_at) return false; await restoreMedia(step.id); return true; }
  if (step.what === 'menu') { const { findMenu, saveMenu } = await import('./menus.ts'); const menu = await findMenu(step.id); if (!menu || !same(menu.items, step.after)) return false; await saveMenu(step.name, step.items, step.id); return true; }
  if (step.what === 'term') {
    const { id, taxonomy, slug } = step.row;
    // The number or the address may have been taken by another term in the meantime.
    if (await get('SELECT id FROM {terms} WHERE id = ? OR (taxonomy = ? AND slug = ?)', id, taxonomy, slug)) return false;
    if (step.row.parent_id && !(await get('SELECT id FROM {terms} WHERE id = ?', step.row.parent_id))) step.row.parent_id = null;
    await run(`INSERT INTO {terms} (${Object.keys(step.row).join(', ')}) VALUES (${Object.keys(step.row).map(() => '?').join(', ')})`, ...Object.values(step.row));
    for (const post of step.posts) if (await findPost(post)) await run('INSERT INTO {term_links} (post_id, term_id) VALUES (?, ?)', post, id).catch(() => undefined);
    return true;
  }
  if (step.what === 'untrash') { const post = await findPost(step.id); if (!post || post.status === 'trash') return false; await trashPost(step.id); return true; }
  if (step.what === 'option') { if (!same(option(step.name as 'site_title'), step.after)) return false; await setOption(step.name, step.value); return true; }
  const { setCommentStatus } = await import('./comments.ts'); const row = await get('SELECT status FROM {comments} WHERE id = ?', step.id); if (row?.status !== step.after) return false; await setCommentStatus(step.id, step.status as 'approved');
  return true;
}
/** Settings as they are now, to go with `optionSteps` after a change. */
export const optionsNow = (names: string[]): Map<string, unknown> => new Map(names.map((name) => [name, structuredClone(option(name as 'site_title'))]));
export const optionSteps = (before: Map<string, unknown>): Step[] => [...before].flatMap(([name, value]) => { const after = option(name as 'site_title') as unknown; return same(value, after) ? [] : [{ what: 'option' as const, name, value, after }]; });

/** Takes an operation back once. Returns how many of its changes could be undone. */
export async function undo(id: number, userId: number): Promise<string> {
  const row = await get("SELECT data FROM {plugin_records} WHERE id = ? AND plugin = 'core' AND kind = 'undo' AND ref = ?", id, String(userId));
  // Taken out first, so two clicks never undo twice.
  if (!row || !(await run('DELETE FROM {plugin_records} WHERE id = ?', id)).changes) throw new Error('Tej operacji nie da się już cofnąć.');
  const { steps } = json<{ steps: Step[] }>(row.data, { steps: [] });
  let done = 0;
  for (const step of steps.reverse()) if (await goBack(step, userId).catch((error) => { console.error('[undo]', error); return false; })) done++;
  if (!done) throw new Error('Nic nie cofnęliśmy, bo ktoś zmienił to później.');
  return done === steps.length ? t('Cofnięto.') : t('Cofnięto {done} z {all}. Resztę ktoś zmienił później.', { done, all: steps.length });
}
