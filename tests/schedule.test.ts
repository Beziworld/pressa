import { beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/core/db.ts';
import { addTask, nearest, parseCron, pauseTask, removeTasks, runDue, runNow, taskStates } from '../src/core/schedule.ts';
import { freshSite } from './setup.ts';

const at = (text: string): Date => new Date(`${text}Z`);
describe('expressions', () => {
  it('refuses what cron would not understand', () => {
    for (const bad of ['', '* * * *', '60 * * * *', '* 24 * * *', '5-1 * * * *', '*/0 * * * *', 'a * * * *'])
      expect(() => parseCron(bad)).toThrow();
  });
  it('finds the neighbouring runs', () => {
    expect(nearest('*/15 * * * *', at('2026-03-01T10:07'), -1)).toBe('2026-03-01T10:00');
    expect(nearest('*/15 * * * *', at('2026-03-01T10:07'), 1)).toBe('2026-03-01T10:15');
    expect(nearest('0 0 29 2 *', at('2026-03-01T00:00'), 1)).toBe('2028-02-29T00:00');
    expect(nearest('0 8 * * 1', at('2026-12-21T09:00'), 1)).toBe('2026-12-28T08:00');
  });
  it('takes either day field when both are restricted', () =>
    expect(nearest('0 0 13 * 5', at('2026-12-01T00:00'), 1)).toBe('2026-12-04T00:00'));
});

describe('runs', () => {
  const work = vi.fn<() => unknown>(() => 3);
  beforeEach(async () => {
    await freshSite();
    removeTasks('site');
    work.mockReset().mockReturnValue(3);
    addTask('job', 'Job', work).hourly();
  });
  it('runs once per slot and catches up a missed run once', async () => {
    expect(await runDue(at('2026-05-01T10:30'))).toEqual([]);
    expect(await runDue(at('2026-05-01T10:59'))).toEqual([]);
    expect(await runDue(at('2026-05-01T15:20'))).toEqual(['job']);
    expect(await runDue(at('2026-05-01T15:21'))).toEqual([]);
    expect(work).toHaveBeenCalledTimes(1);
  });
  it('gives a slot to one of many callers', async () => {
    await runDue(at('2026-05-01T10:30'));
    await Promise.all(Array.from({ length: 5 }, () => runDue(at('2026-05-01T11:00'))));
    expect(work).toHaveBeenCalledTimes(1);
  });
  it('records a failure and lets the task go', async () => {
    work.mockRejectedValue(new Error('broken'));
    const silent = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await runNow('job')).toMatchObject({ status: 'failed', output: 'broken', locked_until: null });
    silent.mockRestore();
  });
  it('does not start a task that is still running', async () => {
    await runNow('job');
    await run("UPDATE {schedule} SET locked_until = '2999-01-01T00:00:00.000Z'");
    await expect(runNow('job')).rejects.toThrow();
  });
  it('skips paused tasks', async () => {
    await runDue(at('2026-05-01T10:30'));
    await pauseTask('job', true);
    expect(await runDue(at('2026-05-01T12:00'))).toEqual([]);
    expect((await taskStates()).get('job')?.runs).toBe(0);
  });
});
