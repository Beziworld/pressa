import { AsyncLocalStorage } from 'node:async_hooks';
import { allows, canEdit } from './access.ts';
import { all, get, insert, now, run } from './db.ts';
import { addAction } from './hooks.ts';
import { mainLanguage, t, withLanguage } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option, siteAddress } from './options.ts';
import { roleLabel } from './roles.ts';
import { can, findUser, type User } from './users.ts';
import { escapeHtml } from './util.ts';
import type { Post } from './posts.ts';

/** Date of a change that waits for consent instead of a moment. */
export const WAITING = '9999-12-31T00:00:00.000Z';
export interface Way {
  type: string;
  steps: { role: string }[];
}
/** Roles that have to agree, one after another, before an entry of a type goes live. */
export const stepsFor = (type: string): string[] =>
  option<Way[]>('approvals', [])
    .filter((way) => way.type === type)
    .flatMap((way) => (way.steps ?? []).map((step) => step.role).filter(Boolean))
    .slice(0, 10);
export const needsApproval = (user: User | null, type: string): boolean => stepsFor(type).length > 0 && !can(user, 'skip_approval');

const agreed = new AsyncLocalStorage<boolean>();
/** Runs a save that everybody has agreed to. */
export const duringApproval = <T>(work: () => T): T => agreed.run(true, work);
export const isAgreed = (): boolean => agreed.getStore() === true;

export interface Consent {
  step: number;
  role: string;
  name: string;
  at: string;
}
export interface Approval {
  post: Post;
  steps: string[];
  done: Consent[];
  next: string;
  planned: boolean;
  mark: string;
  author: number | null;
}
/** Where an entry stands on its way. Consents belong to one version of the text, so a later change starts the way anew. */
export async function approvalOf(post: Post): Promise<Approval | null> {
  const steps = stepsFor(post.type);
  if (!steps.length) return null;
  const plan =
    post.status === 'publish'
      ? await get<{ revision: string; user_id: number }>(
          'SELECT revision, user_id FROM {planned_changes} WHERE post_id = ? AND due_at = ?',
          post.id,
          WAITING,
        )
      : undefined;
  if (!plan && post.status !== 'pending') return null;
  const mark = plan ? plan.revision : `v${post.version}`;
  const done = (
    await all<{ step: number; name: string | null; created_at: string }>(
      'SELECT a.step, a.created_at, u.name FROM {approvals} a LEFT JOIN {users} u ON u.id = a.user_id WHERE a.post_id = ? AND a.mark = ? ORDER BY a.step',
      post.id,
      mark,
    )
  ).map((row) => ({ step: Number(row.step), role: steps[Number(row.step)] ?? '', name: row.name ?? '', at: row.created_at }));
  return { post, steps, done, next: steps[done.length] ?? '', planned: !!plan, mark, author: plan ? Number(plan.user_id) : post.author_id };
}
/** Only a person of the role whose turn it is; the author never agrees to their own text, unless they may do everything. */
export const mayApprove = (user: User | null, approval: Approval): boolean =>
  !!user && !!approval.next && (can(user, '*') || (user.role === approval.next && user.id !== approval.author));

/** Says yes to the present step. After the last one the entry goes live. True when it did. */
export async function approve(user: User, post: Post, mark: string): Promise<boolean> {
  const approval = await approvalOf(post);
  if (!approval || approval.mark !== mark) throw new Error('Ta treść zmieniła się w międzyczasie. Przeczytaj ją jeszcze raz.');
  if (!mayApprove(user, approval)) throw new Error('Teraz kolej na kogoś innego.');
  const step = approval.done.length;
  // One consent for each step: the second of two people who press at once learns that it is done.
  await insert('approvals', { post_id: post.id, mark, step, user_id: user.id, created_at: now() }).catch(() => {
    throw new Error('Ktoś zatwierdził to przed chwilą.');
  });
  if (step + 1 < approval.steps.length) {
    await tellNext((await approvalOf(post))!);
    return false;
  }
  if (approval.planned) {
    const { applyPlans } = await import('./planned.ts');
    await run('UPDATE {planned_changes} SET due_at = ? WHERE post_id = ? AND revision = ?', now(), post.id, mark);
    // Somebody may be saving the same entry at this moment. What is still left after these tries goes in within a minute.
    for (let turn = 0; turn < 5; turn++) {
      await applyPlans();
      if (!(await get("SELECT 1 AS found FROM {planned_changes} WHERE post_id = ? AND revision = ? AND error = ''", post.id, mark))) break;
      await new Promise((resolve) => {
        setTimeout(resolve, 40 * (turn + 1));
      });
    }
  } else {
    const { savePost } = await import('./posts.ts');
    await duringApproval(() => savePost({ status: 'publish' }, post.id, user.id, post.version));
  }
  await run('DELETE FROM {approvals} WHERE post_id = ?', post.id);
  const writer = await findUser(approval.author);
  if (writer && writer.id !== user.id)
    await tell(
      [writer],
      t('Zatwierdzone: {title}', { title: post.title }, mainLanguage()),
      t('Treść jest już na stronie.', {}, mainLanguage()),
      post,
    );
  return true;
}
/** Gives a text back to its author with a word about what to correct. */
export async function giveBack(user: User, post: Post, mark: string, text: string): Promise<void> {
  const approval = await approvalOf(post);
  if (!approval || approval.mark !== mark) throw new Error('Ta treść zmieniła się w międzyczasie. Przeczytaj ją jeszcze raz.');
  if (!mayApprove(user, approval)) throw new Error('Teraz kolej na kogoś innego.');
  if (!text.trim()) throw new Error('Napisz, co poprawić.');
  const { addNote } = await import('./notes.ts');
  await addNote(post, user, text.trim(), null, { others: approval.author ? [approval.author] : [] });
  await run('DELETE FROM {approvals} WHERE post_id = ?', post.id);
  if (!approval.planned) {
    const { savePost } = await import('./posts.ts');
    await savePost({ status: 'revise' }, post.id, user.id);
  }
}
/** Everything that waits, with what this account may decide first. */
export async function approvalsFor(user: User): Promise<Approval[]> {
  const types = [...new Set(option<Way[]>('approvals', []).map((way) => way.type))].filter((type) => stepsFor(type).length);
  if (!types.length) return [];
  const rows = await all<Post>(
    `SELECT p.* FROM {posts} p WHERE p.type IN (${types.map(() => '?').join(', ')}) AND (p.status = 'pending' OR (p.status = 'publish' AND EXISTS (SELECT 1 FROM {planned_changes} c WHERE c.post_id = p.id AND c.due_at = ?))) ORDER BY p.updated_at LIMIT 200`,
    ...types,
    WAITING,
  );
  const list = (await Promise.all(rows.map(approvalOf))).filter(
    (item): item is Approval => !!item && (mayApprove(user, item) || canEdit(user, item.post) || allows(user, 'publish', item.post.type)),
  );
  return list.sort((a, b) => Number(mayApprove(user, b)) - Number(mayApprove(user, a)));
}
async function tell(people: Pick<User, 'email'>[], subject: string, text: string, post: Post): Promise<void> {
  await withLanguage(mainLanguage(), true, async () => {
    for (const person of people.slice(0, 30))
      await sendMail({
        topic: 'content',
        to: person.email,
        subject,
        html: `<p>${escapeHtml(text)}</p><p><a href="${siteAddress()}/admin/approvals">${escapeHtml(post.title)}</a></p>`,
      }).catch((error) => console.error('[approvals]', error.message));
  });
}
/** Writes to the people whose turn it is. */
export async function tellNext(approval: Approval): Promise<void> {
  if (!approval.next) return;
  const people = await all<{ id: number; email: string }>('SELECT id, email FROM {users} WHERE role = ?', approval.next);
  await tell(
    people.filter((person) => Number(person.id) !== approval.author),
    t('Do zatwierdzenia: {title}', { title: approval.post.title }, mainLanguage()),
    t('Treść czeka na decyzję roli: {role}.', { role: roleLabel(approval.next) }, mainLanguage()),
    approval.post,
  );
}
const store = globalThis as unknown as { __pressaApprovals?: boolean };
export function watchApprovals(): void {
  if (store.__pressaApprovals) return;
  store.__pressaApprovals = true;
  addAction(
    'post.saved',
    (post, previous) => {
      if (post.status === 'pending' && previous?.status !== 'pending' && stepsFor(post.type).length)
        void approvalOf(post)
          .then((approval) => approval && tellNext(approval))
          .catch((error) => console.error('[approvals]', error));
    },
    200,
    'core',
  );
}
