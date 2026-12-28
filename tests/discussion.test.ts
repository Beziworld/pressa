import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authorsOf, CO_AUTHORS, linksOf } from '../src/core/authors.ts';
import {
  addComment,
  commentTree,
  correctComment,
  deleteComment,
  listComments,
  ownComment,
  ownKey,
  readNoticeKey,
  reportComment,
  setCommentStatus,
  setNotices,
  type Comment,
} from '../src/core/comments.ts';
import { all, get, run } from '../src/core/db.ts';
import { addFilter } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, queryPosts, restoreRevision, revisions, savePost, type Post } from '../src/core/posts.ts';
import { pruneReactions, react, reactionsHtml, reactionsOf } from '../src/core/reactions.ts';
import { deleteUser, saveUser, findUser, type User } from '../src/core/users.ts';
import { innerPath } from '../src/core/util.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
let post: Post;
let sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
  await setOption('comments_moderation', false);
  await setOption('comments_notify', false);
  post = await savePost({ type: 'post', title: 'Wpis', status: 'publish', author_id: boss.id, comments_open: 1 }, undefined, boss.id);
  sent = [];
  addFilter(
    'mail.transport',
    () => ({
      name: 'probe',
      send: async (message: Message) => {
        sent.push(message);
      },
    }),
    10,
    'test',
  );
});
const say = (email: string, content: string, parent: Comment | null = null, notify = false): Promise<Comment> =>
  addComment(
    post,
    { author: email.split('@')[0], email, url: '', content, parent_id: parent?.id ?? null, notify },
    null,
    `1.1.1.${email.length}`,
  );
const settled = (count: number): Promise<void> =>
  vi.waitFor(() => {
    expect(sent.length).toBe(count);
  });

describe('messages about answers', () => {
  it('go once, to the person who asked for them, with a way out in one click', async () => {
    const first = await say('ola@example.com', 'Pytanie', null, true);
    const answer = await say('jan@example.com', 'Odpowiedź <b>', first);
    await settled(1);
    expect(sent[0]).toMatchObject({ to: 'ola@example.com', headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
    expect(sent[0].html).toContain('Odpowiedź &lt;b&gt;');
    // Hidden and approved again: the person has heard about it already.
    await setCommentStatus(answer.id, 'pending');
    await setCommentStatus(answer.id, 'approved');
    // One's own answer and an answer to somebody who did not ask.
    await say('OLA@example.com', 'Sama sobie', first);
    await say('ewa@example.com', 'Do Jana', answer);
    await new Promise((done) => {
      setTimeout(done, 60);
    });
    expect(sent).toHaveLength(1);
    const key = /stop=([\w.%-]+)>/.exec(sent[0].headers!['List-Unsubscribe'])![1];
    expect([readNoticeKey(key), readNoticeKey(`${first.id}.x`), readNoticeKey(key.replace(/^\d+/, '999'))]).toEqual([first.id, 0, 0]);
    const other = await say('ola@example.com', 'Drugi wątek', null, true);
    await setNotices(readNoticeKey(key), false);
    await say('jan@example.com', 'Kolejna', first);
    await say('jan@example.com', 'I tu', other);
    await new Promise((done) => {
      setTimeout(done, 60);
    });
    expect(sent).toHaveLength(1);
  });
  it('wait until the answer is visible', async () => {
    const first = await say('ola@example.com', 'Pytanie', null, true);
    await setOption('comments_moderation', true);
    const answer = await say('jan@example.com', 'Odpowiedź', first);
    await new Promise((done) => {
      setTimeout(done, 40);
    });
    expect(sent).toHaveLength(0);
    await Promise.all([setCommentStatus(answer.id, 'approved'), setCommentStatus(answer.id, 'approved')]);
    await settled(1);
  });
});

it('lets people correct their own words for a few minutes', async () => {
  const mine = await say('ola@example.com', 'Literówak');
  const other = await say('jan@example.com', 'Inny');
  expect((await ownComment(post.id, ownKey(mine.id), null))?.id).toBe(mine.id);
  expect(await ownComment(post.id, ownKey(mine.id), null, other.id)).toBeUndefined();
  expect(await ownComment(post.id, `${other.id}.${ownKey(mine.id).split('.')[1]}`, null)).toBeUndefined();
  expect((await correctComment(mine, ' Literówka ', null)).content).toBe('Literówka');
  expect((await commentTree(post.id))[0].edited_at).toBeTruthy();
  await setOption('comments_blocked', 'casino');
  expect((await correctComment(mine, 'Best casino', null)).status).toBe('spam');
  await setCommentStatus(mine.id, 'approved');
  await setOption('comments_moderation', true);
  expect((await correctComment((await ownComment(post.id, ownKey(mine.id), null))!, 'Inaczej', null)).status).toBe('pending');
  await run('UPDATE {comments} SET created_at = ? WHERE id = ?', new Date(Date.now() - 11 * 6e4).toISOString(), mine.id);
  expect(await ownComment(post.id, ownKey(mine.id), null)).toBeUndefined();
});

it('hides a comment after enough complaints, and a decision settles the matter', async () => {
  const bad = await say('ola@example.com', 'Obraźliwy');
  await Promise.all([reportComment(bad.id, '2.2.2.1'), reportComment(bad.id, '2.2.2.1'), reportComment(bad.id, '2.2.2.1')]);
  expect((await listComments('reported')).items.map((item) => item.reports)).toEqual([1]);
  await reportComment(bad.id, '2.2.2.2');
  await reportComment(bad.id, '2.2.2.3');
  expect((await get('SELECT status FROM {comments} WHERE id = ?', bad.id))!.status).toBe('pending');
  expect(await reportComment(bad.id, '2.2.2.9')).toBe(false);
  await setCommentStatus(bad.id, 'approved');
  for (let turn = 10; turn < 16; turn++) await reportComment(bad.id, `2.2.2.${turn}`);
  expect(await get('SELECT status, reports FROM {comments} WHERE id = ?', bad.id)).toMatchObject({ status: 'approved', reports: 6 });
});

it('keeps the discussion for people with an account when the owner wants that', async () => {
  await setOption('comments_members', true);
  await expect(say('ola@example.com', 'Gość')).rejects.toThrow('Zaloguj się');
  expect((await addComment(post, { author: '', email: '', url: '', content: 'Konto', parent_id: null }, boss)).author).toBe(boss.name);
});

it('counts one reaction of a person, which can be changed and taken back', async () => {
  expect(await reactionsHtml(post.id, '/a')).toBe('');
  await expect(react(post.id, 'like', '3.3.3.3')).rejects.toThrow();
  await setOption('reactions', ['like', 'love', 'nonsense']);
  await Promise.all([react(post.id, 'like', '3.3.3.3'), react(post.id, 'love', '3.3.3.4')]);
  expect(await react(post.id, 'love', '3.3.3.3')).toBe('love');
  expect(Object.fromEntries(await reactionsOf(post.id))).toEqual({ love: 2 });
  expect(await react(post.id, 'love', '3.3.3.3')).toBe('');
  expect(await reactionsHtml(post.id, '/a"', 'love')).toMatch(
    /value="like" aria-pressed="false"[\s\S]*value="love" aria-pressed="true"[^>]*>[\s\S]* 1<\/button>/,
  );
  expect(JSON.stringify(await all('SELECT * FROM {reactions}'))).not.toContain('3.3.3');
  await run('UPDATE {reactions} SET created_at = ?', '2020-01-01T00:00:00.000Z');
  expect(await pruneReactions()).toBe(1);
  expect(Object.fromEntries(await reactionsOf(post.id))).toEqual({ love: 1 });
});

describe('people who write together', () => {
  it('sign the entry and have it on their pages', async () => {
    const [ola, jan] = [await account('ola', 'author'), await account('jan', 'author')];
    const saved = await savePost({ meta: { [CO_AUTHORS]: [jan.id, ola.id, jan.id, 9999] } }, post.id, boss.id);
    expect((await authorsOf(saved)).map((person) => person.id)).toEqual([boss.id, jan.id, ola.id]);
    expect((await queryPosts({ author: ola.id })).posts.map((item) => item.id)).toEqual([post.id]);
    expect((await queryPosts({ author: boss.id })).total).toBe(1);
    await savePost({ meta: { [CO_AUTHORS]: [] } }, post.id, boss.id);
    expect((await queryPosts({ author: ola.id })).total).toBe(0);
    // An earlier version brings its authors back.
    await restoreRevision(post.id, (await revisions(post.id))[0].id, boss.id);
    expect((await authorsOf((await findPost(post.id))!)).map((person) => person.id)).toEqual([boss.id, jan.id, ola.id]);
    await deleteUser(jan.id, ola.id);
    expect((await authorsOf((await findPost(post.id))!)).map((person) => person.id)).toEqual([boss.id, ola.id]);
  });
  it('have a profile with safe links', async () => {
    await saveUser(
      {
        login: boss.login,
        email: boss.email,
        name: boss.name,
        role: boss.role,
        job: ' Redaktorka ',
        links: 'https://www.linkedin.com/in/ola\njavascript:alert(1)\nhttps://a.example/"x\nhttps://blog.example/',
      },
      boss.id,
    );
    const person = (await findUser(boss.id))!;
    expect(person.job).toBe('Redaktorka');
    expect(linksOf(person)).toEqual([
      { url: 'https://www.linkedin.com/in/ola', name: 'LinkedIn' },
      { url: 'https://blog.example/', name: 'blog.example' },
    ]);
    await saveUser({ login: boss.login, email: boss.email, name: 'Inna', role: boss.role }, boss.id);
    expect((await findUser(boss.id))!.job).toBe('Redaktorka');
  });
});
it('leads back only to pages of the site', async () => {
  expect(['/a/?x=1#y', '//evil.example', '/\\evil', 'https://a', '', undefined].map(innerPath)).toEqual(['/a/', '/', '/', '/', '/', '/']);
  const gone = await say('ola@example.com', 'x x');
  await deleteComment(gone.id);
  expect(await reportComment(gone.id, '1.1.1.1')).toBe(false);
});
