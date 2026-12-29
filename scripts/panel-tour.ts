import { readdirSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { gzipSync } from 'node:zlib';
import { chromium, type Request } from 'playwright-core';
import { startSite } from './site.ts';

/**
 * Opens every screen of the panel in a real browser and fails when one of them breaks its rule about
 * scripts, throws an error in the browser, does not answer, sends too many queries or brings too heavy scripts:
 *
 *   npm run build && node scripts/panel-tour.ts
 *
 * All plugins that come with Pressa are on, so their screens are visited too.
 */
const site = await startSite('panel-tour');
const launch = async () => {
  if (process.env.BROWSER_PATH) return chromium.launch({ executablePath: process.env.BROWSER_PATH });
  return chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }));
};
const browser = await launch();
// A screen opened in the moment when the worker of the panel is being installed sometimes never comes in a steered browser.
const context = await browser.newContext({ locale: 'pl-PL', serviceWorkers: 'block', viewport: { width: 1350, height: 900 } });
// Written down before any script of the page runs, so nothing is missed.
await context.addInitScript(() => {
  const found: string[] = [];
  Object.assign(window, { broken: found });
  document.addEventListener('securitypolicyviolation', (event) =>
    found.push(`${event.effectiveDirective} ${event.blockedURI} ${event.sourceFile}:${event.lineNumber} ${event.sample}`),
  );
});
const wrong: string[] = [];
const first = await context.newPage();
await first.goto(`${site.base}/admin/login`);
await first.fill('#login', site.login);
await first.fill('#password', site.password);
await first.locator('form button.primary').first().click();
await first.waitForURL('**/admin');
// A tour that cannot see a stopped script would always end well.
const stopped = await first.evaluate(() => {
  document.body.append(Object.assign(document.createElement('script'), { textContent: 'window.slipped = true' }));
  document.body.insertAdjacentHTML('beforeend', '<img src="data:," onerror="window.slipped = true">');
  return new Promise<boolean>((resolve) => {
    setTimeout(() => resolve(!('slipped' in window) && (window as unknown as { broken: string[] }).broken.length > 0), 500);
  });
});
if (!stopped) wrong.push('/admin: a script without the key of the page has run');
for (const slug of readdirSync('plugins').filter((name) => name !== 'shared'))
  await context.request.post(`${site.base}/admin/plugins`, {
    form: { _action: 'on', slug },
    headers: { Origin: site.base },
    maxRedirects: 0,
  });

/** Most queries that one screen may send and most kilobytes of scripts it may bring, compressed. Only the editor needs more scripts. */
const QUERIES = 90;
const [WEIGHT, EDITOR_WEIGHT] = [40, 360];
const heaviest = { queries: ['', 0], scripts: ['', 0], editor: ['', 0] } as Record<string, [string, number]>;
const note = (kind: string, address: string, value: number, limit: number): void => {
  if (value > heaviest[kind][1]) heaviest[kind] = [address, value];
  if (value > limit) wrong.push(`${address}: ${value} ${kind === 'queries' ? 'queries' : 'KB of scripts'}, and the limit is ${limit}`);
};
const sizes = new Map<string, number>();
/** Size on the way to the browser: servers in front of Pressa compress its files. */
const packedSize = (name: string): number =>
  sizes.get(name) ?? sizes.set(name, gzipSync(readFileSync(`dist/client${name}`)).length).get(name)!;
const cookies = `${(await context.cookies()).map(({ name, value }) => `${name}=${value}`).join('; ')}; pressa_dev=1`;

/** Addresses of the menu and those that screens link to, one of each kind. */
const kindOf = (address: string): string => address.replace(/\/\d+(?=\/|$)/g, '/1').replace(/=[^&]*/g, '=');
const waiting = ['/admin', '/admin/content/post/new', '/admin/customize'];
const known = new Set(waiting.map(kindOf));
const LEAVE = /\/admin\/(logout|guest|api|wait|sure)|[?&](export|download|file|leave|print)|\.(csv|xlsx?|zip|pdf|json|xml|docx?)\b/;
const REACH = 700;
let done = 0;
async function visit(): Promise<void> {
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  page.on('dialog', (dialog) => void dialog.dismiss());
  let address = '';
  // What a screen waits for says why it has not opened in time.
  let open = new Set<Request>();
  page.on('request', (request) => open.add(request));
  page.on('requestfinished', (request) => open.delete(request));
  page.on('requestfailed', (request) => open.delete(request));
  page.on('pageerror', (error) => wrong.push(`${address}: ${error.message}`));
  for (let idle = 0; idle < 20;) {
    const next = waiting.shift();
    if (!next || done >= REACH) {
      idle++;
      await page.waitForTimeout(150);
      continue;
    }
    idle = 0;
    done++;
    address = next;
    open = new Set();
    try {
      const answer = await page.goto(site.base + next, { waitUntil: 'load' });
      const policy = answer?.headers()['content-security-policy'] ?? '';
      if (!answer || answer.status() >= 500) wrong.push(`${next}: status ${answer?.status()}`);
      if (answer?.headers()['content-type']?.startsWith('text/html') && !/script-src/.test(policy))
        wrong.push(`${next}: no rule about scripts`);
      for (const line of await page.evaluate(() => (window as unknown as { broken: string[] }).broken)) wrong.push(`${next}: ${line}`);
      const editor = /^\/admin\/(content\/[^/?]+\/(new|\d+)|open\/\d+)(\?|$)/.test(next);
      // The editor comes after the page itself.
      if (editor) await page.waitForSelector('.ProseMirror', { timeout: 5000 }).catch(() => undefined);
      const files = await page.evaluate(() =>
        [...new Set(performance.getEntriesByType('resource').map(({ name }) => new URL(name).pathname))].filter((name) =>
          /^\/_astro\/.*\.js$/.test(name),
        ),
      );
      const kilobytes = Math.round(files.reduce((sum, name) => sum + packedSize(name), 0) / 1024);
      note(editor ? 'editor' : 'scripts', next, kilobytes, editor ? EDITOR_WEIGHT : WEIGHT);
      const counted = (await (await context.request.get(site.base + next, { headers: { cookie: cookies } })).text()).match(
        /<details name="pressa-dev"><summary>[^<:]+: (\d+),/,
      );
      if (counted) note('queries', next, Number(counted[1]), QUERIES);
      const links = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLAnchorElement>('a[href]')]
          .filter((link) => link.origin === location.origin && link.pathname.startsWith('/admin') && !link.download)
          .map((link) => link.pathname + link.search),
      );
      for (const link of links)
        if (!LEAVE.test(link) && !known.has(kindOf(link))) {
          known.add(kindOf(link));
          waiting.push(link);
        }
    } catch (error) {
      // Asked from outside of the browser, the server shows on which side the fault is.
      const asked = performance.now();
      const outside = await fetch(site.base + next, { headers: { cookie: cookies }, signal: AbortSignal.timeout(20_000) }).then(
        async (answer) => `${answer.status}, ${(await answer.text()).length} characters`,
        String,
      );
      // An address that starts a download is not a screen.
      if (!/Download is starting|ERR_ABORTED/.test(String(error)))
        wrong.push(
          `${next}: ${String(error).split('\n')[0]} ${[...open].map((request) => `${request.method()} ${request.url().replace(site.base, '')}`).join(', ')} Outside: ${outside} in ${Math.round(performance.now() - asked)} ms. Tabs: ${context
            .pages()
            .map((tab) => tab.url().replace(site.base, ''))
            .join(' ')} ${site.said().slice(-300)}`,
        );
    }
  }
  await page.close();
}
// The browser and the server share this computer, so a small one opens fewer screens at once.
await Promise.all(Array.from({ length: Math.min(6, availableParallelism()) }, visit));
await browser.close();
site.stop();
for (const line of new Set(wrong)) console.error(line);
if (process.argv.includes('--list')) console.log([...known].sort().join('\n'));
for (const [kind, [address, value]] of Object.entries(heaviest)) console.log(`Most, ${kind}: ${value} on ${address}`);
console.log(wrong.length ? `Faults: ${new Set(wrong).size}.` : `All ${done} screens keep the rules.`);
process.exit(wrong.length ? 1 : 0);
