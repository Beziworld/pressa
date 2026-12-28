import { afterEach, beforeEach, expect, it } from 'vitest';
import { createBackup, readBackup, removeBackup, restoreBackup } from '../src/core/archive.ts';
import { count, get, insert, now } from '../src/core/db.ts';
import { addAction, removeOwner } from '../src/core/hooks.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { savePost } from '../src/core/posts.ts';
import { deleteForGood, erased, erasePerson, pruneErased, repeatErasures } from '../src/core/privacy.ts';
import { deleteUser, findUser } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const EMAIL = 'jan@example.com';
let post = 0;
const say = (email: string) =>
  insert('comments', { post_id: post, author: 'Jan', email, url: '', content: 'Hello', status: 'approved', created_at: now() });
const signed = (email = EMAIL): Promise<number> => count('SELECT COUNT(*) FROM {comments} WHERE email = ?', email);
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
async function copy(): Promise<Buffer> {
  const name = await createBackup();
  const data = await readBackup(name);
  removeBackup(name);
  await pause();
  return data;
}

beforeEach(async () => {
  await freshSite();
  const admin = await account('boss', 'administrator');
  post = (await savePost({ type: 'page', status: 'publish', title: 'Page', author_id: admin.id }, undefined, admin.id)).id;
  await say(EMAIL);
  await say('ola@example.com');
});
afterEach(() => removeOwner('erased-test'));

it('erases again what an older copy brought back, together with the part of plugins', async () => {
  const older = await copy();
  await erasePerson(EMAIL);
  expect(JSON.stringify(option('erased_marks', null))).not.toContain('jan');
  const asked: string[] = [];
  addAction(
    'personal.erase',
    (email) => {
      asked.push(email);
    },
    10,
    'erased-test',
  );
  await restoreBackup(older);
  expect([await signed(), await signed('ola@example.com'), asked]).toEqual([0, 1, [EMAIL]]);
  expect(erased()).toMatchObject([{ at: expect.any(String) }]);
  expect(erased()[0].again).toBeUndefined();
  // The list outlives the restore, so the same copy may be used once more.
  await restoreBackup(older);
  expect(await signed()).toBe(0);
});
it('leaves what a person sent after the erasure', async () => {
  await erasePerson(EMAIL);
  await pause();
  await say(EMAIL);
  const later = await copy();
  await restoreBackup(later);
  expect(await signed()).toBe(1);
});
it('leaves people of the live site alone when a test copy is brought over', async () => {
  await setOption('environment', 'test');
  const test = await copy();
  await setOption('environment', 'production');
  await erasePerson(EMAIL);
  await say(EMAIL);
  await restoreBackup(test);
  expect([await signed(), option('environment'), erased().length]).toEqual([1, 'production', 1]);
});
it('waits with the erasure for the end of the safe mode', async () => {
  const older = await copy();
  await erasePerson(EMAIL);
  process.env.PRESSA_SAFE = '1';
  try {
    await restoreBackup(older);
  } finally {
    delete process.env.PRESSA_SAFE;
  }
  expect([await signed(), erased()[0].again]).toEqual([1, true]);
  await repeatErasures();
  expect([await signed(), erased()[0].again]).toEqual([0, undefined]);
});
it('decides anew when a newer copy follows an older one before the erasure', async () => {
  const older = await copy();
  await erasePerson(EMAIL);
  await pause();
  await say(EMAIL);
  const newer = await copy();
  process.env.PRESSA_SAFE = '1';
  try {
    await restoreBackup(older);
    await restoreBackup(newer);
  } finally {
    delete process.env.PRESSA_SAFE;
  }
  await repeatErasures();
  expect([await signed(), erased()[0].again]).toEqual([1, undefined]);
});
it('finishes an erasure broken off half way, also from a copy made in that state', async () => {
  await setOption('erased_marks', [{ who: encrypt(EMAIL), at: new Date().toISOString(), again: true }]);
  await pause();
  const broken = await copy();
  await repeatErasures();
  expect([await signed(), erased()[0].again]).toEqual([0, undefined]);
  await restoreBackup(broken);
  expect([await signed(), erased()[0].again]).toEqual([0, undefined]);
});
it('does not call an erasure done when the address cannot be read', async () => {
  await setOption('erased_marks', [
    { who: 'unreadable', at: '2020-01-01T00:00:00.000Z', again: true },
    { who: encrypt(EMAIL), at: '2020-01-01T00:00:00.000Z', again: true },
  ]);
  expect([await pruneErased(), erased().length]).toEqual([1, 1]);
  await setOption('erased_marks', [{ who: 'unreadable', at: new Date().toISOString(), again: true }]);
  await repeatErasures();
  expect(erased()[0].again).toBe(true);
});
it('keeps one entry for a person and forgets it after a year without older copies', async () => {
  await erasePerson(EMAIL);
  await erasePerson(EMAIL);
  expect(erased()).toHaveLength(1);
  const at = (days: number): string => new Date(Date.now() - days * 864e5).toISOString();
  await setOption('erased_marks', [
    { who: encrypt('a@example.com'), at: at(500) },
    { who: encrypt('b@example.com'), at: at(400) },
    { who: encrypt('c@example.com'), at: at(300) },
  ]);
  expect(await pruneErased(at(450))).toBe(1);
  expect(await pruneErased()).toBe(1);
  expect(erased()).toHaveLength(1);
  expect(await get("SELECT value FROM {options} WHERE name = 'erased_marks'")).toBeTruthy();
});

it('deletes an account again when its owner asked for it, and brings back one deleted by mistake', async () => {
  const [jan, ola, heir] = [await account('jan', 'author'), await account('ola', 'author'), await account('ewa', 'editor')];
  const text = await savePost({ type: 'post', status: 'publish', title: 'By Jan', author_id: jan.id }, undefined, jan.id);
  const older = await copy();
  await deleteForGood(jan.id, heir.id);
  await deleteUser(ola.id, heir.id);
  await restoreBackup(older);
  expect([(await findUser(jan.id))?.login, (await findUser(ola.id))?.login]).toEqual([undefined, 'ola']);
  expect(await get('SELECT author_id FROM {posts} WHERE id = ?', text.id)).toMatchObject({ author_id: heir.id });
  expect(erased()).toHaveLength(1);
  expect(erased()[0].again).toBeUndefined();
});
it('leaves no wish behind when the account has to stay', async () => {
  const boss = await get("SELECT id FROM {users} WHERE login = 'boss'");
  await expect(deleteForGood(boss!.id, boss!.id)).rejects.toThrow();
  expect(erased()).toEqual([]);
});
