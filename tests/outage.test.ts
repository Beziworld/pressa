import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import webhooks from '../plugins/webhooks/plugin.ts';
import { openProxy, type Proxy } from '../scripts/proxy.ts';
import {
  closeDb,
  configure,
  count,
  dbConfig,
  get,
  isOutage,
  run,
  surely,
  transaction,
  withPatience,
  type DbConfig,
} from '../src/core/db.ts';
import { tell, watchHappenings } from '../src/core/happenings.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { listMail, sendMail } from '../src/core/mail.ts';
import { loadOptions, setOption } from '../src/core/options.ts';
import { addChannel, removeChannels, runOutbox, send } from '../src/core/outbox.ts';
import { publicAddress } from '../src/core/outside.ts';
import { declareNeeds } from '../src/core/permissions.ts';
import { apiFor, stopPlugin } from '../src/core/plugins.ts';
import { addJob, findJob, handleJob, removeJobs, runJobs } from '../src/core/queue.ts';
import { duringVisit, type Visit } from '../src/core/visit.ts';
import { freshSite } from './setup.ts';

const visit = (): Visit =>
  ({ request: new Request('http://localhost/'), url: new URL('http://localhost/'), user: null }) as unknown as Visit;
const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
const caught = (work: Promise<unknown>): Promise<any> =>
  work.then(
    () => null,
    (error) => error,
  );
/** Milliseconds the work has taken. */
const timed = async (work: Promise<unknown>): Promise<number> => {
  const begun = performance.now();
  await work;
  return performance.now() - begun;
};
const isServer = !!process.env.TEST_POSTGRES || !!process.env.TEST_MYSQL;
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  removeOwner('test');
  removeJobs('test');
  removeChannels('test');
  vi.restoreAllMocks();
});

describe.runIf(isServer)('a database server that goes away', () => {
  let proxy: Proxy;
  beforeEach(async () => {
    await freshSite();
    const config = dbConfig() as DbConfig;
    proxy = await openProxy(config.host!, config.port!);
    await configure({ ...config, host: '127.0.0.1', port: proxy.port });
    await loadOptions();
  });
  afterEach(async () => {
    await proxy.mend();
    await closeDb();
    await proxy.close();
  });

  it('is told apart, turns everybody away at once and is found again without a restart', async () => {
    expect(await count('SELECT COUNT(*) FROM {options}')).toBeGreaterThanOrEqual(0);
    await proxy.cut();
    expect(isOutage(await caught(get('SELECT 1 AS answer')))).toBe(true);
    expect(await timed(Promise.all(Array.from({ length: 30 }, () => caught(get('SELECT 1 AS answer')))))).toBeLessThan(3000);
    await proxy.mend();
    await wait(1100);
    expect(await get('SELECT 1 AS answer')).toEqual({ answer: 1 });
    await run("INSERT INTO {options} (name, value) VALUES ('after', '1')");
    expect(await count("SELECT COUNT(*) FROM {options} WHERE name = 'after'")).toBe(1);
  });
  it('does not hold a visitor when it falls silent', async () => {
    await get('SELECT 1 AS answer');
    proxy.stall();
    const begun = performance.now();
    expect(isOutage(await caught(withPatience(500, () => get('SELECT 1 AS answer'))))).toBe(true);
    expect(performance.now() - begun).toBeLessThan(2500);
    await proxy.mend();
    await wait(1100);
    expect(await get('SELECT 1 AS answer')).toEqual({ answer: 1 });
  });
  it('leaves the next connection alone when one closed before gives up', async () => {
    const config = dbConfig() as DbConfig;
    await get('SELECT 1 AS answer');
    proxy.stall();
    const old = caught(withPatience(600, () => get('SELECT 1 AS answer')));
    await wait(100);
    const server = new URL((process.env.TEST_MYSQL || process.env.TEST_POSTGRES)!);
    await configure({ ...config, host: server.hostname, port: Number(server.port) });
    expect(await old).toBeInstanceOf(Error);
    expect(await get('SELECT 1 AS answer')).toEqual({ answer: 1 });
  });
  it('takes back a transaction it was cut out of, and the process lives on', async () => {
    const error = await caught(
      transaction(async () => {
        await run("INSERT INTO {options} (name, value) VALUES ('half', '1')");
        await proxy.cut();
        await run("INSERT INTO {options} (name, value) VALUES ('half2', '1')");
      }),
    );
    expect(isOutage(error)).toBe(true);
    await proxy.mend();
    await wait(1100);
    expect(await count("SELECT COUNT(*) FROM {options} WHERE name LIKE 'half%'")).toBe(0);
  });
  it('gives reading a second chance on a new connection after the server was started anew', async () => {
    await Promise.all(Array.from({ length: 5 }, () => get('SELECT 1 AS answer')));
    await proxy.cut();
    await proxy.mend();
    expect(await Promise.all(Array.from({ length: 5 }, () => get('SELECT 1 AS answer')))).toHaveLength(5);
  });
  it('gets the note about a finished job, a letter and a message once it is back, and none of them goes twice', async () => {
    let [jobs, letters, calls] = [0, 0, 0];
    handleJob(
      'once',
      async () => {
        jobs++;
        await proxy.cut();
        setTimeout(() => void proxy.mend(), 700);
        return 'Done';
      },
      'test',
    );
    const id = await addJob('once', 'Once', {}, { owner: 'test' });
    expect(await runJobs()).toBe(1);
    await runJobs();
    expect([jobs, (await findJob(id))?.status]).toEqual([1, 'done']);

    addChannel(
      'once',
      async () => {
        calls++;
        await proxy.cut();
        setTimeout(() => void proxy.mend(), 700);
      },
      'test',
    );
    await send('once', 'Once', {}, 'test');
    await runOutbox();
    await runOutbox();
    expect([calls, await count('SELECT COUNT(*) FROM {outbox}')]).toEqual([1, 0]);

    addFilter(
      'mail.transport',
      () => ({
        name: 'test',
        send: async () => {
          letters++;
          await proxy.cut();
          setTimeout(() => void proxy.mend(), 700);
        },
      }),
      10,
      'test',
    );
    await sendMail({ to: 'ola@example.com', subject: 'Hello', html: '<p>Text</p>' });
    await expect.poll(async () => (await listMail({}).catch(() => null))?.items[0].status, { timeout: 10_000 }).toBe('sent');
    expect(letters).toBe(1);
  }, 40_000);
  it('does not send a message of a webhook twice when the break comes right after the receiver took it', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls++;
      await proxy.cut();
      setTimeout(() => void proxy.mend(), 700);
      return new Response('ok');
    });
    try {
      await setOption('active_plugins', ['webhooks']);
      await setOption('plugin_webhooks', { hooks: [{ url: 'https://a.example/x', events: ['post.published'], secret: '' }] });
      declareNeeds('webhooks', webhooks.needs ?? {});
      webhooks.register(apiFor('webhooks'));
      watchHappenings();
      await tell('post.published', { id: 1, title: 'A' });
      await runOutbox(Date.now() + 1000);
      await runOutbox(Date.now() + 36e5);
      expect([calls, await count('SELECT COUNT(*) FROM {outbox}')]).toEqual([1, 0]);
    } finally {
      vi.unstubAllGlobals();
      stopPlugin('webhooks');
    }
  }, 40_000);
  it('lets the installer of a terminal end by itself', async () => {
    const [config, folder] = [dbConfig() as DbConfig, mkdtempSync(path.join(tmpdir(), 'pressa-install-'))];
    const task = spawn(
      process.execPath,
      [
        '--no-warnings',
        'scripts/cli.ts',
        'install',
        '--driver',
        config.driver,
        '--db-host',
        '127.0.0.1',
        '--db-port',
        String(proxy.port),
        '--db-name',
        config.database!,
        '--db-user',
        config.user!,
        '--db-password',
        config.password!,
        '--db-prefix',
        'i_',
        '--title',
        'A',
        '--login',
        'boss',
        '--email',
        'boss@example.com',
        '--password',
        'long-enough-password',
      ],
      { env: { ...process.env, DATA_DIR: folder, VITEST: '' }, stdio: 'ignore' },
    );
    try {
      expect(
        await new Promise((resolve) => {
          task.once('exit', resolve);
          setTimeout(resolve, 80_000, 'still there').unref();
        }),
      ).toBe(0);
    } finally {
      task.kill('SIGKILL');
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 100_000);
});

describe.skipIf(isServer)('a SQLite file somebody else holds', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'pressa-outage-'));
  const file = path.join(folder, 'held.db');
  let other: DatabaseSync;
  beforeEach(async () => {
    await configure({ driver: 'sqlite', file, prefix: 't_' });
    await loadOptions();
    other = new DatabaseSync(file);
  });
  afterEach(async () => {
    other.close();
    await closeDb();
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

  it('is waited for without stopping the process, and reading goes on', async () => {
    other.exec('BEGIN IMMEDIATE');
    let beats = 0;
    const pulse = setInterval(() => beats++, 20);
    const writing = transaction(async () => {
      await run("INSERT INTO {options} (name, value) VALUES ('held', '1')");
    });
    const alone = run("INSERT INTO {options} (name, value) VALUES ('alone', '1')");
    await wait(700);
    expect(await timed(get('SELECT 1 AS answer'))).toBeLessThan(300);
    other.exec('COMMIT');
    await Promise.all([writing, alone]);
    clearInterval(pulse);
    expect(beats).toBeGreaterThan(4);
    expect(await count("SELECT COUNT(*) FROM {options} WHERE name IN ('held', 'alone')")).toBe(2);
  });
  it('is an outage when it stays held, and work that has happened is written down afterwards', async () => {
    other.exec('BEGIN IMMEDIATE');
    const note = surely(() => run("INSERT INTO {options} (name, value) VALUES ('note', '1')"));
    expect(isOutage(await caught(run("INSERT INTO {options} (name, value) VALUES ('lost', '1')")))).toBe(true);
    other.exec('COMMIT');
    await note;
    expect(await count("SELECT COUNT(*) FROM {options} WHERE name IN ('note', 'lost')")).toBe(1);
  }, 20_000);
  it('says that the disk is full, keeps what was there and writes again once there is room', async () => {
    const pages = Number(Object.values((await get('PRAGMA page_count'))!)[0]);
    await get(`PRAGMA max_page_count = ${pages + 4}`);
    const big = 'x'.repeat(400_000);
    const error = await caught(
      transaction(async () => {
        await run("INSERT INTO {options} (name, value) VALUES ('small', '1')");
        await run("INSERT INTO {options} (name, value) VALUES ('big', ?)", big);
      }),
    );
    expect(error.message).toMatch(/full/);
    expect(isOutage(error)).toBe(true);
    expect(await count("SELECT COUNT(*) FROM {options} WHERE name IN ('small', 'big')")).toBe(0);
    await get(`PRAGMA max_page_count = ${pages + 10_000}`);
    await run("INSERT INTO {options} (name, value) VALUES ('big', ?)", big);
    expect(await count("SELECT COUNT(*) FROM {options} WHERE name = 'big'")).toBe(1);
  });
});

it('does not take trouble with a mail server or a mistake in a statement for an outage', async () => {
  await freshSite();
  expect(isOutage(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }))).toBe(false);
  expect(isOutage(await caught(get('SELECT nothing FROM {options}')))).toBe(false);
});
it('lets a page go on when the mail server is silent, and the log tells how the letter ended', async () => {
  await freshSite();
  let finish = (): void => undefined;
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    }),
    10,
    'test',
  );
  const letter = { to: 'ola@example.com', subject: 'Hello', html: '<p>Text</p>' };
  expect(await timed(duringVisit(visit(), () => sendMail(letter)))).toBeLessThan(6000);
  expect((await listMail({})).items[0].status).toBe('sending');
  finish();
  await expect.poll(async () => (await listMail({})).items[0].status).toBe('sent');
  // The next letters of the same minute do not hold a page at all.
  expect(await timed(duringVisit(visit(), () => sendMail(letter)))).toBeLessThan(1500);
  finish();
  await expect.poll(async () => (await listMail({ status: 'sent' })).items.length).toBe(2);
}, 20_000);
it('gives up looking for an address together with the request', async () => {
  expect((await caught(publicAddress(new URL('http://pressa-nowhere.invalid/'), AbortSignal.abort(new Error('late'))))).message).toBe(
    'late',
  );
});
