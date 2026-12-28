import { scryptSync } from 'node:crypto';
import { beforeEach, expect, it } from 'vitest';
import { get, run } from '../src/core/db.ts';
import { setOption } from '../src/core/options.ts';
import { adoptPassword, authenticate, checkPassword, hashPassword, verifyPassword } from '../src/core/users.ts';
import { account, freshSite, PASSWORD } from './setup.ts';

const SALT = '00112233445566778899aabbccddeeff';
/** A hash as versions before 1.0.3 kept it: a single pass and no cost named. */
const early = (password: string): string => `scrypt$${SALT}$${scryptSync(password, Buffer.from(SALT, 'hex'), 64).toString('hex')}`;
const stored = async (id: number): Promise<string> => (await get('SELECT password FROM {users} WHERE id = ?', id))!.password;
const keep = (id: number, password: string) => run('UPDATE {users} SET password = ? WHERE id = ?', password, id);
beforeEach(freshSite);

it('keeps the cost with the password', async () => {
  const hash = await hashPassword(PASSWORD);
  expect(hash).toMatch(/^scrypt\$16384\$8\$5\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  expect(hash.length).toBeLessThan(190);
  expect([await verifyPassword(PASSWORD, hash), await verifyPassword(`${PASSWORD}x`, hash)]).toEqual([true, false]);
});
it('reads a hash made with another cost', async () => {
  const salt = Buffer.from(SALT, 'hex');
  const hash = `scrypt$32768$8$3$${SALT}$${scryptSync(PASSWORD, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 2 ** 27 }).toString('hex')}`;
  expect([await verifyPassword(PASSWORD, hash), await verifyPassword('wrong', hash)]).toEqual([true, false]);
});
it('moves an earlier password to the present cost with the first sign-in and leaves its age', async () => {
  const user = await account('ola', 'editor');
  await keep(user.id, early(PASSWORD));
  const age = (await get('SELECT password_at FROM {users} WHERE id = ?', user.id))!.password_at;
  expect(await checkPassword(user.id, PASSWORD)).toBe(true);
  expect(await authenticate('ola', 'wrong')).toBeNull();
  expect(await stored(user.id)).toBe(early(PASSWORD));
  expect((await authenticate('ola', PASSWORD))?.id).toBe(user.id);
  const present = await stored(user.id);
  expect(present).toMatch(/^scrypt\$16384\$8\$5\$/);
  expect((await authenticate('ola', PASSWORD))?.id).toBe(user.id);
  expect(await stored(user.id)).toBe(present);
  expect((await get('SELECT password_at FROM {users} WHERE id = ?', user.id))!.password_at).toBe(age);
});
it('keeps passwords readable for the version before while the site may go back to it', async () => {
  const user = await account('ola', 'editor');
  await keep(user.id, early(PASSWORD));
  const watch = (from: string, days: number) =>
    setOption('update_watch', { from, to: '1.0.3', at: new Date(Date.now() - days * 864e5).toISOString(), before: 0 });
  await watch('1.0.2', 1);
  expect((await authenticate('ola', PASSWORD))?.id).toBe(user.id);
  expect(await stored(user.id)).toBe(early(PASSWORD));
  const fresh = await hashPassword(PASSWORD);
  expect([fresh.split('$').length, await verifyPassword(PASSWORD, fresh)]).toEqual([3, true]);
  for (const [from, days] of [
    ['1.0.3', 1],
    ['1.0.20', 1],
    ['1.0.2', 3],
  ] as const) {
    await watch(from, days);
    expect(await hashPassword(PASSWORD)).toMatch(/^scrypt\$16384\$/);
  }
  await authenticate('ola', PASSWORD);
  expect(await stored(user.id)).toMatch(/^scrypt\$16384\$8\$5\$/);
});
it('opens a password of another system wrapped by an earlier version', async () => {
  const user = await account('jan', 'editor');
  const foreign = '$P$9IQRaTwmfeRo7ud9Fh4E2PdI0S3r.L0';
  if (!(await adoptPassword(user.id, foreign))) throw new Error('The kind of the hash is not known.');
  const [, setting] = (await stored(user.id)).split('$');
  await keep(user.id, `old$${setting}$${early(foreign)}`);
  expect(await authenticate('jan', 'wrong')).toBeNull();
  expect((await authenticate('jan', 'test12345'))?.id).toBe(user.id);
  expect(await stored(user.id)).toMatch(/^scrypt\$16384\$8\$5\$/);
});
it.each([
  '',
  'scrypt',
  'scrypt$',
  'scrypt$1073741824$8$1$00$00',
  'scrypt$16384$8$9999$00$00',
  'scrypt$x$8$5$00$00',
  'scrypt$-2$8$5$00$00',
  'scrypt$1000$8$5$00$00',
  'scrypt$16384$8$5$$',
  'scrypt$16384$0$5$00$00',
])('refuses a damaged record %j without a fault', async (hash) => {
  expect(await verifyPassword(PASSWORD, hash)).toBe(false);
});
