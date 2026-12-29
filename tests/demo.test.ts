import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { closeDb, count } from '../src/core/db.ts';
import { demoAccount, demoRefuses, isDemo, keepDemo } from '../src/core/demo.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { sendMail } from '../src/core/mail.ts';
import { fetchOutside, requestOutside } from '../src/core/outside.ts';
import { savePost } from '../src/core/posts.ts';
import { account, freshSite } from './setup.ts';

const [home, real] = [process.env.DATA_DIR, globalThis.fetch];
beforeEach(async () => {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'pressa-demo-'));
  process.env.PRESSA_DEMO = '1';
  (globalThis as { __pressaDemo?: unknown }).__pressaDemo = undefined;
  await freshSite();
  await account('boss', 'administrator');
});
afterEach(async () => {
  await closeDb();
  rmSync(process.env.DATA_DIR!, { recursive: true, force: true });
  process.env.DATA_DIR = home;
  delete process.env.PRESSA_DEMO;
  globalThis.fetch = real;
  removeOwner('test');
});

it('lets people write and closes everything that reaches further', () => {
  const may = (address: string, method = 'POST'): boolean => !demoRefuses(address, method);
  for (const address of [
    '/admin/content/post/new',
    '/admin/content/page/3',
    '/admin/menus',
    '/admin/customize',
    '/admin/api/media',
    '/admin/login',
    '/admin/media/4',
    '/pressa/comment',
  ])
    expect(may(address), address).toBe(true);
  for (const address of [
    '/admin/plugins',
    '/admin/plugins/install',
    '/admin/themes/install',
    '/admin/users',
    '/admin/users/1',
    '/admin/roles/editor',
    '/admin/settings/general',
    '/admin/mail',
    '/admin/tools',
    '/admin/transfer',
    '/admin/updates',
    '/admin/sources',
    '/admin/sure',
    '/admin/x/insert-code/code',
    '/admin/x/backup/list',
    '/admin/api/wordpress',
    '/admin/api/plain',
    '/admin/api/push',
    '/admin/api/spelling',
    '/admin/pulse',
    '/admin/new-screen',
  ])
    expect(may(address), address).toBe(false);
  for (const address of ['/admin/users', '/admin/plugins', '/admin/settings/general', '/admin/manual/start', '/'])
    expect(may(address, 'GET'), address).toBe(true);
  for (const address of [
    '/admin/security',
    '/admin/copy',
    '/api/v1/content/post',
    '/api/graphql',
    '/api/mcp',
    '/pressa/backup/download',
    '/pressa/move',
    '/pressa/config',
  ])
    expect(may(address, 'GET'), address).toBe(false);
});
it('goes back to its beginning when the hour is over', async () => {
  const posts = (): Promise<number> => count('SELECT COUNT(*) FROM {posts}');
  await savePost({ type: 'post', status: 'publish', title: 'Beginning' }, undefined, 1);
  const start = Date.now();
  await keepDemo(start);
  await savePost({ type: 'post', status: 'publish', title: 'Of a visitor' }, undefined, 1);
  await keepDemo(start + 30 * 6e4);
  expect(await posts()).toBe(2);
  await Promise.all([keepDemo(start + 61 * 6e4), keepDemo(start + 61 * 6e4)]);
  expect(await posts()).toBe(1);
  await expect(fetch('https://example.com')).rejects.toThrow('demonstracyjna');
});
it('sends nothing to anybody', async () => {
  let sent = 0;
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async () => {
        sent++;
      },
    }),
    10,
    'test',
  );
  expect(await sendMail({ to: 'boss@example.com', subject: 'x', html: '<p>x</p>' })).toBe('held');
  for (const ask of [requestOutside, fetchOutside])
    await expect(ask('https://example.com').then(() => 'reached')).rejects.toThrow('demonstracyjna');
  expect([sent, isDemo(), demoAccount()]).toEqual([0, true, null]);
});
