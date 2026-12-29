import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';

/**
 * Measures how long the server works on typical pages of a site with many entries, and compares
 * the result with another checkout of the application, for example the previous release:
 *
 *   node scripts/bench.ts --posts 100000
 *   node scripts/bench.ts --posts 5000 --against ../previous --limit 25
 *
 * With `--with` it compares the same application on other databases, and measures saving as well. Each
 * measurement makes a new database, `pressa_bench_` with the time in its name, and leaves it behind:
 *
 *   node scripts/bench.ts --with postgres://user:password@127.0.0.1:5432 --with mysql://user:password@127.0.0.1:3306
 *
 * Both checkouts have to be built. Requests to them are mixed, so a busy machine slows both alike.
 */
const { values } = parseArgs({
  options: {
    posts: { type: 'string', default: '5000' },
    against: { type: 'string' },
    with: { type: 'string', multiple: true, default: [] },
    limit: { type: 'string', default: '25' },
    rounds: { type: 'string', default: '30' },
    json: { type: 'string' },
    keep: { type: 'boolean', default: false },
  },
});
const [POSTS, LIMIT, ROUNDS] = [Number(values.posts), Number(values.limit), Number(values.rounds)];
/** Differences smaller than this many milliseconds are noise, whatever share of the time they are. */
const NOISE = 4;
/** Measures what people feel, and the site limits programs that say they are programs. */
const BROWSER = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36',
  'Accept-Language': 'en',
};
const PASSWORD = 'bench-password-long';

const LETTERS =
  'Woda płynie szybciej niż myśl, a las rośnie powoli i cicho, dlatego warto czasem usiąść na ławce i popatrzeć na drzewa. '.repeat(8);
type Value = string | number | null;
type Row = Record<string, Value>;
/** The few things filling needs from a database, the same for each of them. */
interface Store {
  rows(sql: string): Promise<Row[]>;
  run(sql: string): Promise<unknown>;
  add(table: string, rows: Row[]): Promise<unknown>;
  /** Counts what the tables hold, so the plans of queries are right from the start. */
  analyze(): Promise<unknown>;
  close(): unknown;
}
const NAME = `pressa_bench_${Date.now()}`;
const FILLED = ['pr_posts', 'pr_term_links', 'pr_search_words', 'pr_search_state'];
const isPostgres = (address: string): boolean => address.startsWith('postgres');
function openFile(file: string): Store {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA synchronous = OFF');
  return {
    rows: async (sql) => db.prepare(sql).all() as Row[],
    run: async (sql) => db.exec(sql),
    add: async (table, rows) => {
      const names = Object.keys(rows[0]);
      const insert = db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`);
      for (const row of rows) insert.run(...names.map((name) => row[name]));
    },
    analyze: async () => db.exec('ANALYZE'),
    close: () => db.close(),
  };
}
async function openServer(address: string): Promise<Store> {
  const url = new URL(address);
  const access = {
    host: url.hostname,
    port: Number(url.port),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: NAME,
  };
  if (isPostgres(address)) {
    const { default: pg } = await import('pg');
    const client = new pg.Client(access);
    await client.connect();
    return {
      rows: async (sql) => (await client.query(sql)).rows,
      run: (sql) => client.query(sql),
      add: (table, rows) => {
        const names = Object.keys(rows[0]);
        let place = 0;
        const places = rows.map(() => `(${names.map(() => `$${++place}`).join(', ')})`).join(', ');
        return client.query(
          `INSERT INTO ${table} (${names.join(', ')}) VALUES ${places}`,
          rows.flatMap((row) => names.map((name) => row[name])),
        );
      },
      analyze: () => client.query('ANALYZE'),
      close: () => client.end(),
    };
  }
  const { createConnection } = await import('mysql2/promise');
  const client = await createConnection({ ...access, charset: 'utf8mb4' });
  return {
    rows: async (sql) => (await client.query(sql))[0] as Row[],
    run: (sql) => client.query(sql),
    add: (table, rows) => {
      const names = Object.keys(rows[0]);
      return client.query(`INSERT INTO ${table} (${names.join(', ')}) VALUES ?`, [rows.map((row) => names.map((name) => row[name]))]);
    },
    analyze: () => client.query(`ANALYZE TABLE ${FILLED.join(', ')}`),
    close: () => client.end(),
  };
}

/** Entries go straight into the database, because saving a hundred thousand of them one by one takes an hour. Returns a key for the API. */
async function fill(db: Store): Promise<string> {
  const columns = new Set(Object.keys((await db.rows('SELECT * FROM pr_posts LIMIT 1'))[0]));
  const user = (await db.rows('SELECT id FROM pr_users ORDER BY id LIMIT 1'))[0].id;
  const row = (index: number): Row => {
    const date = new Date(Date.UTC(2015, 0, 1) + index * 3_600_000 * (90_000 / POSTS)).toISOString();
    return {
      type: 'post',
      status: 'publish',
      title: `Wpis numer ${index}`,
      slug: `wpis-${index}`,
      content: `<p>${LETTERS}</p><h2>Część ${index}</h2><p>${LETTERS}</p>`,
      excerpt: '',
      author_id: user,
      position: 0,
      comments_open: 1,
      sticky: 0,
      language: 'pl',
      published_at: date,
      created_at: date,
      updated_at: date,
      uuid: `bench-${index}`,
      version: 1,
      closed: '',
    };
  };
  const terms = await db.rows("SELECT id FROM pr_terms WHERE taxonomy = 'category' ORDER BY id");
  const common = [
    ...new Set(
      `wpis numer ${LETTERS}`
        .toLowerCase()
        .replace(/ł/g, 'l')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .match(/[a-z]{2,}/g),
    ),
  ];
  // The task that fills the index of words does the same within minutes on a real site.
  await db.run(
    "INSERT INTO pr_search_state (post_id, version, rules) SELECT id, version, '' FROM pr_posts WHERE id NOT IN (SELECT post_id FROM pr_search_state)",
  );
  await db.run('BEGIN');
  for (let from = 1; from <= POSTS; from += 250) {
    const part = Array.from({ length: Math.min(250, POSTS - from + 1) }, (_, place) => row(from + place));
    await db.add(
      'pr_posts',
      part.map((data) => Object.fromEntries(Object.entries(data).filter(([name]) => columns.has(name)))),
    );
    const made = await db.rows(`SELECT id, uuid FROM pr_posts WHERE uuid IN (${part.map((data) => `'${data.uuid}'`).join(', ')})`);
    const each = made.map(({ id, uuid }) => ({ id, index: Number(String(uuid).slice(6)) }));
    if (terms.length)
      await db.add(
        'pr_term_links',
        each.map(({ id, index }) => ({ post_id: id, term_id: terms[index % terms.length].id })),
      );
    await db.add(
      'pr_search_words',
      each.flatMap(({ id, index }) => [
        ...common.map((word) => ({ post_id: id, word, weight: 1 })),
        { post_id: id, word: String(index), weight: 12 },
      ]),
    );
    await db.add(
      'pr_search_state',
      each.map(({ id }) => ({ post_id: id, version: 1, rules: '' })),
    );
  }
  const key = `pressa_${randomBytes(32).toString('base64url')}`;
  await db.add('pr_api_tokens', [
    {
      user_id: user,
      name: 'bench',
      token: createHash('sha256').update(key).digest('hex'),
      writes: 1,
      created_at: new Date().toISOString(),
    },
  ]);
  await db.run('COMMIT');
  await db.analyze();
  await db.close();
  return key;
}

interface Site {
  name: string;
  base: string;
  cookie: string;
  key: string;
  stop: () => void;
}
const port = (): Promise<number> =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port: found } = server.address() as AddressInfo;
      server.close(() => resolve(found));
    });
  });
async function start(name: string, root: string, server?: string): Promise<Site> {
  const folder = path.resolve('.bench', name);
  if (!values.keep) rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const env = { ...process.env, DATA_DIR: folder, APP_KEY: 'bench', SCHEDULER: 'cron' };
  const url = server ? new URL(server) : null;
  const made = spawnSync(
    process.execPath,
    [
      '--no-warnings',
      'scripts/cli.ts',
      'install',
      ...(server && url
        ? [
            '--driver',
            isPostgres(server) ? 'postgres' : 'mysql',
            '--db-host',
            url.hostname,
            '--db-port',
            url.port,
            '--db-name',
            NAME,
            '--db-user',
            decodeURIComponent(url.username),
          ]
        : ['--driver', 'sqlite']),
      '--title',
      'Bench',
      '--login',
      'bench',
      '--email',
      'bench@example.com',
      '--password',
      PASSWORD,
    ],
    { cwd: root, env: { ...env, ...(url ? { DB_PASSWORD: decodeURIComponent(url.password) } : {}) }, encoding: 'utf8' },
  );
  let key = '';
  if (made.status === 0) {
    const time = Date.now();
    key = await fill(server ? await openServer(server) : openFile(path.join(folder, 'pressa.db')));
    console.log(`${name}: ${POSTS} entries in ${((Date.now() - time) / 1000).toFixed(1)} s`);
  } else if (!values.keep) throw new Error(`${name}: ${made.stderr || made.stdout}`);
  const own = await port();
  const base = `http://127.0.0.1:${own}`;
  const child = spawn(process.execPath, ['--no-warnings', 'dist/server/entry.mjs'], {
    cwd: root,
    env: { ...env, HOST: '127.0.0.1', PORT: String(own), SITE_URL: base },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const stop = (): void => void child.kill();
  process.on('exit', stop);
  for (let attempt = 0; ; attempt++) {
    if (attempt > 120) throw new Error(`${name}: the server has not started`);
    if (
      await fetch(base)
        .then((answer) => answer.text())
        .then(
          () => true,
          () => false,
        )
    )
      break;
    await new Promise((resolve) => {
      setTimeout(resolve, 250);
    });
  }
  const signed = await fetch(`${base}/admin/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _action: 'login', login: 'bench', password: PASSWORD }),
  });
  const cookie =
    signed.headers
      .getSetCookie()
      .map((item) => item.split(';')[0])
      .find((item) => item.startsWith('pressa_session=')) ?? '';
  if (!cookie) throw new Error(`${name}: signing in has failed`);
  return { name, base, cookie, key, stop };
}

const middle = Math.max(1, Math.floor(POSTS / 2));
/** A cookie of the application makes the page anew each time, as for somebody with a basket. */
const FRESH = 'pressa_bench=1';
const PAGES: Record<string, { path: string; who: 'guest' | 'fresh' | 'admin' }> = {
  'front page, kept': { path: '/', who: 'guest' },
  'front page': { path: '/', who: 'fresh' },
  'an entry': { path: `/wpis-${middle}/`, who: 'fresh' },
  'far page of a list': { path: `/strona/${Math.max(2, Math.floor(POSTS / 20))}/`, who: 'fresh' },
  search: { path: '/?q=ławka', who: 'fresh' },
  feed: { path: '/feed', who: 'fresh' },
  'site map': { path: '/sitemap.xml', who: 'fresh' },
  'REST list': { path: '/api/v1/content/post?per_page=20', who: 'fresh' },
  dashboard: { path: '/admin', who: 'admin' },
  'list in the panel': { path: '/admin/content/post', who: 'admin' },
  'search in the panel': { path: `/admin/content/post?q=numer+${middle}`, who: 'admin' },
  editor: { path: `/admin/content/post/${middle}`, who: 'admin' },
};
async function ask(site: Site, page: (typeof PAGES)[string]): Promise<number> {
  const started = performance.now();
  const answer = await fetch(site.base + page.path, {
    redirect: 'manual',
    headers: { ...BROWSER, ...(page.who === 'guest' ? {} : { cookie: page.who === 'admin' ? site.cookie : FRESH }) },
  });
  await answer.arrayBuffer();
  if (answer.status !== 200) throw new Error(`${site.name}: ${page.path} answered ${answer.status}`);
  return performance.now() - started;
}
const quantile = (list: number[], share: number): number =>
  list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))];

/** Entries changed one after another, and by twenty people in the same moment. */
const TOGETHER = 20;
async function newest(site: Site): Promise<number[]> {
  const answer = await fetch(`${site.base}/api/v1/content/post?per_page=${TOGETHER}`, { headers: { Authorization: `Bearer ${site.key}` } });
  const list = (await answer.json()) as { items?: { id: number }[]; data?: { id: number }[] };
  return (list.items ?? list.data ?? []).map((item) => item.id);
}
async function save(site: Site, id: number): Promise<number> {
  const started = performance.now();
  const answer = await fetch(`${site.base}/api/v1/content/post/${id}`, {
    method: 'PATCH',
    headers: { ...BROWSER, Authorization: `Bearer ${site.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: `Wpis zmieniony ${started}` }),
  });
  const text = await answer.text();
  if (answer.status !== 200) throw new Error(`${site.name}: saving answered ${answer.status} ${text.slice(0, 200)}`);
  return performance.now() - started;
}

const others = values.with.map((address) => ({ name: isPostgres(address) ? 'postgres' : 'mysql', address }));
const sites = [
  await start(others.length ? 'sqlite' : 'now', process.cwd()),
  ...(values.against ? [await start('before', path.resolve(values.against))] : []),
];
for (const { name, address } of others) sites.push(await start(name, process.cwd(), address));
const times = new Map(sites.map((site) => [site.name, Object.fromEntries(Object.keys(PAGES).map((name) => [name, [] as number[]]))]));
let slower = 0;
try {
  for (const site of sites) for (const page of Object.values(PAGES)) for (let index = 0; index < 3; index++) await ask(site, page);
  for (let round = 0; round < ROUNDS; round++)
    for (const [name, page] of Object.entries(PAGES))
      for (const site of round % 2 ? sites : sites.toReversed()) times.get(site.name)![name].push(await ask(site, page));
  console.log(
    `\n${'page'.padEnd(22)}${sites.map((site) => `${site.name} (ms)`.padStart(14)).join('')}${others.length ? '' : (values.against ? 'change' : '95%').padStart(10)}`,
  );
  const result: Record<string, number[]> = {};
  for (const name of Object.keys(PAGES)) {
    // The faster half says the most about the code and the least about the machine.
    const typical = sites.map((site) => quantile(times.get(site.name)![name], 0.4));
    result[name] = typical;
    const change = values.against ? typical[0] / typical[1] - 1 : 0;
    const bad = !!values.against && change > LIMIT / 100 && typical[0] - typical[1] > NOISE;
    if (bad) slower++;
    console.log(
      `${name.padEnd(22)}${typical.map((value) => value.toFixed(1).padStart(14)).join('')}${others.length ? '' : (values.against ? `${change > 0 ? '+' : ''}${(change * 100).toFixed(0)}%` : quantile(times.get('now')![name], 0.95).toFixed(1)).padStart(10)}${bad ? '  slower' : ''}`,
    );
  }
  if (others.length) {
    const alone: number[] = [];
    const crowd: number[] = [];
    for (const site of sites) {
      const ids = await newest(site);
      const one: number[] = [];
      for (const id of ids) one.push(await save(site, id));
      alone.push(quantile(one, 0.5));
      const all: number[] = [];
      for (let round = 0; round < 3; round++) {
        const started = performance.now();
        await Promise.all(ids.map((id) => save(site, id)));
        all.push(performance.now() - started);
      }
      crowd.push(quantile(all, 0.5));
    }
    result['saving an entry'] = alone;
    result[`${TOGETHER} savings at once`] = crowd;
    for (const name of ['saving an entry', `${TOGETHER} savings at once`])
      console.log(`${name.padEnd(22)}${result[name].map((value) => value.toFixed(1).padStart(14)).join('')}`);
  }
  if (values.json) writeFileSync(values.json, JSON.stringify({ posts: POSTS, node: process.version, pages: result }, null, 2));
} finally {
  for (const site of sites) site.stop();
}
if (slower) {
  console.error(`\nPages slower by more than ${LIMIT}%: ${slower}.`);
  process.exitCode = 1;
}
process.exit();
