import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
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
}

const LARGEST = 12 * 1048576;
/** A plugin in a process of its own. It starts with the first call and is started again after a fall. */
export class Box {
  private child: ChildProcess | null = null;
  private starting: Promise<Announced> | null = null;
  private turn = 0;
  private readonly calls = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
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
  private launch(): Promise<Announced> {
    const { folder, entry = 'plugin.mjs', runners, memory = 128, startTime = 10_000 } = this.options;
    mkdirSync(runners, { recursive: true });
    const runner = path.join(runners, `runner-${createHash('sha256').update(RUNNER).digest('hex').slice(0, 16)}.mjs`);
    if (!existsSync(runner)) writeFileSync(runner, RUNNER);
    // The permission model compares real paths, so links in the way are followed first.
    const [place, program] = [realpathSync(folder), realpathSync(runner)];
    const child = spawn(
      process.execPath,
      [
        '--permission',
        `--allow-fs-read=${place}${path.sep}*`,
        `--allow-fs-read=${program}`,
        `--max-old-space-size=${memory}`,
        '--no-warnings',
        '--no-addons',
        program,
        pathToFileURL(path.join(place, entry)).href,
      ],
      {
        // Windows does not let a folder go while a process stands in it, so the plugin stands elsewhere.
        cwd: path.dirname(program),
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        serialization: 'json',
        windowsHide: true,
        env: process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {},
      },
    );
    this.child = child;
    const say = (text: string): void => this.options.log?.(text.slice(0, 4000));
    child.stdout?.on('data', (data) => say(String(data).trimEnd()));
    child.stderr?.on('data', (data) => say(String(data).trimEnd()));
    child.unref();
    (child.channel as { unref?: () => void } | null)?.unref?.();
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
        else if (message.ask)
          void this.options
            .answer(String(message.method), Array.isArray(message.args) ? message.args : [])
            .then(
              (value) => ({ answer: message.ask, value: value ?? null }),
              (error) => ({ answer: message.ask, error: String(error?.message ?? error).slice(0, 500) }),
            )
            .then((reply) => {
              if (child.connected) child.send(reply);
            });
      });
    });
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
  private end(child: ChildProcess, fell: boolean): void {
    if (this.child !== child) return;
    this.child = null;
    this.starting = null;
    if (fell) this.falls = [...this.falls.filter((at) => Date.now() - at < 6e5), Date.now()];
    for (const call of this.calls.values()) {
      clearTimeout(call.timer);
      call.reject(new Error('Wtyczka przerwała pracę.'));
    }
    this.calls.clear();
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  /** Runs a function of the plugin. One that takes too long is stopped together with its process, because nothing else can interrupt it. */
  async call<T = any>(key: string, args: unknown[], context: CallContext, wait = 5000): Promise<T> {
    await this.start();
    const child = this.child;
    if (!child?.connected) throw new Error('Wtyczka przerwała pracę.');
    const id = ++this.turn;
    const message = { call: id, key, args, context };
    if (JSON.stringify(args).length > LARGEST) throw new Error('Za dużo danych dla wtyczki.');
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.calls.delete(id);
        reject(new Error('Wtyczka nie odpowiedziała na czas.'));
        this.end(child, true);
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
