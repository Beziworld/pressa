import { readdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { startSite } from './site.ts';

/**
 * Opens every screen of the panel in a real browser and fails when one of them breaks its rule about
 * scripts, throws an error in the browser or does not answer:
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
const context = await browser.newContext({ locale: 'pl-PL', viewport: { width: 1350, height: 900 } });
// Written down before any script of the page runs, so nothing is missed.
await context.addInitScript(() => {
  const found: string[] = [];
  Object.assign(window, { broken: found });
  document.addEventListener('securitypolicyviolation', (event) => found.push(`${event.effectiveDirective} ${event.blockedURI} ${event.sourceFile}:${event.lineNumber} ${event.sample}`));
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
  return new Promise<boolean>((resolve) => { setTimeout(() => resolve(!('slipped' in window) && (window as unknown as { broken: string[] }).broken.length > 0), 500); });
});
if (!stopped) wrong.push('/admin: a script without the key of the page has run');
for (const slug of readdirSync('plugins').filter((name) => name !== 'shared')) await context.request.post(`${site.base}/admin/plugins`, { form: { _action: 'on', slug }, headers: { Origin: site.base }, maxRedirects: 0 });

/** Addresses of the menu and those that screens link to, one of each kind. */
const kindOf = (address: string): string => address.replace(/\/\d+(?=\/|$)/g, '/1').replace(/=[^&]*/g, '=');
const waiting = ['/admin', '/admin/content/post/new', '/admin/customize'];
const known = new Set(waiting.map(kindOf));
const LEAVE = /\/admin\/(logout|guest|api|wait|sure)|[?&](export|download|file|leave|print)|\.(csv|xlsx?|zip|pdf|json|xml|docx?)\b/;
const REACH = 700;
let done = 0;
async function visit(): Promise<void> {
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('dialog', (dialog) => void dialog.dismiss());
  let address = '';
  page.on('pageerror', (error) => wrong.push(`${address}: ${error.message}`));
  for (let idle = 0; idle < 20;) {
    const next = waiting.shift();
    if (!next || done >= REACH) { idle++; await page.waitForTimeout(150); continue; }
    idle = 0;
    done++;
    address = next;
    try {
      const answer = await page.goto(site.base + next, { waitUntil: 'load' });
      const policy = answer?.headers()['content-security-policy'] ?? '';
      if (!answer || answer.status() >= 500) wrong.push(`${next}: status ${answer?.status()}`);
      if (answer?.headers()['content-type']?.startsWith('text/html') && !/script-src/.test(policy)) wrong.push(`${next}: no rule about scripts`);
      for (const line of await page.evaluate(() => (window as unknown as { broken: string[] }).broken)) wrong.push(`${next}: ${line}`);
      const links = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].filter((link) => link.origin === location.origin && link.pathname.startsWith('/admin') && !link.download).map((link) => link.pathname + link.search));
      for (const link of links) if (!LEAVE.test(link) && !known.has(kindOf(link))) { known.add(kindOf(link)); waiting.push(link); }
    } catch (error) {
      // An address that starts a download is not a screen.
      if (!/Download is starting|ERR_ABORTED/.test(String(error))) wrong.push(`${next}: ${String(error).split('\n')[0]}`);
    }
  }
  await page.close();
}
await Promise.all(Array.from({ length: 6 }, visit));
await browser.close();
site.stop();
for (const line of new Set(wrong)) console.error(line);
if (process.argv.includes('--list')) console.log([...known].sort().join('\n'));
console.log(wrong.length ? `Faults: ${new Set(wrong).size}.` : `All ${done} screens keep the rules.`);
process.exit(wrong.length ? 1 : 0);
