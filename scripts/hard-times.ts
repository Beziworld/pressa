import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { openProxy, openSilence } from './proxy.ts';
import { onServer, startSite } from './site.ts';

/**
 * Takes the database away from a running site and brings it back, and puts silent servers in place
 * of those the site writes to. Visitors have to get a kept page or a plain word about a break,
 * and everything that waited has to go out once:
 *
 *   npm run build && node scripts/hard-times.ts
 *   TEST_POSTGRES=postgres://user:password@host node scripts/hard-times.ts --outage 60
 *   TEST_MYSQL=mysql://user:password@host node scripts/hard-times.ts
 *
 * A server is reached through a door of this script, which can be shut and can go silent. The file
 * of SQLite is held by another process instead.
 */
const { values } = parseArgs({ options: { outage: { type: 'string', default: '6' } } });
const OUTAGE = Math.max(2, Number(values.outage) || 6) * 1000;
const server = process.env.TEST_MYSQL || process.env.TEST_POSTGRES;
const wait = (ms: number): Promise<void> =>
  new Promise((next) => {
    setTimeout(next, ms);
  });
let failed = 0;
const check = (name: string, good: boolean, more: unknown = ''): void => {
  if (!good) failed++;
  console.log(good ? 'ok  ' : 'FAIL', name, good ? '' : String(more).slice(0, 600));
};
/** Asks again until the answer is the expected one or the time is over. */
async function until(work: () => boolean | Promise<boolean>, longest = 15_000): Promise<number> {
  const begun = performance.now();
  while (performance.now() - begun < longest) {
    if (await work()) return Math.round(performance.now() - begun);
    await wait(100);
  }
  return -1;
}

// Somebody who takes messages, and a mail server. Each of them can run an errand at the moment something reaches it.
let errand: (() => unknown) | undefined;
const messages: string[] = [];
const letters: string[] = [];
const listen = (one: Server): Promise<number> =>
  new Promise((resolve) => {
    one.listen(0, '127.0.0.1', () => resolve((one.address() as AddressInfo).port));
  });
const receiver = createHttp((request, answer) => {
  let body = '';
  request.on('data', (data) => {
    body += data;
  });
  request.on('end', async () => {
    messages.push(body);
    await errand?.();
    answer.end('ok');
  });
});
const post = createServer((socket) => {
  let [text, inside, letter] = ['', false, ''];
  socket.on('error', () => undefined);
  socket.write('220 checks\r\n');
  socket.on('data', async (data) => {
    text += data;
    for (let end = text.indexOf('\r\n'); end >= 0; end = text.indexOf('\r\n')) {
      const line = text.slice(0, end);
      text = text.slice(end + 2);
      if (inside) {
        if (line !== '.') {
          letter += `${line}\n`;
          continue;
        }
        inside = false;
        letters.push(letter);
        letter = '';
        await errand?.();
        socket.write('250 taken\r\n');
        continue;
      }
      if (/^DATA/i.test(line)) {
        inside = true;
        socket.write('354 go on\r\n');
      } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
      else socket.write('250 ok\r\n');
    }
  });
});
const [receiverPort, postPort, silence] = [await listen(receiver), await listen(post), await openSilence()];

const target = server ? new URL(server) : null;
const proxy = target
  ? await openProxy(target.hostname, Number(target.port || (target.protocol.startsWith('postgres') ? 5432 : 3306)))
  : null;
const prefix = `h${Date.now().toString(36)}_`;
const through = target && new URL(target);
if (through && proxy) {
  through.hostname = '127.0.0.1';
  through.port = String(proxy.port);
}
// The door to the mail server changes during the checks, so the site keeps one address of it.
let mailTo = postPort;
const { connect } = await import('node:net');
const throughDoor = new Set<Socket>();
const mailDoor = createServer((near) => {
  const far = connect(mailTo, '127.0.0.1');
  throughDoor.add(near);
  near.on('close', () => throughDoor.delete(near));
  near.on('error', () => far.destroy());
  far.on('error', () => near.destroy());
  near.pipe(far).pipe(near);
});
const site = await startSite('hard-times', {
  ...(through ? { database: onServer(through, prefix) } : {}),
  env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(await listen(mailDoor)), APP_KEY: 'hard-times' },
});

// The script looks at the database past the door.
const own = path.resolve('.bench', 'hard-times-own');
rmSync(own, { recursive: true, force: true });
mkdirSync(own, { recursive: true });
Object.assign(process.env, { DATA_DIR: own, APP_KEY: 'hard-times', VITEST: '1' });
const { closeDb, configure, count, get, insert, now } = await import('../src/core/db.ts');
const { loadOptions, setOption } = await import('../src/core/options.ts');
const file = path.resolve('.bench', 'hard-times', 'pressa.db');
await configure(
  target
    ? {
        driver: target.protocol.startsWith('postgres') ? 'postgres' : 'mysql',
        host: target.hostname,
        port: Number(target.port) || undefined,
        user: decodeURIComponent(target.username),
        password: decodeURIComponent(target.password),
        database: target.pathname.slice(1) || (target.protocol.startsWith('postgres') ? 'postgres' : 'pressa_checks'),
        prefix,
      }
    : { driver: 'sqlite', file, prefix: 'pr_' },
);
await loadOptions();
const address = `http://127.0.0.1:${receiverPort}/`;
const silent = `http://127.0.0.1:${silence.port}/`;
await setOption('plugin_webhooks', { hooks: [{ url: address, events: ['post.published'], secret: '' }] });
await setOption('active_plugins', ['webhooks', 'smtp']);
await setOption('content_version', 'hard-times');

const HEAD = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36',
  Origin: site.base,
  Accept: 'text/html',
};
const signed = await fetch(`${site.base}/admin/login`, {
  method: 'POST',
  redirect: 'manual',
  headers: HEAD,
  body: new URLSearchParams({ _action: 'login', login: site.login, password: site.password }),
});
const cookie =
  signed.headers
    .getSetCookie()
    .map((item) => item.split(';')[0])
    .find((item) => item.startsWith('pressa_session=')) ?? '';
if (!cookie) throw new Error(`Signing in has failed: ${signed.status}`);
interface Seen {
  status: number;
  text: string;
  ms: number;
  headers: Headers;
}
async function ask(place: string, init: RequestInit = {}): Promise<Seen> {
  const begun = performance.now();
  try {
    const answer = await fetch(site.base + place, {
      redirect: 'manual',
      ...init,
      headers: { ...HEAD, ...(init.headers as Record<string, string>) },
    });
    return { status: answer.status, text: await answer.text(), headers: answer.headers, ms: Math.round(performance.now() - begun) };
  } catch (error) {
    return { status: 0, text: String((error as Error).cause ?? error), headers: new Headers(), ms: Math.round(performance.now() - begun) };
  }
}
const publish = (title: string, slug: string): Promise<Seen> =>
  ask('/admin/content/post/new', {
    method: 'POST',
    headers: { cookie },
    body: new URLSearchParams({ _action: 'publish', title, slug, content: `<p>${title}</p>` }),
  });
const isSaved = ({ status, headers }: Seen): boolean =>
  [302, 303].includes(status) && /\/admin\/content\/post\/\d+/.test(headers.get('location') ?? '');
/** What nobody outside should ever meet. */
const plain = ({ text }: Seen): boolean =>
  text.length > 200 && !/node_modules|at async|ECONN|ETIMEDOUT|Connection terminated|database is locked|\.ts:\d+/.test(text);
const isBreak = (seen: Seen): boolean =>
  seen.status === 503 &&
  Number(seen.headers.get('retry-after')) > 0 &&
  /no-store/.test(seen.headers.get('cache-control') ?? '') &&
  plain(seen);
const tell = (seen: Seen): string =>
  `${seen.status} in ${seen.ms} ms, retry-after ${seen.headers.get('retry-after')}, ${seen.headers.get('cache-control')}: ${seen.text.replace(/\s+/g, ' ').slice(0, 200)}`;
/** A task of the running site, begun the way the system of a server does it. */
const task = (name: string): Promise<string> =>
  new Promise((next) => {
    const run = spawn(process.execPath, ['--no-warnings', 'scripts/cli.ts', 'schedule:run', name], {
      env: {
        ...process.env,
        DATA_DIR: path.resolve('.bench', 'hard-times'),
        SITE_URL: site.base,
        PORT: new URL(site.base).port,
        VITEST: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let text = '';
    for (const stream of [run.stdout, run.stderr])
      stream.on('data', (data) => {
        text += data;
      });
    run.once('close', () => {
      next(text);
    });
  });
const sent = (title: string): number => messages.filter((text) => text.includes(title)).length;
const mailed = (title: string): number => letters.filter((text) => text.includes(title)).length;
const seed = async (name: string): Promise<void> => {
  for (let index = 0; index < 5; index++) {
    await insert('outbox', {
      channel: 'webhooks/hook',
      owner: 'webhooks',
      label: name,
      data: JSON.stringify({ url: address, event: 'post.published', body: JSON.stringify({ name: `${name}-${index}.` }) }),
      status: 'waiting',
      attempts: 0,
      note: '',
      next_at: now(),
      created_at: now(),
    });
    await insert('mail_log', {
      recipient: 'ola@example.com',
      subject: `${name}-${index}.`,
      status: 'retry',
      error: '',
      body: JSON.stringify({ to: 'ola@example.com', subject: `${name}-${index}.`, html: `<p>${name}-${index}.</p>` }),
      attempts: 1,
      next_at: now(),
      created_at: now(),
      updated_at: now(),
    });
  }
};

check('the site takes an entry', isSaved(await publish('Zwykły dzień', 'zwykly')), 'not saved');
check('and tells about it', (await until(() => sent('Zwykły dzień') === 1)) >= 0, messages.length);
await ask('/zwykly/');
check('a visited page is kept', /hit/.test((await ask('/zwykly/')).headers.get('x-pressa-cache') ?? ''), 'not kept');

/** Asks for pages as long as the database is away, and says what was wrong with the answers. */
async function live(
  kept: (seen: Seen) => boolean,
  other: (seen: Seen) => boolean,
  ends: number,
): Promise<{ wrong: string; slowest: number; asked: number }> {
  let [wrong, slowest, asked] = ['', 0, 0];
  while (performance.now() < ends) {
    const [page, fresh, panel, map] = await Promise.all([
      ask('/zwykly/'),
      ask(`/?q=${Math.random()}`),
      ask('/admin', { headers: { cookie } }),
      ask('/sitemap.xml'),
    ]);
    asked += 4;
    slowest = Math.max(slowest, page.ms, fresh.ms, panel.ms, map.ms);
    if (!kept(page)) wrong ||= `the kept page: ${tell(page)}`;
    for (const [name, seen] of Object.entries({ search: fresh, panel, map })) if (!other(seen)) wrong ||= `${name}: ${tell(seen)}`;
    await wait(200);
  }
  return { wrong, slowest, asked };
}
const isKept = (seen: Seen): boolean =>
  seen.status === 200 && seen.text.includes('Zwykły dzień') && /no-store/.test(seen.headers.get('cache-control') ?? '');

if (proxy) {
  for (const [way, begin] of [
    ['cut off', () => proxy.cut()],
    ['silent', async () => proxy.stall()],
  ] as const) {
    const name = way.replace(' ', '-');
    await seed(name);
    await begin();
    const ends = performance.now() + OUTAGE;
    const tasks = Promise.all([task('outbox'), task('mail')]);
    const { wrong, slowest, asked } = await live(isKept, (seen) => isBreak(seen) || (seen.status === 200 && plain(seen)), ends);
    check(`a database ${way} for ${OUTAGE / 1000} s: ${asked} requests met kept pages or a plain break`, !wrong, wrong);
    check('  and nobody waited longer than ten seconds', slowest < 10_000, slowest);
    check('  the process lives', site.lives(), site.said().slice(-500));
    await proxy.mend();
    const back = await until(
      async () => (await ask('/?q=x')).status === 200 && (await ask('/admin', { headers: { cookie } })).status === 200,
    );
    check(`  the site was back ${back} ms after the database, without a restart`, back >= 0 && back < 12_000, back);
    await tasks;
    await Promise.all([task('outbox'), task('mail')]);
    const every = (counted: (title: string) => number): string =>
      Array.from({ length: 5 }, (_, index) => counted(`${name}-${index}.`)).join('');
    await until(() => every(sent) === '11111' && every(mailed) === '11111');
    await Promise.all([task('outbox'), task('mail')]);
    check(
      '  waiting messages and letters went out, each of them once',
      every(sent) === '11111' && every(mailed) === '11111',
      `messages ${every(sent)}, letters ${every(mailed)}`,
    );
  }
  // The worst moment: the other side has the message, and nobody can write that down.
  let once = false;
  errand = async () => {
    if (once) return;
    once = true;
    await proxy.cut();
    setTimeout(() => void proxy.mend(), 2500);
  };
  check('an entry is saved right before the break', isSaved(await publish('W złej chwili', 'zla-chwila')), 'not saved');
  await until(() => sent('W złej chwili') > 0);
  await until(async () => !(await count("SELECT COUNT(*) FROM {outbox} WHERE status <> 'failed'")));
  await task('outbox');
  check(
    'a message taken in the moment of a break does not go twice',
    sent('W złej chwili') === 1 && !(await count('SELECT COUNT(*) FROM {outbox}')),
    `${sent('W złej chwili')} times, left ${JSON.stringify(await get('SELECT * FROM {outbox}'))}`,
  );
  once = false;
  await insert('mail_log', {
    recipient: 'ola@example.com',
    subject: 'Raz-i-dosc.',
    status: 'retry',
    error: '',
    body: JSON.stringify({ to: 'ola@example.com', subject: 'Raz-i-dosc.', html: '<p>Raz-i-dosc.</p>' }),
    attempts: 1,
    next_at: now(),
    created_at: now(),
    updated_at: now(),
  });
  const mailTask = task('mail');
  await until(async () => (await get("SELECT status FROM {mail_log} WHERE subject = 'Raz-i-dosc.'"))?.status === 'sent', 20_000);
  await mailTask;
  await task('mail');
  check(
    'and neither does a letter',
    mailed('Raz-i-dosc.') === 1 && (await get("SELECT status FROM {mail_log} WHERE subject = 'Raz-i-dosc.'"))?.status === 'sent',
    `${mailed('Raz-i-dosc.')} times, ${JSON.stringify(await get("SELECT status, error FROM {mail_log} WHERE subject = 'Raz-i-dosc.'"))}`,
  );
  errand = undefined;
} else {
  await seed('held');
  // Another program, such as a backup of the hosting, keeps the file for itself.
  const holder = spawn(
    process.execPath,
    [
      '--no-warnings',
      '-e',
      `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]); db.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE'); console.log('held'); setTimeout(() => { db.exec('COMMIT'); db.close(); }, Number(process.argv[2]));`,
      file,
      String(OUTAGE),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  await new Promise((next) => {
    holder.stdout.once('data', next);
  });
  const ends = performance.now() + OUTAGE;
  const tasks = Promise.all([task('outbox'), task('mail')]);
  const saving = publish('W kolejce', 'w-kolejce');
  const { wrong, slowest, asked } = await live(
    (seen) => seen.status === 200 && plain(seen),
    (seen) => seen.status === 200 && plain(seen),
    ends - 500,
  );
  check(`a file held for ${OUTAGE / 1000} s by another program: ${asked} requests were answered as always`, !wrong, wrong);
  check('  and nobody waited longer than two seconds', slowest < 2000, slowest);
  const saved = await saving;
  check(
    '  a change waits for a while and is then refused in plain words',
    isSaved(saved) || isBreak(saved) || (saved.status < 500 && plain(saved)),
    tell(saved),
  );
  await new Promise((next) => {
    if (holder.exitCode !== null) next(null);
    else holder.once('exit', next);
  });
  check('  the site writes again once the file is free', isSaved(await publish('Po wszystkim', 'po-wszystkim')), 'not saved');
  await tasks;
  await Promise.all([task('outbox'), task('mail')]);
  const every = (counted: (title: string) => number): string => Array.from({ length: 5 }, (_, index) => counted(`held-${index}.`)).join('');
  await until(() => every(sent) === '11111' && every(mailed) === '11111');
  check(
    '  waiting messages and letters went out, each of them once',
    every(sent) === '11111' && every(mailed) === '11111',
    `messages ${every(sent)}, letters ${every(mailed)}, ${JSON.stringify(await get("SELECT status, error, attempts FROM {mail_log} WHERE subject LIKE 'held%'"))}`,
  );
}

// Services that take a connection and never say a word.
mailTo = silence.port;
// The site keeps its connection for the next letters, and a server that fails takes that one down as well.
for (const socket of throughDoor) socket.destroy();
await setOption('plugin_webhooks', { hooks: [{ url: silent, events: ['post.published'], secret: '' }] });
{
  const saved = await publish('Mimo ciszy', 'mimo-ciszy');
  check(`saving does not wait for a silent receiver (${saved.ms} ms)`, isSaved(saved) && saved.ms < 4000, tell(saved));
  const reset = await ask('/admin/reset', { method: 'POST', body: new URLSearchParams({ _action: 'request', login: site.login }) });
  check(
    `a page does not wait for a silent mail server (${reset.ms} ms)`,
    [302, 303].includes(reset.status) && reset.ms < 5000,
    tell(reset),
  );
  const pages = await Promise.all(Array.from({ length: 20 }, () => ask('/mimo-ciszy/')));
  check(
    'and visitors notice nothing',
    pages.every((seen) => seen.status === 200 && seen.ms < 4000),
    pages.map(tell).find((text) => !text.startsWith('200')) ?? Math.max(...pages.map((seen) => seen.ms)),
  );
  check('both servers were asked', (await until(() => silence.taken() >= 2)) >= 0, silence.taken());
  const given = await until(
    async () => (await count("SELECT COUNT(*) FROM {outbox} WHERE attempts > 0 AND status = 'waiting'")) > 0,
    20_000,
  );
  check(
    `the receiver was given up after ${given} ms, and the message waits for another attempt`,
    given >= 0,
    JSON.stringify(await get('SELECT * FROM {outbox}')),
  );
}
check('the process has lived through all of it', site.lives(), site.said().slice(-500));
const said = site
  .said()
  .split('\n')
  .filter((line) => /^\s+at /.test(line)).length;
check('the log has no pile of stacks', said < 40, `${said} lines\n${site.said().slice(0, 3000)}`);

site.stop();
silence.close();
await closeDb();
await proxy?.close();
console.log(failed ? `${failed} FAILED` : 'The site has lived through all of it.');
process.exit(failed ? 1 : 0);
