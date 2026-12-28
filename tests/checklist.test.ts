import { beforeEach, expect, it } from 'vitest';
import { run } from '../src/core/db.ts';
import { compareConfig, exportConfig } from '../src/core/config.ts';
import { reconcile } from '../src/core/editing.ts';
import { CHECKED, checklistFor, demandChecklist, publishChecked } from '../src/core/checklist.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, savePost } from '../src/core/posts.ts';
import { createEntry, updateEntry, type Access } from '../src/core/service.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'editor');
  await setOption('checklist', [
    { text: 'Read twice', type: '', required: true },
    { text: 'Has a cover', type: 'post', required: false },
    { text: 'Prices checked', type: 'page', required: true },
    { text: ' ', type: '', required: true },
  ]);
});
it('asks for what belongs to the type, and only for required points', async () => {
  expect(checklistFor('post').map((item) => item.text)).toEqual(['Read twice', 'Has a cover']);
  await expect(demandChecklist('post', undefined, 'publish', ['post:Has a cover'])).rejects.toThrow('Read twice');
  await demandChecklist('post', undefined, 'publish', [':Read twice']);
  await demandChecklist('post', undefined, 'draft', []);
  await expect(demandChecklist('page', undefined, 'future', [':Read twice'])).rejects.toThrow('Prices checked');
});
it('looks at the ticks kept with the entry and leaves public entries alone', async () => {
  const post = await savePost({ type: 'post', title: 'A' }, undefined, boss.id);
  await expect(demandChecklist('post', post, 'publish')).rejects.toThrow();
  await savePost({ meta: { [CHECKED]: [':Read twice'] } }, post.id, boss.id);
  await demandChecklist('post', (await findPost(post.id))!, 'publish');
  const live = await savePost({ type: 'post', status: 'publish', title: 'B' }, undefined, boss.id);
  await demandChecklist('post', live, 'publish', []);
});
it('is not skipped by programs', async () => {
  const access: Access = { user: boss, writes: true, via: 'MCP', address: '' };
  await expect(createEntry(access, 'post', { title: 'A', status: 'publish' })).rejects.toThrow('Read twice');
  const draft = await createEntry(access, 'post', { title: 'A' });
  await expect(updateEntry(access, 'post', draft.id, { status: 'publish' })).rejects.toThrow('Read twice');
  expect((await updateEntry(access, 'post', draft.id, { title: 'B' })).title).toBe('B');
});
it('covers private and scheduled entries, also when a point was added later', async () => {
  const hidden = await savePost({ type: 'post', status: 'private', title: 'P' }, undefined, boss.id);
  await expect(demandChecklist('post', hidden, 'publish')).rejects.toThrow('Read twice');
  const [planned, ticked] = [
    await savePost({ type: 'post', status: 'publish', published_at: '2099-01-01T00:00:00.000Z', title: 'F' }, undefined, boss.id),
    await savePost(
      { type: 'post', status: 'publish', published_at: '2099-01-01T00:00:00.000Z', title: 'G', meta: { [CHECKED]: [':Read twice'] } },
      undefined,
      boss.id,
    ),
  ];
  expect(planned.status).toBe('future');
  await run('UPDATE {posts} SET published_at = ? WHERE status = ?', '2020-01-01T00:00:00.000Z', 'future');
  await publishChecked();
  expect((await findPost(planned.id))!.status).toBe('pending');
  expect((await findPost(ticked.id))!.status).toBe('publish');
});
it('adds up ticks of several people', async () => {
  const post = await savePost({ type: 'post', title: 'A', meta: { [CHECKED]: ['a', 'b'] } }, undefined, boss.id);
  await savePost({ meta: { [CHECKED]: ['a', 'b', 'c'] } }, post.id, boss.id);
  const joined = await reconcile({ title: 'B', meta: { [CHECKED]: ['b', 'd'] } }, (await findPost(post.id))!, post.version);
  expect([...(joined.meta![CHECKED] as string[])].sort()).toEqual(['b', 'c', 'd']);
});
it('travels with the settings of a site', async () => {
  const files = JSON.parse(JSON.stringify(await exportConfig()));
  expect(await compareConfig(files)).toEqual([]);
});
