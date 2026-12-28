import { createHash, timingSafeEqual } from 'node:crypto';
import { access, constants } from 'node:fs/promises';
import { all, count, dataDir, get, now, run } from './db.ts';
import { diskSpace } from './expiry.ts';
import { missingMailer } from './mail.ts';
import { t } from './i18n.ts';
import { decrypt, option, setOption } from './options.ts';
import { lateTasks } from './schedule.ts';
import { VERSION } from './updates.ts';

/**
 * How the site has been doing hour by hour: requests, faults, time of answers and memory. The
 * numbers show whether an update has made things worse, and feed programs that watch servers.
 */
export interface Hour {
  hour: string;
  version: string;
  requests: number;
  faults: number;
  spent: number;
  slow: number;
  memory: number;
}
interface Now {
  requests: number;
  faults: number;
  spent: number;
  slow: number;
  total: { requests: number; faults: number; spent: number };
  timer?: NodeJS.Timeout;
}
const store = globalThis as unknown as { __pressaPulse?: Now };
const state = (): Now =>
  (store.__pressaPulse ??= { requests: 0, faults: 0, spent: 0, slow: 0, total: { requests: 0, faults: 0, spent: 0 } });
const SLOW = 1000;
const DAYS = 60;

export function noteAnswer(status: number, time: number): void {
  const current = state();
  for (const place of [current, current.total]) {
    place.requests++;
    place.spent += time;
    if (status >= 500) place.faults++;
  }
  if (time > SLOW) current.slow++;
  current.timer ??= setTimeout(() => void flushPulse().catch((error) => console.error('[pulse]', error.message)), 60_000).unref();
}
export async function flushPulse(at = new Date()): Promise<void> {
  const current = state();
  clearTimeout(current.timer);
  current.timer = undefined;
  const { requests, faults, spent, slow } = current;
  if (!requests) return;
  Object.assign(current, { requests: 0, faults: 0, spent: 0, slow: 0 });
  const hour = at.toISOString().slice(0, 13);
  const memory = Math.round(process.memoryUsage().rss / 1048576);
  const values = [requests, faults, Math.round(spent), slow];
  const raise = (): Promise<{ changes: number }> =>
    run(
      'UPDATE {pulse} SET requests = requests + ?, faults = faults + ?, spent = spent + ?, slow = slow + ?, memory = CASE WHEN memory < ? THEN ? ELSE memory END WHERE hour = ? AND version = ?',
      ...values,
      memory,
      memory,
      hour,
      VERSION,
    );
  if ((await raise()).changes) return;
  // Another process may have written the first row of the hour in the meantime.
  try {
    await run(
      'INSERT INTO {pulse} (hour, version, requests, faults, spent, slow, memory) VALUES (?, ?, ?, ?, ?, ?, ?)',
      hour,
      VERSION,
      ...values,
      memory,
    );
  } catch {
    await raise();
  }
}
export const hours = (since: string): Promise<Hour[]> =>
  all<Hour>('SELECT hour, version, requests, faults, spent, slow, memory FROM {pulse} WHERE hour >= ? ORDER BY hour', since.slice(0, 13));
export const prunePulse = async (): Promise<number> =>
  (await run('DELETE FROM {pulse} WHERE hour < ?', new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 13))).changes;

/** Share of answers that were faults, or null while there are too few to say. */
export const rateOf = (list: Pick<Hour, 'requests' | 'faults'>[], least = 50): number | null => {
  const requests = list.reduce((sum, item) => sum + Number(item.requests), 0);
  return requests < least ? null : list.reduce((sum, item) => sum + Number(item.faults), 0) / requests;
};

export interface AfterUpdate {
  from: string;
  to: string;
  at: string;
  before: number;
}
/** Remembers how things were before an update, so the hours after it have something to be compared with. */
export async function watchUpdate(from: string, to: string): Promise<void> {
  await flushPulse();
  await setOption('update_watch', {
    from,
    to,
    at: now(),
    before: rateOf(await hours(new Date(Date.now() - 7 * 864e5).toISOString())) ?? 0,
  } satisfies AfterUpdate);
}
export type Verdict = 'fine' | 'worse' | 'broken';
/** More faults than chance would bring: at least ten, and one answer in fifty more than before. One in five means that the site hardly works. */
export function judge(before: number, list: Pick<Hour, 'requests' | 'faults'>[]): Verdict {
  const faults = list.reduce((sum, item) => sum + Number(item.faults), 0);
  const rate = rateOf(list, 30);
  if (rate === null || faults < 10) return 'fine';
  return rate >= 0.2 && rate > before * 3 ? 'broken' : rate > before * 2 + 0.02 ? 'worse' : 'fine';
}
/** Looks after a fresh update for two days: tells about new faults, and takes the update back when most of the site stopped working. */
export async function afterUpdate({
  back,
  tell,
}: {
  back: () => Promise<string>;
  tell: (text: string) => Promise<void>;
}): Promise<Verdict> {
  const watch = option<AfterUpdate | null>('update_watch', null);
  if (!watch || watch.to !== VERSION) return 'fine';
  if (Date.now() - Date.parse(watch.at) > 2 * 864e5) {
    await setOption('update_watch', null);
    return 'fine';
  }
  await flushPulse();
  const verdict = judge(
    watch.before,
    (await hours(watch.at)).filter((item) => item.version === VERSION),
  );
  if (verdict === 'fine') return verdict;
  // Done once, whatever comes of it, so the site does not go back and forth.
  await setOption('update_watch', null);
  if (verdict === 'broken' && option('update_return')) {
    try {
      const version = await back();
      await tell(
        t('Po aktualizacji do {to} strona zwracała dużo błędów, więc wróciła wersja {version}. Nic nie zginęło.', {
          to: watch.to,
          version,
        }),
      );
      return verdict;
    } catch (error) {
      console.error('[update]', (error as Error).message);
    }
  }
  await tell(
    t('Po aktualizacji z {from} do {to} przybyło błędów. Zajrzyj do dziennika i w razie potrzeby wróć do poprzedniej wersji.', {
      from: watch.from,
      to: watch.to,
    }),
  );
  return verdict;
}

/** Programs that watch the server show this key. Without it the address tells only whether the site works. */
export function isWatcher(request: Request): boolean {
  const key = decrypt(option('metrics_key', ''));
  const given = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  const digest = (value: string): Buffer => createHash('sha256').update(value).digest();
  return !!key && timingSafeEqual(digest(given), digest(key));
}
export interface Part {
  name: string;
  ok: boolean;
  note?: string;
}
/** Every part the site stands on, one by one. */
export async function examine(): Promise<Part[]> {
  const trying = async (name: string, work: () => Promise<string | void>): Promise<Part> => {
    try {
      const note = await work();
      return { name, ok: true, ...(note ? { note } : {}) };
    } catch (error) {
      return { name, ok: false, note: (error as Error).message.slice(0, 200) };
    }
  };
  return Promise.all([
    trying('database', async () => {
      const start = performance.now();
      await get('SELECT 1 AS answer');
      return `${Math.round(performance.now() - start)} ms`;
    }),
    trying('files', async () => {
      await access(dataDir('uploads'), constants.W_OK);
    }),
    trying('disk', async () => {
      const disk = await diskSpace();
      if (!disk) return;
      if (disk.free < 100 * 1048576) throw new Error(`${Math.round(disk.free / 1048576)} MB`);
      return `${Math.round(disk.free / 1048576)} MB`;
    }),
    trying('tasks', async () => {
      if ((await lateTasks()).length) throw new Error('late');
    }),
    trying('mail', async () => {
      const missing = await missingMailer();
      if (missing) throw new Error(missing);
      const waiting = await count("SELECT COUNT(*) FROM {mail_log} WHERE status = 'retry'");
      if (waiting > 20) throw new Error(`${waiting} waiting`);
    }),
  ]);
}
/** The same in the form Prometheus reads. Totals count from the start of this process, as that program expects. */
export async function metrics(): Promise<string> {
  const { total } = state();
  const memory = process.memoryUsage();
  const parts = await examine();
  const disk = await diskSpace();
  const [waiting, faults] = [
    await count("SELECT COUNT(*) FROM {jobs} WHERE status = 'waiting'").catch(() => 0),
    await count('SELECT COUNT(*) FROM {faults}').catch(() => 0),
  ];
  const lines: string[] = [];
  const add = (name: string, kind: 'counter' | 'gauge', about: string, values: [labels: string, value: number][]): void => {
    lines.push(
      `# HELP pressa_${name} ${about}`,
      `# TYPE pressa_${name} ${kind}`,
      ...values.map(([names, value]) => `pressa_${name}${names} ${value}`),
    );
  };
  add('info', 'gauge', 'Version of the application.', [[`{version="${VERSION}",node="${process.versions.node}"}`, 1]]);
  add(
    'up',
    'gauge',
    'Whether a part works.',
    parts.map((part) => [`{part="${part.name}"}`, Number(part.ok)]),
  );
  add('requests_total', 'counter', 'Answered requests.', [['', total.requests]]);
  add('faults_total', 'counter', 'Answers with a server error.', [['', total.faults]]);
  add('request_seconds_total', 'counter', 'Time spent on answers.', [['', Math.round(total.spent) / 1000]]);
  add('memory_bytes', 'gauge', 'Memory of the process.', [
    ['{kind="rss"}', memory.rss],
    ['{kind="heap"}', memory.heapUsed],
  ]);
  add('uptime_seconds', 'gauge', 'Time from the start of the process.', [['', Math.round(process.uptime())]]);
  if (disk) add('disk_free_bytes', 'gauge', 'Free space for the data.', [['', disk.free]]);
  add('jobs_waiting', 'gauge', 'Background work that waits.', [['', waiting]]);
  add('fault_kinds', 'gauge', 'Different faults in the log.', [['', faults]]);
  return `${lines.join('\n')}\n`;
}
