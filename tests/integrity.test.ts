import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkFiles, isTampered, listFiles, watchFiles } from '../src/core/integrity.ts';
import { option } from '../src/core/options.ts';
import { checkUpdates, exchange, inRange, knownFlaws, VERSION } from '../src/core/updates.ts';
import { freshSite } from './setup.ts';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const before = process.env.PRESSA_HOME;
let root = '';
const put = (name: string, text: string): void => {
  const file = path.join(root, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const FILES = {
  'index.php': 'start',
  '.htaccess': 'rules',
  'pressa-app/server.mjs': 'server',
  'pressa-app/node.json': '{}',
  'pressa-app/version.json': '{}',
  'pressa-app/app/dist/code.mjs': 'code',
  'pressa-app/app/dist/deep/more.mjs': 'more',
};
function release(version = '1.0.0'): void {
  for (const [name, text] of Object.entries(FILES)) put(name, text);
  const list = Buffer.from(
    listFiles(
      version,
      Object.entries(FILES).map(([name, text]) => ({ name, data: Buffer.from(text) })),
    ),
  );
  put('pressa-app/files.json', list.toString());
  put('pressa-app/files.json.sig', sign(null, list, privateKey).toString('base64'));
}
const look = () => checkFiles(publicKey, '1.0.0');
beforeEach(async () => {
  await freshSite();
  root = mkdtempSync(path.join(process.env.DATA_DIR!, 'files-'));
  process.env.PRESSA_HOME = path.join(root, 'pressa-app');
  release();
});
afterEach(() => {
  vi.restoreAllMocks();
  if (before === undefined) delete process.env.PRESSA_HOME;
  else process.env.PRESSA_HOME = before;
});

it('finds files of a release that were replaced, removed or added', async () => {
  expect(await look()).toMatchObject({ state: 'good', count: 6 });
  put('pressa-app/app/dist/code.mjs', 'evil');
  put('pressa-app/app/dist/deep/new.mjs', 'evil');
  rmSync(path.join(root, 'pressa-app/node.json'));
  expect(await look()).toMatchObject({
    state: 'changed',
    changed: ['pressa-app/app/dist/code.mjs'],
    missing: ['pressa-app/node.json'],
    added: ['pressa-app/app/dist/deep/new.mjs'],
  });
});
it('covers the list of components, which lies in the folder of the application', async () => {
  const text = '{"bomFormat":"CycloneDX"}';
  put('pressa-app/app/sbom.cdx.json', text);
  // Without a place on the signed list it would count as a file somebody has added.
  expect(await look()).toMatchObject({ state: 'changed', added: ['pressa-app/app/sbom.cdx.json'] });
  const list = Buffer.from(
    listFiles(
      '1.0.0',
      [...Object.entries(FILES), ['pressa-app/app/sbom.cdx.json', text]].map(([name, data]) => ({ name, data: Buffer.from(data) })),
    ),
  );
  put('pressa-app/files.json', list.toString());
  put('pressa-app/files.json.sig', sign(null, list, privateKey).toString('base64'));
  expect((await look()).state).toBe('good');
  put('pressa-app/app/sbom.cdx.json', '{}');
  expect(await look()).toMatchObject({ state: 'changed' });
});

it('leaves alone what belongs to the owner and what serves a return', async () => {
  put('.htaccess', 'own rules');
  put('pressa-app/config.php', 'own');
  put('pressa-app/app/launcher/server.mjs', 'server');
  expect((await look()).state).toBe('good');
});
it('does not trust a list that was not signed for this version', async () => {
  put('pressa-app/files.json', listFiles('1.0.0', [{ name: 'index.php', data: Buffer.from('evil') }]));
  expect((await look()).state).toBe('forged');
  release('0.9.0');
  expect((await look()).state).toBe('forged');
  release();
  rmSync(path.join(root, 'pressa-app/files.json.sig'));
  expect((await look()).state).toBe('forged');
  expect((await checkFiles(publicKey, '1.0.0-dev')).state).toBe('unsigned');
  rmSync(path.join(root, 'pressa-app/version.json'));
  expect((await look()).state).toBe('none');
});
it('remembers the result for the panel', async () => {
  const report = await watchFiles();
  // The key of these tests is not the key of the project.
  expect(isTampered(report)).toBe(true);
  expect(option('files_state', null)).toMatchObject({ state: 'forged' });
});
it('takes the list along with the version it describes', async () => {
  const home = path.join(root, 'pressa-app');
  put('pressa-app/next/app/dist/code.mjs', 'older');
  put('pressa-app/next/server.mjs', 'older');
  exchange(home, path.join(home, 'next', 'app'), path.join(home, 'next'), path.join(home, 'next', 'index.php'), {
    version: '1.0.0',
    schema: 1,
  });
  // A version from before the list does not inherit a wrong one, and the list comes back with its own version.
  expect((await checkFiles(publicKey, '1.0.0-dev')).state).toBe('unsigned');
  exchange(
    home,
    path.join(home, 'previous'),
    path.join(home, 'previous', 'launcher'),
    path.join(home, 'previous', 'launcher', 'index.php'),
    { version: '0.9.0', schema: 1 },
  );
  expect((await look()).state).toBe('good');
});
it('reads ranges of versions with a flaw', () => {
  expect(inRange('1.0.2', '>= 1.0.0, < 1.0.3')).toBe(true);
  expect(inRange('1.0.3', '>= 1.0.0, < 1.0.3')).toBe(false);
  expect(inRange('0.9.9', '>= 1.0.0, < 1.0.3')).toBe(false);
  expect(inRange('1.0.3', '<= 1.0.3')).toBe(true);
  expect(inRange('1.0.3', '> 1.0.3')).toBe(false);
  expect(inRange('1.0.3', '= 1.0.3')).toBe(true);
  expect(inRange('1.0.3', '1.0.4')).toBe(false);
  expect(inRange('1.0.3', 'all of them')).toBe(true);
});
it('knows published flaws of this version, also when releases cannot be read', async () => {
  const flaw = (id: string, range: string, more: object = {}) => ({
    ghsa_id: id,
    summary: id,
    severity: 'high',
    vulnerabilities: [{ vulnerable_version_range: range }],
    ...more,
  });
  let list: Response | null = Response.json([
    flaw('GHSA-aaaa-bbbb-cccc', `<= ${VERSION}`),
    flaw('GHSA-dddd-eeee-ffff', '< 0.0.1'),
    flaw('GHSA-gggg-hhhh-jjjj', `<= ${VERSION}`, { withdrawn_at: '2026-01-01' }),
    { ghsa_id: 'javascript:x' },
  ]);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
    String(url).includes('advisories') && list ? list : new Response('', { status: 500 }),
  );
  expect((await checkUpdates()).error).not.toBe('');
  expect(knownFlaws().map((item) => item.id)).toEqual(['GHSA-aaaa-bbbb-cccc']);
  // A failed question does not hide what is already known.
  list = null;
  await checkUpdates();
  expect(knownFlaws()).toHaveLength(1);
});
