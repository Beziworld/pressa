import { rest } from './calm.ts';
import { all, count, forLongWork, get, insert, json, now, run, surely } from './db.ts';
import { Frozen, isFrozen } from './freeze.ts';
import { labels, t } from './i18n.ts';
import { asOwner, noteUse } from './permissions.ts';

/**
 * Work that takes longer than a page may: imports, copies, large mailings. A job is written down
 * before it starts, so a restart of the server does not lose it. A failed one is tried again after
 * a while, and people see how far it has got.
 */
export type JobStatus = 'waiting' | 'running' | 'done' | 'failed' | 'stopped';
export const JOB_STATUS: Record<JobStatus, string> = labels({
  waiting: 'Czeka',
  running: 'Trwa',
  done: 'Gotowe',
  failed: 'Błąd',
  stopped: 'Zatrzymane',
});
export interface Job {
  id: number;
  kind: string;
  owner: string;
  label: string;
  status: JobStatus;
  done: number;
  total: number;
  attempts: number;
  note: string;
  user_id: number | null;
  run_at: string;
  created_at: string;
  updated_at: string;
}
/** Answer of a job that has done a part and wants to go on. */
export const MORE = Symbol.for('pressa.more');
/** An error that trying again will not mend, such as a wrong file. */
export class JobStop extends Error {}
export interface JobContext<D = any> {
  id: number;
  data: D;
  /** Kept between the parts of a job and between attempts. */
  state: Record<string, any>;
  /** A job that can be divided should return `MORE` by this time. */
  until: number;
  /** Says how far the work has got. It throws when somebody has stopped the job. */
  report: (done: number, total: number) => Promise<void>;
}
export type JobRun = (context: JobContext) => Promise<string | void | typeof MORE>;

/** Minutes before each next attempt. */
const DELAYS = [1, 5, 30];
/** A process that died gives its job back after this time; a living one keeps moving the moment. */
const LOCK = 3 * 6e4;
const PART = 45_000;
/** A lock further away than this was set by a clock that has been put back since. */
export const SLACK = 2 * 36e5;

interface Kind {
  owner: string;
  run: JobRun;
  steady: boolean;
}
const store = globalThis as unknown as { __pressaJobs?: Map<string, Kind>; __pressaWorking?: boolean };
const kinds = (): Map<string, Kind> => (store.__pressaJobs ??= new Map());
/** `steady` is for work that goes on while changes are frozen, because it changes nothing people see. Other work waits. */
export const handleJob = (kind: string, work: JobRun, owner = 'site', steady = false): void =>
  void kinds().set(owner === 'site' ? kind : `${owner}/${kind}`, { owner, run: work, steady });
export const removeJobs = (owner: string): void => {
  for (const [name, item] of kinds()) if (item.owner === owner) kinds().delete(name);
};

/** Writes a job down and starts it as soon as this process has a moment. */
export async function addJob(
  kind: string,
  label: string,
  data: unknown = {},
  { user = null, owner = 'site', at = now() }: { user?: number | null; owner?: string; at?: string } = {},
): Promise<number> {
  const id = await insert('jobs', {
    kind: owner === 'site' ? kind : `${owner}/${kind}`,
    owner,
    label: label.slice(0, 190),
    data: JSON.stringify(data),
    state: '{}',
    status: 'waiting',
    done: 0,
    total: 0,
    attempts: 0,
    note: '',
    user_id: user,
    run_at: at,
    locked_until: null,
    created_at: now(),
    updated_at: now(),
  });
  if (!process.env.VITEST) setTimeout(() => void runJobs().catch((error) => console.error('[jobs]', error)), 50).unref();
  return id;
}

/** Takes the next job, for this process alone. */
async function claim(): Promise<any> {
  const frozen = isFrozen();
  const known = [...kinds()].filter(([, kind]) => kind.steady || !frozen).map(([name]) => name);
  if (!known.length) return null;
  // A row from the future means that the clock was put back: work that was due then is due now, and only what somebody has planned for later waits.
  const far = new Date(Date.now() + LOCK + SLACK).toISOString();
  const rows = await all(
    `SELECT * FROM {jobs} WHERE kind IN (${known.map(() => '?').join(', ')}) AND ((status = 'waiting' AND (run_at <= ? OR (updated_at > ? AND (run_at <= updated_at OR attempts > 0)))) OR (status = 'running' AND (locked_until < ? OR locked_until > ?))) ORDER BY id LIMIT 5`,
    ...known,
    now(),
    now(),
    now(),
    far,
  );
  for (const row of rows) {
    // A job left behind by a process that stopped counts as a failed attempt, so one that kills the process does not come back for ever.
    const lost = row.status === 'running';
    if (lost && row.attempts >= DELAYS.length) {
      await run(
        "UPDATE {jobs} SET status = 'failed', note = ?, locked_until = NULL, updated_at = ? WHERE id = ? AND status = 'running' AND locked_until = ?",
        t('Praca została przerwana.'),
        now(),
        row.id,
        row.locked_until,
      );
      continue;
    }
    const lock = new Date(Date.now() + LOCK).toISOString();
    const { changes } = await run(
      `UPDATE {jobs} SET status = 'running', locked_until = ?, attempts = attempts + ?, updated_at = ? WHERE id = ? AND status = ? AND ${lost ? 'locked_until = ?' : '1 = 1'}`,
      lock,
      Number(lost),
      now(),
      row.id,
      row.status,
      ...(lost ? [row.locked_until] : []),
    );
    if (changes) return { ...row, attempts: row.attempts + Number(lost) };
  }
  return null;
}

/** Runs waiting jobs one after another until none is left or the time is over. */
export const runJobs = (limit = 50_000): Promise<number> => forLongWork(() => runWaiting(limit));
async function runWaiting(limit: number): Promise<number> {
  if (store.__pressaWorking) return 0;
  store.__pressaWorking = true;
  const end = Date.now() + limit;
  let finished = 0;
  try {
    for (let row = await claim(); row; row = Date.now() < end ? await claim() : null) if (await work(row)) finished++;
  } finally {
    store.__pressaWorking = false;
  }
  return finished;
}
async function work(row: any): Promise<boolean> {
  const { owner, run: handler } = kinds().get(row.kind)!;
  const state = json<Record<string, any>>(row.state, {});
  const keep = (): Promise<unknown> =>
    run("UPDATE {jobs} SET locked_until = ? WHERE id = ? AND status = 'running'", new Date(Date.now() + LOCK).toISOString(), row.id);
  const pulse = setInterval(() => void keep().catch(() => undefined), LOCK / 3);
  // Whoever stopped the job in the meantime has the last word, so every change asks for the state it expects.
  const close = async (values: Record<string, string | number | null>): Promise<boolean> =>
    (
      await surely(() =>
        run(
          `UPDATE {jobs} SET ${Object.keys(values)
            .map((name) => `${name} = ?`)
            .join(', ')}, state = ?, locked_until = NULL, updated_at = ? WHERE id = ? AND status = 'running'`,
          ...Object.values(values),
          JSON.stringify(state),
          now(),
          row.id,
        ),
      )
    ).changes > 0;
  try {
    noteUse(owner);
    let step = performance.now();
    const result = await asOwner(owner, () =>
      handler({
        id: Number(row.id),
        data: json(row.data, {}),
        state,
        until: Date.now() + PART,
        report: async (done: number, total: number) => {
          await rest(performance.now() - step);
          step = performance.now();
          if (
            !(
              await run(
                "UPDATE {jobs} SET done = ?, total = ?, updated_at = ? WHERE id = ? AND status = 'running'",
                Math.round(done),
                Math.round(total),
                now(),
                row.id,
              )
            ).changes
          )
            throw new JobStop('Zatrzymane.');
        },
      }),
    );
    // A part that went well clears the memory of earlier troubles.
    if (result === MORE) {
      await close({ status: 'waiting', attempts: 0, note: '', run_at: now() });
      return false;
    }
    return await close({ status: 'done', note: String(result ?? '').slice(0, 1000) });
  } catch (error) {
    // Frozen on the way: the work goes on from here when changes are allowed again, and it is not its fault.
    if (error instanceof Frozen) {
      await close({ status: 'waiting', note: '', run_at: now() });
      return false;
    }
    const delay = error instanceof JobStop ? undefined : DELAYS[row.attempts];
    const note = String((error as Error)?.message ?? error).slice(0, 1000);
    if (!(error instanceof JobStop)) console.error(`[jobs] ${row.kind}`, error);
    await close(
      delay
        ? { status: 'waiting', attempts: row.attempts + 1, note, run_at: new Date(Date.now() + delay * 6e4).toISOString() }
        : { status: 'failed', note },
    );
    return false;
  } finally {
    clearInterval(pulse);
  }
}

const COLUMNS = 'id, kind, owner, label, status, done, total, attempts, note, user_id, run_at, created_at, updated_at';
export const listJobs = (owner = '', limit = 30): Promise<Job[]> =>
  all<Job>(`SELECT ${COLUMNS} FROM {jobs} ${owner ? 'WHERE owner = ?' : ''} ORDER BY id DESC LIMIT ?`, ...(owner ? [owner] : []), limit);
export const findJob = (id: number): Promise<Job | undefined> => get<Job>(`SELECT ${COLUMNS} FROM {jobs} WHERE id = ?`, id);
/** Whether work of this kind is under way or waits for its turn. */
export const isBusy = async (kind: string): Promise<boolean> =>
  (await count("SELECT COUNT(*) FROM {jobs} WHERE kind = ? AND status IN ('waiting', 'running')", kind)) > 0;
export async function stopJob(id: number): Promise<void> {
  if (
    !(
      await run(
        "UPDATE {jobs} SET status = 'stopped', locked_until = NULL, updated_at = ? WHERE id = ? AND status IN ('waiting', 'running')",
        now(),
        id,
      )
    ).changes
  )
    throw new Error('Ta praca już się skończyła.');
}
export async function repeatJob(id: number): Promise<void> {
  if (
    !(
      await run(
        "UPDATE {jobs} SET status = 'waiting', attempts = 0, note = '', run_at = ?, updated_at = ? WHERE id = ? AND status IN ('failed', 'stopped')",
        now(),
        now(),
        id,
      )
    ).changes
  )
    throw new Error('Tej pracy nie da się powtórzyć.');
  if (!process.env.VITEST) setTimeout(() => void runJobs().catch((error) => console.error('[jobs]', error)), 50).unref();
}
/** Finished jobs stay for a week, so people can see how they went, and failed ones for a month. */
export const pruneJobs = async (): Promise<number> =>
  (
    await run(
      "DELETE FROM {jobs} WHERE (status IN ('done', 'stopped') AND updated_at < ?) OR (status = 'failed' AND updated_at < ?)",
      new Date(Date.now() - 7 * 864e5).toISOString(),
      new Date(Date.now() - 30 * 864e5).toISOString(),
    )
  ).changes;
