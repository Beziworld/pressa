import { chromium, type Page } from 'playwright-core';
import { startSite } from './site.ts';

/**
 * The editor in a real browser, in situations in which people lose their work elsewhere:
 *
 *   npm run build && node scripts/browser.ts
 *
 * Uses Chrome or Edge of this computer, or the program named in BROWSER_PATH.
 */
const site = await startSite('browser');
const B = site.base;
const launch = async () => {
  if (process.env.BROWSER_PATH) return chromium.launch({ executablePath: process.env.BROWSER_PATH });
  return chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }));
};
const browser = await launch();
const context = await browser.newContext({ locale: 'pl-PL', viewport: { width: 1350, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(30_000);
page.on('dialog', (dialog) => void dialog.accept());
const faults: string[] = [];
page.on('pageerror', (error) => {
  faults.push(error.message);
});
let failed = 0;
const check = (name: string, good: boolean, more: unknown = ''): void => {
  if (!good) failed++;
  console.log(good ? 'ok  ' : 'FAIL', name, good ? '' : String(more).slice(0, 600));
};

await page.goto(`${B}/admin/login`);
await page.fill('#login', site.login);
await page.fill('#password', site.password);
await page.locator('form button.primary').first().click();
await page.waitForURL('**/admin');

const text = page.locator('.ProseMirror');
const words = async (): Promise<string> => (await text.innerText()).replace(/\s+/g, ' ').trim();
const ready = async (on: Page = page): Promise<void> => {
  await on.waitForSelector('.ed .ProseMirror');
};
async function fresh(): Promise<void> {
  await page.goto(`${B}/admin/content/post/new`);
  await ready();
  await text.click();
}
async function save(): Promise<void> {
  const answer = page.waitForResponse((response) => response.request().method() === 'POST' && /\/admin\/content\//.test(response.url()));
  await page.locator('button[value=save]:visible').first().click();
  await answer;
  await page.waitForTimeout(800);
}
async function make(title: string, content: string): Promise<string> {
  const answer = await page.request.post(`${B}/admin/content/post/new`, {
    form: { _action: 'save', title, content },
    headers: { Origin: B },
    maxRedirects: 0,
  });
  return B + (answer.headers().location ?? '').split('?')[0];
}
/** Text of an entry as the server keeps it. */
const kept = async (address: string): Promise<string> =>
  /<textarea name="content"[^>]*>([\s\S]*?)<\/textarea>/
    .exec(await (await page.request.get(address)).text())?.[1]
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replace(/&quot;|&#34;/g, '"')
    .replaceAll('&amp;', '&') ?? '';

// Two hundred steps back and forth.
await fresh();
await page.keyboard.type('Początek');
await page.waitForTimeout(700);
for (let turn = 0; turn < 200; turn++) {
  if (turn % 3 === 0) await page.keyboard.press('Enter');
  await page.keyboard.type(`słowo${turn} `);
  if (turn % 10 === 5) {
    await page.keyboard.press('Shift+Control+ArrowLeft');
    await page.keyboard.press('Control+KeyB');
    await page.keyboard.press('End');
  }
}
const written = await words();
for (let turn = 0; turn < 700 && !['', 'Początek'].includes(await words()); turn++) await page.keyboard.press('Control+KeyZ');
check('taking everything back leads to the beginning', ['', 'Początek'].includes(await words()), await words());
for (let turn = 0; turn < 700 && !(await page.locator('[data-run=redo]').isDisabled()); turn++) await page.keyboard.press('Control+KeyY');
check('and doing it again leads to the end', (await words()) === written, await words());

// Text from other programs.
await fresh();
await page.evaluate((html) => {
  const data = new DataTransfer();
  data.setData('text/html', html);
  data.setData('text/plain', 'x');
  document
    .querySelector('.ProseMirror')!
    .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, '<html><body><!--StartFragment--><p class="MsoNormal" style="mso-list:l0">Z Worda <b>grubo</b><o:p></o:p></p><script>window.hit=1</script><img src=x onerror="window.hit=2"><a href="javascript:window.hit=3">klik</a><iframe src="https://evil.example"></iframe><p onclick="window.hit=4">Zdanie</p><!--EndFragment--></body></html>');
await page.waitForTimeout(500);
{
  const html = await text.innerHTML();
  check(
    'pasting brings words and no programs',
    /Z Worda <strong>grubo/.test(html) &&
      !/<script|onerror|onclick|javascript:|evil\.example|mso-/i.test(html) &&
      !(await page.evaluate(() => (window as { hit?: number }).hit)),
    html,
  );
}

// Every block after a save and another opening.
await fresh();
await page.locator('[data-left=add]').click();
const blocks = await page.locator('.ed-left .ed-grid button').count();
for (let index = 0; index < blocks; index++) {
  await page.locator('.ed-left .ed-grid button').nth(index).click();
  if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
  if (!(await page.locator('.ed-left .ed-grid').count())) await page.locator('[data-left=add]').click();
}
await page.fill('#post-title', 'Wszystkie bloki');
await page.locator('button[value=save]:visible').first().click();
await page.waitForURL(/post\/\d+/);
await ready();
const address = page.url().split('?')[0];
const first = await kept(address);
await page.goto(address);
await ready();
await page.fill('#post-title', 'Wszystkie bloki, drugi raz');
await save();
check(
  `${blocks} blocks are the same after another save`,
  blocks > 40 && first.length > 2000 && (await kept(address)) === first,
  `${blocks} ${first.length} ${(await kept(address)).length}`,
);

// A block of a plugin that is not here.
const strange = '<div data-block="gone-forever" data-attrs="{&quot;own&quot;:&quot;zażółć&quot;}"></div>';
const lonely = await make('Cudzy blok', `<p>Przed</p>${strange}<p>Po</p>`);
await page.goto(lonely);
await ready();
await text.locator('p').first().click();
await page.keyboard.type('Dopisane ');
await save();
{
  const now = await kept(lonely);
  check(
    'a block of a missing plugin stays in the text',
    now.includes('gone-forever') && now.includes('zażółć') && now.includes('Dopisane'),
    now,
  );
}

// Whole blocks and the places between them.
const rows = async (): Promise<string> =>
  page.evaluate(() =>
    [...document.querySelectorAll('.ProseMirror > *')]
      .map((node) => (node as HTMLElement).innerText.trim())
      .filter(Boolean)
      .join('|'),
  );
const chosen = page.locator('.ProseMirror .is-chosen');
const lasting = page.locator('.ed-gap:not([hidden], [aria-hidden]) .ed-add');
await page.goto(
  await make(
    'Bloki',
    '<p>Raz</p><p>Dwa</p><p>Trzy</p><p>Cztery</p><section class="block-group bg-band pad-m"><p>W grupie</p><p>Drugi w grupie</p></section>',
  ),
);
await ready();
await text.locator('p').nth(1).click();
await page.mouse.move(5, 5);
await page.waitForTimeout(200);
check('the lines around a block stay without a pointer', (await lasting.count()) === 2, await lasting.count());
await lasting.last().click();
await page.keyboard.type('nagłówek');
await page.keyboard.press('Enter');
await page.keyboard.type('Nowy');
check(
  'a block goes right after the current one',
  (await rows()).startsWith('Raz|Dwa|Nowy|Trzy') && (await text.locator(':is(h2, h3)', { hasText: 'Nowy' }).count()) === 1,
  await rows(),
);
{
  const [upper, lower] = [
    await text.locator('p', { hasText: 'Trzy' }).boundingBox(),
    await text.locator('p', { hasText: 'Cztery' }).boundingBox(),
  ];
  await page.mouse.move(upper!.x + 60, (upper!.y + upper!.height + lower!.y) / 2, { steps: 3 });
  const hover = page.locator('.ed-gap[aria-hidden]:not([hidden]) .ed-add');
  await hover.click();
  await page.keyboard.type('akapit');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Między');
  check('and into any gap the pointer comes near', /Trzy\|Między\|Cztery/.test(await rows()), await rows());
}
// A busy computer draws late, and the shortcut must still work where the cursor is.
await page.evaluate(() => {
  const own = window.requestAnimationFrame;
  window.requestAnimationFrame = (run) => window.setTimeout(() => run(performance.now()), 2000);
  Object.assign(window, {
    drawAgain: () => {
      window.requestAnimationFrame = own;
    },
  });
});
await text.locator('p', { hasText: 'Drugi w grupie' }).click({ position: { x: 600, y: 10 } });
await page.keyboard.press('Control+Alt+Enter');
await page.evaluate(() => (window as unknown as { drawAgain(): void }).drawAgain());
await page.keyboard.type('akapit');
await page.keyboard.press('Enter');
await page.keyboard.type('Trzeci');
check('a shortcut adds inside of a group', (await text.locator('.block-group > p').count()) === 3, await rows());
await text.locator('p', { hasText: 'Raz' }).click({ position: { x: 700, y: 10 } });
await page.keyboard.press('Control+Alt+KeyB');
await page.keyboard.press('Shift+ArrowDown');
await page.keyboard.press('Shift+ArrowDown');
check('Shift with an arrow takes more blocks', (await chosen.count()) === 3, await chosen.count());
await page.keyboard.press('Alt+Shift+ArrowDown');
check('several blocks move together', (await rows()).startsWith('Trzy|Raz|Dwa|Nowy|Między'), await rows());
// Steps made within half a second are taken back as one.
await page.waitForTimeout(700);
await page.keyboard.press('Delete');
check('and are deleted together', (await rows()).startsWith('Trzy|Między|Cztery'), await rows());
await page.keyboard.press('Control+KeyZ');
check('and come back', (await rows()).startsWith('Trzy|Raz|Dwa|Nowy|Między'), await rows());
await text.locator('p', { hasText: 'Raz' }).click({ position: { x: 700, y: 10 } });
await page.waitForTimeout(150);
await page.locator('.ed-bar .grip').first().click();
await text.locator('p', { hasText: 'Między' }).click({ modifiers: ['Shift'] });
check('a click with Shift reaches further', (await chosen.count()) === 4, await chosen.count());
await page.waitForTimeout(150);
await page
  .locator('.ed-bar .grip')
  .first()
  .dragTo(text.locator('p', { hasText: 'Cztery' }), { targetPosition: { x: 40, y: 24 } });
await page.waitForTimeout(150);
check('and a grip drags them all', (await rows()).startsWith('Trzy|Cztery|Raz|Dwa|Nowy|Między'), await rows());

// A closed tab and a tunnel.
await fresh();
await page.keyboard.type('Tekst, którego nikt nie zapisał.');
await page.waitForTimeout(2500);
await page.goto(`${B}/admin`);
await page.goto(`${B}/admin/content/post/new`);
await ready();
await page.waitForTimeout(800);
check(
  'words of a closed tab are offered back',
  /niezapisane zmiany/i.test(await page.innerText('body')) || /nikt nie zapisał/.test(await words()),
);
const tunnel = await make('Bez sieci', '<p>Przed.</p>');
await page.goto(tunnel);
await ready();
await page.waitForTimeout(1000);
await text.click();
await page.keyboard.press('Control+End');
await context.setOffline(true);
await page.keyboard.type(' W tunelu.');
await page.waitForTimeout(3000);
await context.setOffline(false);
await page.waitForTimeout(6000);
await save();
await page.reload();
await ready();
await page.waitForTimeout(1200);
check('words written without a network are kept', /W tunelu/.test(await words()), await words());

// A book.
const some = 'strona tekst firma praca nowe zdjęcie rok miasto człowiek droga dom szkoła pomysł zespół'.split(' ');
const book = await make(
  'Bardzo długi',
  Array.from(
    { length: 625 },
    (_, part) => `<p>${Array.from({ length: 80 }, (__, word) => some[(part * 7 + word * 3) % some.length]).join(' ')}</p>`,
  ).join(''),
);
await page.goto(book);
await page.waitForSelector('.ed .ProseMirror p');
await page.waitForTimeout(3000);
await text.locator('p').nth(300).click();
await page.waitForTimeout(800);
const times = await page.evaluate(async () => {
  const list: number[] = [];
  for (let turn = 0; turn < 40; turn++) {
    const start = performance.now();
    document.execCommand('insertText', false, 'a');
    await new Promise((next) => {
      requestAnimationFrame(() => setTimeout(next));
    });
    list.push(performance.now() - start);
    await new Promise((next) => {
      setTimeout(next, 60);
    });
  }
  return list.sort((a, b) => a - b);
});
check(
  `a letter in a text of 50 000 words takes ${times[20].toFixed(0)} ms, at worst ${times[39].toFixed(0)}`,
  times[35] < 200,
  times.map((time) => time.toFixed(0)).join(),
);

check('the page has reported no faults', !faults.length, faults.slice(0, 3).join(' | '));
check('the server has reported no faults', !/\[500\]/.test(site.said()), site.said().slice(0, 600));
await browser.close();
site.stop();
console.log(failed ? `${failed} FAILED` : 'The editor has passed everything.');
process.exit(failed ? 1 : 0);
