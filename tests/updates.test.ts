import { beforeEach, describe, expect, it, vi } from 'vitest';
import { plan } from '../scripts/release-plan.ts';
import { exportConfig } from '../src/core/config.ts';
import { option, setOption } from '../src/core/options.ts';
import {
  availableUpdate,
  checkUpdates,
  compareVersions,
  installUpdate,
  isDeclined,
  lineOf,
  parseVersion,
  sortReleases,
  updateOffers,
  updateState,
  VERSION,
  type Release,
} from '../src/core/updates.ts';
import { freshSite } from './setup.ts';

beforeEach(freshSite);
const release = (version: string): Release => ({ version, notes: '', url: '', published: '', archive: '', signature: '' });
const sorted = (versions: string[], current: string, tests = false): (string | undefined)[] => {
  const { fix, next } = sortReleases(versions.map(release), current, tests);
  return [fix?.version, next?.version];
};

describe('versions', () => {
  it('stand in the order they are made', () => {
    const order = [
      '0.8.0-dev',
      '0.8.0-beta.1',
      '0.8.0-beta.2',
      '0.8.0-beta.10',
      '0.8.0-rc.1',
      '0.8.0',
      '0.8.1',
      '0.10.0',
      '1.0.0-rc.1',
      '1.0.0',
    ];
    expect([...order].reverse().sort(compareVersions)).toEqual(order);
    for (const bad of ['latest', '1.2', '1.2.3.4', '1.2.3-alpha', '']) expect(parseVersion(bad), bad).toBeNull();
    expect(lineOf('v1.10.3')).toBe('1.10');
  });
  it('are split into fixes of the installed line and new versions', () => {
    const all = ['1.0.5', '1.0.6', '1.1.0', '1.1.3', '1.2.0-rc.1', '0.9.9'];
    expect(sorted(all, '1.0.4')).toEqual(['1.0.6', '1.1.3']);
    expect(sorted(all, '1.0.6')).toEqual([undefined, '1.1.3']);
    expect(sorted(all, '1.1.3')).toEqual([undefined, undefined]);
    expect(sorted(all, '1.1.3', true)).toEqual([undefined, '1.2.0-rc.1']);
    expect(sorted(['1.10.0', '1.9.0'], '1.8.0')).toEqual([undefined, '1.10.0']);
  });
  it('lead from a test version to the finished one', () => {
    expect(sorted(['0.8.0-rc.2', '0.8.0', '0.8.1', '0.9.0'], '0.8.0-rc.1')).toEqual(['0.8.1', '0.9.0']);
    expect(sorted(['0.8.0-rc.2'], '0.8.0-rc.1')).toEqual(['0.8.0-rc.2', undefined]);
  });
  it('show everything a jump over several lines brings', () => {
    expect(
      sortReleases(['1.1.0', '1.2.0', '1.3.0-beta.1', '1.3.0', '1.0.1'].map(release), '1.0.0').passed.map((item) => item.version),
    ).toEqual(['1.3.0', '1.2.0', '1.1.0']);
  });
});

describe('the choice of the owner', () => {
  const {
    line: [major, minor],
    patch,
  } = parseVersion(VERSION)!;
  const [fix, next, later] = [`${major}.${minor}.${patch + 1}`, `${major}.${minor + 1}.0`, `${major}.${minor + 2}.0`];
  const offer = (...versions: string[]) => setOption('update_state', { checked: '', error: '', releases: versions.map(release) });
  it('stays until the next line, while fixes are still shown', async () => {
    await offer(next);
    expect(availableUpdate()?.version).toBe(next);
    await setOption('update_declined', lineOf(next));
    expect(availableUpdate()).toBeNull();
    expect(isDeclined(updateOffers().next)).toBe(true);
    await offer(next, fix);
    expect(availableUpdate()?.version).toBe(fix);
    await offer(next, later);
    expect(availableUpdate()?.version).toBe(later);
  });
  it('cannot skip the last fix, and a plain update never changes the line', async () => {
    await offer(next, fix);
    await expect(installUpdate(next)).rejects.toThrow('Najpierw zainstaluj');
    await expect(installUpdate('9.9.9')).rejects.toThrow('nie można teraz');
    await offer(next);
    await expect(installUpdate()).rejects.toThrow('aktualna');
  });
  it('belongs to one installation', async () => {
    expect(Object.keys((await exportConfig()).settings as object)).not.toEqual(expect.arrayContaining(['update_declined']));
    expect(Object.keys((await exportConfig()).settings as object)).not.toContain('update_tests');
  });
  it('survives what an earlier version remembered', async () => {
    await setOption('update_state', { checked: 'x', error: '', release: release(next) });
    expect(updateState().releases).toEqual([]);
    expect(availableUpdate()).toBeNull();
  });
  it('is made from the list of releases, without drafts and other tags', async () => {
    const item = (tag: string, extra = {}) => ({
      tag_name: tag,
      body: 'n',
      html_url: 'u',
      published_at: 'd',
      assets: [
        { name: `p.tar.gz`, browser_download_url: 'a' },
        { name: 'p.tar.gz.sig', browser_download_url: 's' },
      ],
      ...extra,
    });
    const answer = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        Response.json([item(`v${next}`), item(`v${fix}`), item(`v${later}`, { draft: true }), item('forms-v2.0.0'), item('v0.0.1')]),
      );
    expect((await checkUpdates()).releases.map((entry) => entry.version)).toEqual([next, fix]);
    expect(updateState().releases[1]).toMatchObject({ archive: 'a', signature: 's' });
    // The archive and its signature come from the same file, in whatever order the release lists them.
    const assets = ['p-with-node-linux-x64.tar.gz', 'p-with-node-linux-x64.tar.gz.sig', 'p.cdx.json.sig', 'p.tar.gz.sig', 'p.tar.gz'].map(
      (name) => ({ name, browser_download_url: name }),
    );
    answer.mockResolvedValue(Response.json([item(`v${next}`, { assets }), item(`v${fix}`, { assets: assets.slice(0, 2) })]));
    expect((await checkUpdates()).releases).toMatchObject([
      { archive: 'p.tar.gz', signature: 'p.tar.gz.sig' },
      { archive: '', signature: '' },
    ]);
    answer.mockResolvedValue(Response.json({ message: 'rate limit' }));
    expect((await checkUpdates()).error).not.toBe('');
    expect(updateState().releases).toHaveLength(2);
    answer.mockRestore();
    expect(option('update_declined')).toBe('');
  });
});

describe('publishing', () => {
  const facts = { branch: 'master', version: '1.1.0', tags: ['v1.0.0', 'v1.0.1'], lines: ['1.0.x', '1.1.x'], same: true };
  it('gives the newest line from master, exactly as tested', () => {
    expect(plan(facts)).toMatchObject({ publish: true, flags: '--latest' });
    expect(() => plan({ ...facts, same: false })).toThrow('differs');
    expect(() => plan({ ...facts, version: '1.1.0-rc.1' })).toThrow('finished');
    expect(() => plan({ ...facts, version: '1.0.2', tags: ['v1.1.0'] })).toThrow('newest line');
    expect(() => plan({ ...facts, lines: ['1.0.x'] })).toThrow('no branch');
    expect(plan({ ...facts, version: '1.0.1' }).publish).toBe(false);
  });
  it('gives test versions and fixes of older lines from their branches, never as the newest', () => {
    expect(plan({ ...facts, branch: '1.1.x', version: '1.1.0-beta.1' })).toMatchObject({
      publish: true,
      flags: '--prerelease --latest=false',
    });
    expect(plan({ ...facts, branch: '1.0.x', version: '1.0.2', tags: ['v1.0.1', 'v1.1.0'] })).toMatchObject({
      publish: true,
      flags: '--latest=false',
    });
    expect(plan({ ...facts, branch: '1.1.x' }).publish).toBe(false);
    expect(() => plan({ ...facts, branch: '1.0.x' })).toThrow('does not belong');
  });
  it('never happens during work', () => {
    for (const branch of ['master', '1.0.x', '1.1.x']) expect(plan({ ...facts, branch, version: '1.1.0-dev' }).publish).toBe(false);
  });
});
