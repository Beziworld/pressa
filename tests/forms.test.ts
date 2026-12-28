import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { calculate, keyOf, numbers, sumText, visible, type Input } from '../plugins/forms/logic.ts';
import { toCsv } from '../plugins/forms/plugin.ts';
import { trapHtml } from '../src/core/antispam.ts';
import { renderBlocks } from '../src/core/blocks.ts';
import { all, dataDir, insert } from '../src/core/db.ts';
import { addFilter, doAction, removeFilter } from '../src/core/hooks.ts';
import { mailTrouble, type Message } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins } from '../src/core/plugins.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const input = (label: string, type: string, more: Partial<Input> = {}): Input => ({ label, type, required: false, options: '', ...more });
const INPUTS = [
  input('E-mail', 'email', { required: true }),
  input('Temat', 'select', { required: true, options: 'Praca\nWycena' }),
  input('CV', 'file', { required: true, show_if: 'Temat', show_value: 'praca', max_mb: 1 }),
  input('Okna', 'number', { show_if: 'Temat', show_value: 'Wycena' }),
  input('Montaż', 'select', { options: 'Zwykły = 100\nCiepły = 150,50', show_if: 'Temat', show_value: 'Wycena' }),
  input('Razem', 'calc', { formula: 'okna * montaz', unit: 'zł', show_if: 'Temat', show_value: 'Wycena' }),
  input('Zgoda', 'consent', { required: true, consent: 'Zgadzam się na kontakt.' }),
  input('Podpis', 'signature'),
];
const sent: Message[] = [];
const transport = () => ({
  name: 'test',
  send: async (message: Message) => {
    sent.push(message);
  },
});
let turn = 0;
/** Sends the form as a browser would, a few seconds after it was shown. */
async function send(
  values: Record<string, string | File | string[]>,
  address = `10.0.0.${++turn}`,
  route = 'send',
): Promise<{ state: string; text?: string; token?: string; values?: Record<string, string[]> }> {
  const form = new FormData();
  const trap = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 5000);
  const html = trapHtml('form');
  trap.mockRestore();
  for (const [, name, value] of html.matchAll(/name="(stamp|check)" value="([^"]*)"/g)) form.set(name, value);
  form.set('form', 'oferta');
  for (const [name, value] of Object.entries(values)) for (const item of [value].flat()) form.append(name, item);
  const url = new URL(`http://localhost:4321/pressa/forms/${route}`);
  const response = await pluginRoute(`forms/${route}`)!({
    request: new Request(url, {
      method: 'POST',
      body: form,
      headers: { Accept: 'application/json', Referer: 'http://localhost:4321/contact/' },
    }),
    url,
    user: null,
    address,
    sure: false,
  });
  return response.json();
}
const entries = async () =>
  (await all<{ data: string }>("SELECT data FROM {plugin_records} WHERE plugin = 'forms' AND kind = 'entry' ORDER BY id")).map(
    (row) =>
      Object.fromEntries((JSON.parse(row.data).values as { label: string }[]).map((item) => [item.label, item])) as Record<string, any>,
  );
const attached = (): string[] => {
  const place = path.join(dataDir(), 'uploads/private/forms');
  return existsSync(place) ? readdirSync(place) : [];
};
const cv = (name = 'cv.pdf', size = 10): File => new File([Buffer.alloc(size, 'a')], name);
let admin: User;
beforeEach(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
  sent.length = 0;
  rmSync(path.join(dataDir(), 'uploads/private/forms'), { recursive: true, force: true });
  await setOption('admin_email', 'office@example.com');
  await setOption('active_plugins', ['forms']);
  await setOption('plugin_forms', {
    forms: [
      {
        title: 'Oferta',
        slug: 'oferta',
        recipient: '',
        button: '',
        thanks: 'Dzięki',
        save: true,
        confirm: true,
        confirm_text: 'Odezwiemy się.',
        routes: [{ field: 'temat', value: 'praca', recipient: 'jobs@example.com' }],
        inputs: INPUTS,
      },
    ],
    keep_days: 30,
  });
  stopPlugin('forms');
  syncPlugins();
  addFilter('mail.transport', transport, 10, 'test');
});
afterEach(async () => {
  removeFilter('mail.transport', transport);
  await setOption('active_plugins', []);
  syncPlugins();
});

it('asks only for what applies and works out the sum itself', async () => {
  expect(await send({ f0: 'ola@example.com', f1: 'Wycena', f3: '3', f4: 'Ciepły', f5: '1', f6: 'Tak' })).toEqual({ state: 'ok' });
  const [entry] = await entries();
  expect(Object.keys(entry)).toEqual(['E-mail', 'Temat', 'Okna', 'Montaż', 'Razem', 'Zgoda', 'Podpis']);
  expect(entry.Razem.value).toBe('451,50 zł');
  expect(entry.Zgoda).toMatchObject({ value: 'Tak', consent: 'Zgadzam się na kontakt.', version: expect.stringMatching(/^[0-9a-f]{8}$/) });
  await vi.waitFor(() => expect(sent.map((message) => message.to).sort()).toEqual(['office@example.com', 'ola@example.com']));
  // The two messages go out side by side, in any order.
  const confirmation = sent.find((message) => message.to === 'ola@example.com')!;
  expect(confirmation.html).toContain('Odezwiemy się.');
  expect(confirmation.html).not.toContain('Wycena');
});
it('keeps an attachment out of reach and sends the message to the right person', async () => {
  expect(await send({ f0: 'jan@example.com', f1: 'Praca', f2: cv(), f3: '9', f6: 'Tak' })).toEqual({ state: 'ok' });
  const [entry] = await entries();
  expect(entry.CV.value).toBe('cv.pdf');
  expect(entry.Okna).toBeUndefined();
  expect(attached()).toEqual([entry.CV.file]);
  await vi.waitFor(() => expect(sent.map((message) => message.to)).toContain('jobs@example.com'));
  const url = new URL(`http://localhost:4321/pressa/forms/file?entry=1&name=${entry.CV.file}`);
  const get = (user: User | null) => pluginRoute('forms/file')!({ request: new Request(url), url, user, address: '', sure: true });
  expect((await get(null)).status).toBe(403);
  const file = await get(admin);
  expect([file.status, file.headers.get('content-type'), (await file.text()).length]).toEqual([200, 'application/octet-stream', 10]);
  await doAction('personal.erase', 'jan@example.com', () => undefined);
  expect([await entries(), attached()]).toEqual([[], []]);
});
it('refuses what is missing, wrong or too big, and says which field', async () => {
  const base = { f0: 'a@example.com', f1: 'Praca', f2: cv(), f6: 'Tak' };
  const cases: [object, string][] = [
    [{ f2: '' }, 'CV'],
    [{ f6: '' }, 'Zgoda'],
    [{ f0: 'nope' }, 'E-mail'],
    [{ f1: 'Inny' }, 'Temat'],
    [{ f2: cv('a.exe') }, 'rodzaju'],
    [{ f2: cv('a.html') }, 'rodzaju'],
    [{ f2: cv('a.pdf', 1048577) }, 'za duży'],
  ];
  for (const [change, words] of cases) expect((await send({ ...base, ...change })).text, words).toContain(words);
  expect([await entries(), attached(), sent]).toEqual([[], [], []]);
});
it('takes a form sent twice by an impatient hand once', async () => {
  const values = { f0: 'ola@example.com', f1: 'Wycena', f3: '2', f4: 'Zwykły', f6: '1' };
  const [one, two] = await Promise.all([send(values, '10.9.9.9'), send(values, '10.9.9.9')]);
  const three = await send(values, '10.9.9.9');
  expect([one.state, two.state, three.state]).toEqual(['ok', 'ok', 'ok']);
  expect(await entries()).toHaveLength(1);
  await send({ ...values, f3: '3' }, '10.9.9.9');
  await send(values, '10.9.9.8');
  expect(await entries()).toHaveLength(3);
});
it('keeps what people have sent when the mail does not work', async () => {
  const broken = () => ({
    name: 'broken',
    send: async () => {
      throw Object.assign(new Error('off'), { code: 'ECONNREFUSED' });
    },
  });
  addFilter('mail.transport', broken, 20, 'broken');
  expect((await send({ f0: 'ola@example.com', f1: 'Wycena', f3: '2', f4: 'Zwykły', f6: '1' })).state).toBe('ok');
  expect(await entries()).toHaveLength(1);
  await vi.waitFor(async () =>
    expect((await all<{ status: string }>('SELECT status FROM {mail_log}')).every((row) => row.status === 'retry')).toBe(true),
  );
  removeFilter('mail.transport', broken);
});
it('stops a flood from one address', async () => {
  const values = { f0: 'a@example.com', f1: 'Wycena', f6: 'Tak' };
  for (let index = 0; index < 5; index++) expect((await send({ ...values, f3: String(index + 1) }, '10.9.9.9')).state).toBe('ok');
  expect((await send({ ...values, f3: '6' }, '10.9.9.9')).state).toBe('error');
});
it('shows the form without telling who gets the message', async () => {
  const html = await renderBlocks('<div data-block="form" data-attrs="{&quot;form&quot;:&quot;oferta&quot;}"></div>', null);
  expect(html).toContain('enctype="multipart/form-data"');
  expect(html).not.toContain('jobs@example.com');
  expect(html).toContain('>Ciepły</option>');
});
it('follows conditions through several fields and ignores broken ones', () => {
  const fields = [
    input('A', 'text'),
    input('B', 'text', { show_if: 'a', show_value: 'tak' }),
    input('C', 'text', { show_if: 'b' }),
    input('D', 'text', { show_if: 'nothing' }),
    input('E', 'text', { show_if: 'f' }),
    input('F', 'text'),
  ];
  expect(visible(fields, { a: ['TAK'], b: ['x'] })).toEqual([true, true, true, true, true, true]);
  expect(visible(fields, { a: ['nie'], b: ['x'] })).toEqual([true, false, false, true, true, true]);
  expect(keyOf({ label: 'Liczba okien (szt.)' })).toBe('liczba_okien_szt');
});
it('counts formulas and nothing else', () => {
  const known = { metry: 10.5, stawka: 3 };
  for (const [formula, value] of [
    ['metry * stawka', 31.5],
    ['2 + 3 * 4', 14],
    ['(2+3)*4', 20],
    ['-stawka + 5', 2],
    ['min(metry; 4) + max(1; 2)', 6],
    ['round(10 / 3; 2)', 3.33],
    ['1,5 * 2', 3],
  ] as const)
    expect(calculate(formula, known), formula).toBeCloseTo(value, 6);
  for (const formula of ['', 'metry stawka', 'brak * 2', '5 / 0', 'constructor', 'metry.toString()', '(1', 'min(1', '1 +'])
    expect(calculate(formula, known), formula).toBeNaN();
  expect(
    numbers([input('X', 'checkboxes', { options: 'a = 1\nb = 2,5\nc' }), input('S', 'calc', { formula: 'x * 2' })], { x: ['a', 'b'] }).s,
  ).toBe(7);
  expect([sumText(1234.5, 'zł', 'pl'), sumText(NaN, 'zł', 'pl')]).toEqual([expect.stringMatching(/^1.?234,50 zł$/), '']);
});
it('writes a sheet in which no answer becomes a formula', () => {
  const text = toCsv([
    {
      at: '2026-01-02T10:00:00Z',
      values: [
        { label: 'A', value: '=1+1' },
        { label: 'B', value: 'x "y"' },
      ],
    },
    {
      at: '2026-01-02T10:00:00Z',
      values: [
        { label: 'C', value: '-5' },
        { label: 'B', value: '+48 600 700 800' },
      ],
    },
  ]);
  const [head, one, two] = text.replace('\ufeff', '').split('\r\n');
  expect(head).toBe('"Data","A","B","C"');
  expect(one).toContain('"\'=1+1","x ""y""",""');
  expect(two).toContain('"","+48 600 700 800","-5"');
});
it('notices that messages do not get through', async () => {
  const log = (status: string, minutes: number, attempts = 1) => {
    const at = new Date(Date.now() - minutes * 6e4).toISOString();
    return insert('mail_log', {
      recipient: 'a',
      subject: 's',
      status,
      error: status === 'sent' ? '' : 'refused',
      body: '',
      attempts,
      created_at: at,
      updated_at: at,
    });
  };
  expect(await mailTrouble()).toBe('');
  await log('sent', 50);
  await log('failed', 40);
  expect(await mailTrouble()).toBe('');
  await log('failed', 30);
  expect(await mailTrouble()).toBe('refused');
  await log('sent', 10);
  expect(await mailTrouble()).toBe('');
});

it('keeps a started form behind a link and forgets it once the form is sent', async () => {
  const { token } = await send({ step: 'save', f0: 'ola@example.com', f1: 'Wycena', f3: '3', f6: 'Tak', f7: 'Ola' }, '10.1.0.1', 'draft');
  expect(token).toMatch(/^[0-9a-f]{48}$/);
  expect(JSON.stringify(await all("SELECT ref, data FROM {plugin_records} WHERE kind = 'draft'"))).not.toContain(token);
  // A consent and a signature belong to the moment of sending.
  expect((await send({ step: 'read', draft: token! }, '10.1.0.2', 'draft')).values).toEqual({
    e_mail: ['ola@example.com'],
    temat: ['Wycena'],
    okna: ['3'],
    montaz: [],
  });
  expect((await send({ step: 'save', draft: token!, f0: 'ola@example.com', f3: '4' }, '10.1.0.1', 'draft')).token).toBe(token);
  expect((await send({ step: 'mail', draft: token!, to: 'ola@example.com' }, '10.1.0.1', 'draft')).state).toBe('ok');
  expect(sent[0]).toMatchObject({ to: 'ola@example.com', html: expect.stringContaining(`/contact/#form-oferta-draft-${token}`) });
  expect((await send({ step: 'mail', draft: token!, to: 'no' }, '10.1.0.1', 'draft')).state).toBe('error');
  expect((await send({ draft: token!, f0: 'ola@example.com', f1: 'Wycena', f6: 'Tak' })).state).toBe('ok');
  expect((await send({ step: 'read', draft: token! }, '10.1.0.2', 'draft')).state).toBe('error');
  for (let round = 0; round < 10; round++) await send({ step: 'save', f0: 'jan@example.com' }, '10.1.0.9', 'draft');
  expect((await send({ step: 'save' }, '10.1.0.9', 'draft')).state).toBe('error');
  const removed: number[] = [];
  await doAction('personal.erase', 'jan@example.com', (count) => removed.push(count));
  expect(removed).toEqual([10]);
});
it('stores a drawn signature as a picture and refuses anything else', async () => {
  const base = { f0: 'ola@example.com', f1: 'Wycena', f6: 'Tak', f7: 'Ola Nowak' };
  expect((await send({ ...base, 'f7-drawn': 'data:image/svg+xml;base64,PHN2Zz4=' })).state).toBe('error');
  expect((await send({ ...base, 'f7-drawn': `data:image/png;base64,${Buffer.from('<script>').toString('base64')}` })).state).toBe('error');
  expect(
    (
      await send({
        ...base,
        'f7-drawn': `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]).toString('base64')}`,
      })
    ).state,
  ).toBe('ok');
  const [entry] = await entries();
  expect(entry.Podpis).toMatchObject({ value: 'Ola Nowak', signature: true, file: expect.stringMatching(/^[0-9a-f]{32}\.png$/) });
});
it('holds a suspicious entry without telling anybody, and announces it once it is let through', async () => {
  expect((await send({ f0: 'ola@example.com', f1: 'Praca', f2: cv(), f6: 'Tak', website_confirm: 'x' })).state).toBe('ok');
  expect(await entries()).toEqual([]);
  expect(attached()).toEqual([]);
  expect(sent).toEqual([]);
  const screen = screens().find((item) => item.slug === 'entries')!;
  const context = { url: new URL('http://localhost/admin'), user: admin, params: new URLSearchParams('list=held') };
  expect(await screen.render(context)).toContain('Wypełnione ukryte pole');
  const [{ id }] = await all<{ id: number }>("SELECT id FROM {plugin_records} WHERE kind = 'held'");
  const form = new FormData();
  form.set('id', String(id));
  await screen.actions!.release(form, context);
  expect((await entries())[0]['E-mail'].value).toBe('ola@example.com');
  await vi.waitFor(() => expect(sent.map((message) => message.to).sort()).toEqual(['jobs@example.com', 'ola@example.com']));
  await screen.actions!.spam(form, context);
  expect(await entries()).toEqual([]);
  await expect(screen.actions!.spam(form, context)).rejects.toThrow();
});
