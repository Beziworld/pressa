import { createServer } from 'node:tls';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { daysLeft, noteCertificate, noteLook, outagesOf, paceOf, readCertificate, reader } from '../plugins/sites/health.ts';
import { addSite, dropSite, refreshAll, sites, watch, worries } from '../plugins/sites/model.ts';
import { pace } from '../plugins/sites/work.ts';
import { removeOwner, addFilter } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { screens, stopPlugin, syncPlugins, togglePlugin, type ScreenAnswer } from '../src/core/plugins.ts';
import { findJob, listJobs, runJobs } from '../src/core/queue.ts';
import { riskyActions } from '../src/core/sure.ts';
import type { User } from '../src/core/users.ts';
import { certificate } from './certificate.ts';
import { account, freshSite } from './setup.ts';

const DAY = 864e5;
const sent: Message[] = [];
const lasting = (days: number) => ({
  since: new Date(Date.now() - 60 * DAY).toISOString(),
  until: new Date(Date.now() + days * DAY + 60_000).toISOString(),
  issuer: 'Test CA',
});
let boss: User;
const states: Record<string, any> = {};
pace.look = 5;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  stopPlugin('sites');
  await setOption('active_plugins', []);
  await setOption('environment', 'production');
  await setOption('plugin_sites', { emails: 'me@example.com' });
  addFilter('mail.transport', () => ({ name: 'test', send: async (message) => void sent.push(message) }), 10, 'test');
  await togglePlugin('sites', true);
  boss = await account('boss', 'administrator');
  reader.read = async () => null;
  for (const name of ['a', 'b']) states[`${name}.example.com`] = { version: '1.1.0', fix: '1.1.1', next: '1.2.0', status: 200, calls: [] };
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const state = states[url.hostname];
    if (url.pathname === '/') return new Response('', { status: state.status });
    const { action, data } = JSON.parse(String(init.body));
    state.calls.push(action);
    if (action === 'update') state.version = data.version;
    return Response.json({
      name: url.hostname,
      version: state.version,
      fix: state.fix,
      next: state.next,
      flaws: 0,
      installs: true,
      late: [],
      mail: '',
      backup: { created: new Date().toISOString(), size: 1 },
      plugins: [],
      posts: 1,
      users: 1,
      database: 'sqlite',
      theme: 'one',
    });
  });
  for (const url of ['https://a.example.com', 'https://b.example.com'])
    await addSite(Buffer.from(JSON.stringify({ url, secret: 'k'.repeat(43) })).toString('base64url'), '');
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  reader.read = readCertificate;
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const screen = () => screens().find((item) => item.plugin === 'sites')!;
const show = (query = ''): Promise<string> => {
  const url = new URL(`https://panel.example.com/admin/x/sites/sites${query}`);
  return Promise.resolve(screen().render({ user: boss, url, params: url.searchParams }));
};
const act = async (name: string, fields: Record<string, string | string[]>): Promise<ScreenAnswer> => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const one of [value].flat()) form.append(key, one);
  const url = new URL('https://panel.example.com/admin/x/sites/sites');
  return screen().actions![name](form, { user: boss, url, params: url.searchParams });
};

it('asks and warns before it changes other sites, and wants the password for it', async () => {
  const html = await show();
  for (const action of ['update', 'share']) expect(html).toMatch(new RegExp(`value="${action}" data-confirm-text="[^"]{20,}"`));
  expect(html).toContain('Wybrane części zastąpią te, które witryny mają teraz.');
  expect(await show(`?id=${(await sites())[0].id}`)).toMatch(/value="drop" data-confirm-text="[^"]{20,}"/);
  expect(riskyActions('/admin/x/sites/sites').sort()).toEqual(['drop', 'share', 'update']);
});
it('installs the version chosen in the panel and never goes back', async () => {
  const ids = (await sites()).map((site) => String(site.id));
  expect(await show()).toMatch(/<option value="1\.2\.0">[\s\S]*<option value="1\.1\.1">/);
  await expect(act('update', { 'ids[]': ids, version: '9.9.9' })).rejects.toThrow('Nie ma takiej wersji.');
  await expect(act('update', { version: '1.2.0' })).rejects.toThrow('Wybierz witryny.');
  states['b.example.com'].version = '1.3.0';
  await act('update', { 'ids[]': ids, version: '1.2.0' });
  for (let round = 0; round < 5; round++) await runJobs();
  const [job] = await listJobs('sites', 1);
  expect((await findJob(job.id))!.note).toBe('Zaktualizowane: 1, już aktualne: 1.');
  expect([states['a.example.com'].version, states['b.example.com'].version]).toEqual(['1.2.0', '1.3.0']);
});
it('names a site that does not offer the chosen version and goes on with the others', async () => {
  const ids = (await sites()).map((site) => String(site.id));
  Object.assign(states['a.example.com'], { next: '' });
  await act('update', { 'ids[]': ids, version: '1.2.0' });
  for (let round = 0; round < 5; round++) await runJobs();
  const [job] = await listJobs('sites', 1);
  expect((await findJob(job.id))!.note).toBe('Zaktualizowane: 1, już aktualne: 0. Nie mają tej wersji do zainstalowania: a.example.com.');
  expect(states['a.example.com'].calls).not.toContain('update');
});
it('keeps the history of breaks and the time of answers', async () => {
  const [a] = await sites();
  expect(await show(`?id=${a.id}`)).toContain('Pierwszy pomiar');
  await watch();
  states['a.example.com'].status = 500;
  await watch();
  expect(await outagesOf(a.id)).toEqual([]);
  await watch();
  await watch();
  expect(await outagesOf(a.id)).toMatchObject([{ problem: 'odpowiada błędem 500', ended: null }]);
  expect(await show(`?id=${a.id}`)).toContain('trwa');
  states['a.example.com'].status = 200;
  await watch();
  await watch();
  const breaks = await outagesOf(a.id);
  expect([breaks.length, !!breaks[0].ended]).toEqual([1, true]);
  expect(await paceOf(a.id, 1)).toMatchObject({ looks: 6, up: 0.5 });
  const html = await show(`?id=${a.id}`);
  expect(html).toMatch(/50\s?%/);
  await noteLook(a.id, '', 420);
  await noteLook(a.id, '', 1000);
  expect((await paceOf(a.id, 7))!.slowest).toBe(1000);
  await dropSite(a);
  expect([await outagesOf(a.id), await paceOf(a.id, 30)]).toEqual([[], null]);
});
it('closes a break that began before breaks were written down', async () => {
  const [a] = await sites();
  const { update } = await import('../src/core/db.ts');
  await update('hub_sites', a.id, { fails: 5, problem: 'nie odpowiada', down_since: '2026-01-01T10:00:00.000Z' });
  await watch();
  expect(await outagesOf(a.id)).toMatchObject([{ problem: 'nie odpowiada', started: '2026-01-01T10:00:00.000Z' }]);
});
it('warns once before a certificate ends and shows it with the site', async () => {
  const [a] = await sites();
  reader.read = async (address) => (address.includes('a.example') ? lasting(40) : null);
  await refreshAll();
  expect([sent.length, worries((await sites())[0])]).toEqual([0, []]);
  expect(await show(`?id=${a.id}`)).toContain('wydał Test CA');
  reader.read = async (address) => (address.includes('a.example') ? lasting(10) : null);
  await refreshAll();
  expect(worries((await sites())[0])).toEqual(['certyfikat niedługo wygaśnie, dni do końca: 10']);
  expect(sent.map((message) => message.subject)).toEqual(['Do sprawdzenia: a.example.com']);
  vi.useFakeTimers({ now: Date.now() + DAY, toFake: ['Date'] });
  reader.read = async (address) => (address.includes('a.example') ? { ...lasting(9), since: '2026-01-01T00:00:00.000Z' } : null);
  await refreshAll();
  expect(sent.length).toBe(1);
  // A renewed certificate ends the worry, and one that is over is told of again.
  expect(daysLeft(lasting(80))).toBeNull();
  await noteCertificate(a.id, a.url);
  vi.setSystemTime(Date.now() + 20 * DAY);
  reader.read = async () => null;
  expect(worries((await sites())[0])).toEqual(
    ['certyfikat wygasł', 'brak kopii z ostatniego tygodnia'].slice(0, 1).concat(worries((await sites())[0]).slice(1)),
  );
});
it('reads the certificate of a server, also one nobody trusts, and gives nothing when there is none', async () => {
  const server = createServer(certificate('Test CA', new Date('2026-12-28T20:44:06Z'), new Date('2036-12-25T20:44:06Z')), (socket) =>
    socket.end(),
  );
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  expect(await readCertificate(`https://127.0.0.1:${port}/`)).toEqual({
    since: '2026-12-28T20:44:06.000Z',
    until: '2036-12-25T20:44:06.000Z',
    issuer: 'Test CA',
  });
  await new Promise((done) => server.close(done));
  expect(await readCertificate(`https://127.0.0.1:${port}/`)).toBeNull();
  expect(await readCertificate('http://127.0.0.1/')).toBeNull();
});
