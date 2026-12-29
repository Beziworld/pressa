import { beforeAll, beforeEach, expect, test } from 'vitest';
import { addComment, blockAuthor, correctComment, isListed, listComments } from '../src/core/comments.ts';
import { all, get, run } from '../src/core/db.ts';
import { addFilter } from '../src/core/hooks.ts';
import { askToConfirm, confirmSignup, createInvited, invite, inviteLink, pruneSignups, signupOf } from '../src/core/invites.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, savePost } from '../src/core/posts.ts';
import { authenticate, consumeReset, findUser, queryUsers, resetOwner, sessionUser, startSession, type User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
const letters: { to: string; subject: string; html: string }[] = [];
let broken = false;
beforeAll(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
  addFilter('mail.transport', () => ({
    name: 'test',
    send: async (message) => {
      if (broken) throw new Error('No way out');
      letters.push(message);
    },
  }));
});
beforeEach(() => {
  letters.length = 0;
  broken = false;
});
const tokenOf = (html: string): string => /(?:token|confirm)=([\w-]+)/.exec(html)![1];
const PASSWORD = 'long-enough-Passw0rd';

test('an invited person sets the password from a letter and only the newest link works', async () => {
  const id = await createInvited({ login: 'ola', email: 'ola@example.com', name: 'Ola', role: 'author' });
  expect((await findUser(id))!.invited_at).toBeTruthy();
  await invite(id);
  const first = tokenOf(letters[0].html);
  expect([letters[0].to, letters[0].html.includes('ola')]).toEqual(['ola@example.com', true]);
  const days = (Date.parse((await get('SELECT expires_at FROM {password_resets} WHERE user_id = ?', id))!.expires_at) - Date.now()) / 864e5;
  expect(days).toBeGreaterThan(6.9);
  const second = tokenOf(await inviteLink((await findUser(id))!));
  expect(await resetOwner(first)).toBeUndefined();
  expect((await resetOwner(second))!.login).toBe('ola');
  expect(await consumeReset(second, PASSWORD)).toBe(true);
  expect((await authenticate('ola', PASSWORD))!.invited_at).toBeNull();
  await expect(invite(id)).rejects.toThrow('ma już hasło');
});

test('a registration becomes an account only after the address is confirmed', async () => {
  const person = { login: 'jan', email: 'jan@example.com', name: 'Jan', password: PASSWORD };
  await askToConfirm(person, 'subscriber');
  expect((await queryUsers({ search: 'jan@' })).total).toBe(0);
  const token = tokenOf(letters[0].html);
  expect((await signupOf(token))!.login).toBe('jan');
  const id = await confirmSignup(token, 'subscriber');
  expect([(await authenticate('jan', PASSWORD))!.id, (await findUser(id))!.role]).toEqual([id, 'subscriber']);
  await expect(confirmSignup(token, 'subscriber')).rejects.toThrow('wygasł');
  // A known address gets a different letter and the form says nothing.
  await askToConfirm({ ...person, login: 'other', email: 'JAN@example.com' }, 'subscriber');
  expect(letters[1].html).toContain('/admin/reset');
  expect(letters[1].html).not.toContain('confirm=');
  await expect(askToConfirm({ ...person, email: 'x@example.com' }, 'subscriber')).rejects.toThrow('zajęty');
  await expect(askToConfirm({ ...person, login: 'y12', email: 'y@example.com', password: 'short' }, 'subscriber')).rejects.toThrow();
});

test('one mailbox is not flooded, a broken mail is said, and old registrations go away', async () => {
  for (let time = 0; time < 5; time++)
    await askToConfirm({ login: `eve${time}`, email: 'eve@example.com', name: '', password: PASSWORD }, 'subscriber');
  expect(letters).toHaveLength(3);
  broken = true;
  await expect(askToConfirm({ login: 'adam', email: 'adam@example.com', name: '', password: PASSWORD }, 'subscriber')).rejects.toThrow(
    'Nie udało się wysłać',
  );
  await run("UPDATE {plugin_records} SET created_at = '2020-01-01T00:00:00.000Z' WHERE kind = 'signup'");
  expect(await signupOf(tokenOf(letters[0].html))).toBeNull();
  expect(await pruneSignups()).toBeGreaterThan(3);
  expect(await all("SELECT id FROM {plugin_records} WHERE kind = 'signup'")).toEqual([]);
});

test('accounts are found by words, role and state, and the last visit is kept', async () => {
  const token = await startSession(admin.id);
  expect((await findUser(admin.id))!.seen_at).toBeTruthy();
  await run("UPDATE {users} SET seen_at = NULL WHERE login = 'admin'");
  await run("UPDATE {sessions} SET seen_at = '2020-01-01T00:00:00.000Z'");
  expect((await sessionUser(token))!.id).toBe(admin.id);
  expect((await queryUsers({ sort: 'seen' })).users[0].id).toBe(admin.id);
  await createInvited({ login: 'waits', email: 'waits@example.com', name: '100% Waits', role: 'editor' });
  const names = async (filter: object): Promise<string[]> => (await queryUsers(filter)).users.map((user) => user.login);
  expect(await names({ search: '100%' })).toEqual(['waits']);
  expect(await names({ role: 'editor' })).toEqual(['waits']);
  expect(await names({ state: 'invited' })).toEqual(['waits']);
  expect((await queryUsers({ perPage: 1, page: 99 })).users).toHaveLength(1);
  expect(await names({ search: '%', sort: 'constructor' })).toEqual(['waits']);
});

test('comments are searched, corrected and their authors blocked', async () => {
  const post = (await findPost(
    (await savePost({ type: 'post', title: 'Talk', content: '', status: 'publish' } as never, undefined, admin.id)).id,
  ))!;
  const write = (email: string, content: string) => addComment(post, { author: 'Guest', email, url: '', content, parent_id: null }, null);
  const [first, second] = [await write('a@example.com', 'Zebra here'), await write('b@example.com', 'Nothing')];
  const ids = async (more: object): Promise<number[]> => (await listComments('all', 1, 30, more)).items.map((item) => item.id);
  expect(await ids({ search: 'zebra' })).toEqual([first.id]);
  expect(await ids({ post: post.id + 1 })).toEqual([]);
  expect(await ids({ id: second.id })).toEqual([second.id]);
  expect(await correctComment(first, 'Horse here', admin)).toMatchObject({ content: 'Horse here', status: first.status });
  await setOption('comments_blocked', 'casino');
  await blockAuthor(second.id);
  await blockAuthor(second.id);
  expect([isListed('B@example.com'), isListed('a@example.com')]).toEqual([true, false]);
  expect((await write('b@example.com', 'Again')).status).toBe('spam');
});
