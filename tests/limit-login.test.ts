import { afterEach, beforeEach, expect, it } from 'vitest';
import { all, run } from '../src/core/db.ts';
import { deviceCookie, deviceMark } from '../src/core/door.ts';
import { applyFilters, doAction } from '../src/core/hooks.ts';
import { setOption } from '../src/core/options.ts';
import { screens, stopPlugin, syncPlugins } from '../src/core/plugins.ts';
import { consumeReset, createReset, type User } from '../src/core/users.ts';
import { duringVisit, type Visit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

let user: User;
let other: User;
let last = 0;
/** Every attempt comes from an address nobody has used yet. */
const strange = (): string => `10.0.${Math.floor(++last / 250)}.${(last % 250) + 1}`;
const guess = async (login: string, times: number): Promise<void> => {
  for (let turn = 0; turn < times; turn++) await doAction('user.login_failed', login, strange());
};
const refusal = (login: string, address = strange()): Promise<string | null> => applyFilters('login.allowed', null, login, address);
const visit = (cookie: string, more: Partial<Visit> = {}): Visit => ({
  request: new Request('http://localhost/admin/login', { headers: { cookie } }),
  url: new URL('http://localhost/admin/login'),
  user: null,
  address: '',
  ...more,
});

beforeEach(async () => {
  await freshSite();
  stopPlugin('limit-login');
  await setOption('active_plugins', ['limit-login']);
  syncPlugins();
  user = await account('ola', 'administrator');
  other = await account('jan', 'editor');
});
afterEach(async () => {
  await setOption('active_plugins', []);
  syncPlugins();
});

it('stops guessing from one address after five attempts', async () => {
  for (let turn = 0; turn < 5; turn++) await doAction('user.login_failed', `name${turn}`, '192.0.2.1');
  expect(await refusal('ola', '192.0.2.1')).toContain('Za dużo');
  expect(await refusal('ola', '192.0.2.2')).toBeNull();
});
it('stops guessing one account from many addresses and leaves other accounts alone', async () => {
  await guess('ola', 19);
  expect(await refusal('ola')).toBeNull();
  await guess(' OLA ', 1);
  expect(await refusal('ola')).toContain('Za dużo');
  expect(await refusal('Ola')).toContain('Za dużo');
  expect(await refusal('jan')).toBeNull();
  expect(await refusal('')).toBeNull();
});
it('treats an unknown name like an account', async () => {
  await guess('nobody', 19);
  expect(await refusal('nobody')).toBeNull();
  await guess('Nobody', 1);
  expect(await refusal('nobody')).toBe(
    await (async () => {
      await guess('ola', 20);
      return refusal('ola');
    })(),
  );
});
it('does not tell that a login and an email belong together', async () => {
  await guess('ola', 20);
  expect(await refusal('ola@example.com')).toBeNull();
  await guess('ola@example.com', 20);
  expect(await refusal('ola@example.com')).toContain('Za dużo');
});
it('lets the owner in on a known device, and nobody with a mark of another account', async () => {
  await guess('ola', 20);
  const cookie = `a=1; ${deviceCookie(user)}=${deviceMark(user)}`;
  expect(await duringVisit(visit(cookie), () => refusal('ola'))).toBeNull();
  expect(await duringVisit(visit(`${deviceCookie(user)}=${deviceMark(other)}`), () => refusal('ola'))).toContain('Za dużo');
  expect(await duringVisit(visit(`${deviceCookie(other)}=${deviceMark(other)}`), () => refusal('ola'))).toContain('Za dużo');
  // A known device does not lift the limit of its own address.
  for (let turn = 0; turn < 5; turn++) await doAction('user.login_failed', 'ola', '192.0.2.9');
  expect(await duringVisit(visit(cookie), () => refusal('ola', '192.0.2.9'))).toContain('Za dużo');
});
it('lets in whoever signs in with a passkey', async () => {
  await guess('ola', 20);
  expect(await duringVisit(visit('', { proven: user.id }), () => refusal('ola'))).toBeNull();
  expect(await duringVisit(visit('', { proven: other.id }), () => refusal('ola'))).toContain('Za dużo');
});
it('begins anew after a password set with a link from the mail', async () => {
  await guess('ola', 20);
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(await consumeReset((await createReset('ola'))!.token, 'zielony-traktor-7')).toBe(true);
  expect(await refusal('ola')).toBeNull();
});
it('forgets attempts after the time of the limit and leaves trusted addresses alone', async () => {
  await guess('ola', 20);
  await setOption('shield_trusted', '192.0.2.50');
  expect(await refusal('ola', '192.0.2.50')).toBeNull();
  await run('UPDATE {plugin_records} SET created_at = ?', new Date(Date.now() - 16 * 6e4).toISOString());
  expect(await refusal('ola')).toBeNull();
});
it('holds an address longer each time it comes back, and never an account', async () => {
  const attack = async (): Promise<void> => {
    for (let turn = 0; turn < 5; turn++) await doAction('user.login_failed', `name${turn}`, '192.0.2.1');
  };
  /** Moves everything so far into the past, as if this many minutes had gone by. */
  const wait = async (minutes: number): Promise<void> => {
    const back = (date: string): string => new Date(Date.parse(date) - minutes * 6e4).toISOString();
    for (const row of await all("SELECT id, kind, data, created_at FROM {plugin_records} WHERE plugin = 'limit-login'")) {
      const data = row.kind === 'block' ? JSON.stringify({ until: back(JSON.parse(row.data).until) }) : row.data;
      await run('UPDATE {plugin_records} SET created_at = ?, data = ? WHERE id = ?', back(row.created_at), data, row.id);
    }
  };
  await attack();
  expect(await refusal('ola', '192.0.2.1')).toContain('za 15 min');
  await wait(16);
  expect(await refusal('ola', '192.0.2.1')).toBeNull();
  await attack();
  await wait(16);
  expect(await refusal('ola', '192.0.2.1')).toContain('Za dużo');
  await wait(15);
  expect(await refusal('ola', '192.0.2.1')).toBeNull();
  await setOption('plugin_limit-login', { attempts: 5, minutes: 15, growing: false });
  await attack();
  await wait(16);
  expect(await refusal('ola', '192.0.2.1')).toBeNull();
});
it('lets one person in and leaves the others blocked', async () => {
  await guess('ola', 20);
  await guess('jan', 20);
  for (let turn = 0; turn < 5; turn++) await doAction('user.login_failed', 'OLA', '192.0.2.1');
  for (let turn = 0; turn < 5; turn++) await doAction('user.login_failed', 'jan', '2001:db8::1');
  const screen = screens().find((item) => item.plugin === 'limit-login')!;
  const url = new URL('http://localhost/admin/x/limit-login/log');
  const context = { url, user, params: url.searchParams };
  const html = String(await screen.render(context));
  for (const one of ['192.0.2.1', '2001:db8:0:0::/64', 'value="ola"', 'value="jan"']) expect(html).toContain(one);
  const free = (who: string) => {
    const form = new FormData();
    form.set('who', who);
    return screen.actions!.free(form, context);
  };
  await expect(free(' ')).rejects.toThrow('Wpisz');
  await free('ola@example.com');
  expect([await refusal('ola'), await refusal('ola', '192.0.2.1')]).toEqual([null, null]);
  expect(await refusal('jan')).toContain('Za dużo');
  expect(await refusal('x', '2001:db8::9')).toContain('Za dużo');
  await free('2001:db8::7');
  expect(await refusal('x', '2001:db8::9')).toBeNull();
});
