import { beforeEach, describe, expect, it } from 'vitest';
import { count, get } from '../src/core/db.ts';
import { publishDue, findPost, savePost } from '../src/core/posts.ts';
import {
  can,
  checkPassword,
  createReset,
  consumeReset,
  deleteUser,
  disableUser,
  endSessions,
  saveUser,
  sessionUser,
  startSession,
  type User,
} from '../src/core/users.ts';
import { beginSetup, checkCode, confirmSetup, removeTwoFactor, totp } from '../src/core/two-factor.ts';
import { account, freshSite, PASSWORD } from './setup.ts';

/** Situations in which people must not lose access, and others must not gain it. */
let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
});
const as = (user: User, role: string): Parameters<typeof saveUser>[0] => ({ login: user.login, email: user.email, name: user.name, role });

describe('the last administrator', () => {
  const left = (): Promise<number> => count("SELECT COUNT(*) FROM {users} WHERE role = 'administrator' AND disabled = 0");
  it('stays, also when two are demoted, deleted or switched off at the same moment', async () => {
    for (const act of [
      (user: User) => saveUser(as(user, 'editor'), user.id),
      (user: User) => deleteUser(user.id, boss.id),
      (user: User) => disableUser(user.id),
    ]) {
      await freshSite();
      boss = await account('boss', 'administrator');
      const second = await account('second', 'administrator');
      const results = await Promise.allSettled([act(boss), act(second)]);
      expect([results.filter((item) => item.status === 'rejected').length, await left()], act.toString()).toEqual([1, 1]);
    }
  });
  it('is one who can really sign in', async () => {
    const second = await account('second', 'administrator');
    await disableUser(second.id);
    await expect(saveUser(as(boss, 'editor'), boss.id)).rejects.toThrow('ostatni administrator');
    await expect(deleteUser(boss.id, second.id)).rejects.toThrow('ostatniego administratora');
  });
});

describe('sessions', () => {
  it('end everywhere else at once when the password changes', async () => {
    const [phone, laptop] = [await startSession(boss.id), await startSession(boss.id)];
    await saveUser({ ...as(boss, 'administrator'), password: 'another-long-password-7' }, boss.id);
    expect([await sessionUser(phone), await sessionUser(laptop)]).toEqual([null, null]);
    expect([await checkPassword(boss.id, PASSWORD), await checkPassword(boss.id, 'another-long-password-7')]).toEqual([false, true]);
    const here = await startSession(boss.id);
    const there = await startSession(boss.id);
    await endSessions(boss.id, here);
    expect([(await sessionUser(here))?.id, await sessionUser(there)]).toEqual([boss.id, null]);
  });
  it('follow a lower role from the next click', async () => {
    const editor = await account('editor', 'editor');
    const token = await startSession(editor.id);
    expect(can(await sessionUser(token), 'edit_others')).toBe(can(editor, 'edit_others'));
    await saveUser(as(editor, 'subscriber'), editor.id);
    const now = await sessionUser(token);
    expect([now?.role, can(now, 'manage_options'), can(now, 'edit_others')]).toEqual(['subscriber', false, false]);
    await disableUser(editor.id);
    expect(await sessionUser(token)).toBeNull();
  });
});

describe('the second step', () => {
  const prepare = async (): Promise<{ secret: string; codes: string[] }> => {
    const { secret } = await beginSetup(boss);
    return { secret, codes: await confirmSetup(boss, totp(secret, Math.floor(Date.now() / 30_000) - 1)) };
  };
  it('takes a code once, also when two people send it in the same second', async () => {
    const { secret, codes } = await prepare();
    const code = totp(secret, Math.floor(Date.now() / 30_000));
    expect(
      (await Promise.all([checkCode(boss.id, code), checkCode(boss.id, code), checkCode(boss.id, code)])).filter(Boolean),
    ).toHaveLength(1);
    expect((await Promise.all([checkCode(boss.id, codes[0]), checkCode(boss.id, codes[0])])).filter(Boolean)).toHaveLength(1);
    expect(await checkCode(boss.id, codes[1])).toBe(true);
  });
  it('counts every wrong code, also when many come at once', async () => {
    const { codes } = await prepare();
    expect((await Promise.all(Array.from({ length: 12 }, () => checkCode(boss.id, 'wrong-code-1')))).filter(Boolean)).toHaveLength(0);
    // The step is locked by now, so even a right code has to wait.
    expect(await checkCode(boss.id, codes[0])).toBe(false);
  });
  it('has a way back for somebody who has lost the telephone and the codes', async () => {
    await prepare();
    await removeTwoFactor(boss.id);
    expect(await get('SELECT 1 AS found FROM {two_factor} WHERE user_id = ?', boss.id)).toBeUndefined();
  });
});

it('gives a link for a new password that works once', async () => {
  const { token } = (await createReset('boss'))!;
  const results = await Promise.all([consumeReset(token, 'first-long-password-1'), consumeReset(token, 'second-long-password-2')]);
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(await consumeReset(token, 'third-long-password-3')).toBe(false);
});

it('publishes what was planned once, also when two servers look at the same moment', async () => {
  const post = await savePost(
    { type: 'post', status: 'future', title: 'Na 9:00', published_at: new Date(Date.now() + 60_000).toISOString() },
    undefined,
    boss.id,
  );
  expect(await publishDue()).toBe(0);
  expect((await findPost(post.id))!.status).toBe('future');
  const { run } = await import('../src/core/db.ts');
  await run('UPDATE {posts} SET published_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), post.id);
  const { addAction, removeOwner } = await import('../src/core/hooks.ts');
  let heard = 0;
  addAction(
    'post.published',
    () => {
      heard++;
    },
    10,
    'test',
  );
  await Promise.all([publishDue(), publishDue(), publishDue()]);
  removeOwner('test');
  expect([(await findPost(post.id))!.status, heard]).toEqual(['publish', 1]);
});
