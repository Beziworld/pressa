import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { getHeapStatistics } from 'node:v8';
import { Worker } from 'node:worker_threads';
import { dataDir } from './db.ts';
import { putAside } from './plugin-guard.ts';

/**
 * Notices code that never gives the processor back. Such a site looks dead and cannot help
 * itself, because nothing else may run. A second thread sees that the first one has gone silent,
 * writes down whose code was running and ends the process; whatever started it starts it anew,
 * and the guilty plugin stays switched off.
 */
const SILENCE = Number(process.env.PRESSA_WATCHDOG ?? 120) * 1000;
const NAME = 64;
interface Dog {
  beat: Int32Array;
  name: Uint8Array;
}
const store = globalThis as unknown as { __pressaDog?: Dog | null; __pressaStuck?: boolean };
const encoder = new TextEncoder();
const file = (): string => path.join(dataDir(), 'stuck.json');

const WATCH = `
const { workerData } = require('node:worker_threads'); const { writeFileSync } = require('node:fs');
const beat = new Int32Array(workerData.beat); const name = new Uint8Array(workerData.name);
let last = Atomics.load(beat, 0); let since = Date.now(); let tick = Date.now();
setInterval(() => {
  const now = Date.now(); const paused = now - tick > 5000; tick = now;
  const seen = Atomics.load(beat, 0);
  // A computer that slept is not a program that hangs.
  if (seen !== last || paused) { last = seen; since = now; return; }
  if (now - since < workerData.silence) return;
  const end = name.indexOf(0); const owner = Buffer.from(name.slice(0, end < 0 ? name.length : end)).toString();
  try { writeFileSync(workerData.file, JSON.stringify({ owner, at: new Date().toISOString() })); } catch {}
  process.stderr.write('[watchdog] The process did not answer for ' + Math.round((now - since) / 1000) + ' s' + (owner ? ', in the code of ' + owner : '') + '. Starting anew.\\n');
  process.kill(process.pid, 'SIGKILL');
}, 1000);`;

/** The second thread takes about 13 MB, which a server with little memory feels. */
const SMALL = getHeapStatistics().heap_size_limit < 256 * 1048576;
/**
 * Starts watching. Off with PRESSA_WATCHDOG=0, in tests and during development. With little memory
 * it starts only when `needed` says that code from outside of Pressa runs here, or when
 * PRESSA_WATCHDOG is set.
 */
export function startWatchdog(needed: () => boolean = () => true): void {
  if (store.__pressaDog !== undefined || (SMALL && !process.env.PRESSA_WATCHDOG && !needed())) return;
  store.__pressaDog = null;
  if (!(SILENCE > 0) || process.env.VITEST || import.meta.env?.DEV || !import.meta.env) return;
  const [beat, name] = [new SharedArrayBuffer(4), new SharedArrayBuffer(NAME)];
  try {
    const worker = new Worker(WATCH, {
      eval: true,
      workerData: { beat, name, silence: SILENCE, file: file() },
      resourceLimits: { maxOldGenerationSizeMb: 16, maxYoungGenerationSizeMb: 1, stackSizeMb: 1 },
    });
    worker.unref();
    worker.on('error', (error) => {
      store.__pressaDog = null;
      console.error('[watchdog]', (error as Error).message);
    });
    store.__pressaDog = { beat: new Int32Array(beat), name: new Uint8Array(name) };
    setInterval(() => {
      if (store.__pressaDog) Atomics.add(store.__pressaDog.beat, 0, 1);
    }, 1000).unref();
  } catch (error) {
    console.error('[watchdog]', (error as Error).message);
  }
}
/** Marks whose code runs now. Called around every piece of work of a plugin, so it does as little as it can. */
export function mark(owner: string): string {
  const dog = store.__pressaDog;
  if (!dog) return '';
  const end = dog.name.indexOf(0);
  const before = Buffer.from(dog.name.slice(0, end < 0 ? NAME : end)).toString();
  dog.name.fill(0);
  dog.name.set(encoder.encode(owner).slice(0, NAME - 1));
  return before;
}
/** After a start: the plugin that stopped the previous process is left out. */
export async function afterStuck(): Promise<void> {
  if (store.__pressaStuck) return;
  store.__pressaStuck = true;
  if (!existsSync(file())) return;
  let owner = '';
  try {
    owner = String(JSON.parse(readFileSync(file(), 'utf8')).owner ?? '');
  } catch {
    /* cut in the middle */
  }
  rmSync(file(), { force: true });
  console.error(`[watchdog] ${owner || 'The application'} stopped answering, so the process was started anew`);
  // The page somebody waits for matters more than the news about the plugin.
  if (owner) await putAside(owner, 'stuck').catch((error) => console.error('[watchdog]', error.message));
}
