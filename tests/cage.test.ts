import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Box } from '../src/box/box.ts';
import { findCage, forgetCage, hostPlugins, launch, type Cage } from '../src/box/cage.ts';
import { pack } from '../src/box/pack.ts';
import { makeKeys } from '../src/box/package.ts';
import { badReason, badVersion, readBad } from '../src/core/bad-versions.ts';
import { checkBadVersions } from '../src/core/catalog.ts';
import { isLeaky } from '../src/core/environment.ts';
import { cageText, goBackPackage, installed, installPackage, packageNews, propose, stopBox } from '../src/core/packages.ts';
import { pluginRoute, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { option, setOption } from '../src/core/options.ts';
import { doShortcodes } from '../src/core/shortcodes.ts';
import { freshSite } from './setup.ts';

mkdirSync(path.join(tmpdir(), `pressa-cage-${process.pid}`), { recursive: true });
const WORK = realpathSync(path.join(tmpdir(), `pressa-cage-${process.pid}`));
const keys = makeKeys();
async function made(slug: string, body: string, version = '1.0.0'): Promise<Buffer> {
  const folder = path.join(WORK, `${slug}-${version}`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, 'plugin.ts'),
    `export default { slug: '${slug}', name: '${slug}', version: '${version}', author: 'a', description: 'd', pressa: '*', register(api) { ${body} } };`,
  );
  return (await pack(folder, keys.privateKey, WORK)).data;
}
beforeEach(async () => {
  await freshSite();
  await setOption('active_plugins', []);
  forgetCage();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  forgetCage();
  for (const slug of Object.keys(installed())) stopBox(slug);
  await setOption('active_plugins', []);
  await setOption('packages', {});
  syncPlugins();
});
afterAll(() => rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

it('finds out by a trial how well plugins are closed in', async () => {
  const report = await findCage(path.join(WORK, 'runners'));
  expect(report).toMatchObject({ files: true, programs: true, node: process.version });
  // Node closes the network itself from version 25 on.
  const major = Number(process.versions.node.split('.')[0]);
  if (report.level !== 'system') expect(report.level).toBe(major >= 25 ? 'node' : 'basic');
  expect(await findCage(path.join(WORK, 'runners'))).toBe(report);
  expect(new Set((['system', 'node', 'basic'] as const).map((level) => cageText({ ...report, level }).tone)).size).toBe(3);
});

it('runs nothing without a wall of the system when the owner asks for it', async () => {
  const data = await made('walled', `api.addShortcode('walled', () => 'here');`);
  vi.stubGlobal(
    '__pressaCage',
    Promise.resolve({ cage: 'node', level: 'node', network: true, files: true, programs: true, limits: false }),
  );
  await setOption('packages_closed', true);
  await expect(installPackage(data)).rejects.toThrow('nie zamyka wtyczek przez system');
  await setOption('packages_closed', false);
  await installPackage(data);
  await togglePlugin('walled', true);
  expect(await doShortcodes('[walled]', null)).toContain('here');
});

it('works with a plugin held by another container', async () => {
  const address = process.platform === 'win32' ? `\\\\.\\pipe\\pressa-${process.pid}` : path.join(WORK, 'orders.sock');
  const server = hostPlugins(address, WORK, process.getuid?.() ?? 1000);
  await new Promise((resolve) => server.once('listening', resolve));
  vi.stubEnv('PLUGIN_HOST', address);
  try {
    const folder = path.join(WORK, 'far');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, 'plugin.mjs'),
      `export default { slug: 'far', name: 'far', version: '1.0.0', author: 'a', description: 'd', pressa: '*', register(api) { console.log('started'); api.addShortcode('far', async () => 'records: ' + (await api.records.count('x'))); } };`,
    );
    const said: string[] = [];
    const box = new Box({
      folder,
      runners: path.join(WORK, 'runners'),
      cage: async (): Promise<Cage> => 'container',
      answer: async () => 7,
      log: (text) => said.push(text),
    });
    const { things } = await box.start();
    const context = { settings: {}, texts: {}, site: { url: 'https://example.com', language: 'pl', name: 'Site' } };
    const answer = await box.call(things.shortcodes[0].key, [{}, ''], context, 5000).finally(() => box.stop());
    expect(answer).toContain('records: 7');
    expect(said.join()).toContain('started');
    // A file from outside of the folder of packages is refused.
    const outside = launch('container', { place: path.dirname(WORK), program: process.execPath, entry: '', memory: 64 });
    outside.on('error', () => undefined);
    await new Promise((resolve) => outside.on('exit', resolve));
    expect(outside.connected).toBe(false);
  } finally {
    server.close();
  }
});

it('refuses versions from the list of bad ones and tells the owner once', async () => {
  const reason = { en: 'It leaks.', pl: 'Ujawnia dane.' };
  expect(readBad([{ slug: 'x', versions: '<2', reason }, { slug: 'x' }, { slug: 'x', versions: 'rm -rf', reason }, null])).toHaveLength(1);
  await installPackage(await made('risky', `api.addRoute('a', () => new Response('ok'));`));
  await installPackage(await made('risky', `api.addRoute('a', () => new Response('ok'));`, '1.1.0'));
  const index = { format: 1, made: '2026-01-01', plugins: [], themes: [], bad: [{ slug: 'risky', versions: '<=1.1.0', reason }] };
  await setOption('catalog_url', 'https://catalog.example.com/index.json');
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(String(url));
    return String(url).startsWith('https://catalog.example.com') ? Response.json(index) : new Response('', { status: 404 });
  });
  expect(await checkBadVersions()).toEqual(['risky 1.1.0']);
  expect(await checkBadVersions()).toEqual([]);
  expect(asked.every((url) => !url.includes('risky'))).toBe(true);
  expect(Object.fromEntries(packageNews()).risky).toContain('Ujawnia dane.');
  expect(badReason(badVersion('risky', '1.1.0', installed().risky.key)!)).toBe('Ujawnia dane.');
  expect(badVersion('risky', '1.2.0', installed().risky.key)).toBeUndefined();
  expect(propose(await made('risky', '', '1.1.0')).problem).toContain('Ujawnia dane.');
  await expect(goBackPackage('risky')).rejects.toThrow('Ujawnia dane.');
  expect(installed().risky.manifest.version).toBe('1.1.0');
  expect(option('active_plugins')).not.toContain('risky');
  expect(pluginRoute('risky/a')).toBeUndefined();
});

it('knows versions of Node with known ways out', () => {
  expect(['24.23.9', '25.9.0', 'v26.14.1', '22.1.0'].map(isLeaky)).toEqual([true, true, true, true]);
  expect(['24.24.0', '26.15.0', '27.0.0'].map(isLeaky)).toEqual([false, false, false]);
});
