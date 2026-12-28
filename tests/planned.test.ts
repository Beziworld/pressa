import { beforeEach, expect, it, vi } from 'vitest';
import { count, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { applyPlans, dropPlan, findPlan, planChanges, type PlanData } from '../src/core/planned.ts';
import { findPost, savePost, termIds, trashPost, type Post, type PostInput } from '../src/core/posts.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
let page: Post;
const sent = vi.fn<(message: { to: string; subject: string }) => Promise<void>>(async () => undefined);
const plan = (input: PostInput, tags: Record<string, string> = {}): PlanData => ({ input, tags });
const later = (): string => new Date(Date.now() + 36e5).toISOString();
const due = (): Promise<unknown> => run('UPDATE {planned_changes} SET due_at = ?', '2020-01-01T00:00:00.000Z');
const now = async (): Promise<Post> => (await findPost(page.id))!;
beforeEach(async () => {
  removeOwner('test');
  await freshSite();
  sent.mockClear();
  addFilter('mail.transport', () => ({ name: 't', send: sent as never }), 10, 'test');
  boss = await account('boss', 'editor');
  page = await savePost({ type: 'page', status: 'publish', title: 'Prices', content: '<p>100</p><p>Call us</p>' }, undefined, boss.id);
});

it('go live at their time and not before', async () => {
  await planChanges(boss, page, plan({ title: 'New prices', content: '<p>120</p><p>Call us</p>' }), later());
  expect(await applyPlans()).toBe(0);
  expect((await now()).title).toBe('Prices');
  await due();
  expect(await applyPlans()).toBe(1);
  expect(await now()).toMatchObject({ title: 'New prices', content: '<p>120</p><p>Call us</p>', status: 'publish' });
  expect(await findPlan(page.id)).toBeNull();
  expect(await applyPlans()).toBe(0);
});
it('join with what others did to the page in the meantime', async () => {
  await planChanges(boss, page, plan({ title: 'Prices', content: '<p>120</p><p>Call us</p>' }), later());
  await savePost({ content: '<p>100</p><p>Write to us</p>', excerpt: 'x' }, page.id, boss.id);
  await due();
  await applyPlans();
  expect(await now()).toMatchObject({ content: '<p>120</p><p>Write to us</p>', excerpt: 'x' });
});
it('wait and tell their author when both changed the same words', async () => {
  await planChanges(boss, page, plan({ title: 'Prices', content: '<p>120</p><p>Call us</p>' }), later());
  await savePost({ content: '<p>90</p><p>Call us</p>' }, page.id, boss.id);
  await due();
  expect(await applyPlans()).toBe(0);
  expect((await now()).content).toContain('90');
  expect(await findPlan(page.id)).toMatchObject({
    error: expect.stringContaining('te same fragmenty'),
    data: { input: { content: '<p>120</p><p>Call us</p>' } },
  });
  expect(sent.mock.calls.map(([message]) => message.to)).toEqual([boss.email]);
  await applyPlans();
  expect(sent).toHaveBeenCalledTimes(1);
});
it('need a published page, a date ahead and a person who may still publish', async () => {
  await expect(planChanges(boss, page, plan({}), '2020-01-01T00:00:00.000Z')).rejects.toThrow('w przyszłości');
  await expect(planChanges(await account('writer', 'contributor'), page, plan({}), later())).rejects.toThrow('opublikowanej');
  const draft = await savePost({ type: 'page', title: 'D' }, undefined, boss.id);
  await expect(planChanges(boss, draft, plan({}), later())).rejects.toThrow('opublikowanej');
  await planChanges(boss, page, plan({ title: 'X' }), later());
  await run("UPDATE {users} SET role = 'subscriber' WHERE id = ?", boss.id);
  await due();
  await applyPlans();
  expect((await now()).title).toBe('Prices');
  expect((await findPlan(page.id))!.error).toContain('nie ma już');
  await dropPlan(page.id, (await findPlan(page.id))!.revision);
  await run("UPDATE {users} SET role = 'editor' WHERE id = ?", boss.id);
  await planChanges(boss, page, plan({ title: 'X', status: 'publish' }), later());
  await trashPost(page.id);
  await due();
  await applyPlans();
  expect((await now()).status).toBe('trash');
});
it('are corrected and cancelled only by somebody who has seen the present plan', async () => {
  await planChanges(boss, page, plan({ title: 'A' }), later());
  const first = (await findPlan(page.id))!.revision;
  await expect(planChanges(boss, page, plan({ title: 'B' }), later())).rejects.toThrow('już zaplanowane');
  await planChanges(boss, page, plan({ title: 'C' }), later(), first);
  await expect(planChanges(boss, page, plan({ title: 'D' }), later(), first)).rejects.toThrow('w międzyczasie');
  await expect(dropPlan(page.id, first)).rejects.toThrow('w międzyczasie');
  expect((await findPlan(page.id))!.data.input.title).toBe('C');
});
it('go live once, however many processes look at them', async () => {
  await planChanges(boss, page, plan({ title: 'Once' }), later());
  await due();
  const done = await Promise.all([applyPlans(), applyPlans(), applyPlans()]);
  expect(done.reduce((sum, one) => sum + one, 0)).toBe(1);
  expect(await now()).toMatchObject({ title: 'Once', version: page.version + 1 });
  expect(sent).not.toHaveBeenCalled();
});
it('leave the state and the date alone and make new tags only when they go live', async () => {
  const post = await savePost({ type: 'post', status: 'publish', title: 'News' }, undefined, boss.id);
  await planChanges(
    boss,
    post,
    plan({ status: 'draft', published_at: '2099-01-01T00:00:00.000Z', title: 'News 2' }, { tag: 'fresh, sale' }),
    later(),
  );
  expect(await count("SELECT COUNT(*) FROM {terms} WHERE taxonomy = 'tag'")).toBe(0);
  await due();
  await applyPlans();
  expect(await findPost(post.id)).toMatchObject({ title: 'News 2', status: 'publish', published_at: post.published_at });
  expect((await termIds('tag', ['fresh', 'sale'])).length).toBe(2);
  expect(await count('SELECT COUNT(*) FROM {term_links} WHERE post_id = ?', post.id)).toBe(2);
});
