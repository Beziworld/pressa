import { beforeEach, expect, it } from 'vitest';
import { handle } from '../src/admin/page.ts';
import { riskyActions, safeNext, SURE, SURE_LIFE, sureFor, sureMark } from '../src/core/sure.ts';
import { startSession, type User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
});

/** Sends a form to a screen the way a browser does; says whether the action ran and where the answer leads. */
async function press(path: string, action: string, cookies: Record<string, string>) {
  let ran = false;
  const jar = new Map(Object.entries(cookies));
  const url = new URL(path, 'http://localhost:4321');
  const page = {
    request: new Request(url, { method: 'POST', body: new URLSearchParams({ _action: action }) }),
    url,
    locals: { user: boss, address: '127.0.0.1' },
    cookies: {
      get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
      set: (name: string, value: string) => void jar.set(name, value),
      delete: (name: string) => void jar.delete(name),
    },
    redirect: (to: string, status: number) => new Response(null, { status, headers: { Location: to } }),
  };
  const { response } = await handle(page as unknown as Parameters<typeof handle>[0], {
    [action]: () => {
      ran = true;
    },
  });
  return { ran, to: response?.headers.get('location') };
}

it('holds a password for a while, only in the session that gave it', () => {
  const start = Date.now();
  const mark = sureMark('one', start);
  expect(sureFor('one', mark, start)).toBe(SURE_LIFE);
  expect(sureFor('one', mark, start + SURE_LIFE)).toBe(0);
  expect(sureFor('two', mark, start)).toBe(0);
  expect(sureFor('', mark, start)).toBe(0);
  const [until, code] = mark.split('.');
  expect(sureFor('one', `${Number(until) + 1}.${code}`, start)).toBe(0);
  for (const wrong of ['', '.', until, `${until}.`, `Infinity.${code}`]) expect(sureFor('one', wrong, start)).toBe(0);
});
it('stops a risky operation until the password is given', async () => {
  const session = await startSession(boss.id);
  expect(await press('/admin/plugins', 'on', { pressa_session: session })).toEqual({
    ran: false,
    to: '/admin/sure?next=%2Fadmin%2Fplugins',
  });
  expect(await press('/admin/plugins/', 'on', { pressa_session: session })).toMatchObject({ ran: false });
  expect(await press('/admin/plugins', 'on', { pressa_session: session, [SURE]: sureMark('another') })).toMatchObject({ ran: false });
  expect(await press('/admin/plugins', 'on', { pressa_session: session, [SURE]: sureMark(session) })).toEqual({
    ran: true,
    to: '/admin/plugins',
  });
  expect(await press('/admin/comments', 'bulk', { pressa_session: session })).toMatchObject({ ran: true });
});
it('knows which operations are risky', () => {
  expect(riskyActions(`/admin/users/${boss.id}`)).toEqual(['delete']);
  expect(riskyActions('/admin/users/new')).toEqual([]);
  expect(riskyActions('/admin/roles/editor')).toContain('delete');
  expect(riskyActions('/admin/settings/general')).toEqual([]);
  expect(riskyActions('/admin/settings/security')).toEqual(['save']);
});
it('goes on only to an address of the panel', () => {
  expect(safeNext('/admin/tools?x=1')).toBe('/admin/tools?x=1');
  expect(safeNext('/pressa/backup/download?file=a')).toBe('/pressa/backup/download?file=a');
  for (const wrong of [null, '', '//evil.example', 'https://evil.example', '/administrator', '/admin\\evil', '/'])
    expect(safeNext(wrong)).toBe('/admin');
});
