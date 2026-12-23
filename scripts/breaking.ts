import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startSite } from './site.ts';

/**
 * Breaks a running site on purpose and checks that nothing is lost and nobody meets a blank page:
 *
 *   npm run build && node scripts/breaking.ts --turns 60
 *
 * The process is killed in the middle of saving, again and again, and the database is examined
 * after each time. Then the database disappears for a while, the folder with pictures goes away
 * and the settings are damaged.
 */
const TURNS = Number(process.argv[process.argv.indexOf('--turns') + 1]) || 60;
const site = await startSite('breaking');
const folder = path.resolve('.bench', 'breaking');
const file = path.join(folder, readdirSync(folder).find((name) => /\.(db|sqlite)$/.test(name)) ?? 'pressa.db');
const B = site.base;
let failed = 0;
const check = (name: string, good: boolean, more: unknown = ''): void => { if (!good) failed++; console.log(good ? 'ok  ' : 'FAIL', name, good ? '' : String(more).slice(0, 600)); };
const wait = (time: number): Promise<void> => new Promise((next) => { setTimeout(next, time); });

site.stop();
let child: ChildProcess;
let said = '';
async function start(): Promise<number> {
  const begun = performance.now();
  child = spawn(process.execPath, ['--no-warnings', 'dist/server/entry.mjs'], { env: { ...process.env, DATA_DIR: folder, SITE_URL: B, HOST: '127.0.0.1', PORT: new URL(B).port, SCHEDULER: 'cron' }, stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr!.on('data', (data) => { said += data; });
  for (let turn = 0; turn < 200; turn++) { if (await fetch(`${B}/pressa/health`).then((answer) => answer.ok, () => false)) return performance.now() - begun; await wait(50); }
  throw new Error(`The server has not come back. ${said.slice(-500)}`);
}
const stop = async (): Promise<void> => { const gone = new Promise((next) => { child.once('exit', next); }); child.kill('SIGKILL'); await gone; };
process.on('exit', () => child?.kill('SIGKILL'));
await start();

const HEAD = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36', Origin: B, Accept: 'text/html' };
const signed = await fetch(`${B}/admin/login`, { method: 'POST', redirect: 'manual', headers: HEAD, body: new URLSearchParams({ _action: 'login', login: site.login, password: site.password }) });
const cookie = signed.headers.getSetCookie().map((item) => item.split(';')[0]).find((item) => item.startsWith('pressa_session=')) ?? '';
const save = (id: string | number, values: Record<string, string>): Promise<Response> => fetch(`${B}/admin/content/post/${id}`, { method: 'POST', redirect: 'manual', headers: { ...HEAD, cookie }, body: new URLSearchParams({ _action: 'publish', ...values }) });
const made = await save('new', { title: 'Licznik', slug: 'licznik', content: '<p>0</p>' });
const id = Number(/post\/(\d+)/.exec(made.headers.get('location') ?? '')?.[1]);
check('an entry to write in is ready', id > 0, made.status);

// Whole or not at all: the title, the text, a field and a version of each save carry the same number.
const read = <T>(work: (database: DatabaseSync) => T): T => { const database = new DatabaseSync(file, { readOnly: true }); try { return work(database); } finally { database.close(); } };
const prefix = read((database) => String((database.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%\\_posts' ESCAPE '\\'").get() as { name: string }).name).slice(0, -5));
let confirmed = 0;
let halves = 0;
let lost = 0;
let damaged = 0;
let slowest = 0;
let number = 0;
for (let turn = 0; turn < TURNS; turn++) {
  let going = true;
  const writer = (async () => { while (going) { const next = ++number; const answer = await save(id, { title: `Licznik ${next}`, slug: 'licznik', content: `<p>${`Zdanie ${next}. `.repeat(400)}</p>`, excerpt: `Zajawka ${next}` }).catch(() => null); if (answer?.status === 302 || answer?.status === 303) confirmed = next; } })();
  await wait(40 + Math.random() * 400);
  await stop();
  going = false;
  await writer;
  const [row, sound] = read((database) => [database.prepare(`SELECT title, content, excerpt FROM ${prefix}posts WHERE id = ?`).get(id) as { title: string; content: string; excerpt: string }, String(Object.values(database.prepare('PRAGMA integrity_check').get()!)[0])]);
  const numbers = new Set([...`${row.title} ${row.content} ${row.excerpt}`.matchAll(/(\d+)/g)].map((match) => Number(match[1])));
  if (sound !== 'ok') damaged++;
  if (numbers.size !== 1) halves++;
  if (Math.max(...numbers) < confirmed) lost++;
  slowest = Math.max(slowest, await start());
}
check(`${TURNS} times killed while saving, ${confirmed} saves confirmed: no damaged database`, !damaged, damaged);
check('no entry saved by half', !halves, halves);
check('nothing lost that was said to be saved', !lost, lost);
console.log(`     the site was back after ${Math.round(slowest)} ms at worst`);

const guest = async (address: string): Promise<{ status: number; text: string }> => { const answer = await fetch(B + address, { headers: HEAD, redirect: 'manual' }); return { status: answer.status, text: await answer.text() }; };
/** What nobody outside should ever meet. */
const plain = ({ text }: { text: string }): boolean => text.length > 200 && /<h1/.test(text) && !/node_modules|at async|SQLITE|\.ts:\d+|Error:/.test(text);

// Pictures are gone.
const uploads = path.join(folder, 'uploads');
if (existsSync(uploads)) renameSync(uploads, `${uploads}-away`);
{ const [front, picture] = [await guest('/licznik/'), await guest('/uploads/2026/01/a.jpg')]; check('without the folder of pictures the text is still there', front.status === 200 && /Zdanie/.test(front.text) && picture.status === 404, `${front.status} ${picture.status}`); }
if (existsSync(`${uploads}-away`)) { rmSync(uploads, { recursive: true, force: true }); renameSync(`${uploads}-away`, uploads); }

// Damaged settings: of the theme, of a plugin and of the list of plugins.
await stop();
{ const database = new DatabaseSync(file); const put = database.prepare(`INSERT OR REPLACE INTO ${prefix}options (name, value) VALUES (?, ?)`); for (const [name, value] of [['theme_one', '{"broken'], ['plugin_forms', '[]]'], ['widgets', '"text"'], ['menu_locations', 'null'], ['theme', '"no-such-theme"'], ['active_plugins', '["forms","no-such-plugin",7]']]) put.run(name, value); database.close(); }
await start();
{ const [front, panel] = [await guest('/'), await fetch(`${B}/admin`, { headers: { ...HEAD, cookie } }).then(async (answer) => ({ status: answer.status, text: await answer.text() }))]; check('with damaged settings the site and the panel open', front.status === 200 && panel.status === 200 && plain(front), `${front.status} ${panel.status} ${front.text.slice(0, 300)} ${said.slice(-400)}`); }

// No room to write: the folder and the file are only for reading.
await stop();
chmodSync(file, 0o444);
await start().catch(() => undefined);
{
  const page = await guest('/licznik/').catch((error: Error) => ({ status: 0, text: error.message }));
  const refused = await save(id, { title: 'Nie zapisze się', slug: 'licznik', content: '<p>x</p>' }).then(async (answer) => ({ status: answer.status, text: await answer.text() }), (error: Error) => ({ status: 0, text: error.message }));
  check('a disk only for reading: people hear about it in plain words', page.status > 0 && plain(page) && plain(refused), `${page.status} ${refused.status} ${refused.text.slice(0, 300)}`);
}
await stop();
chmodSync(file, 0o644);
await start();
{ const [page, saved] = [await guest('/licznik/'), await save(id, { title: 'Po naprawie', slug: 'licznik', content: '<p>ok</p>' })]; check('and everything works again once it is repaired', page.status === 200 && [302, 303].includes(saved.status), `${page.status} ${saved.status} ${said.slice(-400)}`); }

// The database is not a database any more.
await stop();
mkdirSync(path.join(folder, 'aside'), { recursive: true });
for (const name of readdirSync(folder).filter((item) => item.startsWith(path.basename(file)))) renameSync(path.join(folder, name), path.join(folder, 'aside', name));
writeFileSync(file, 'this is not a database, but a note left by somebody '.repeat(100));
await start().catch(() => undefined);
{ const page = await guest('/').catch((error: Error) => ({ status: 0, text: error.message })); check('with a ruined database there is a page about a break and no installer', page.status === 503 && plain(page), `${page.status} ${page.text.slice(0, 300)}`); }
rmSync(file, { force: true });
for (const name of readdirSync(path.join(folder, 'aside'))) renameSync(path.join(folder, 'aside', name), path.join(folder, name));
await wait(1500);
{ let page = await guest('/'); for (let turn = 0; turn < 20 && page.status !== 200; turn++) { await wait(1000); page = await guest('/'); } check('the site comes back by itself once the database is there', page.status === 200, page.status); }
await stop();
console.log(failed ? `${failed} FAILED` : 'Nothing could be broken for good.');
process.exit(failed ? 1 : 0);
