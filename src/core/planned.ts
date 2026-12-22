import { allows, canEdit } from './access.ts';
import { all, get, json, now, run, upsert } from './db.ts';
import { reconcile } from './editing.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { findPost, savePost, type Post, type PostInput } from './posts.ts';
import { siteUrl } from './render.ts';
import { findUser, type User } from './users.ts';
import { escapeHtml } from './util.ts';

/**
 * Changes of a published entry that go live at a chosen moment. Until then visitors see the entry
 * as it is. `version` is the one the changes were made from, so whatever happens to the entry in
 * the meantime is joined with them like any other two changes.
 */
export interface Plan { post_id: number; user_id: number; author: string; version: number; due_at: string; error: string; form: [string, string][] }
export async function findPlan(postId: number): Promise<Plan | null> {
  const row = await get("SELECT p.*, COALESCE(u.name, '') AS author FROM {planned_changes} p LEFT JOIN {users} u ON u.id = p.user_id WHERE p.post_id = ?", postId);
  return row ? { post_id: row.post_id, user_id: row.user_id, author: row.author, version: row.version, due_at: row.due_at, error: row.error, form: json(row.form, []) } : null;
}
export const plansOf = async (ids: number[]): Promise<Map<number, { due_at: string; error: string }>> => new Map(ids.length ? (await all(`SELECT post_id, due_at, error FROM {planned_changes} WHERE post_id IN (${ids.map(() => '?').join(', ')})`, ...ids)).map((row) => [Number(row.post_id), { due_at: row.due_at, error: row.error }]) : []);
export const dropPlan = async (postId: number): Promise<void> => { await run('DELETE FROM {planned_changes} WHERE post_id = ?', postId); };

/** Keeps changes for later. `form` is what the person filled in, so the changes can be opened and corrected. */
export async function planChanges(user: User, post: Post, data: PostInput, form: [string, string][], due: string | null): Promise<void> {
  if (post.status !== 'publish' || !allows(user, 'publish', post.type)) throw new Error('Zaplanować można zmiany opublikowanej treści.');
  if (!due || due <= now()) throw new Error('Podaj datę w przyszłości.');
  await upsert('planned_changes', ['post_id'], { post_id: post.id, user_id: user.id, version: post.version, data: JSON.stringify(data), form: JSON.stringify(form), due_at: due, error: '', created_at: now() });
}

/** Brings in everything whose time has come. What cannot be brought in stays, and its author learns why. */
export async function applyPlans(): Promise<number> {
  let done = 0;
  for (const row of await all("SELECT * FROM {planned_changes} WHERE due_at <= ? AND error = ''", now())) {
    const [post, user] = [await findPost(row.post_id), await findUser(row.user_id)];
    try {
      if (!post || post.status === 'trash') throw new Error('Ta treść jest w koszu. Najpierw ją przywróć.');
      if (!user || !canEdit(user, post) || !allows(user, 'publish', post.type)) throw new Error('Osoba, która zaplanowała zmiany, nie ma już do nich prawa.');
      await savePost(await reconcile(json<PostInput>(row.data, {}), post, row.version), post.id, user.id, post.version);
      await run('DELETE FROM {planned_changes} WHERE post_id = ? AND created_at = ?', row.post_id, row.created_at);
      done++;
    } catch (error) {
      const reason = (error as Error).message || 'Coś poszło nie tak.';
      if (!(error as Error).message || 'code' in (error as object)) console.error('[planned]', error);
      await run('UPDATE {planned_changes} SET error = ? WHERE post_id = ? AND created_at = ?', reason.slice(0, 500), row.post_id, row.created_at);
      if (user && post) {
        const say = (text: string, values?: Record<string, string>): string => t(text, values, user.language || mainLanguage());
        const url = siteUrl(`/admin/content/${post.type}/${post.id}`);
        await sendMail({ to: user.email, subject: say('Zaplanowane zmiany nie weszły: {title}', { title: post.title }), html: `<p>${escapeHtml(say(reason))}</p><p>${escapeHtml(say('Zmiany czekają. Otwórz je, popraw i zapisz albo zaplanuj ponownie:'))} <a href="${url}">${url}</a></p>` }).catch((problem) => console.error('[planned]', problem));
      }
    }
  }
  return done;
}
