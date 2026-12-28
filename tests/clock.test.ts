import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { all, get, run } from '../src/core/db.ts';
import { doAction, applyFilters, addFilter, removeOwner } from '../src/core/hooks.ts';
import { listMail, retryMail, sendMail } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { addChannel, removeChannels, runOutbox, send } from '../src/core/outbox.ts';
import { clearPages, keepPage, keptPage, keptInTrouble, startPage } from '../src/core/page-cache.ts';
import { stopPlugin, syncPlugins } from '../src/core/plugins.ts';
import { findPost, publishDue, savePost } from '../src/core/posts.ts';
import { addJob, findJob, handleJob, removeJobs, runJobs } from '../src/core/queue.ts';
import { addTask, removeTasks, runDue } from '../src/core/schedule.ts';
import { sessionUser, startSession } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

/** What happens on a server whose clock is put back or forward while the site works. */
const [HOUR, DAY] = [36e5, 864e5];
const START = Date.parse('2026-05-04T10:20:00.000Z');
const clock = (time: number): void => {
  vi.setSystemTime(time);
};
const minutes = async (from: number, count: number, step = 1): Promise<void> => {
  for (let at = 0; at < count; at += step) {
    clock(from + at * 6e4);
    await runDue(new Date());
  }
};
beforeEach(async () => {
  await freshSite();
  removeTasks('site');
  vi.useFakeTimers({ now: START, toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  removeOwner('test');
  removeJobs('test');
  removeChannels('test');
  removeTasks('site');
});

it('tasks go on after a clock that ran a day ahead is put back', async () => {
  const work = vi.fn();
  addTask('job', 'Job', work).hourly();
  await runDue(new Date());
  clock(START + DAY);
  expect(await runDue(new Date())).toEqual(['job']);
  await minutes(START, 180);
  expect(work).toHaveBeenCalledTimes(4);
});
it('tasks neither repeat nor stop when the clock goes back by an hour or forward by a day', async () => {
  const [hourly, daily] = [vi.fn(), vi.fn()];
  addTask('hourly', 'Hourly', hourly).hourly();
  addTask('daily', 'Daily', daily).cron('0 3 * * *');
  await minutes(START, 60);
  expect(hourly).toHaveBeenCalledTimes(1);
  // At 11:19 the clock goes back to 10:19, so 11 comes for the second time.
  await minutes(START, 120);
  expect(hourly.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(hourly.mock.calls.length).toBeLessThanOrEqual(3);
  await minutes(START + DAY, 30);
  expect(daily).toHaveBeenCalledTimes(1);
});
it('a task left locked by a clock that ran ahead is taken over', async () => {
  const work = vi.fn();
  addTask('job', 'Job', work).hourly();
  await runDue(new Date());
  await run('UPDATE {schedule} SET locked_until = ?', new Date(START + DAY).toISOString());
  clock(START + HOUR);
  expect(await runDue(new Date())).toEqual(['job']);
});
it('a task does not start for the second time in one process when the clock jumps over its lock', async () => {
  let open = (): void => undefined;
  const work = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        open = resolve;
      }),
  );
  addTask('job', 'Job', work).hourly();
  await runDue(new Date());
  clock(START + HOUR);
  const first = runDue(new Date());
  await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(1));
  clock(START + DAY);
  expect(await runDue(new Date())).toEqual([]);
  open();
  await first;
  expect(work).toHaveBeenCalledTimes(1);
});
it('jobs added or taken by a clock that ran ahead do not wait for that day', async () => {
  let done = 0;
  handleJob(
    'count',
    async () => {
      done++;
    },
    'test',
  );
  clock(START + DAY);
  const added = await addJob('count', 'Added', {}, { owner: 'test' });
  const taken = await addJob('count', 'Taken', {}, { owner: 'test' });
  await run("UPDATE {jobs} SET status = 'running', locked_until = ? WHERE id = ?", new Date(START + DAY + 6e4).toISOString(), taken);
  clock(START);
  await runJobs();
  expect(done).toBe(2);
  expect([(await findJob(added))!.status, (await findJob(taken))!.status]).toEqual(['done', 'done']);
});
it('a job planned for later waits also when the clock is right', async () => {
  let done = 0;
  handleJob(
    'count',
    async () => {
      done++;
    },
    'test',
  );
  await addJob('count', 'Later', {}, { owner: 'test', at: new Date(START + DAY).toISOString() });
  await runJobs();
  expect(done).toBe(0);
});
it('messages and letters from a clock that ran ahead leave once', async () => {
  let [calls, letters] = [0, 0];
  addChannel(
    'hook',
    async () => {
      calls++;
    },
    'test',
  );
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async () => {
        if (++letters === 1) throw Object.assign(new Error('away'), { code: 'ECONNECTION' });
      },
    }),
    10,
    'test',
  );
  clock(START + DAY);
  await send('hook', 'Hook', {}, 'test');
  await sendMail({ to: 'ola@example.com', subject: 'Hello', html: '<p>Text</p>' }).catch(() => undefined);
  clock(START);
  await runOutbox();
  await runOutbox();
  await retryMail();
  await retryMail();
  expect([calls, letters, (await listMail({})).items[0].status]).toEqual([1, 2, 'sent']);
});
it('a limit of attempts does not count those a clock put back has left in the future', async () => {
  await setOption('active_plugins', ['limit-login']);
  syncPlugins();
  try {
    const refusal = (): Promise<string | null> => applyFilters('login.allowed', null, 'ola', '192.0.2.1');
    clock(START + DAY);
    for (let turn = 0; turn < 5; turn++) await doAction('user.login_failed', 'ola', '192.0.2.1');
    expect(await refusal()).toContain('Za dużo');
    clock(START);
    expect(await refusal()).toBeNull();
  } finally {
    stopPlugin('limit-login');
    await setOption('active_plugins', []);
    syncPlugins();
  }
});
it('ready pages from the future are not shown as fresh, and one is still there for an outage', async () => {
  clearPages();
  clock(START + DAY);
  await keepPage('x.pl/a/', new Response('<html><body>A</body></html>', { headers: { 'Content-Type': 'text/html' } }), false, startPage());
  expect(keptPage('x.pl/a/')).not.toBeNull();
  clock(START + DAY + 5 * HOUR);
  expect(keptPage('x.pl/a/')).toBeNull();
  expect(await keptInTrouble('x.pl/a/')?.text()).toContain('A');
  clock(START);
  expect(keptPage('x.pl/a/')).toBeNull();
  clearPages();
});
it('a planned entry appears once, and a session made before the change of the clock still works', async () => {
  const boss = await account('boss', 'administrator');
  const post = await savePost(
    { title: 'Later', status: 'future', published_at: new Date(START + 2 * HOUR).toISOString() },
    undefined,
    boss.id,
  );
  const token = await startSession(boss.id);
  clock(START - HOUR);
  await publishDue();
  expect((await findPost(post.id))!.status).toBe('future');
  expect(await sessionUser(token)).toMatchObject({ login: 'boss' });
  clock(START + DAY);
  await publishDue();
  expect((await findPost(post.id))!.status).toBe('publish');
  expect(await sessionUser(token)).toMatchObject({ login: 'boss' });
  clock(START);
  await publishDue();
  expect((await findPost(post.id))!.status).toBe('publish');
  expect(await all('SELECT id FROM {posts}')).toHaveLength(1);
});
