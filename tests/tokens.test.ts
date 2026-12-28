import { beforeAll, describe, expect, it } from 'vitest';
import { all, run } from '../src/core/db.ts';
import { setOption } from '../src/core/options.ts';
import { createToken, listTokens, removeToken, tokenUser } from '../src/core/tokens.ts';
import { saveRole } from '../src/core/roles.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let user: User;
let other: User;
beforeAll(async () => {
  await freshSite();
  user = await account('anna', await saveRole('administrator', 'Integrator', ['edit.post', 'use_api']));
  other = await account('jan', user.role);
});

describe('API keys', () => {
  it('recognises the account and never stores the key', async () => {
    const key = await createToken(user, 'App', false, 30);
    expect(await tokenUser(`Bearer ${key}`)).toMatchObject({ user: { id: user.id }, writes: false });
    expect(JSON.stringify(await all('SELECT * FROM {api_tokens}'))).not.toContain(key);
  });
  it('refuses wrong, expired and removed keys', async () => {
    const key = await createToken(user, 'Old', true, 1);
    expect(await tokenUser(null)).toBeNull();
    expect(await tokenUser(`Basic ${key}`)).toBeNull();
    expect(await tokenUser(`Bearer ${key}x`)).toBeNull();
    const [{ id }] = await listTokens(user.id);
    expect(await removeToken(other.id, id)).toBe(false);
    await run("UPDATE {api_tokens} SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", id);
    expect(await tokenUser(`Bearer ${key}`)).toBeNull();
    expect(await removeToken(user.id, id)).toBe(true);
  });
  it('stops working when the role starts to require 2FA', async () => {
    const key = await createToken(user, 'App', true, 0);
    await setOption('two_factor_roles', [user.role]);
    expect(await tokenUser(`Bearer ${key}`)).toBeNull();
    await expect(createToken(user, 'Next', true, 0)).rejects.toThrow();
    await setOption('two_factor_roles', []);
  });
});
