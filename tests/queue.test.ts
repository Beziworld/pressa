import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { confirmPublication, withdrawDue } from '../src/core/confirm.ts';
import { all, get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { findPost, publishDue, savePost } from '../src/core/posts.ts';
import {
  addJob,
  findJob,
  handleJob,
  isBusy,
  JobStop,
  listJobs,
  MORE,
  pruneJobs,
  removeJobs,
  repeatJob,
  runJobs,
  stopJob,
} from '../src/core/queue.ts';
import { addTask, lateTasks, pauseTask, removeTasks, runDue } from '../src/core/schedule.ts';
import { account, freshSite } from './setup.ts';

const sent: Message[] = [];
const soon = (minutes: number): string => new Date(Date.now() + minutes * 6e4).toISOString();
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  await setOption('admin_email', 'office@example.com');
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        sent.push(message);
      },
    }),
    10,
    'test',
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  removeOwner('test');
  removeJobs('test');
  removeTasks('test');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('does a job in parts and remembers how far it has got', async () => {
  handleJob(
    'count',
    async ({ data, state, report }) => {
      state.at = (state.at ?? 0) + 1;
      await report(state.at, data.to);
      return state.at < data.to ? MORE : `Counted ${state.at}`;
    },
    'test',
  );
  const id = await addJob('count', 'Counting', { to: 3 }, { owner: 'test' });
  expect(await isBusy('test/count')).toBe(true);
  expect(await runJobs()).toBe(1);
  expect(await findJob(id)).toMatchObject({ status: 'done', done: 3, total: 3, note: 'Counted 3', attempts: 0 });
  expect(await isBusy('test/count')).toBe(false);
});
it('tries again after a while, gives up in the end, and does not repeat what cannot succeed', async () => {
  let turns = 0;
  handleJob(
    'bad',
    async () => {
      turns++;
      throw new Error('Server is away');
    },
    'test',
  );
  handleJob(
    'wrong',
    async () => {
      throw new JobStop('Wrong file');
    },
    'test',
  );
  const id = await addJob('bad', 'Bad', {}, { owner: 'test' });
  await runJobs();
  expect(await findJob(id)).toMatchObject({ status: 'waiting', attempts: 1, note: 'Server is away' });
  expect(await runJobs()).toBe(0);
  expect(turns).toBe(1);
  for (let round = 0; round < 3; round++) {
    await run("UPDATE {jobs} SET run_at = '2000-01-01T00:00:00.000Z'");
    await runJobs();
  }
  expect(await findJob(id)).toMatchObject({ status: 'failed' });
  expect(turns).toBe(4);
  await repeatJob(id);
  expect(await findJob(id)).toMatchObject({ status: 'waiting', attempts: 0 });
  await stopJob(id);
  const wrong = await addJob('wrong', 'Wrong', {}, { owner: 'test' });
  await runJobs();
  expect(await findJob(wrong)).toMatchObject({ status: 'failed', note: 'Wrong file' });
});
it('takes over from a process that died, but not for ever', async () => {
  let turns = 0;
  handleJob(
    'lost',
    async () => {
      turns++;
    },
    'test',
  );
  const id = await addJob('lost', 'Lost', {}, { owner: 'test' });
  await run("UPDATE {jobs} SET status = 'running', locked_until = ?", soon(2));
  await runJobs();
  expect(turns).toBe(0);
  await run('UPDATE {jobs} SET locked_until = ?', soon(-1));
  await runJobs();
  expect([turns, (await findJob(id))!.status]).toEqual([1, 'done']);
  await run("UPDATE {jobs} SET status = 'running', attempts = 3, locked_until = ?", soon(-1));
  await runJobs();
  expect([turns, (await findJob(id))!.status]).toEqual([1, 'failed']);
});
it('stops when asked to, waits for a plugin that is off, and forgets old jobs', async () => {
  handleJob(
    'long',
    async ({ id, report }) => {
      await stopJob(id);
      await report(1, 2);
    },
    'test',
  );
  const id = await addJob('long', 'Long', {}, { owner: 'test' });
  await runJobs();
  expect((await findJob(id))!.status).toBe('stopped');
  await addJob('unknown', 'Other', {}, { owner: 'gone' });
  await runJobs();
  expect((await listJobs('gone'))[0].status).toBe('waiting');
  await run("UPDATE {jobs} SET updated_at = '2020-01-01T00:00:00.000Z'");
  expect(await pruneJobs()).toBe(1);
});

it('says which tasks have not started and writes once they do', async () => {
  const work = vi.fn();
  addTask('daily', 'Daily work', work, 'test').daily();
  addTask('minute', 'Every minute', work, 'test');
  await runDue();
  expect(await lateTasks()).toEqual([]);
  const past = (hours: number): string => new Date(Date.now() - hours * 36e5).toISOString();
  await run('UPDATE {schedule} SET slot = ?, started_at = ?', past(50).slice(0, 16), past(50));
  expect((await lateTasks()).map((task) => task.name).sort()).toEqual(['test/daily', 'test/minute']);
  await runDue();
  expect(work).toHaveBeenCalledTimes(2);
  expect(sent).toHaveLength(1);
  expect(sent[0].html).toContain('Daily work');
  expect(await lateTasks()).toEqual([]);
  // A task somebody paused was not forgotten.
  await pauseTask('test/daily', true);
  await run('UPDATE {schedule} SET slot = ?', past(50).slice(0, 16));
  expect((await lateTasks()).map((task) => task.name)).toEqual(['test/minute']);
  await pauseTask('test/minute', true);
  await pauseTask('test/daily', false);
  await runDue();
  expect(sent).toHaveLength(1);
});

it('takes an entry off the site on its date and tells the author', async () => {
  const author = await account('ola', 'editor');
  const post = await savePost({ type: 'post', status: 'publish', title: 'Sale', expires_at: soon(60) }, undefined, author.id);
  expect(await withdrawDue()).toBe(0);
  await run('UPDATE {posts} SET expires_at = ? WHERE id = ?', soon(-1), post.id);
  expect(await withdrawDue()).toBe(1);
  expect(await findPost(post.id)).toMatchObject({ status: 'draft', expires_at: null });
  await vi.waitFor(() => expect(sent.map((message) => message.to)).toContain('ola@example.com'));
  await expect(savePost({ status: 'publish', expires_at: soon(-5) }, post.id)).rejects.toThrow();
  await expect(savePost({ status: 'publish', published_at: soon(60), expires_at: soon(30) }, post.id)).rejects.toThrow();
});
it('confirms what went out by itself, and tells the chat about everything', async () => {
  const author = await account('ola', 'editor');
  const calls = vi.fn(async (_url: string, _init: RequestInit) => new Response('ok'));
  vi.stubGlobal('fetch', calls);
  await setOption('publish_chat', encrypt('https://hooks.slack.example/x'));
  const now = await savePost({ type: 'post', status: 'publish', title: 'A <b> & c' }, undefined, author.id);
  await confirmPublication(now);
  expect(sent).toHaveLength(0);
  expect(JSON.parse(String(calls.mock.calls[0][1].body)).text).toContain('A &lt;b&gt; &amp; c\nhttp');
  const later = await savePost({ type: 'post', status: 'publish', title: 'Later', published_at: soon(60) }, undefined, author.id);
  await run('UPDATE {posts} SET published_at = ?, updated_at = ? WHERE id = ?', soon(-1), soon(-60), later.id);
  await publishDue();
  await confirmPublication((await findPost(later.id))!);
  expect(sent.map((message) => message.to)).toEqual(['ola@example.com']);
  expect((await all('SELECT status FROM {posts} WHERE id = ?', later.id))[0].status).toBe('publish');
  expect((await get('SELECT COUNT(*) AS total FROM {mail_log}'))!.total).toBeTruthy();
});
