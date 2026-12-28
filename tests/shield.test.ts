import { existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patiently, tellProgress, waitPage, type Result } from '../src/admin/patient.ts';
import { all, dataDir } from '../src/core/db.ts';
import { option, setOption } from '../src/core/options.ts';
import { savePost } from '../src/core/posts.ts';
import { dropOffer, givePart, makeOffer, PIECE, readOffer, takeSite } from '../src/core/relocate.ts';
import {
  comeBack,
  forgetShield,
  isHole,
  lift,
  liftAll,
  listBlocks,
  noteKnown,
  noteRequest,
  pruneBlocks,
  setMode,
  stopFor,
  stopPage,
  wakeShield,
  wide,
} from '../src/core/shield.ts';
import { addPart, HANDED, handedForm, partSize, phpLimit, received } from '../src/core/upload-parts.ts';
import { sign } from '../src/core/render.ts';
import { account, freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  forgetShield();
  await wakeShield();
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(path.join(dataDir(), 'open-panel'), { force: true });
});
const BAD = '203.0.113.9';
const ask = (headers: Record<string, string> = {}, method = 'GET') => new Request('http://a.pl/', { method, headers });
const probe = async (address = BAD, headers = {}) => {
  for (const file of ['/.env', '/wp-login.php', '/backup.sql', '/.git/config']) await noteRequest(ask(headers), file, address, 404);
};

describe('protection of the site', () => {
  it('knows files nobody opens by mistake', () => {
    expect(['/.env', '/wp-login.php', '/a/x.php', '/dump.sql', '/x/.git/config', '/xmlrpc.php'].filter(isHole)).toHaveLength(6);
    expect(['/', '/o-nas', '/php-kurs', '/blog/env', '/oferta.html', '/environment', '/wp-kurs'].filter(isHole)).toEqual([]);
  });
  it('counts a whole network of IPv6 as one address', () => {
    expect(wide('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(wide('2001:db8:1:2::')).toBe('2001:db8:1:2::/64');
    expect(wide('2001:0db8::1')).toBe('2001:db8:0:0::/64');
    expect(wide('::ffff:203.0.113.9')).toBe(BAD);
  });
  it('blocks an address that looks for holes, says why and lets it back', async () => {
    await noteRequest(ask(), '/.env', BAD, 404);
    for (let turn = 0; turn < 6; turn++) await noteRequest(ask(), '/.env', '203.0.113.10', 404);
    expect([stopFor(BAD), stopFor('203.0.113.10')]).toEqual([null, null]);
    await probe();
    expect(stopFor(BAD)).toMatchObject({ rule: 'probe', detail: expect.stringContaining('/wp-login.php') });
    expect(stopFor('203.0.113.11')).toBeNull();
    // Another process, or the same one after a restart, learns of it from the database.
    forgetShield();
    await wakeShield();
    const stop = stopFor(BAD)!;
    expect(stop.rule).toBe('probe');
    const page = stopPage(ask({ accept: 'text/html' }), stop, BAD, false);
    expect(page.status).toBe(403);
    expect(Number(page.headers.get('retry-after'))).toBeGreaterThan(3000);
    expect(await page.text()).toMatch(/lang="pl"[\s\S]*\/wp-login\.php[\s\S]*203\.0\.113\.9[\s\S]*Wyślij link/);
    expect((await listBlocks(false))[0]).toMatchObject({ address: BAD, trial: 0, hits: 1 });
    await lift(BAD);
    expect([stopFor(BAD), (await listBlocks(false))[0].lifted_at]).toEqual([null, expect.any(String)]);
    await probe();
    expect([stopFor(BAD)?.rule, await liftAll(), stopFor(BAD)]).toEqual(['probe', 1, null]);
  });
  it('only takes notes while a rule is on trial, and says when it would have hit own people', async () => {
    await setOption('shield_limit', 30);
    for (let turn = 0; turn < 40; turn++) {
      await noteRequest(ask(), '/oferta', BAD, 200);
      await noteRequest(ask(), '/uploads/a.jpg', '203.0.113.12', 200);
    }
    expect(stopFor(BAD)).toBeNull();
    expect(await listBlocks(false)).toEqual([]);
    await noteKnown('203.0.113.12');
    await noteKnown(BAD);
    expect((await listBlocks(true)).map(({ address, rule, known }) => [address, rule, known])).toEqual([[BAD, 'flood', 1]]);
    await setMode('flood', 'block');
    expect(option('shield_since').flood).toBeTruthy();
    expect(stopFor(BAD)).toBeNull();
    for (let turn = 0; turn < 40; turn++) await noteRequest(ask(), '/oferta', BAD, 200);
    expect(stopFor(BAD)?.rule).toBe('flood');
    await setMode('probe', 'off');
    await probe('203.0.113.13');
    expect(stopFor('203.0.113.13')).toBeNull();
  });
  it('never blocks trusted addresses, this server, or everybody behind an unknown proxy', async () => {
    await setOption('shield_trusted', '203.0.113.0/28');
    await probe();
    await probe('127.0.0.1');
    await probe('198.51.100.7', { 'x-forwarded-for': '1.2.3.4' });
    expect(await listBlocks(false)).toEqual([]);
    await setOption('shield_banned', '198.51.100.0/24');
    expect([stopFor('198.51.100.7')?.rule, stopFor(BAD)]).toEqual(['banned', null]);
  });
  it('has three ways back for an owner who has blocked themselves', async () => {
    await probe();
    writeFileSync(path.join(dataDir(), 'open-panel'), '');
    expect(stopFor(BAD)).toBeNull();
    rmSync(path.join(dataDir(), 'open-panel'));
    expect(stopFor(BAD)).not.toBeNull();
    vi.stubEnv('PRESSA_OPEN_PANEL', '1');
    expect(stopFor(BAD)).toBeNull();
    vi.unstubAllEnvs();
    const until = Date.now() + 1000;
    const key = `${until}.${sign(`shield:${BAD}:${until}`)}`;
    expect(await comeBack('203.0.113.99', key)).toBe(false);
    expect(await comeBack(BAD, `${until + 1}.${key.split('.')[1]}`)).toBe(false);
    expect(await comeBack(BAD, `1.${sign(`shield:${BAD}:1`)}`)).toBe(false);
    expect(await comeBack(BAD, key)).toBe(true);
    await probe();
    expect([stopFor(BAD), option('shield_trusted')]).toEqual([null, BAD]);
  });
  it('forgets old blocks', async () => {
    await probe();
    expect(await pruneBlocks()).toBe(0);
    vi.useFakeTimers({ now: Date.now() + 70 * 864e5, toFake: ['Date'] });
    try {
      expect(await pruneBlocks()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('large files and long work', () => {
  it('puts files sent before a form in their places', async () => {
    const boss = await account('boss', 'administrator');
    const id = 'ab'.repeat(8);
    const whole = Buffer.from('a large file');
    addPart(boss.id, id, 0, whole.subarray(0, 5), whole.length, 10);
    const form = new FormData();
    form.append('_action', 'restore');
    form.append(`${HANDED}archive`, `${id}|${whole.length}|kopia|1.tar.gz`);
    await expect(handedForm(form, boss.id)).rejects.toThrow('w całości');
    addPart(boss.id, id, 5, whole.subarray(5), whole.length, 10);
    // Nobody reaches files of somebody else, or files outside of the folder.
    await expect(handedForm(form, boss.id + 1)).rejects.toThrow();
    const evil = new FormData();
    evil.append(`${HANDED}archive`, '../../.key|44|x');
    await expect(handedForm(evil, boss.id)).rejects.toThrow('Nieprawidłowe');
    const { form: ready, done } = await handedForm(form, boss.id);
    const file = ready.get('archive') as File;
    expect([ready.get('_action'), file.name, await file.text()]).toEqual(['restore', 'kopia|1.tar.gz', 'a large file']);
    done();
    expect(received(boss.id, id)).toBe(0);
  });
  it('fits parts into the limit of PHP', () => {
    expect([phpLimit(), partSize()]).toEqual([0, undefined]);
    vi.stubEnv('PRESSA_PHP_POST', '8M');
    vi.stubEnv('PRESSA_PHP_FILE', '2M');
    expect([phpLimit(), partSize()]).toEqual([2097152, 1468006]);
    vi.stubEnv('PRESSA_PHP_FILE', '64M');
    expect(partSize()).toBeUndefined();
  });
  it('sends the browser to wait only when the work is long', async () => {
    const later = (result: string): Result => ({ to: `/admin/${result}`, notice: { ok: true, text: result } });
    expect(await patiently(async () => 'fast', later, 1000)).toEqual({ result: 'fast' });
    let finish = (_: string): void => undefined;
    const first = (await patiently(
      () => {
        const wait = new Promise<string>((resolve) => {
          finish = resolve;
        });
        tellProgress('Pobrane 1 z 3 MB.');
        return wait;
      },
      later,
      5,
    )) as { address: string };
    const url = new URL(first.address, 'http://a.pl');
    const left: unknown[] = [];
    expect(await waitPage({ url }, (notice) => left.push(notice)).text()).toContain('Pobrane 1 z 3 MB.');
    finish('slow');
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
    const done = waitPage({ url }, (notice) => left.push(notice));
    expect([done.status, done.headers.get('location'), left]).toEqual([303, '/admin/slow', [{ ok: true, text: 'slow' }]]);
    expect(waitPage({ url }, () => undefined).headers.get('location')).toBe('/admin');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = (await patiently(
      () =>
        new Promise<string>((_, reject) => {
          setTimeout(reject, 15, new Error('Archiwum jest uszkodzone.'));
        }),
      later,
      2,
    )) as { address: string };
    await new Promise((resolve) => {
      setTimeout(resolve, 30);
    });
    waitPage({ url: new URL(broken.address, 'http://a.pl') }, (notice) => left.push(notice));
    expect(left.at(-1)).toEqual({ ok: false, text: 'Archiwum jest uszkodzone.' });
  });
  it('moves a site in pieces and goes on after a broken connection', async () => {
    const boss = await account('boss', 'administrator');
    await setOption('site_url', 'http://stara.pl');
    await savePost({ type: 'post', title: 'Wpis', content: '<p>x</p>', status: 'publish', author_id: boss.id });
    const code = await makeOffer();
    const { secret } = readOffer(code);
    expect(await givePart('x'.repeat(32), null)).toBeNull();
    let state = await givePart(secret, null);
    for (let turn = 0; turn < 1200 && !(state as { ready: boolean }).ready; turn++) {
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      state = await givePart(secret, null);
    }
    const { size } = state as { size: number };
    const pieces: Buffer[] = [];
    for (let from = 0; from < size; from += PIECE) pieces.push((await givePart(secret, from)) as Buffer);
    expect(pieces[0].length).toBe(Math.min(size, PIECE));
    const whole = Buffer.concat(pieces);
    expect(whole.length).toBe(size);
    expect(((await givePart(secret, size - 3)) as Buffer).length).toBe(3);
    await dropOffer();
    expect(await givePart(secret, 0)).toBeNull();
    await freshSite();
    let [asked, broken] = [0, 0];
    const server = (async (_: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      if (headers['X-Pressa-Part']) return ++asked < 3 ? Response.json({ ready: false }) : Response.json({ ready: true, size });
      const from = Number(headers['X-Pressa-From']);
      if (++broken % 2) throw new Error('cut');
      return new Response(new Uint8Array(whole.subarray(from, from + Math.ceil(size / 5))));
    }) as unknown as typeof fetch;
    const said: string[] = [];
    expect(await takeSite(code, 'https://nowa.pl', server, (text) => said.push(text))).toBe('http://stara.pl');
    expect((await all('SELECT title FROM {posts}')).map((row) => row.title)).toContain('Wpis');
    expect(said[0]).toBe('Stara strona przygotowuje archiwum.');
    expect(said.some((text) => text.startsWith('Pobrane'))).toBe(true);
    expect(existsSync(path.join(dataDir('cache'), 'take-'))).toBe(false);
  }, 120_000);
});
