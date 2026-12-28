import { beforeAll, describe, expect, it } from 'vitest';
import { all, configure, run } from '../src/core/db.ts';
import {
  base32,
  beginSetup,
  checkCode,
  codesLeft,
  confirmSetup,
  endChallenge,
  findChallenge,
  fromBase32,
  isRequired,
  matchStep,
  startChallenge,
  totp,
} from '../src/core/two-factor.ts';
import { loadOptions, setOption } from '../src/core/options.ts';
import { consumeReset, createReset, findUser, saveUser, sessionUser, startSession } from '../src/core/users.ts';

const PASSWORD = 'long-enough-password';
let id = 0;
const user = async () => (await findUser(id))!;
beforeAll(async () => {
  await configure({ driver: 'sqlite', file: ':memory:', prefix: 't_' });
  await loadOptions();
  id = await saveUser({ login: 'anna', email: 'anna@example.com', name: 'Anna', role: 'editor', password: PASSWORD });
});

describe('codes', () => {
  it('matches the RFC 6238 vectors', () => {
    const secret = base32(Buffer.from('12345678901234567890'));
    expect(fromBase32(secret).toString()).toBe('12345678901234567890');
    for (const [time, code] of [
      [59, '287082'],
      [1111111109, '081804'],
      [1234567890, '005924'],
      [20000000000, '353130'],
    ] as const)
      expect(totp(secret, Math.floor(time / 30))).toBe(code);
  });
  it('allows one step of clock drift', () => {
    const secret = base32(Buffer.from('12345678901234567890'));
    expect(matchStep(secret, totp(secret, 100), 101 * 30000)).toBe(100);
    expect(matchStep(secret, totp(secret, 100), 102 * 30000)).toBeNull();
  });
});

describe('account', () => {
  let secret = '';
  let codes: string[] = [];
  const step = () => Math.floor(Date.now() / 30000);
  it('needs a confirmed code before it is on, and signs out other sessions', async () => {
    secret = (await beginSetup(await user())).secret;
    expect((await beginSetup(await user())).secret).toBe(secret);
    expect((await user()).two_factor).toBe(0);
    await expect(confirmSetup(await user(), '000000')).rejects.toThrow();
    const session = await startSession(id);
    codes = await confirmSetup(await user(), totp(secret, step() - 1));
    expect(codes).toHaveLength(10);
    expect((await user()).two_factor).toBe(1);
    expect(await sessionUser(session)).toBeNull();
    expect(JSON.stringify(await all('SELECT * FROM {two_factor}'))).not.toContain(secret);
  });
  it('refuses a code that was already used', async () => {
    const code = totp(secret, step());
    expect(await checkCode(id, code)).toBe(true);
    expect(await checkCode(id, code)).toBe(false);
  });
  it('uses each recovery code once, in any notation', async () => {
    expect(await checkCode(id, codes[0].toLowerCase().replace('-', ' '))).toBe(true);
    expect(await checkCode(id, codes[0])).toBe(false);
    expect(await codesLeft(id)).toBe(9);
  });
  it('locks after repeated mistakes', async () => {
    for (let index = 0; index < 10; index++) await checkCode(id, 'AAAAA-AAAAA');
    expect(await checkCode(id, codes[1])).toBe(false);
    await run('UPDATE {two_factor} SET locked_until = NULL');
    expect(await checkCode(id, codes[1])).toBe(true);
  });
  it('drops pending sign-ins after a password reset and keeps the second step', async () => {
    const pending = await startChallenge(id, true);
    expect((await findChallenge(pending))?.remember).toBe(true);
    const reset = await createReset('anna');
    expect(await consumeReset(reset!.token, 'another-long-password')).toBe(true);
    expect(await findChallenge(pending)).toBeNull();
    expect((await user()).two_factor).toBe(1);
    const other = await startChallenge(id, false);
    await endChallenge(other);
    expect(await findChallenge(other)).toBeNull();
  });
  it('is required by role only until it is on', async () => {
    await setOption('two_factor_roles', ['editor']);
    expect(isRequired(await user())).toBe(false);
    expect(isRequired({ ...(await user()), two_factor: 0 })).toBe(true);
    expect(isRequired({ ...(await user()), two_factor: 0, role: 'author' })).toBe(false);
  });
});
