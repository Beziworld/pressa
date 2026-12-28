import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { all, closeDb, configure, get, insert, now, run } from '../src/core/db.ts';
import { checkDatabase, repairDatabase } from '../src/core/db-check.ts';
import { databaseVersion, programWorries, supportOf } from '../src/core/environment.ts';
import { errorResponse } from '../src/core/error-page.ts';
import { clean, flushFaults, listFaults, noteFault, numberOf, numberOfFault } from '../src/core/faults.ts';
import { addAction, addFilter, applyFilters, doAction, removeOwner } from '../src/core/hooks.ts';
import { encrypt, loadOptions, option, setOption } from '../src/core/options.ts';
import { ENOUGH, inTime, noteCall, putAside } from '../src/core/plugin-guard.ts';
import { savePost } from '../src/core/posts.ts';
import { afterUpdate, flushPulse, hours, isWatcher, judge, metrics, noteAnswer, watchUpdate } from '../src/core/pulse.ts';
import { isTurn, placeInQueue, readStatus, sortReleases, supportEnds, updateOffers, VERSION, warningFor } from '../src/core/updates.ts';
import { account, freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  await account('boss', 'administrator');
});
const settled = (): Promise<void> =>
  new Promise((next) => {
    setTimeout(next, 60);
  });

describe('a plugin that fails', () => {
  it('never stops the others, and rests after failing again and again', async () => {
    await setOption('active_plugins', ['backup', 'broken']);
    addFilter(
      'title',
      () => {
        throw new Error('no');
      },
      10,
      'broken',
    );
    addFilter('title', (value: string) => `${value}!`, 20, 'good');
    for (let turn = 0; turn < ENOUGH - 1; turn++) expect(await applyFilters('title', 'x', {} as never)).toBe('x!');
    expect(option('active_plugins')).toContain('broken');
    await applyFilters('title', 'x', {} as never);
    // A database behind a network needs longer than one in a file.
    await vi.waitFor(() => {
      expect(option<any>('packages_told', {}).broken).toContain('wyłączona');
    }, 5000);
    expect(option('active_plugins')).toEqual(['backup']);
    removeOwner('broken');
    removeOwner('good');
  });
  it('is switched off also when the letter about it cannot go out', async () => {
    await setOption('admin_email', 'office@example.com');
    await setOption('active_plugins', ['stuck-one']);
    addFilter(
      'mail.transport',
      () => ({
        name: 'none',
        send: async () => {
          throw new Error('no mail');
        },
      }),
      10,
      'test',
    );
    await putAside('stuck-one', 'stuck');
    expect([option('active_plugins'), option<any>('packages_told', {})['stuck-one']]).toEqual([
      [],
      expect.stringContaining('zatrzymała stronę'),
    ]);
    removeOwner('test');
  });
  it('stays on when it fails now and then', async () => {
    await setOption('active_plugins', ['uneven']);
    for (let turn = 0; turn < 100; turn++) {
      noteCall('uneven', turn % 3 === 0);
      noteCall('core', true);
    }
    await settled();
    expect(option('active_plugins')).toEqual(['uneven']);
  });
  it('is given up when it does not answer', async () => {
    expect(await inTime('fast', Promise.resolve(1))).toBe(1);
    expect(await inTime('core', 2)).toBe(2);
    let ran = 0;
    addAction(
      'content.changed' as never,
      () => {
        ran++;
        throw new Error('x');
      },
      10,
      'one',
    );
    addAction(
      'content.changed' as never,
      () => {
        ran++;
      },
      20,
      'two',
    );
    await doAction('content.changed' as never);
    expect(ran).toBe(2);
    removeOwner('one');
    removeOwner('two');
  });
});

describe('the pulse of the site', () => {
  it('adds answers up by the hour and gives them to programs with the key', async () => {
    noteAnswer(200, 10);
    noteAnswer(500, 1500);
    noteAnswer(404, 5);
    await flushPulse(new Date('2026-12-23T10:20:00Z'));
    noteAnswer(200, 85);
    await flushPulse(new Date('2026-12-23T10:50:00Z'));
    expect(await hours('2026-12-23T00:00:00Z')).toMatchObject([
      { hour: '2026-12-23T10', version: VERSION, requests: 4, faults: 1, spent: 1600, slow: 1 },
    ]);
    const text = await metrics();
    expect(text).toMatch(/^# HELP pressa_info/);
    expect(text).toMatch(/pressa_faults_total 1\n/);
    expect(text).toMatch(/pressa_up\{part="database"\} 1\n/);
    expect(
      text
        .split('\n')
        .filter((line) => line && !line.startsWith('#'))
        .every((line) => /^pressa_\w+(\{[^}]*\})? -?[\d.]+$/.test(line)),
    ).toBe(true);
    const ask = (key?: string): Request =>
      new Request('http://x/pressa/metrics', key === undefined ? {} : { headers: { Authorization: `Bearer ${key}` } });
    expect(isWatcher(ask(''))).toBe(false);
    await setOption('metrics_key', encrypt('sekret-123'));
    expect([isWatcher(ask()), isWatcher(ask('inny')), isWatcher(ask('sekret-123'))]).toEqual([false, false, true]);
  });
  it('tells an ordinary day from a broken update', () => {
    const list = (requests: number, faults: number) => [{ requests, faults }];
    expect([
      judge(0, list(20, 20)),
      judge(0, list(1000, 9)),
      judge(0, list(1000, 15)),
      judge(0, list(1000, 60)),
      judge(0.05, list(1000, 60)),
      judge(0, list(100, 40)),
      judge(0.3, list(100, 40)),
    ]).toEqual(['fine', 'fine', 'fine', 'worse', 'fine', 'broken', 'fine']);
  });
  it('goes back once when most of the site has stopped working, and otherwise only tells', async () => {
    const said: string[] = [];
    let returned = 0;
    const steps = {
      back: async () => {
        returned++;
        return '1.0.0';
      },
      tell: async (text: string) => {
        said.push(text);
      },
    };
    await watchUpdate('1.0.0', VERSION);
    expect(await afterUpdate(steps)).toBe('fine');
    for (let turn = 0; turn < 100; turn++) noteAnswer(turn % 2 ? 500 : 200, 1);
    expect(await afterUpdate(steps)).toBe('broken');
    expect(await afterUpdate(steps)).toBe('fine');
    expect([returned, said.length]).toEqual([1, 1]);
    await setOption('update_return', false);
    await run('DELETE FROM {pulse}');
    await setOption('update_watch', { from: '1.0.0', to: VERSION, at: now(), before: 0 });
    for (let turn = 0; turn < 100; turn++) noteAnswer(turn % 2 ? 500 : 200, 1);
    expect(await afterUpdate(steps)).toBe('broken');
    expect([returned, said.length]).toEqual([1, 2]);
  });
});

describe('what the project says about versions', () => {
  it('is read with suspicion', () => {
    const status = readStatus({
      versions: {
        '1.0.1': { share: 250, hold: 'yes', warning: { pl: 'Uwaga', xx1: 'z', de: 5 }, url: 'https://evil.example/' },
        bad: { hold: true },
        '1.0.2': { hold: true, url: 'https://github.com/x' },
      },
      support: { '1.0': '2028-01-01', '1': 'x', '1.1': 'soon' },
    });
    expect(status).toEqual({
      versions: { '1.0.1': { share: 100, warning: { pl: 'Uwaga' } }, '1.0.2': { hold: true, url: 'https://github.com/x' } },
      support: { '1.0': '2028-01-01' },
    });
    expect(readStatus(null)).toEqual({ versions: {}, support: {} });
  });
  it('holds a version back and lets sites in one after another', async () => {
    const [major, minor, patch] = VERSION.split(/[.-]/).map(Number);
    const fix = `${major}.${minor}.${patch + 1}`;
    const release = { version: fix, notes: '', url: '', published: '', archive: '', signature: '' };
    expect(sortReleases([release]).fix?.version).toBe(fix);
    await setOption('update_state', {
      checked: '',
      error: '',
      advisories: [],
      releases: [release],
      status: {
        versions: { [fix]: { share: 0 }, [VERSION]: { warning: { en: 'Careful' } } },
        support: { [`${major}.${minor}`]: '2028-06-01' },
      },
    });
    expect([updateOffers().fix?.version, isTurn(fix), supportEnds(), warningFor('de')]).toEqual([fix, false, '2028-06-01', 'Careful']);
    await setOption('update_state', { releases: [release], status: { versions: { [fix]: { hold: true } }, support: {} } });
    expect([updateOffers().fix, isTurn(fix)]).toEqual([null, true]);
    const places = Array.from({ length: 1000 }, (_, index) => placeInQueue('1.0.1', `https://s${index}.pl/`));
    expect(places.filter((place) => place < 25).length).toBeGreaterThan(200);
    expect(places.filter((place) => place < 25).length).toBeLessThan(300);
  });
});

describe('the database', () => {
  it('is searched for rows that lead nowhere, and only those without value go', async () => {
    expect(await checkDatabase()).toEqual([]);
    const post = await savePost({ type: 'post', status: 'publish', title: 'A' }, undefined, 1);
    const sqlite = !process.env.TEST_POSTGRES && !process.env.TEST_MYSQL;
    if (!sqlite) return;
    await run('PRAGMA foreign_keys = OFF');
    await insert('post_meta', { post_id: 999, name: 'x', value: '1' });
    await run('UPDATE {posts} SET featured_id = 888 WHERE id = ?', post.id);
    const list = await checkDatabase();
    expect(list.map((item) => [item.kind, item.table, item.column, item.total, item.safe])).toEqual(
      expect.arrayContaining([
        ['lost', 'post_meta', 'post_id', 1, true],
        ['empty', 'posts', 'featured_id', 1, true],
      ]),
    );
    expect(await repairDatabase(list)).toBe(2);
    expect(await checkDatabase()).toEqual([]);
    expect(await get('SELECT title, featured_id FROM {posts} WHERE id = ?', post.id)).toMatchObject({ title: 'A', featured_id: null });
    await run('PRAGMA foreign_keys = ON');
  });
});

describe('faults', () => {
  it('have a number that the visitor and the owner see alike', async () => {
    const report = ['[500] GET /oferta', new Error('Cannot read 12 of "x"')];
    noteFault(report);
    noteFault(['[500] GET /inna', new Error('Cannot read 99 of "y"')]);
    await flushFaults();
    const [fault] = await listFaults();
    expect([fault.total, numberOf(fault.mark)]).toEqual([2, numberOfFault(...report)]);
    const page = await errorResponse(500, {
      request: new Request('http://x', { headers: { accept: 'text/html' } }),
      number: numberOfFault(...report),
    }).text();
    expect(page).toContain(`Numer błędu: ${numberOf(fault.mark)}`);
  });
  it('hold no passwords, keys nor addresses of people', () => {
    const text = clean(
      'jan.kos@firma.pl from 10.1.2.3 GET /x?token=abc123&ok=1&password=tajne Authorization: Bearer sk_live_1 postgres://user:pass@host/db',
    );
    expect(text).not.toMatch(/jan|10\.1\.2\.3|abc123|tajne|sk_live_1|user:pass/);
    expect(text).toContain('ok=1');
  });
});

it('knows how long programs on the server are looked after', async () => {
  const at = Date.parse('2026-12-23');
  expect(
    [
      supportOf('node', '24.11.0', at),
      supportOf('php', '8.2.29', at),
      supportOf('php', '7.4.33', at),
      supportOf('postgres', '21.0', at),
      supportOf('sqlite', '3.51.0', at),
    ].map((item) => item.support),
  ).toEqual(['ok', 'soon', 'over', 'unknown', 'ok']);
  expect(databaseVersion('mysql', '5.5.5-10.11.6-MariaDB-0+deb12u1')).toEqual({ kind: 'mariadb', version: '10.11' });
  expect(databaseVersion('postgres', '17.2 (Debian 17.2-1)')).toEqual({ kind: 'postgres', version: '17.2' });
  expect(programWorries([supportOf('php', '8.2.29', at)], (day) => day)[0]).toContain('2026-12-31');
  expect(await all('SELECT 1 AS x')).toHaveLength(1);
});

it('starts with initial values where settings are damaged', async () => {
  for (const [name, value] of [
    ['widgets', '"text"'],
    ['active_plugins', '["forms",7]'],
    ['plugin_forms', '[]'],
    ['theme_one', '{"cut'],
    ['menu_locations', 'null'],
    ['site_icon', 'null'],
    ['tagline', '"Mine"'],
  ])
    await run('INSERT INTO {options} (name, value) VALUES (?, ?)', name, value);
  await loadOptions();
  expect([
    option('widgets'),
    option('active_plugins'),
    option('plugin_forms', { a: 1 }),
    option('theme_one', { b: 2 }),
    option('menu_locations'),
    option('tagline'),
  ]).toEqual([{}, ['forms'], { a: 1 }, { b: 2 }, {}, 'Mine']);
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0 || !!process.env.TEST_POSTGRES || !!process.env.TEST_MYSQL)(
  'writes again once somebody repairs the rights of the database file alone',
  async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'pressa-rights-'));
    const file = path.join(folder, 'site.db');
    await configure({ driver: 'sqlite', file, prefix: 't_' });
    await closeDb();
    for (const end of ['-wal', '-shm']) writeFileSync(file + end, '', { mode: 0o444 });
    await configure({ driver: 'sqlite', file, prefix: 't_' });
    await loadOptions();
    await setOption('tagline', 'Again');
    expect(option('tagline')).toBe('Again');
    await closeDb();
    rmSync(folder, { recursive: true, force: true });
  },
);
