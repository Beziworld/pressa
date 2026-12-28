import { beforeEach, expect, it } from 'vitest';
import { cleanRules, isShut, mayRead } from '../src/core/closed.ts';
import { insert, now, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { togglePlugin } from '../src/core/plugins.ts';
import { excerpt, findPost, queryPosts, savePost, type Post } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import { searchPosts, updateIndex } from '../src/core/search.ts';
import { entryJson } from '../src/core/service.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { freshSite } from './setup.ts';

const user = async (login: string, role: string): Promise<User> =>
  (await findUser(await saveUser({ login, email: `${login}@example.com`, name: login, role, password: 'something-long-55' })))!;
const LINE = '<div class="block-dynamic" data-block="closed-line" data-attrs="{}"></div>';
beforeEach(async () => {
  await freshSite();
});
const secret = (closed: string, content = `<p>Wstęp dla każdego.</p>${LINE}<p>Tajemnica zakonu.</p>`): Promise<Post> =>
  savePost({ type: 'post', status: 'publish', title: 'Tytuł', content, closed });

it('lets in only those who meet a rule, and nobody by a rule that is not known', async () => {
  const [boss, reader, editor] = [await user('boss', 'administrator'), await user('reader', 'subscriber'), await user('edith', 'author')];
  const who = async (post: Post): Promise<boolean[]> => Promise.all([null, reader, editor, boss].map((one) => mayRead(post, one)));
  expect(await who(await secret(''))).toEqual([true, true, true, true]);
  expect(await who(await secret('user'))).toEqual([false, true, true, true]);
  expect(await who(await secret('role:author'))).toEqual([false, false, true, true]);
  const paid = await secret('plan:7');
  expect(await who(paid)).toEqual([false, false, false, true]);
  addFilter('access.open', (open, post, person) => open || (post.closed === 'plan:7' && person?.id === reader.id), 10, 'test');
  expect(await who(paid)).toEqual([false, true, false, true]);
  removeOwner('test');
  expect([cleanRules(['user', 'user', 'role:x', '<b>', 'a b']), isShut(paid)]).toEqual(['user,role:x', true]);
});
it('never gives the closed part away: page, list, search, API, export', async () => {
  const reader = await user('reader', 'subscriber');
  const post = await secret('user');
  const bare = await secret('user', '<p>Tajemnica zakonu.</p>');
  await updateIndex();
  const words = /Tajemnica|zakonu/;
  expect(await contentHtml(post, null)).toContain('Wstęp dla każdego');
  for (const one of [post, bare])
    for (const text of [
      await contentHtml(one, null),
      await excerpt(one),
      JSON.stringify(await entryJson({ user: null } as any, one, true)),
    ])
      expect(text).not.toMatch(words);
  expect([
    (await searchPosts('zakonu')).total,
    (await queryPosts({ search: 'zakonu' })).total,
    (await queryPosts({ open: true } as any)).total,
  ]).toEqual([0, 0, 0]);
  expect(await contentHtml(post, reader)).toMatch(words);
  expect(JSON.stringify(await entryJson({ user: reader } as any, post, true))).toMatch(words);
  // A link for one person opens this entry and no other.
  const visit = { request: new Request('http://x.pl'), url: new URL('http://x.pl'), user: null, address: '', shared: post.id };
  expect([
    words.test(await duringVisit(visit, () => contentHtml(post))),
    words.test(await duringVisit(visit, () => contentHtml(bare))),
  ]).toEqual([true, false]);
});
it('gives fields meant for editors to nobody else, also inside of rows', async () => {
  const [boss, reader] = [await user('boss', 'administrator'), await user('reader', 'subscriber')];
  await togglePlugin('shop', true);
  const post = await savePost({
    type: 'product',
    status: 'publish',
    title: 'Kubek',
    meta: { shop_price: '10', shop_cost: '3', shop_variants: [{ name: 'S', price: '10', cost: '4' }] },
  });
  const fields = async (one: User | null): Promise<any> => ((await entryJson({ user: one } as any, post, true)) as any).fields;
  expect(await fields(null)).toEqual({ shop_price: '10', shop_variants: [{ name: 'S', price: '10' }] });
  expect(await fields(reader)).not.toHaveProperty('shop_cost');
  expect((await fields(boss)).shop_cost).toBe('3');
  await togglePlugin('shop', false);
});
it('keeps the rule in versions and opens protected files only for readers with access', async () => {
  const reader = await user('reader', 'subscriber');
  await insert('media', {
    file: '2026/film.mp4',
    name: 'film.mp4',
    mime: 'video/mp4',
    bytes: 1,
    alt: '',
    title: '',
    caption: '',
    created_at: now(),
    uuid: 'm',
    access: 'link',
  });
  const post = await secret('user', '<p><a href="/uploads/2026/film.mp4">Film</a></p>');
  expect(await contentHtml(post, reader)).toMatch(/film\.mp4\?until=\d+&amp;key=/);
  expect(await contentHtml(post, null)).not.toContain('film.mp4');
  await savePost({ title: 'Inny' }, post.id);
  expect((await findPost(post.id))!.closed).toBe('user');
  await savePost({ closed: '' }, post.id);
  expect((await findPost(post.id))!.closed).toBe('');
  await run('DELETE FROM {media}');
});
