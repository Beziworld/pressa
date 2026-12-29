import { all, get, insert, isOutage, now, run, surely } from './db.ts';
import { Frozen, isFrozen, thawedAt } from './freeze.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option, setOption } from './options.ts';
import { asOwner, noteUse } from './permissions.ts';
import { quietHour } from './quiet.ts';
import { isResting } from './rest.ts';
import { escapeHtml } from './util.ts';

type Work = () => unknown;
type Fields = [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

/** Parses a five-field expression: minute, hour, day of month, month, day of week (0 or 7 is Sunday). */
export function parseCron(expression: string): Fields {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`Invalid cron expression: ${expression}`);
  return parts.map((part, index) => {
    const [low, high] = RANGES[index];
    const values = new Set<number>();
    for (const item of part.split(',')) {
      const match = item.match(/^(?:(\*)|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/);
      const from = match?.[1] ? low : Number(match?.[2]);
      const to = match?.[1] ? high : match?.[3] ? Number(match[3]) : match?.[4] ? high : from;
      const step = Number(match?.[4] ?? 1);
      if (!match || from < low || to > high || from > to || step < 1) throw new Error(`Invalid cron expression: ${expression}`);
      for (let value = from; value <= to; value += step) values.add(index === 4 ? value % 7 : value);
    }
    return values;
  }) as Fields;
}

/** Making a formatter costs far more than using it, and every task asks for the time of its zone several times. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockOf(timeZone: string): Intl.DateTimeFormat {
  let found = clocks.get(timeZone);
  if (!found) clocks.set(timeZone, (found = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' })));
  return found;
}
/** Clock time in a zone, kept in the UTC fields of a date, so that plain arithmetic works on it. */
const wall = (date: Date, timeZone: string): Date =>
  timeZone === 'UTC'
    ? new Date(Math.floor(date.getTime() / 1000) * 1000)
    : new Date(`${clockOf(timeZone).format(date).replace(' ', 'T')}Z`);
const stamp = (date: Date): string => date.toISOString().slice(0, 16);

/**
 * Nearest matching minute at or before the given clock time, or after it.
 * Days are checked first, which keeps rare expressions cheap.
 */
export function nearest(expression: string, from: Date, direction: -1 | 1): string | null {
  const key = `${expression}|${stamp(from)}|${direction}`;
  let minute = minutesFound.get(key);
  if (minute === undefined) {
    if (minutesFound.size >= 1000) minutesFound.clear();
    minutesFound.set(key, (minute = search(expression, from, direction)));
  }
  return minute;
}
/** The answer depends on nothing but the question, and a screen with the state of all tasks asks the same several times. */
const minutesFound = new Map<string, string | null>();
function search(expression: string, from: Date, direction: -1 | 1): string | null {
  const [minutes, hours, days, months, weekdays] = parseCron(expression);
  const [, , dayPart, , weekPart] = expression.trim().split(/\s+/);
  const start = from.getUTCHours() * 60 + from.getUTCMinutes();
  for (let offset = 0; offset <= 366 * 8; offset++) {
    const day = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + offset * direction));
    if (!months.has(day.getUTCMonth() + 1)) continue;
    // When both day fields are restricted, either of them is enough, as in the classic cron.
    const byDate = days.has(day.getUTCDate());
    const byWeek = weekdays.has(day.getUTCDay());
    if (!(dayPart !== '*' && weekPart !== '*' ? byDate || byWeek : byDate && byWeek)) continue;
    const times = [...hours]
      .flatMap((hour) => [...minutes].map((minute) => hour * 60 + minute))
      .filter((time) => offset > 0 || (direction < 0 ? time <= start : time > start));
    if (times.length) return stamp(new Date(day.getTime() + (direction < 0 ? Math.max(...times) : Math.min(...times)) * 6e4));
  }
  return null;
}

/** One entry of the schedule. Without a frequency it runs every minute. */
export class Task {
  private read: () => string = () => '* * * * *';
  get expression(): string {
    return this.read();
  }
  /** After this many minutes a run counts as dead and the next one may start. */
  limit = 60;
  condition: () => boolean | Promise<boolean> = () => true;
  readonly name: string;
  readonly label: string;
  readonly work: Work;
  readonly owner: string;

  constructor(name: string, label: string, work: Work, owner: string) {
    this.name = name;
    this.label = label;
    this.work = work;
    this.owner = owner;
  }

  cron(expression: string): this {
    parseCron(expression);
    this.read = () => expression;
    return this;
  }
  /** The rhythm comes from settings that may change while the site runs. */
  follow(read: () => string): this {
    this.read = read;
    return this;
  }
  everyMinute(): this {
    return this.cron('* * * * *');
  }
  everyMinutes(count: number): this {
    return this.cron(`*/${count} * * * *`);
  }
  hourly(): this {
    return this.cron('0 * * * *');
  }
  hourlyAt(minute: number): this {
    return this.cron(`${minute} * * * *`);
  }
  daily(): this {
    return this.cron('0 0 * * *');
  }
  dailyAt(time: string): this {
    return this.cron(`${clock(time)} * * *`);
  }
  /** So many minutes after the quiet time of the site begins, when the fewest people visit it. */
  nightly(minutes: number): this {
    return this.follow(() => `${minutes % 60} ${(quietHour() + Math.floor(minutes / 60)) % 24} * * *`);
  }
  /** Day of the week: 1 is Monday, 0 is Sunday. */
  weeklyOn(day: number, time = '00:00'): this {
    return this.cron(`${clock(time)} * * ${day}`);
  }
  monthlyOn(day: number, time = '00:00'): this {
    return this.cron(`${clock(time)} ${day} * *`);
  }
  /** Skips the run unless the condition holds at that moment. */
  when(condition: () => boolean | Promise<boolean>): this {
    this.condition = condition;
    return this;
  }
  timeout(minutes: number): this {
    this.limit = minutes;
    return this;
  }
  /** Runs also while changes are frozen, because it changes nothing people see. Others wait and run once afterwards. */
  steady = false;
  whenFrozen(): this {
    this.steady = true;
    return this;
  }

  /**
   * Clock against which the expression is read. Tasks tied to an hour follow the time zone of the
   * site; the others use UTC, so the change to and from summer time does not stop them.
   */
  time(date = new Date()): Date {
    return wall(date, this.expression.split(/\s+/)[1] === '*' ? 'UTC' : option('timezone'));
  }
  previous = (date?: Date): string => nearest(this.expression, this.time(date), -1) ?? '';
  next(date = new Date()): string | null {
    const found = nearest(this.expression, this.time(date), 1);
    return found && new Date(date.getTime() + Date.parse(`${found}Z`) - this.time(date).getTime()).toISOString();
  }
}
function clock(time: string): string {
  const match = time.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) throw new Error(`Invalid time: ${time}`);
  return `${Number(match[2])} ${Number(match[1])}`;
}

const store = globalThis as unknown as {
  __pressaTasks?: Map<string, Task>;
  /** Tasks this process is doing, with their beginnings by a clock nobody can set. */ __pressaDoing?: Map<string, number>;
};
const registry = (): Map<string, Task> => (store.__pressaTasks ??= new Map());
/** Names given while one file is being read. A file read again later may give all of them once more. */
const given = new Set<string>();
/** Two tasks of the site under one name would push one another out without a word, so the second gets a number and the log says so. */
function ownName(name: string): string {
  let free = name;
  for (let turn = 2; given.has(free); turn++) free = `${name}-${turn}`;
  if (free !== name) console.error(`[schedule] Two tasks are named "${name}", so the second one works as "${free}".`);
  if (!given.size) queueMicrotask(() => given.clear());
  given.add(free);
  return free;
}
export function addTask(name: string, label: string, work: Work, owner = 'site'): Task {
  const task = new Task(owner === 'site' ? ownName(name) : `${owner}/${name}`, label, work, owner);
  registry().set(task.name, task);
  return task;
}
export const removeTasks = (owner: string): void => {
  for (const [name, task] of registry()) if (task.owner === owner) registry().delete(name);
};
/** Entry point for `schedule.ts` in the root of the project. */
export const schedule = { call: (name: string, label: string, work: Work): Task => addTask(name, label, work) };

export interface TaskState {
  name: string;
  slot: string;
  locked_until: string | null;
  started_at: string | null;
  duration: number;
  status: '' | 'running' | 'ok' | 'failed';
  output: string;
  runs: number;
  failures: number;
}
export const tasks = (): Task[] => [...registry().values()].sort((a, b) => a.label.localeCompare(b.label));
export const isPaused = (name: string): boolean => option('schedule_off').includes(name);
export const taskStates = async (): Promise<Map<string, TaskState>> =>
  new Map((await all<TaskState>('SELECT * FROM {schedule}')).map((row) => [row.name, row]));
export async function pauseTask(name: string, paused: boolean): Promise<void> {
  const task = registry().get(name);
  if (!task) throw new Error('Nie ma takiego zadania.');
  // What was left out on purpose is not late, so a task that comes back waits for its next time.
  if (!paused) await run('UPDATE {schedule} SET slot = ? WHERE name = ? AND slot < ?', task.previous(), name, task.previous());
  await setOption('schedule_off', [...option('schedule_off').filter((item) => item !== name), ...(paused ? [name] : [])]);
}

/**
 * Runs every task whose time has come. It is safe to call from several processes and at any
 * interval: the database hands a run to one caller only, a running task is never started again,
 * and a run missed while the site was down happens once, at the next opportunity.
 */
export async function runDue(date = new Date()): Promise<string[]> {
  if (isResting(date)) return [];
  const states = await taskStates();
  const missed: string[] = [];
  let since = '';
  const done = await Promise.all(
    tasks().map(async (task) => {
      const slot = task.previous(date);
      const state = states.get(task.name);
      if (!state) {
        await insert('schedule', { name: task.name, slot, output: '' }).catch(() => undefined);
        return '';
      }
      if (isPaused(task.name) || (isFrozen() && !task.steady)) return '';
      // A clock that ran ahead and was put back would silence the task until that time comes. Clock time of a zone goes back by an hour every autumn, which is nothing unusual.
      const ahead = (Date.parse(`${state.slot}Z`) - Date.parse(`${slot}Z`)) / 6e4;
      if (ahead > gapOf(task, slot) + (task.expression.split(/\s+/)[1] === '*' ? 0 : 60))
        await run('UPDATE {schedule} SET slot = ? WHERE name = ? AND slot = ?', slot, task.name, state.slot);
      if (ahead >= 0) return '';
      const gone = (task.time(date).getTime() - Date.parse(`${state.slot}Z`)) / 6e4 - gapOf(task, state.slot);
      if (!(await execute(task, slot))) return '';
      // A task that waited for the end of the freezing came late on purpose.
      if (gone >= MISSED && (task.steady || thawedAt() < stamp(new Date(date.getTime() - LATE * 6e4)))) {
        missed.push(t(task.label, {}, mainLanguage()));
        if (state.started_at && state.started_at > since) since = state.started_at;
      }
      return task.name;
    }),
  );
  // The newest run before the break says when the clock stopped.
  if (missed.length && since) await tellLate(missed, since);
  return done.filter(Boolean);
}
/** After this many minutes people hear about a task that has not started. */
const LATE = 15;
/** After this many minutes a run that finally happened is worth a message, because something came out late. */
const MISSED = 60;
/** Tasks that should have run a while ago and did not. */
export async function lateTasks(date = new Date()): Promise<Task[]> {
  if (isResting(date)) return [];
  const states = await taskStates();
  const waiting = isFrozen() || thawedAt() > new Date(date.getTime() - LATE * 6e4).toISOString();
  return tasks().filter((task) => {
    if (waiting && !task.steady) return false;
    const state = states.get(task.name);
    if (!state || isPaused(task.name) || (state.locked_until && state.locked_until > date.toISOString())) return false;
    const time = task.time(date);
    const slot = nearest(task.expression, time, -1) ?? '';
    if (slot <= state.slot) return false;
    // Tasks of every minute are late as soon as the clock has stood still, whatever minute it is now.
    const since = (minute: string): number => (time.getTime() - Date.parse(`${minute}Z`)) / 6e4;
    return Math.max(since(slot), since(state.slot) - gapOf(task, state.slot)) >= LATE;
  });
}
/** Minutes between a run and the one after it. */
const gapOf = (task: Task, slot: string): number =>
  (Date.parse(`${nearest(task.expression, new Date(`${slot}Z`), 1) ?? slot}Z`) - Date.parse(`${slot}Z`)) / 6e4;
async function tellLate(names: string[], since: string): Promise<void> {
  if (!option('admin_email')) return;
  const say = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());
  const at = (value: string): string =>
    new Date(value).toLocaleString(mainLanguage(), { timeZone: option('timezone'), dateStyle: 'medium', timeStyle: 'short' });
  await sendMail({
    topic: 'system',
    to: option('admin_email'),
    subject: say('Zadania witryny ruszyły z opóźnieniem'),
    html: `<p>${escapeHtml(say('Od {from} do {to} serwer nie wykonywał zadań. Zaległe wykonaliśmy teraz:', { from: at(since), to: at(new Date().toISOString()) }))}</p><ul>${names.map((name) => `<li>${escapeHtml(name)}</li>`).join('')}</ul><p>${escapeHtml(say('Zaplanowane treści mogły wyjść później, niż chcesz. Jeśli to się powtarza, sprawdź, czy serwer nie usypia aplikacji.'))}</p>`,
  }).catch((error) => console.error('[mail]', error.message));
}
/** Runs a task at once, outside its schedule. */
export async function runNow(name: string): Promise<TaskState> {
  const task = registry().get(name);
  if (!task) throw new Error('Nie ma takiego zadania.');
  if (isFrozen() && !task.steady) throw new Frozen();
  if (!(await get('SELECT 1 AS found FROM {schedule} WHERE name = ?', name)))
    await insert('schedule', { name, slot: task.previous(), output: '' });
  if (!(await execute(task))) throw new Error('To zadanie właśnie trwa albo jego warunek nie jest spełniony.');
  return (await get<TaskState>('SELECT * FROM {schedule} WHERE name = ?', name))!;
}

/** A lock further away than this past the limit was set by a clock that has been put back since. */
const SLACK = 2 * 36e5;
async function execute(task: Task, slot?: string): Promise<boolean> {
  const doing = (store.__pressaDoing ??= new Map());
  const begun = doing.get(task.name);
  // The lock in the database goes by the clock, and a clock put forward would end it at once.
  if (begun !== undefined && performance.now() - begun < task.limit * 6e4) return false;
  const mine = performance.now();
  doing.set(task.name, mine);
  try {
    return await perform(task, slot);
  } finally {
    if (doing.get(task.name) === mine) doing.delete(task.name);
  }
}
async function perform(task: Task, slot?: string): Promise<boolean> {
  const [started, clocked] = [Date.now(), performance.now()];
  const lock = new Date(started + task.limit * 6e4).toISOString();
  // Only the clock starts a task over a lock it could not have set; a person who presses the button hears that the task is running.
  const claim = await run(
    `UPDATE {schedule} SET locked_until = ?, started_at = ?, status = 'running'${slot ? ', slot = ?' : ''} WHERE name = ? AND (locked_until IS NULL OR locked_until < ?${slot ? ' OR locked_until > ?' : ''})${slot ? ' AND slot < ?' : ''}`,
    lock,
    now(),
    ...(slot ? [slot] : []),
    task.name,
    now(),
    ...(slot ? [new Date(started + task.limit * 6e4 + SLACK).toISOString(), slot] : []),
  );
  if (!claim.changes) return false;
  const before = await surely(() => get<TaskState>('SELECT * FROM {schedule} WHERE name = ?', task.name));
  let status = 'ok';
  let output = '';
  try {
    if (!(await asOwner(task.owner, task.condition))) {
      await surely(() =>
        run("UPDATE {schedule} SET locked_until = NULL, status = 'ok', output = '' WHERE name = ? AND locked_until = ?", task.name, lock),
      );
      return false;
    }
    const result = await asOwner(task.owner, task.work);
    if (result) noteUse(task.owner);
    output = result && ['string', 'number'].includes(typeof result) ? String(result).slice(0, 2000) : '';
  } catch (error) {
    status = 'failed';
    output = String((error as Error)?.message ?? error).slice(0, 2000);
    if (isOutage(error)) console.error(`[schedule] ${task.name}: the database does not answer (${output})`);
    else console.error(`[schedule] ${task.name}`, error);
  }
  const failed = status === 'failed';
  // The lock is part of the condition, so a run that outlived its limit does not overwrite a newer one.
  const duration = Math.round(performance.now() - clocked);
  await surely(() =>
    run(
      'UPDATE {schedule} SET locked_until = NULL, status = ?, output = ?, duration = ?, runs = runs + 1, failures = ? WHERE name = ? AND locked_until = ?',
      status,
      output,
      duration,
      failed ? (before?.failures ?? 0) + 1 : 0,
      task.name,
      lock,
    ),
  );
  if (failed && !before?.failures && option('admin_email')) {
    const say = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());
    const label = say(task.label);
    await sendMail({
      topic: 'system',
      to: option('admin_email'),
      subject: say('Zadanie nie powiodło się: {label}', { label }),
      html: `<p>${escapeHtml(say('Zadanie „{label}” zakończyło się błędem:', { label }))}</p><p>${escapeHtml(output)}</p><p>${escapeHtml(say('O kolejnych błędach z rzędu nie napiszemy. Szczegóły są w panelu, na ekranie Zadania.'))}</p>`,
    }).catch((error) => console.error('[mail]', error.message));
  }
  return true;
}
