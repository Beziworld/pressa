import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handle } from '../src/admin/page.ts';
import { exportConfig } from '../src/core/config.ts';
import { all, count, get, insert, now, onWrite, run } from '../src/core/db.ts';
import {
  checkWrite,
  freeze,
  Frozen,
  frozenText,
  isActionOpen,
  isFrozen,
  isRefused,
  strictly,
  thaw,
  tryAgainIn,
} from '../src/core/freeze.ts';
import { runGraphql } from '../src/core/graphql.ts';
import { answerHub } from '../src/core/hub.ts';
import { serveCall } from '../src/core/mcp.ts';
import { loadOptions, option, setOption } from '../src/core/options.ts';
import { savePost } from '../src/core/posts.ts';
import { addJob, findJob, handleJob, removeJobs, runJobs } from '../src/core/queue.ts';
import { addTask, lateTasks, removeTasks, runDue, runNow, tasks } from '../src/core/schedule.ts';
import type { Access } from '../src/core/service.ts';
import { startSession, type User } from '../src/core/users.ts';
import { onRequest } from '@/middleware';
import { isBeforeLaunch, launchSteps, setupSteps } from '../src/admin/launch.ts';
import { fullNavigation, navigation } from '../src/admin/nav.ts';
import { arrangedMenu, hideItem, isOwnMenu, moveItem, ownMenu, resetMenu } from '../src/admin/own-menu.ts';
import { ROUTES } from '../src/core/api-description.ts';
import { bodyExample, curlOf, groupedRoutes, isTriable } from '../src/core/api-example.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { movedReaders, tellMoved } from '../src/core/moved.ts';
import { runOutbox } from '../src/core/outbox.ts';
import { overdue, tellOverdue } from '../src/core/overdue.ts';
import { disableUser } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
  await setOption('installed', true);
});

/** Sends a request through the whole middleware; `page` is what the framework would answer with. */
async function visit(
  path: string,
  init: RequestInit & { session?: string } = {},
  page: () => Promise<Response> | Response = () => new Response('page', { headers: { 'content-type': 'text/html' } }),
) {
  const url = new URL(path, 'http://localhost:4321');
  const jar: Record<string, string> = init.session ? { pressa_session: init.session } : {};
  let passed = false;
  const context = {
    url,
    request: new Request(url, { ...init, headers: { host: url.host, origin: url.origin, ...(init.headers as Record<string, string>) } }),
    locals: {},
    clientAddress: '127.0.0.1',
    cookies: { get: (name: string) => (jar[name] ? { value: jar[name] } : undefined), set: () => undefined, delete: () => undefined },
    routePattern: '/[...path]',
    redirect: (to: string, status = 302) => new Response(null, { status, headers: { Location: to } }),
  };
  const response = (await onRequest(context as never, async () => {
    passed = true;
    return page();
  })) as Response;
  return { response, passed };
}
const post = { method: 'POST', body: 'x=1', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' } };

describe('frozen changes', () => {
  beforeAll(() => onWrite(checkWrite));

  it('ends by itself, never in the past, and says why and until when', async () => {
    await expect(freeze({ until: '2020-01-01T00:00:00.000Z' })).rejects.toThrow('w przyszłości');
    expect(isFrozen()).toBe(false);
    await freeze({ note: '  Przenosimy stronę.  ', until: new Date(Date.now() + 9e4).toISOString() });
    expect(isFrozen()).toBe(true);
    expect(frozenText()).toContain('Przenosimy stronę.');
    expect(frozenText()).toContain('Zapisywanie wróci');
    expect(tryAgainIn()).toBeLessThanOrEqual(90);
    await setOption('read_only_until', '2020-01-01T00:00:00.000Z');
    expect(isFrozen()).toBe(false);
    await savePost({ type: 'post', title: 'Po terminie' }, undefined, boss.id);
  });

  it('answers 503 to every write from outside before any code of the site runs', async () => {
    await freeze({ note: 'Spis z natury.' });
    for (const path of [
      '/pressa/shop/notify',
      '/pressa/shop/order',
      '/pressa/forms/send',
      '/pressa/comment',
      '/api/v1/content/post',
      '/wpis',
      '/admin/content/post/new',
      '/admin/pins',
      '/api/scim/v2/Users',
    ]) {
      const { response, passed } = await visit(path, post);
      expect([path, response.status, passed]).toEqual([path, 503, false]);
      expect(Number(response.headers.get('retry-after'))).toBeGreaterThanOrEqual(60);
      expect(await response.text()).toContain('Spis z natury.');
    }
    const json = await visit('/admin/api/writing', post);
    expect(await json.response.json()).toMatchObject({ ok: false, error: expect.stringContaining('wstrzymane') });
    expect((await visit('/wpis', { headers: { accept: 'text/html' } })).passed).toBe(true);
    expect((await visit('/admin/login', post)).passed).toBe(true);
    await thaw();
    expect((await visit('/wpis', post)).passed).toBe(true);
  });

  it('turns a statement that slipped through into the same answer', async () => {
    const write = async (): Promise<Response> => {
      await savePost({ type: 'post', title: 'Tylnym wejściem' }, undefined, boss.id);
      return new Response('saved');
    };
    await freeze();
    const { response, passed } = await visit('/wpis', { headers: { accept: 'text/html' } }, write);
    expect([response.status, passed]).toEqual([503, true]);
    expect(await count("SELECT COUNT(*) FROM {posts} WHERE title = 'Tylnym wejściem'")).toBe(0);
    await thaw();
    expect((await visit('/wpis', {}, write)).response.status).toBe(200);
  });

  it('keeps signing in and the notes of the site, and guards the rest where code should only read', async () => {
    await freeze();
    expect(await startSession(boss.id)).toBeTruthy();
    await run('UPDATE {users} SET seen_at = ? WHERE id = ?', now(), boss.id);
    await expect(run('DELETE FROM {users} WHERE id = ?', boss.id)).rejects.toBeInstanceOf(Frozen);
    const record = () => insert('plugin_records', { plugin: 'x', kind: 'y', ref: '', data: '{}', created_at: now() });
    await expect(record()).resolves.toBeGreaterThan(0);
    await expect(strictly(record)).rejects.toBeInstanceOf(Frozen);
    await expect(strictly(() => setOption('x', 1))).resolves.toBeUndefined();
    await thaw();
    await expect(strictly(record)).resolves.toBeGreaterThan(0);
  });

  it('lets through only the actions that change nothing', async () => {
    const press = async (path: string, action: string) => {
      let ran = false;
      const url = new URL(path, 'http://localhost:4321');
      const page = {
        request: new Request(url, { method: 'POST', body: new URLSearchParams({ _action: action }) }),
        url,
        locals: { user: null, address: '' },
        cookies: { get: () => undefined, set: () => undefined },
        redirect: (to: string, status: number) => new Response(null, { status, headers: { Location: to } }),
      };
      const { notice } = await handle(page as never, { [action]: () => void (ran = true) });
      return { ran, text: notice?.text };
    };
    await freeze();
    expect(await press('/admin/tools', 'erase')).toMatchObject({ ran: false, text: expect.stringContaining('wstrzymane') });
    expect(await press('/admin/x/backup/list', 'restore')).toMatchObject({ ran: false });
    expect(await press('/admin/security', 'add-token')).toMatchObject({ ran: false });
    for (const [path, action] of [
      ['/admin/tools', 'thaw'],
      ['/admin/x/backup/list', 'create'],
      ['/admin/security', 'end-others'],
      ['/admin/login', 'logout'],
    ])
      expect([path, (await press(path, action)).ran]).toEqual([path, true]);
    expect(isActionOpen('/admin/toolsets', 'thaw')).toBe(false);
    const none = new URLSearchParams();
    expect(isRefused('POST', '/pressa/config', new URLSearchParams('mode=import'), () => false)).toBe(true);
    expect(isRefused('POST', '/pressa/config', new URLSearchParams('mode=export'), () => false)).toBe(false);
    expect(isRefused('POST', '/pressa/consent/save', none, (key) => key === 'consent/save')).toBe(false);
    expect(isRefused('DELETE', '/api/v1/content/post/1', none, () => false)).toBe(true);
  });

  it('refuses mutations and tools that write, and answers questions', async () => {
    const access = { user: boss, via: 'MCP', key: 'k', address: '', writes: true } as Access;
    await freeze();
    expect((await runGraphql({ query: '{ site { title } }' } as never, access)).status).toBe(200);
    expect((await runGraphql({ query: 'mutation { __typename }' } as never, access)).status).toBe(503);
    const call = (name: string, args = {}) =>
      serveCall({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } as never, access, new Headers());
    expect(JSON.stringify((await call('site_info')).body)).toContain('"isError":false');
    const refused = JSON.stringify((await call('create_entry', { type: 'post', title: 'Nie' })).body);
    expect(refused).toContain('"isError":true');
    expect(refused).toContain('wstrzymane');
    await expect(answerHub('config-set', { files: {} })).rejects.toBeInstanceOf(Frozen);
    expect(await count('SELECT COUNT(*) FROM {posts}')).toBe(0);
  });

  it('holds tasks and work that change content, and runs them once afterwards without an alarm', async () => {
    const ran: string[] = [];
    for (const owner of new Set(tasks().map((task) => task.owner))) removeTasks(owner);
    addTask('t-change', 'Zmiana', () => void ran.push('change'), 'test');
    addTask('t-note', 'Notatka', () => void ran.push('note'), 'test').whenFrozen();
    await runDue(new Date('2027-03-01T10:00:00Z'));
    await run("UPDATE {schedule} SET started_at = '2027-03-01T10:00:00.000Z'");
    await freeze();
    expect(await runDue(new Date('2027-03-01T13:00:00Z'))).toEqual(['test/t-note']);
    expect(await lateTasks(new Date('2027-03-01T13:00:00Z'))).toEqual([]);
    await expect(runNow('test/t-change')).rejects.toBeInstanceOf(Frozen);
    await thaw();
    await setOption('read_only_over', '2027-03-01T13:00:30.000Z');
    expect(await lateTasks(new Date('2027-03-01T13:01:00Z'))).toEqual([]);
    ran.length = 0;
    await setOption('admin_email', 'boss@example.com');
    await runDue(new Date('2027-03-01T13:01:00Z'));
    expect(ran.sort()).toEqual(['change', 'note']);
    expect(await all("SELECT subject FROM {mail_log} WHERE subject LIKE '%opóźnieniem%'")).toEqual([]);
    removeTasks('test');

    let times = 0;
    handleJob('slow', async () => void times++, 'test');
    handleJob('copy', async () => 'ok', 'test', true);
    handleJob('half', async () => void (await freeze(), await savePost({ type: 'post', title: 'X' }, undefined, boss.id)), 'test');
    await freeze();
    const [slow, copy] = [await addJob('slow', 'a', {}, { owner: 'test' }), await addJob('copy', 'b', {}, { owner: 'test' })];
    await runJobs();
    expect([(await findJob(slow))!.status, (await findJob(copy))!.status, times]).toEqual(['waiting', 'done', 0]);
    await thaw();
    await runJobs();
    expect(times).toBe(1);
    const half = await addJob('half', 'c', {}, { owner: 'test' });
    await runJobs();
    expect(await findJob(half)).toMatchObject({ status: 'waiting', attempts: 0 });
    removeJobs('test');
  });

  it('belongs to one installation, not to the settings that travel', async () => {
    await freeze({ note: 'Tajne' });
    expect(JSON.stringify(await exportConfig())).not.toContain('read_only');
    await loadOptions();
    expect(option('read_only')).toBe(true);
    expect(await get("SELECT value FROM {options} WHERE name = 'read_only'")).toBeTruthy();
  });
});

/** Collects letters instead of sending them. */
function letters(): Message[] {
  const sent: Message[] = [];
  addFilter('mail.transport', () => ({ name: 'test', send: async (message) => void sent.push(message) }), 10, 'test');
  return sent;
}
afterEach(() => removeOwner('test'));

describe('before the launch', () => {
  it('shows people who may change settings what is left, and nobody else', async () => {
    const editor = await account('ola', 'editor');
    await setOption('discourage_search', false);
    expect(isBeforeLaunch(boss)).toBe(false);
    await setOption('discourage_search', true);
    expect([isBeforeLaunch(boss), isBeforeLaunch(editor)]).toEqual([true, false]);
    expect(setupSteps(editor)).toEqual([]);
    await setOption('tagline', '');
    await setOption('maintenance', true);
    const undone = async () => (await launchSteps(boss)).filter((step) => !step.done).map((step) => step.url);
    expect(await undone()).toEqual(expect.arrayContaining(['/admin/settings/general', '/admin/settings/maintenance']));
    await setOption('tagline', 'Piekarnia');
    await setOption('maintenance', false);
    expect(await undone()).not.toContain('/admin/settings/general');
    expect(await undone()).not.toContain('/admin/settings/maintenance');
  });
});

describe('what is overdue', () => {
  const minutes = (count: number): string => new Date(Date.now() + count * 6e4).toISOString();
  it('finds entries and changes that have not gone out, and writes about each date once', async () => {
    const sent = letters();
    await setOption('admin_email', 'boss@example.com');
    expect(await overdue()).toEqual([]);
    const late = await savePost({ type: 'post', title: 'Święta <b>', status: 'publish', published_at: minutes(60) }, undefined, boss.id);
    const soon = await savePost({ type: 'post', title: 'Niedawno', status: 'publish', published_at: minutes(60) }, undefined, boss.id);
    const changed = await savePost({ type: 'page', title: 'Cennik', status: 'publish' }, undefined, boss.id);
    await run('UPDATE {posts} SET published_at = ? WHERE id = ?', minutes(-40), late.id);
    await run('UPDATE {posts} SET published_at = ? WHERE id = ?', minutes(-3), soon.id);
    await insert('planned_changes', {
      post_id: changed.id,
      user_id: boss.id,
      version: 1,
      revision: 'x',
      data: '{}',
      due_at: minutes(-30),
      error: 'Ta treść nie jest już opublikowana.',
      created_at: now(),
    });
    expect((await overdue()).map((item) => [item.id, item.reason])).toEqual([
      [late.id, ''],
      [changed.id, 'Ta treść nie jest już opublikowana.'],
    ]);
    expect(await tellOverdue()).toBe(2);
    expect(await tellOverdue()).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'boss@example.com', html: expect.stringContaining('Święta &lt;b&gt;') });
    await freeze();
    expect(await overdue()).toEqual([]);
    await thaw();
    expect(await overdue()).toEqual([]);
    await setOption('read_only_over', minutes(-20));
    expect(await overdue()).toHaveLength(2);
    await run('UPDATE {posts} SET published_at = ? WHERE id = ?', minutes(-20), late.id);
    expect(await tellOverdue()).toBe(1);
  });
});

describe('the own menu', () => {
  it('moves and hides screens for one person, keeps them findable and goes back', async () => {
    const other = await account('ela', 'administrator');
    const menu = await navigation(boss);
    const group = menu.find((one) => one.name === 'system')!;
    const [first, second] = group.items.map((item) => item.url);
    const urls = (user: number) =>
      ownMenu(user, menu)
        .groups.find((one) => one.name === 'system')!
        .items.map((item) => item.url);
    const before = urls(boss.id);
    await moveItem(boss.id, menu, first, -1);
    expect(urls(boss.id)).toEqual(before);
    await moveItem(boss.id, menu, first, 1);
    expect(urls(boss.id).slice(0, 2)).toEqual([second, first]);
    await hideItem(boss.id, menu, second, true);
    expect(urls(boss.id)).not.toContain(second);
    expect(ownMenu(boss.id, menu).hidden.map((item) => item.url)).toEqual([second]);
    expect(arrangedMenu(boss.id, menu).flatMap((one) => one.items)).toHaveLength(menu.flatMap((one) => one.items).length);
    expect(urls(other.id)).toEqual(before);
    await expect(hideItem(boss.id, menu, '/admin', true)).rejects.toThrow('Kokpit');
    await expect(hideItem(boss.id, menu, '/admin/nie-ma', true)).rejects.toThrow('nie ma w menu');
    // A screen that comes later stands after the one it follows by default.
    const grown = menu.map((one) =>
      one === group ? { ...one, items: [one.items[0], { label: 'Nowy', url: '/admin/nowy', icon: 'plug' }, ...one.items.slice(1)] } : one,
    );
    const shown = ownMenu(boss.id, grown)
      .groups.find((one) => one.name === 'system')!
      .items.map((item) => item.url);
    expect(shown.indexOf('/admin/nowy')).toBe(shown.indexOf(first) + 1);
    expect(isOwnMenu(boss.id)).toBe(true);
    await resetMenu(boss.id);
    expect(isOwnMenu(boss.id)).toBe(false);
    expect(urls(boss.id)).toEqual(before);
  });
});

describe('a new address', () => {
  it('reaches every account that can sign in, in its language', async () => {
    const sent = letters();
    const ola = await account('ola', 'editor');
    const gone = await account('jan', 'editor');
    await run("UPDATE {users} SET language = 'de' WHERE id = ?", ola.id);
    await disableUser(gone.id);
    expect((await movedReaders()).map((one) => Number(one.id))).toEqual([boss.id, ola.id]);
    expect(await tellMoved('https://stara.example')).toBe(2);
    expect(sent).toEqual([]);
    await runOutbox();
    expect(sent.map((message) => message.to)).toContain(ola.email);
    expect(sent.map((message) => message.to)).not.toContain(gone.email);
    expect(sent[0].html).toContain('/admin/login');
    expect(sent[0].html).toContain('https://stara.example');
    expect(await count('SELECT COUNT(*) FROM {outbox}')).toBe(0);
  });
});

describe('the time of an answer', () => {
  it('is given only to administrators and only on answers nobody keeps', async () => {
    const editor = await account('ola', 'editor');
    const query = async () => {
      await get('SELECT 1 AS one');
      return new Response('x', { headers: { 'content-type': 'text/html' } });
    };
    const header = async (path: string, session?: string, page = query) =>
      (await visit(path, { session, headers: { accept: 'text/html' } }, page)).response.headers.get('server-timing');
    const session = await startSession(boss.id);
    expect(await header('/admin/tools', session)).toMatch(/^db;dur=[\d.]+;desc="\d+ queries", total;dur=[\d.]+$/);
    expect(await header('/admin', await startSession(editor.id))).toBeNull();
    expect(await header('/')).toBeNull();
    expect(await header('/admin/login')).toBeNull();
    const kept = async () => new Response('x', { headers: { 'content-type': 'text/html', 'cache-control': 'public, max-age=60' } });
    expect(await header('/admin/tools', session, kept)).toBeNull();
  });
});

describe('the description of the API in the panel', () => {
  it('holds every operation once, with a command that carries no real key', () => {
    const all = [...groupedRoutes().values()].flat();
    expect(all).toHaveLength(ROUTES.length);
    for (const route of all) {
      const command = curlOf(route, 'https://example.com/api/v1');
      expect(command).not.toMatch(/[{]\w+[}]/);
      expect(command.includes('YOUR_KEY')).toBe(route.key === 'read' || route.key === 'write');
      expect(isTriable(route)).toBe(route.method === 'GET' && route.key === 'none');
      if (route.body) expect(Object.keys(bodyExample(route.body)).length).toBeGreaterThan(0);
    }
  });
  it('stands in the menu of people who may connect', async () => {
    const has = async (user: User) => (await fullNavigation(user)).some((group) => group.items.some((item) => item.url === '/admin/rest'));
    expect([await has(boss), await has(await account('ola', 'editor'))]).toEqual([true, false]);
  });
});
