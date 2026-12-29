import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { effortOf, launch, ROOM, runnerName, weightOf, type Cage, type Line } from './cage.ts';
import { RUNNER } from './runner.ts';

/** What a plugin has announced while it started. Each entry with a `key` leads to a function on its side. */
export interface Things {
  actions: { name: string; key: string }[];
  filters: { name: string; priority: number; key: string }[];
  shortcodes: { name: string; key: string }[];
  blocks: Record<string, any>[];
  screens: (Record<string, any> & { slug: string; key: string; actions: Record<string, string> })[];
  routes: { path: string; foreign: boolean; key: string }[];
  tasks: { name: string; label: string; cron: string; key: string }[];
  jobs: { kind: string; key: string }[];
  fields: { title: string; fields: any[]; where: Record<string, any> }[];
  types: any[];
  taxonomies: any[];
  capabilities: any[];
  postActions: { name: string; label: string; key: string }[];
  /* A plugin packed by an earlier version of the kit does not have what is below. */
  widgets?: { type: string; label: string; fields?: any[]; key: string }[];
  tiles?: { name: string; label: string; column?: 'main' | 'side'; capability?: string; key: string }[];
  live?: { name: string; key: string }[];
  tools?: (Record<string, any> & { name: string; key: string })[];
  events?: { key: string }[];
  channels?: { name: string; key: string }[];
  commands?: { name: string; label: string; words?: string; icon?: string; capability?: string; url?: string; key: string }[];
}
export interface Announced {
  about: Record<string, any>;
  things: Things;
}
export interface CallContext {
  settings: Record<string, any>;
  texts: Record<string, string>;
  site: { url: string; language: string; name: string };
}
/** Answers what a plugin asks for; an error goes back to the plugin as it is. */
export type Answer = (method: string, args: any[]) => Promise<unknown>;
export interface BoxOptions {
  folder: string;
  entry?: string;
  runners: string;
  answer: Answer;
  log?: (text: string) => void;
  /** Megabytes of memory. */ memory?: number;
  startTime?: number;
  /** The wall the process stands behind; without it only the permission model of Node. */ cage?: () => Promise<Cage>;
}

const LARGEST = 12 * 1048576;
/** Seconds a plugin may keep one processor busy without a break. */
const BUSY = 300;
/** Milliseconds a process has to show that it still listens. */
const GRACE = 2000;
/** A plugin in a process of its own. It starts with the first call and is started again after a fall. */
export class Box {
  private child: Line | null = null;
  private starting: Promise<Announced> | null = null;
  private turn = 0;
  private readonly calls = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  /** What the process has asked for and has not been answered yet. */
  private asked = new Set<number>();
  private readonly pings = new Map<number, (alive: boolean) => void>();
  /** Moments at which the process fell or had to be stopped. */
  falls: number[] = [];
  private closed = false;
  private readonly options: BoxOptions;
  constructor(options: BoxOptions) {
    this.options = options;
  }

  start(): Promise<Announced> {
    if (this.closed) return Promise.reject(new Error('Wtyczka jest wyłączona.'));
    return (this.starting ??= this.launch().catch((error) => {
      this.starting = null;
      throw error;
    }));
  }
  private async launch(): Promise<Announced> {
    const { folder, entry = 'plugin.mjs', runners, memory = 128, startTime = 10_000 } = this.options;
    const cage = (await this.options.cage?.()) ?? 'node';
    if (this.closed) throw new Error('Wtyczka jest wyłączona.');
    mkdirSync(runners, { recursive: true });
    const runner = path.join(runners, runnerName(RUNNER));
    if (!existsSync(runner)) writeFileSync(runner, RUNNER);
    // The permission model compares real paths, so links in the way are followed first.
    const [place, program] = [realpathSync(folder), realpathSync(runner)];
    const child = launch(cage, { place, program, memory, entry: pathToFileURL(path.join(place, entry)).href });
    this.child = child;
    const asked = (this.asked = new Set());
    const say = (text: string): void => this.options.log?.(text.slice(0, 4000));
    child.stdout?.on('data', (data) => say(String(data).trimEnd()));
    child.stderr?.on('data', (data) => say(String(data).trimEnd()));
    child.unref();
    this.watch(child, memory + ROOM);
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => {
        reject(new Error('Wtyczka nie uruchomiła się na czas.'));
        this.end(child, true);
      }, startTime);
      late.unref();
      child.on('error', (error) => {
        clearTimeout(late);
        reject(error);
        this.end(child, true);
      });
      child.on('exit', () => {
        clearTimeout(late);
        reject(new Error('Wtyczka zakończyła się przy starcie.'));
        this.end(child, !this.closed);
      });
      child.on('message', (message: any) => {
        if (!message || typeof message !== 'object') return;
        if (message.ready) {
          clearTimeout(late);
          resolve(message.ready);
        } else if (message.failed) {
          clearTimeout(late);
          reject(new Error(String(message.failed)));
        } else if (message.log) say(String(message.log));
        else if (message.done) this.finish(Number(message.done), message);
        else if (message.pong) this.pings.get(Number(message.pong))?.(true);
        else if (message.ask) {
          asked.add(message.ask);
          void this.options
            .answer(String(message.method), Array.isArray(message.args) ? message.args : [])
            .then(
              (value) => ({ answer: message.ask, value: value ?? null }),
              (error) => ({ answer: message.ask, error: String(error?.message ?? error).slice(0, 500) }),
            )
            .then((reply) => {
              asked.delete(message.ask);
              if (child.connected) child.send(reply);
            });
        }
      });
    });
  }
  /** The limit of Node covers objects only, so the whole process is looked at from outside, and so is the time it takes. */
  private watch(child: Line, most: number): void {
    if (!child.pid || weightOf(child.pid) === null) return;
    let calm = { at: Date.now(), used: effortOf(child.pid) ?? 0 };
    let last = calm;
    const timer = setInterval(() => {
      if (this.child !== child) return clearInterval(timer);
      const at = { at: Date.now(), used: effortOf(child.pid!) ?? 0 };
      if (at.used - last.used < ((at.at - last.at) / 1000) * 0.8) calm = at;
      last = at;
      const heavy = (weightOf(child.pid!) ?? 0) > most;
      if (!heavy && at.at - calm.at < BUSY * 1000) return;
      this.options.log?.(heavy ? `memory over ${most} MB, stopped` : `processor busy for ${BUSY} s, stopped`);
      this.end(child, true);
    }, 3000);
    timer.unref();
  }
  private finish(id: number, message: any): void {
    const call = this.calls.get(id);
    if (!call) return;
    this.calls.delete(id);
    clearTimeout(call.timer);
    if (message.error !== undefined) call.reject(new Error(String(message.error)));
    else call.resolve(message.value);
  }
  /** Forgets a process and refuses everything it still owed. */
  private end(child: Line, fell: boolean): void {
    if (this.child !== child) return;
    this.child = null;
    this.starting = null;
    if (fell) this.falls = [...this.falls.filter((at) => Date.now() - at < 6e5), Date.now()];
    for (const call of this.calls.values()) {
      clearTimeout(call.timer);
      call.reject(new Error('Wtyczka przerwała pracę.'));
    }
    this.calls.clear();
    for (const answer of [...this.pings.values()]) answer(false);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  /** Whether the process still listens. One caught in a loop does not, whatever it has asked for before. */
  private listens(child: Line): Promise<boolean> {
    return new Promise((resolve) => {
      const id = ++this.turn;
      const answer = (alive: boolean): void => {
        clearTimeout(timer);
        this.pings.delete(id);
        resolve(alive);
      };
      const timer = setTimeout(answer, GRACE, false);
      timer.unref();
      this.pings.set(id, answer);
      child.send({ ping: id }, (error) => {
        if (error) answer(false);
      });
    });
  }
  /**
   * Runs a function of the plugin. One that takes too long is stopped together with its process,
   * because nothing else can interrupt it. A process that listens and waits for an answer of the
   * site or of another server is not at fault: only this call is given up and the process stays.
   */
  async call<T = any>(key: string, args: unknown[], context: CallContext, wait = 5000): Promise<T> {
    await this.start();
    const child = this.child;
    if (!child?.connected) throw new Error('Wtyczka przerwała pracę.');
    const id = ++this.turn;
    const message = { call: id, key, args, context };
    if (JSON.stringify(args).length > LARGEST) throw new Error('Za dużo danych dla wtyczki.');
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(async () => {
        const waits = this.asked.size > 0 && (await this.listens(child));
        // The answer has come at the last moment, or the process has ended meanwhile.
        if (!this.calls.delete(id)) return;
        reject(new Error('Wtyczka nie odpowiedziała na czas.'));
        if (!waits) this.end(child, true);
      }, wait);
      timer.unref();
      this.calls.set(id, { resolve, reject, timer });
      child.send(message, (error) => {
        if (error) this.finish(id, { error: error.message });
      });
    });
  }
  /** The process is told to end at once; the promise says when it has, so its folder can be removed. */
  stop(): Promise<void> {
    this.closed = true;
    const { child } = this;
    if (!child) return Promise.resolve();
    // A process that is not waited for must not keep the program alive, and this one ends in a moment.
    child.ref();
    const gone = new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve();
      else child.once('exit', () => resolve());
    });
    this.end(child, false);
    child.kill('SIGKILL');
    return gone;
  }
  get running(): boolean {
    return !!this.child;
  }
}
