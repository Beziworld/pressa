import { beforeEach, expect, it } from 'vitest';
import { CHECKED, checklistFor, demandChecklist } from '../src/core/checklist.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, savePost } from '../src/core/posts.ts';
import { createEntry, updateEntry, type Access } from '../src/core/service.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'editor');
  await setOption('checklist', [{ text: 'Read twice', type: '', required: true }, { text: 'Has a cover', type: 'post', required: false }, { text: 'Prices checked', type: 'page', required: true }, { text: ' ', type: '', required: true }]);
});
it('asks for what belongs to the type, and only for required points', async () => {
  expect(checklistFor('post').map((item) => item.text)).toEqual(['Read twice', 'Has a cover']);
  await expect(demandChecklist('post', undefined, 'publish', ['Has a cover'])).rejects.toThrow('Read twice');
  await demandChecklist('post', undefined, 'publish', ['Read twice']);
  await demandChecklist('post', undefined, 'draft', []);
  await expect(demandChecklist('page', undefined, 'future', ['Read twice'])).rejects.toThrow('Prices checked');
});
it('looks at the ticks kept with the entry and leaves public entries alone', async () => {
  const post = await savePost({ type: 'post', title: 'A' }, undefined, boss.id);
  await expect(demandChecklist('post', post, 'publish')).rejects.toThrow();
  await savePost({ meta: { [CHECKED]: ['Read twice'] } }, post.id, boss.id);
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
