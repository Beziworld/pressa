import { randomUUID } from 'node:crypto';
import { allows, canEdit } from './access.ts';
import { duringApproval, WAITING } from './approvals.ts';
import { isCrossed, all, get, insert, json, now, run, transaction } from './db.ts';
import { reconcile } from './editing.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { demandLayout } from './layout-lock.ts';
import { findPost, meta, savePost, StaleVersion, termIds, workingText, type Post, type PostInput } from './posts.ts';
import { siteUrl } from './render.ts';
import { findUser, type User } from './users.ts';
import { cleanHtml, escapeHtml, forVisitors } from './util.ts';

/**
 * Changes of a published entry that go live at a chosen moment. Until then visitors see the entry
 * as it is. `version` is the one the changes were made from, so whatever happens to the entry in
 * the meantime is joined with them like any other two changes. `revision` is new with every change
 * of the plan, so nobody corrects, cancels or brings in a plan other than the one they have seen.
 */
export interface Plan {
  post_id: number;
  user_id: number;
  author: string;
  version: number;
  revision: string;
  due_at: string;
  error: string;
  data: PlanData;
}
/** `tags` are names typed by hand; they become tags only when the changes go live. */
export interface PlanData {
  input: PostInput;
  tags: Record<string, string>;
  /** Number of the release the changes go live with; then they have no day of their own. */ release?: number;
}
/** Date of changes that go live together with a release. */
export const HELD = '9999-12-30T00:00:00.000Z';
/** Changes that wait for a release, or for all of them. */
export async function plansHeld(
  release?: number,
): Promise<(PlanData & { post_id: number; version: number; revision: string; user_id: number })[]> {
  return (await all('SELECT post_id, user_id, version, revision, data FROM {planned_changes} WHERE due_at = ? ORDER BY post_id', HELD))
    .map((row) => ({
      ...json<PlanData>(row.data, { input: {}, tags: {} }),
      post_id: Number(row.post_id),
      user_id: Number(row.user_id),
      version: Number(row.version),
      revision: String(row.revision),
    }))
    .filter((plan) => release === undefined || plan.release === release);
}
export async function findPlan(postId: number): Promise<Plan | null> {
  const row = await get(
    "SELECT p.*, COALESCE(u.name, '') AS author FROM {planned_changes} p LEFT JOIN {users} u ON u.id = p.user_id WHERE p.post_id = ?",
    postId,
  );
  return row
    ? {
        post_id: row.post_id,
        user_id: row.user_id,
        author: row.author,
        version: row.version,
        revision: row.revision,
        due_at: row.due_at,
        error: row.error,
        data: json<PlanData>(row.data, { input: {}, tags: {} }),
      }
    : null;
}
export const plansOf = async (ids: number[]): Promise<Map<number, { due_at: string; error: string }>> =>
  new Map(
    ids.length
      ? (await all(`SELECT post_id, due_at, error FROM {planned_changes} WHERE post_id IN (${ids.map(() => '?').join(', ')})`, ...ids)).map(
          (row) => [Number(row.post_id), { due_at: row.due_at, error: row.error }],
        )
      : [],
  );
const CHANGED = 'Ktoś zmienił ten plan w międzyczasie. Otwórz go ponownie.';
export async function dropPlan(postId: number, revision: string): Promise<void> {
  if (!(await run('DELETE FROM {planned_changes} WHERE post_id = ? AND revision = ?', postId, revision)).changes) throw new Error(CHANGED);
}

/** Keeps changes for later. `opened` is the revision of the plan being corrected; without it there may be no plan yet. */
export async function planChanges(
  user: User,
  post: Post,
  { input, tags, release }: PlanData,
  due: string | null,
  opened?: string,
): Promise<void> {
  if (post.status !== 'publish' || !allows(user, 'publish', post.type)) throw new Error('Zaplanować można zmiany opublikowanej treści.');
  if (!due || due <= now()) throw new Error('Podaj datę w przyszłości.');
  if (input.content !== undefined)
    demandLayout(user, post.type, await meta(post.id), forVisitors(workingText(post)), forVisitors(cleanHtml(input.content)));
  // The plan has one date of its own, so the state and the date of the entry stay as they are.
  const { status: _, published_at: __, ...changes } = input;
  const values = {
    user_id: user.id,
    version: post.version,
    revision: randomUUID(),
    data: JSON.stringify({ input: changes, tags, ...(due === HELD ? { release } : {}) }),
    due_at: due,
    error: '',
    created_at: now(),
  };
  if (opened) {
    const keys = Object.keys(values) as (keyof typeof values)[];
    if (
      !(
        await run(
          `UPDATE {planned_changes} SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE post_id = ? AND revision = ?`,
          ...keys.map((key) => values[key]),
          post.id,
          opened,
        )
      ).changes
    )
      throw new Error(CHANGED);
    return;
  }
  const taken = 'Ta treść ma już zaplanowane zmiany. Otwórz je albo odwołaj.';
  if (await findPlan(post.id)) throw new Error(taken);
  await insert('planned_changes', { post_id: post.id, ...values }).catch(async (error) => {
    throw (await findPlan(post.id)) ? new Error(taken) : error;
  });
}

export async function movePlan(postId: number, revision: string, due: string): Promise<void> {
  if (due <= now()) throw new Error('Podaj datę w przyszłości.');
  if ((await findPlan(postId))?.due_at === WAITING) throw new Error('Te zmiany czekają na zatwierdzenie.');
  if (
    !(
      await run(
        "UPDATE {planned_changes} SET due_at = ?, revision = ?, error = '' WHERE post_id = ? AND revision = ?",
        due,
        randomUUID(),
        postId,
        revision,
      )
    ).changes
  )
    throw new Error(CHANGED);
}

/** The entry as the plan would have it, joined with what others have changed since the plan was made. */
export async function planJoined(post: Post, { input, tags }: PlanData, version: number): Promise<PostInput> {
  const wanted = { ...input };
  for (const [name, names] of Object.entries(tags))
    wanted.terms = { ...wanted.terms, [name]: await termIds(name, names.split(','), wanted.language || post.language || undefined) };
  return reconcile(wanted, post, version);
}
/** Brings in everything whose time has come. What cannot be brought in stays, and its author learns why. */
export async function applyPlans(): Promise<number> {
  let done = 0;
  for (const row of await all("SELECT post_id, user_id, revision FROM {planned_changes} WHERE due_at <= ? AND error = ''", now())) {
    const user = await findUser(row.user_id);
    try {
      // The plan is used up together with the save, so it goes live once or not at all, however many processes look at it.
      if (
        await transaction(async () => {
          const plan = await findPlan(row.post_id);
          if (
            !(await run("DELETE FROM {planned_changes} WHERE post_id = ? AND revision = ? AND error = ''", row.post_id, row.revision))
              .changes ||
            !plan
          )
            return false;
          const post = await findPost(plan.post_id);
          if (post?.status !== 'publish') throw new Error('Ta treść nie jest już opublikowana.');
          if (!user || user.disabled || !canEdit(user, post) || !allows(user, 'publish', post.type))
            throw new Error('Osoba, która zaplanowała zmiany, nie ma już do nich prawa.');
          const joined = await planJoined(post, plan.data, plan.version);
          await duringApproval(() => savePost(joined, post.id, user.id, post.version));
          return true;
        })
      )
        done++;
    } catch (error) {
      // Somebody saved the entry at this very moment; the next minute joins the changes with that as well.
      if (error instanceof StaleVersion || isCrossed(error)) continue;
      const known = error instanceof Error && !!error.message && !('code' in error);
      if (!known) console.error('[planned]', error);
      const reason = known ? error.message : 'Coś poszło nie tak.';
      const { changes } = await run(
        "UPDATE {planned_changes} SET error = ? WHERE post_id = ? AND revision = ? AND error = ''",
        reason.slice(0, 480),
        row.post_id,
        row.revision,
      );
      const post = changes ? await findPost(row.post_id) : undefined;
      if (user && post) {
        const say = (text: string, values?: Record<string, string>): string => t(text, values, user.language || mainLanguage());
        const url = siteUrl(`/admin/content/${post.type}/${post.id}`);
        await sendMail({
          topic: 'content',
          to: user.email,
          subject: say('Zaplanowane zmiany nie weszły: {title}', { title: post.title }),
          html: `<p>${escapeHtml(say(reason))}</p><p>${escapeHtml(say('Zmiany czekają. Otwórz je, popraw i zapisz albo zaplanuj ponownie:'))} <a href="${url}">${url}</a></p>`,
        }).catch((problem) => console.error('[planned]', problem));
      }
    }
  }
  return done;
}
