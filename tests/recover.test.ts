import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, expect, it } from 'vitest';
import { run, schemaVersion } from '../src/core/db.ts';
import { isSafe, setOption } from '../src/core/options.ts';
import { exchange, goBack, installsItself, isUpdateDay, previousVersion } from '../src/core/updates.ts';
import { account, freshSite } from './setup.ts';

let root = '';
const at = (...name: string[]): string => path.join(root, 'pressa-app', ...name);
const read = (...name: string[]): string => readFileSync(at(...name), 'utf8');
/** Files of one version, as the package has them. */
function put(folder: string, version: string, page: string): void {
  mkdirSync(path.join(folder, 'app'), { recursive: true });
  writeFileSync(path.join(folder, 'app', 'code.mjs'), version);
  for (const name of ['server.mjs', 'node.json', 'version.json'])
    writeFileSync(path.join(folder, name), name === 'version.json' ? JSON.stringify({ version }) : version);
  writeFileSync(page, version);
}
beforeEach(async () => {
  await freshSite();
  root = mkdtempSync(path.join(process.env.DATA_DIR!, 'home-'));
  put(at(), '1.0.0', path.join(root, 'index.php'));
  writeFileSync(at('config.php'), 'mine');
});
const update = (kept: object = {}): void => {
  put(at('next', 'pressa-app'), '1.0.1', at('next', 'index.php'));
  exchange(at(), at('next', 'pressa-app', 'app'), at('next', 'pressa-app'), at('next', 'index.php'), {
    version: '1.0.0',
    schema: 1,
    ...kept,
  });
};
const versions = (): string[] => [
  read('app', 'code.mjs'),
  read('server.mjs'),
  read('node.json'),
  JSON.parse(read('version.json')).version,
  readFileSync(path.join(root, 'index.php'), 'utf8'),
  read('previous', 'code.mjs'),
];

it('goes to the next version and back with everything that starts it', () => {
  update();
  expect(versions()).toEqual(['1.0.1', '1.0.1', '1.0.1', '1.0.1', '1.0.1', '1.0.0']);
  expect(read('updated')).toBe('1.0.0');
  const back = (): void =>
    exchange(at(), at('previous'), at('previous', 'launcher'), at('previous', 'launcher', 'index.php'), {
      version: JSON.parse(read('version.json')).version,
      schema: 1,
    });
  back();
  expect(versions()).toEqual(['1.0.0', '1.0.0', '1.0.0', '1.0.0', '1.0.0', '1.0.1']);
  back();
  expect(versions()).toEqual(['1.0.1', '1.0.1', '1.0.1', '1.0.1', '1.0.1', '1.0.0']);
  expect(read('config.php')).toBe('mine');
});
it('keeps the running version when the new one cannot take its place', () => {
  expect(() => exchange(at(), at('missing'), at('missing'), at('missing'), { version: '1.0.0', schema: 1 })).toThrow();
  expect([read('app', 'code.mjs'), existsSync(at('updated')), existsSync(at('previous'))]).toEqual(['1.0.0', false, false]);
});
it('offers the previous version only while it understands the database', async () => {
  const home = process.env.PRESSA_HOME;
  process.env.PRESSA_HOME = at();
  try {
    expect(await previousVersion()).toBeNull();
    await expect(goBack()).rejects.toThrow('Nie ma wersji');
    update({ schema: await schemaVersion() });
    const found = (await previousVersion())!;
    expect(found.version).toBe('1.0.0');
    expect(found.problem).not.toContain('budowa bazy');
    update({ schema: (await schemaVersion()) - 1 });
    expect((await previousVersion())!.problem).toContain('budowa bazy');
    await expect(goBack()).rejects.toThrow('budowa bazy');
  } finally {
    if (home === undefined) delete process.env.PRESSA_HOME;
    else process.env.PRESSA_HOME = home;
  }
});
it('does not go back to a version that cannot read the passwords', async () => {
  const home = process.env.PRESSA_HOME;
  process.env.PRESSA_HOME = at();
  try {
    await account('ola', 'editor');
    const schema = await schemaVersion();
    update({ schema });
    expect((await previousVersion())!.problem).toContain('zapis haseł');
    await expect(goBack()).rejects.toThrow('zapis haseł');
    update({ version: '1.0.3', schema });
    expect((await previousVersion())!.problem).not.toContain('zapis haseł');
    // Nobody has signed in since the update, so the older version still knows every password.
    await run("UPDATE {users} SET password = 'scrypt$00$00'");
    update({ schema });
    expect((await previousVersion())!.problem).not.toContain('zapis haseł');
  } finally {
    if (home === undefined) delete process.env.PRESSA_HOME;
    else process.env.PRESSA_HOME = home;
  }
});
it('installs fixes on chosen days of the site, not of the server', async () => {
  // Friday, half past eleven in the evening in London, is Saturday in Warsaw.
  const night = new Date('2026-12-25T23:30:00Z');
  await setOption('timezone', 'Europe/Warsaw');
  expect(isUpdateDay(night)).toBe(false);
  await setOption('timezone', 'Europe/London');
  expect(isUpdateDay(night)).toBe(true);
  await setOption('update_days', []);
  expect(isUpdateDay(night)).toBe(false);
});
it('does not repeat a fix that the owner left or that did not start', async () => {
  const home = process.env.PRESSA_HOME;
  process.env.PRESSA_HOME = at();
  try {
    const day = new Date('2026-12-23T12:00:00Z');
    expect(installsItself('1.0.1', day)).toBe(true);
    await setOption('update_skipped', '1.0.1');
    expect([installsItself('1.0.1', day), installsItself('1.0.2', day)]).toEqual([false, true]);
    writeFileSync(at('refused.json'), JSON.stringify({ version: '1.0.2' }));
    expect([installsItself('1.0.2', day), installsItself('1.0.3', day)]).toEqual([false, true]);
  } finally {
    if (home === undefined) delete process.env.PRESSA_HOME;
    else process.env.PRESSA_HOME = home;
  }
});
it('has a mode for emergencies, also from the server', async () => {
  expect(isSafe()).toBe(false);
  await setOption('safe_mode', true);
  expect(isSafe()).toBe(true);
  await setOption('safe_mode', false);
  process.env.PRESSA_SAFE = '1';
  expect(isSafe()).toBe(true);
  delete process.env.PRESSA_SAFE;
});
