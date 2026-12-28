import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import * as Y from 'yjs';
import { onServer } from './site.ts';

/**
 * Starts two servers of one site and checks that they behave like one. They share the database
 * and the data folder, the way a load balancer needs it:
 *
 *   npm run build && node scripts/servers.ts
 *   TEST_POSTGRES=postgres://user:password@host node scripts/servers.ts
 */
const folder = path.resolve('.bench', 'servers');
const PASSWORD = 'servers-password-long';
const BROWSER = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36',
  'Accept-Language': 'pl',
};
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const postgres = process.env.TEST_POSTGRES ? new URL(process.env.TEST_POSTGRES) : null;
const env = { ...process.env, DATA_DIR: folder, APP_KEY: 'the-same-on-every-server', TRUST_PROXY: '1' };
const install = spawnSync(
  process.execPath,
  [
    '--no-warnings',
    'scripts/cli.ts',
    'install',
    ...(postgres ? onServer(postgres, `s${Date.now().toString(36)}_`) : ['--driver', 'sqlite']),
    '--title',
    'Servers',
    '--login',
    'boss',
    '--email',
    'boss@example.com',
    '--password',
    PASSWORD,
  ],
  { env, encoding: 'utf8' },
);
if (install.status !== 0) throw new Error(install.stderr || install.stdout);

const port = (): Promise<number> =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port: found } = server.address() as AddressInfo;
      server.close(() => resolve(found));
    });
  });
const children: ChildProcess[] = [];
process.on('exit', () => {
  for (const child of children) child.kill('SIGKILL');
});
const site = 'http://servers.example';
async function start(): Promise<{ base: string; child: ChildProcess }> {
  const own = await port();
  const child = spawn(process.execPath, ['--no-warnings', 'dist/server/entry.mjs'], {
    env: { ...env, HOST: '127.0.0.1', PORT: String(own), SITE_URL: site, PRESSA_DRAIN: '2' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  children.push(child);
  return { base: `http://127.0.0.1:${own}`, child };
}
let failed = 0;
const check = (name: string, good: boolean, more: unknown = ''): void => {
  if (!good) failed++;
  console.log(good ? 'ok  ' : 'FAIL', name, good ? '' : String(more).slice(0, 400));
};
const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

// Both begin at the same moment, so both want to prepare the database.
const [one, two] = await Promise.all([start(), start()]);
let cookie = '';
const ask = (base: string, address: string, init: RequestInit = {}): Promise<Response> =>
  fetch(base + address, {
    redirect: 'manual',
    ...init,
    headers: { ...BROWSER, Origin: base, ...(cookie ? { cookie } : {}), ...(init.headers as Record<string, string>) },
  });
const guest = (base: string, address: string): Promise<string> =>
  fetch(base + address, { headers: BROWSER }).then((answer) => answer.text());
for (const { base } of [one, two])
  for (let turn = 0; ; turn++) {
    if (
      await fetch(`${base}/pressa/health`).then(
        (answer) => answer.ok,
        () => false,
      )
    )
      break;
    if (turn > 120) throw new Error('A server has not started');
    await wait(250);
  }

const form = (values: Record<string, string>): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(values),
});
const signed = await ask(one.base, '/admin/login', form({ _action: 'login', login: 'boss', password: PASSWORD }));
cookie = signed.headers
  .getSetCookie()
  .map((item) => item.split(';')[0])
  .filter((item) => /^pressa_(session|sure)=/.test(item))
  .join('; ');
check('a session made on one server works on the other', (await ask(two.base, '/admin')).status === 200);

const save = (base: string, id: string, values: Record<string, string>): Promise<Response> =>
  ask(base, `/admin/content/post/${id}`, form({ _action: 'publish', content: '<p>Tekst</p>', ...values }));
const made = await save(one.base, 'new', { title: 'Pierwszy tytuł', slug: 'wspolny' });
const id = /post\/(\d+)/.exec(made.headers.get('location') ?? '')?.[1] ?? '';
check('an entry is saved', !!id, made.status);
await guest(one.base, '/wspolny/');
await guest(two.base, '/wspolny/');
check(
  'both servers keep a ready page',
  /Pierwszy tytuł/.test(await guest(one.base, '/wspolny/')) && /Pierwszy tytuł/.test(await guest(two.base, '/wspolny/')),
);
await save(two.base, id, { title: 'Drugi tytuł', slug: 'wspolny' });
check(
  'a change made on one server is seen on both at once',
  (await Promise.all([one, two].map(({ base }) => guest(base, '/wspolny/')))).every((page) => /Drugi tytuł/.test(page)),
);

await ask(one.base, '/admin/settings/general', form({ _action: 'save', site_title: 'Nowa nazwa', 'fields[site_title]': 'Nowa nazwa' }));
const names = await Promise.all([one, two].map(({ base }) => guest(base, '/')));
check('settings are the same on both', names.every((page) => /Nowa nazwa/.test(page)) || names.every((page) => !/Nowa nazwa/.test(page)));

// A file that comes in parts, each of them to another server.
const bytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300_000, 65)]);
const name = 'ab'.repeat(16);
let last: Response | undefined;
for (let at = 0, turn = 0; at < bytes.length; at += 100_000, turn++) {
  const body = new FormData();
  for (const [key, value] of Object.entries({ id: name, start: String(at), total: String(bytes.length), name: 'plik.pdf' }))
    body.set(key, value);
  body.set('part', new Blob([bytes.subarray(at, at + 100_000)]), 'part');
  last = await ask(turn % 2 ? two.base : one.base, '/admin/api/part', { method: 'POST', body });
}
const upload = (await last!.json().catch(() => ({}))) as { url?: string; item?: { url?: string }; error?: string };
const file = upload.url ?? upload.item?.url;
check('parts of a file meet, whichever server they reached', !!file, JSON.stringify(upload));
if (file)
  check(
    'both servers give the file',
    (await Promise.all([one, two].map(({ base }) => fetch(base + file).then((answer) => answer.arrayBuffer())))).every(
      (data) => data.byteLength === bytes.length,
    ),
  );

const sent = await Promise.all(
  Array.from({ length: 6 }, (_, turn) =>
    ask(
      turn % 2 ? two.base : one.base,
      `/admin/content/post/${id}`,
      form({ _action: 'publish', title: `Równoczesny ${turn}`, slug: 'wspolny', content: `<p>${turn}</p>`, version: '2' }),
    ),
  ),
);
check(
  'people who save at the same moment do not overwrite each other in silence',
  sent.filter((answer) => answer.status === 303).length >= 1 &&
    (await Promise.all(sent.map((answer) => answer.status))).every((status) => status < 500),
  sent.map((answer) => answer.status),
);

// Two people write in one document, each through another server, and one of the servers goes away in the middle.
class Writer {
  doc = new Y.Doc();
  epoch = 0;
  after = 0;
  version = 0;
  base: string;
  constructor(base: string) {
    this.base = base;
  }
  async say(more: Record<string, unknown> = {}): Promise<Record<string, any>> {
    const body = new FormData();
    body.set('post', id);
    body.set('message', JSON.stringify({ epoch: this.epoch, after: this.after, client: String(this.doc.clientID), ...more }));
    const answer = (await (await ask(this.base, '/admin/api/live', { method: 'POST', body })).json()) as Record<string, any>;
    for (const update of answer.updates ?? []) Y.applyUpdate(this.doc, Buffer.from(update, 'base64'));
    Object.assign(this, { epoch: answer.epoch ?? this.epoch, after: answer.seq ?? this.after, version: answer.version });
    return answer;
  }
  async open(): Promise<this> {
    const first = await this.say();
    if (!first.seq) {
      const seed = new Y.Doc();
      seed.getText('text').insert(0, 'start');
      await this.say({ update: Buffer.from(Y.encodeStateAsUpdate(seed)).toString('base64'), seed: true, from: first.version });
    }
    return this;
  }
  async write(text: string): Promise<void> {
    const before = Y.encodeStateVector(this.doc);
    const shared = this.doc.getText('text');
    shared.insert(shared.length, text);
    await this.say({ update: Buffer.from(Y.encodeStateAsUpdate(this.doc, before)).toString('base64') });
  }
  get text(): string {
    return this.doc.getText('text').toString();
  }
}
const [left, right] = [await new Writer(one.base).open(), await new Writer(two.base).open()];
for (let turn = 0; turn < 5; turn++) await Promise.all([left.write(` L${turn}`), right.write(` P${turn}`)]);
await Promise.all([left.say(), right.say()]);
check(
  'people on two servers write in one document',
  left.text === right.text && [0, 1, 2, 3, 4].every((turn) => left.text.includes(`L${turn}`) && left.text.includes(`P${turn}`)),
  `${left.text} | ${right.text}`,
);

// One server goes away while people keep coming.
if (process.platform !== 'win32') {
  one.child.kill('SIGTERM');
  await wait(300);
  check('a server that is leaving says so', (await fetch(`${one.base}/pressa/health`)).status === 503);
  check('and still answers people', /Równoczesny|Drugi/.test(await guest(one.base, '/wspolny/')));
  await wait(2500);
} else {
  one.child.kill();
  await wait(500);
}
check('the other server goes on alone', (await fetch(`${two.base}/pressa/health`)).ok && (await ask(two.base, '/admin')).status === 200);
left.base = two.base;
await left.write(' po restarcie');
await right.say();
check(
  'and whoever wrote through the first one goes on with every word',
  right.text === left.text && right.text.includes('po restarcie'),
  `${left.text} | ${right.text}`,
);
console.log(failed ? `FAILED ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);
