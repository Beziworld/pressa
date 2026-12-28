import { fork } from 'node:child_process';
import { Agent, get } from 'node:http';
import { fileURLToPath } from 'node:url';
import { startSite } from './site.ts';

/**
 * How the built application answers many people at once:
 *
 *   npm run build && node --no-warnings scripts/crowd.ts
 *
 * Every person keeps one connection and opens a page each second. The people live in a process of
 * their own, so that their work does not slow the server down. All of them come from this computer,
 * so the road through the internet and the work of a server in front of Pressa are not a part of the result.
 */
interface Order {
  url: string;
  people: number;
  seconds: number;
  fresh: boolean;
}
interface Result {
  answers: number;
  failed: number;
  why: string;
  middle: number;
  slow: number;
  worst: number;
}

const wait = (time: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, time);
  });
async function crowd({ url, people, seconds, fresh }: Order): Promise<Result> {
  const agent = new Agent({ keepAlive: true, maxSockets: people });
  const times: number[] = [];
  const why: Record<string, number> = {};
  let failed = 0;
  let number = 0;
  const open = (address: string): Promise<void> =>
    new Promise((resolve) => {
      const start = performance.now();
      const request = get(
        address,
        {
          agent,
          timeout: 30_000,
          headers: {
            'Accept-Language': 'en',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36',
          },
        },
        (answer) => {
          answer.resume();
          answer.on('end', () => {
            if (answer.statusCode === 200) times.push(performance.now() - start);
            else {
              failed++;
              why[answer.statusCode ?? 0] = (why[answer.statusCode ?? 0] ?? 0) + 1;
            }
            resolve();
          });
        },
      );
      request.on('timeout', () => request.destroy(new Error('timeout')));
      request.on('error', (error: NodeJS.ErrnoException) => {
        failed++;
        const name = error.code ?? error.message;
        why[name] = (why[name] ?? 0) + 1;
        resolve();
      });
    });
  const end = Date.now() + seconds * 1000;
  await Promise.all(
    Array.from({ length: people }, async () => {
      // People do not click in the same moment, except in the sudden rush, which lasts no time.
      if (seconds) await wait(Math.random() * 1000);
      do {
        const start = Date.now();
        await open(fresh ? `${url}?s=word${++number}` : url);
        if (seconds) await wait(Math.max(0, 1000 - (Date.now() - start)));
      } while (Date.now() < end);
    }),
  );
  agent.destroy();
  times.sort((a, b) => a - b);
  const at = (part: number): number => Math.round(times[Math.floor((times.length - 1) * part)] ?? 0);
  return {
    answers: times.length,
    failed,
    why: Object.entries(why)
      .map(([name, count]) => `${count} x ${name}`)
      .join(', '),
    middle: at(0.5),
    slow: at(0.95),
    worst: at(1),
  };
}

if (process.send)
  process.on('message', (order: Order) => {
    void crowd(order).then((result) => process.send!(result));
  });
else {
  const site = await startSite('crowd');
  const others = fork(fileURLToPath(import.meta.url), { execArgv: ['--no-warnings'] });
  const send = (order: Order): Promise<Result> =>
    new Promise((resolve) => {
      others.once('message', (result) => resolve(result as Result));
      others.send(order);
    });
  const row = (cells: (string | number)[]): void => console.log(cells.map((cell, index) => String(cell).padEnd(index ? 12 : 30)).join(''));
  row(['', 'people', 'answers/s', 'middle ms', '95% ms', 'worst ms', 'failed']);
  const seconds = 8;
  const show = (name: string, people: number, result: Result, time = seconds): void =>
    row([name, people, time ? Math.round(result.answers / time) : '-', result.middle, result.slow, result.worst, result.why || 0]);
  show('sudden rush, nothing kept', 1000, await send({ url: `${site.base}/`, people: 1000, seconds: 0, fresh: false }), 0);
  for (const people of [100, 500, 1000]) show('kept page', people, await send({ url: `${site.base}/`, people, seconds, fresh: false }));
  for (const people of [20, 100, 500])
    show('page made anew each time', people, await send({ url: `${site.base}/`, people, seconds, fresh: true }));
  others.kill();
  site.stop();
  process.exit(0);
}
