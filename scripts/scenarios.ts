import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';

/**
 * Situations that have to end well on a site as visitors meet it, checked on a built server:
 *
 *   npm run build && node scripts/scenarios.ts
 *
 * What is not meant for everybody is looked for in every place that speaks to the outside.
 */
const folder = path.resolve('.bench', 'scenarios');
const PASSWORD = 'scenarios-password-long';
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const port = await new Promise<number>((resolve) => { const server = createServer().listen(0, '127.0.0.1', () => { const { port: found } = server.address() as AddressInfo; server.close(() => resolve(found)); }); });
const B = `http://127.0.0.1:${port}`;
const env = { ...process.env, DATA_DIR: folder, SITE_URL: B, HOST: '127.0.0.1', PORT: String(port) };
const install = spawnSync(process.execPath, ['--no-warnings', 'scripts/cli.ts', 'install', '--driver', 'sqlite', '--title', 'Scenariusze', '--login', 'boss', '--email', 'boss@example.com', '--password', PASSWORD], { env, encoding: 'utf8' });
if (install.status !== 0) throw new Error(install.stderr || install.stdout);
const child = spawn(process.execPath, ['--no-warnings', 'dist/server/entry.mjs'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
let said = '';
child.stderr.on('data', (data) => { said += data; });
process.on('exit', () => child.kill('SIGKILL'));
for (let turn = 0; ; turn++) { if (await fetch(`${B}/pressa/health`).then((answer) => answer.ok, () => false)) break; if (turn > 120) throw new Error('The server has not started.'); await new Promise((next) => { setTimeout(next, 250); }); }

let failed = 0;
const check = (name: string, good: boolean, more: unknown = ''): void => { if (!good) failed++; console.log(good ? 'ok  ' : 'FAIL', name, good ? '' : String(more).slice(0, 500)); };
const BROWSER = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36', 'Accept-Language': 'pl', Accept: 'text/html,*/*' };
let cookie = '';
const ask = (address: string, init: RequestInit = {}): Promise<Response> => fetch(B + address, { redirect: 'manual', ...init, headers: { ...BROWSER, Origin: B, ...(cookie ? { cookie } : {}), ...(init.headers as Record<string, string>) } });
const guest = (address: string, init: RequestInit = {}): Promise<Response> => fetch(B + address, { redirect: 'manual', ...init, headers: { ...BROWSER, ...(init.headers as Record<string, string>) } });
const form = (values: Record<string, string>): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(values) });
const signed = await ask('/admin/login', form({ _action: 'login', login: 'boss', password: PASSWORD }));
cookie = signed.headers.getSetCookie().map((item) => item.split(';')[0]).filter((item) => /^pressa_(session|sure)=/.test(item)).join('; ');
async function save(type: string, values: Record<string, string>, id = 'new', action = 'save'): Promise<number> {
  const answer = await ask(`/admin/content/${type}/${id}`, form({ _action: action, content: '<p>Tekst</p>', ...values }));
  const found = new RegExp(`${type}/(\\d+)`).exec(answer.headers.get('location') ?? '')?.[1];
  if (!found && id === 'new') throw new Error(`An entry was not saved: ${answer.status} ${(await answer.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300)}`);
  return Number(found ?? id);
}

// Every hidden entry carries a word of its own that nobody else uses.
const secrets: { word: string; slug: string; id: number; title: string }[] = [];
const hide = async (word: string, values: Record<string, string>, action = 'save'): Promise<number> => { const title = `Tajne ${word}`; const id = await save('post', { title, slug: `tajne-${word}`, excerpt: `Zajawka ${word}`, content: `<p>Treść ${word} w środku.</p>`, ...values }, 'new', action); secrets.push({ word, slug: `tajne-${word}`, id, title }); return id; };
const open = await save('post', { title: 'Jawny wpis kwarcowy', slug: 'jawny', content: '<p>Jawna treść kwarcowa.</p>' }, 'new', 'publish');
await hide('szkicowe', {});
await hide('prywatne', { status: 'private' });
await hide('planowane', { status: 'publish', published_at: '2099-01-01T10:00' });
await hide('czekajace', { status: 'pending' });
const thrown = await hide('kosz', {}, 'publish');
await ask(`/admin/content/post/${thrown}`, form({ _action: 'trash' }));
const locked = await save('post', { title: 'Wpis za hasłem', slug: 'za-haslem', content: '<p>Wnętrze zahaslowane.</p>', password: 'klucz' }, 'new', 'publish');

// Without this a site that never saved the hidden entries would pass every check below.
for (const [index, status] of ['draft', 'private', 'publish', 'pending', ''].entries()) {
  const { id, word } = secrets[index];
  const text = await (await ask(`/admin/content/post/${id}`)).text();
  const chosen = /<select id="status"[\s\S]*?<option value="(\w+)" selected/.exec(text)?.[1] ?? '';
  check(`the hidden entry ${word} exists`, text.includes(`Treść ${word}`) && (!status || chosen === status), `${chosen} ${text.length}`);
}
const wall = secrets.flatMap(({ word }) => [word]).concat('zahaslowane');
const leaks = (text: string): string[] => wall.filter((word) => text.toLowerCase().includes(word));
const places = ['/', '/feed', '/feed?type=post', '/sitemap.xml', '/sitemap-1.xml', '/sitemap-news.xml', '/llms.txt', '/robots.txt', '/?s=tajne', '/?s=Zajawka', '/pressa/search?q=tajne', '/api/v1', '/api/v1/posts', '/api/v1/posts?per_page=100', '/api/v1/posts?status=draft', '/api/v1/posts?status=any', '/api/v1/posts?search=tajne', '/api/v1/search?q=tajne', '/api/v1/pages', '/api/v1/media', '/api/v1/schema', '/autor/boss/'];
for (const place of places) { const answer = await guest(place); const text = await answer.text(); check(`${place} tells nothing`, answer.status < 500 && !leaks(text).length, `${answer.status} ${leaks(text)}`); }
for (const { word, slug, id } of secrets) for (const place of [`/${slug}/`, `/?preview=${id}`, `/?p=${id}`, `/?shared=${id}`, `/api/v1/posts/${id}`, `/api/v1/posts/${slug}`, `/${slug}.md`, `/tajne-${word}/feed`]) {
  const answer = await guest(place);
  const text = await answer.text();
  check(`${place} tells nothing`, answer.status < 500 && !text.toLowerCase().includes(`treść ${word}`) && !text.toLowerCase().includes(`zajawka ${word}`), `${answer.status}`);
}
for (const query of ['{ posts(first: 100) { nodes { title content excerpt } } }', `{ post(id: ${secrets[0].id}) { title content } }`, '{ search(query: "tajne") { title } }', `{ posts(status: "draft") { nodes { title } } }`]) {
  const text = await (await guest('/api/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) })).text();
  check(`GraphQL tells nothing: ${query.slice(0, 40)}`, !leaks(text).length, text);
}
{ const text = await (await guest('/za-haslem/')).text(); check('a page with a password shows a form and not the text', /type="password"/.test(text) && !leaks(text).length && !/<meta[^>]+zahaslowane/.test(text)); }
check('the open entry is really there to be found', /kwarcowy/.test(await (await guest('/?s=kwarcowa')).text()) && /jawny/.test(await (await guest('/sitemap-1.xml').then(async (answer) => (answer.status === 200 ? answer : guest('/sitemap.xml')))).text()));

// An entry taken back is gone from ready pages at once.
await guest('/jawny/'); await guest('/jawny/');
await save('post', { title: 'Jawny wpis kwarcowy', slug: 'jawny', content: '<p>Jawna treść kwarcowa.</p>', status: 'draft' }, String(open));
{ const [page, front] = [await guest('/jawny/'), await (await guest('/')).text()]; check('an entry taken back is gone at once', page.status === 404 && !/kwarcowy/.test(front), page.status); }

// Links of pages under a page with a new address still lead there.
const parent = await save('page', { title: 'Dział', slug: 'dzial' }, 'new', 'publish');
await save('page', { title: 'Podstrona', slug: 'podstrona', parent_id: String(parent), content: '<p>Tu jest podstrona.</p>' }, 'new', 'publish');
check('a page below another one opens', (await guest('/dzial/podstrona/')).status === 200, (await guest('/dzial/podstrona/')).status);
await save('page', { title: 'Dział', slug: 'nowy-dzial' }, String(parent), 'publish');
{ const answer = await guest('/dzial/podstrona/'); check('old links of pages below it lead to the new place', answer.status === 301 && /nowy-dzial\/podstrona/.test(answer.headers.get('location') ?? ''), `${answer.status} ${answer.headers.get('location')}`); }

// Words nobody expects.
for (const odd of ['%', '\'"><script>x</script>', 'a'.repeat(5000), '\u0000', 'ąćę 日本語 👩‍👩‍👧', '((((', '* OR 1=1 --', '../../etc/passwd']) { const answer = await guest(`/?s=${encodeURIComponent(odd)}`); const text = await answer.text(); check(`search survives ${JSON.stringify(odd.slice(0, 20))}`, answer.status < 500 && !text.includes('<script>x</script>'), answer.status); }
for (const odd of ['/%E0%A4%A', '/..%2f..%2fetc/passwd', '/uploads/..%2f..%2fpressa.db', '/uploads/../pressa.db', '/a//b', '/' + 'x'.repeat(3000), '/zażółć-gęślą/']) { const answer = await guest(odd); check(`an odd address ends well: ${odd.slice(0, 30)}`, answer.status < 500 && answer.status !== 200, answer.status); }

// A page can be read without styles and scripts.
await save('page', { title: 'Czytelna', slug: 'czytelna', content: '<h2>Rozdział</h2><p>Akapit do czytania.</p>' }, 'new', 'publish');
{ const text = (await (await guest('/czytelna/')).text()).replace(/<(script|style)[\s\S]*?<\/\1>/g, ''); check('content is in the page itself', /<h1[^>]*>\s*Czytelna/.test(text) && /<h2[^>]*>Rozdział/.test(text) && text.includes('Akapit do czytania.')); }
void locked;
check('the server has reported no faults', !/\[500\]/.test(said), said.slice(0, 600));
console.log(failed ? `${failed} FAILED` : 'All scenarios passed.');
child.kill('SIGKILL');
process.exit(failed ? 1 : 0);
