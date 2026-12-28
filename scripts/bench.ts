import { spawn, spawnSync } from 'node:child_process';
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
 * Both checkouts have to be built. Requests to them are mixed, so a busy machine slows both alike.
 */
const { values } = parseArgs({
  options: {
    posts: { type: 'string', default: '5000' },
    against: { type: 'string' },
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
/** Entries go straight into the database, because saving a hundred thousand of them one by one takes an hour. */
function fill(file: string): void {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA synchronous = OFF');
  const columns = (db.prepare("SELECT name FROM pragma_table_info('pr_posts')").all() as { name: string }[]).map((row) => row.name);
  const user = (db.prepare('SELECT id FROM pr_users LIMIT 1').get() as { id: number }).id;
  const row = (index: number): Record<string, string | number | null> => {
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
  const used = Object.keys(row(0)).filter((name) => columns.includes(name));
  const insert = db.prepare(`INSERT INTO pr_posts (${used.join(', ')}) VALUES (${used.map(() => '?').join(', ')})`);
  const terms = db.prepare("SELECT id FROM pr_terms WHERE taxonomy = 'category'").all() as { id: number }[];
  const link = db.prepare('INSERT INTO pr_term_links (post_id, term_id) VALUES (?, ?)');
  // The task that fills the index of words does the same within minutes on a real site.
  const word = db.prepare('INSERT INTO pr_search_words (post_id, word, weight) VALUES (?, ?, ?)');
  const state = db.prepare("INSERT INTO pr_search_state (post_id, version, rules) VALUES (?, 1, '')");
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
  db.exec(
    "INSERT INTO pr_search_state (post_id, version, rules) SELECT id, version, '' FROM pr_posts WHERE id NOT IN (SELECT post_id FROM pr_search_state)",
  );
  db.exec('BEGIN');
  for (let index = 1; index <= POSTS; index++) {
    const data = row(index);
    const { lastInsertRowid } = insert.run(...used.map((name) => data[name]));
    if (terms.length) link.run(lastInsertRowid, terms[index % terms.length].id);
    for (const text of common) word.run(lastInsertRowid, text, 1);
    word.run(lastInsertRowid, String(index), 12);
    state.run(lastInsertRowid);
  }
  db.exec('COMMIT');
  db.exec('ANALYZE');
  db.close();
}

interface Site {
  name: string;
  base: string;
  cookie: string;
  stop: () => void;
}
const port = (): Promise<number> =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port: found } = server.address() as AddressInfo;
      server.close(() => resolve(found));
    });
  });
async function start(name: string, root: string): Promise<Site> {
  const folder = path.resolve('.bench', name);
  if (!values.keep) rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const env = { ...process.env, DATA_DIR: folder, APP_KEY: 'bench', SCHEDULER: 'cron' };
  const made = spawnSync(
    process.execPath,
    [
      '--no-warnings',
      'scripts/cli.ts',
      'install',
      '--driver',
      'sqlite',
      '--title',
      'Bench',
      '--login',
      'bench',
      '--email',
      'bench@example.com',
      '--password',
      PASSWORD,
    ],
    { cwd: root, env, encoding: 'utf8' },
  );
  if (made.status === 0) {
    const time = Date.now();
    fill(path.join(folder, 'pressa.db'));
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
  return { name, base, cookie, stop };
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

const sites = [await start('now', process.cwd()), ...(values.against ? [await start('before', path.resolve(values.against))] : [])];
const times = new Map(sites.map((site) => [site.name, Object.fromEntries(Object.keys(PAGES).map((name) => [name, [] as number[]]))]));
let slower = 0;
try {
  for (const site of sites) for (const page of Object.values(PAGES)) for (let index = 0; index < 3; index++) await ask(site, page);
  for (let round = 0; round < ROUNDS; round++)
    for (const [name, page] of Object.entries(PAGES))
      for (const site of round % 2 ? sites : sites.toReversed()) times.get(site.name)![name].push(await ask(site, page));
  console.log(
    `\n${'page'.padEnd(22)}${sites.map((site) => `${site.name} (ms)`.padStart(14)).join('')}${sites.length > 1 ? 'change'.padStart(10) : '95%'.padStart(10)}`,
  );
  const result: Record<string, number[]> = {};
  for (const name of Object.keys(PAGES)) {
    // The faster half says the most about the code and the least about the machine.
    const typical = sites.map((site) => quantile(times.get(site.name)![name], 0.4));
    result[name] = typical;
    const change = typical.length > 1 ? typical[0] / typical[1] - 1 : 0;
    const bad = typical.length > 1 && change > LIMIT / 100 && typical[0] - typical[1] > NOISE;
    if (bad) slower++;
    console.log(
      `${name.padEnd(22)}${typical.map((value) => value.toFixed(1).padStart(14)).join('')}${(typical.length > 1 ? `${change > 0 ? '+' : ''}${(change * 100).toFixed(0)}%` : quantile(times.get('now')![name], 0.95).toFixed(1)).padStart(10)}${bad ? '  slower' : ''}`,
    );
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
