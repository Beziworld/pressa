import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cookiesOf } from '../plugins/consent/cookies.ts';
import { address, deliver, findIssue, issues, planIssue, resume, takeReport, welcome } from '../plugins/newsletter/issues.ts';
import { findPerson } from '../plugins/newsletter/people.ts';
import { snippets } from '../plugins/insert-code/snippets.ts';
import { fit } from '../plugins/social/networks.ts';
import { extraOf, findTicket, keepFile, markOf as ticketMark, openTicket, ticketBy, type Ticket } from '../plugins/support/model.ts';
import { trapHtml } from '../src/core/antispam.ts';
import { all, count, dataDir, get, insert, now, run } from '../src/core/db.ts';
import { answer as mcp } from '../src/core/mcp.ts';
import { putSums } from '../plugins/stats/store.ts';
import { readFields, secret } from '../src/core/fields.ts';
import { tell, watchHappenings } from '../src/core/happenings.ts';
import { blockTypes, renderBlock } from '../src/core/blocks.ts';
import { addFilter, applyFilters, doAction, removeOwner, type PageContext } from '../src/core/hooks.ts';
import type { SiteQuery } from '../src/core/query.ts';
import type { Message } from '../src/core/mail.ts';
import { noticesFor } from '../src/core/notices.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { runOutbox } from '../src/core/outbox.ts';
import { version } from '../src/core/page-cache.ts';
import { runJobs } from '../src/core/queue.ts';
import { runNow } from '../src/core/schedule.ts';
import { apiFor, pluginRoute, plugins, screens, stopPlugin, syncPlugins, togglePlugin, updateTables } from '../src/core/plugins.ts';
import { findPost, link, savePost, type Post } from '../src/core/posts.ts';
import type { User } from '../src/core/users.ts';
import { parseForm } from '../src/core/util.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

const MINE = [
  'forms',
  'newsletter',
  'support',
  'consent',
  'tracking',
  'webhooks',
  'messengers',
  'crm',
  'social',
  'stats',
  'insert-code',
  'google-place',
  'shop',
];
const sent: Message[] = [];
interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
  raw: string;
}
let calls: Call[] = [];
let answer: (call: Call) => { status?: number; body?: unknown } = () => ({});
let boss: User;
beforeEach(async () => {
  await freshSite();
  for (const slug of MINE) stopPlugin(slug);
  await setOption('active_plugins', []);
  await setOption('site_url', 'https://example.com');
  await setOption('admin_email', 'office@example.com');
  boss = await account('boss', 'administrator');
  sent.length = 0;
  calls = [];
  answer = () => ({});
  addFilter('mail.transport', () => ({ name: 'test', send: async (message) => void sent.push(message) }), 10, 'test');
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const raw = init.body instanceof URLSearchParams ? init.body.toString() : String(init.body ?? '');
    let body: any = raw;
    try {
      body = JSON.parse(raw);
    } catch {
      if (init.body instanceof URLSearchParams) body = Object.fromEntries(init.body);
    }
    const one = { url: String(url), method: init.method ?? 'GET', headers: Object.fromEntries(new Headers(init.headers)), raw, body };
    calls.push(one);
    const result = answer(one);
    return new Response(result.body === undefined ? '' : JSON.stringify(result.body), { status: result.status ?? 200 });
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
async function start(slug: string, settings: Record<string, unknown> = {}): Promise<void> {
  stopPlugin(slug);
  await setOption(`plugin_${slug}`, settings);
  await togglePlugin(slug, true);
}
const formOf = (fields: Record<string, string | string[] | File>): FormData => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) form.append(name, one);
  return form;
};
const screenOf = (plugin: string, slug: string) => screens().find((item) => item.plugin === plugin && item.slug === slug)!;
const context = (query = '', user = boss) => {
  const url = new URL(`http://localhost/admin/x/a/b?${query}`);
  return { url, user, params: url.searchParams };
};
const act = async (plugin: string, slug: string, action: string, fields: Record<string, string | string[] | File> = {}, user = boss) =>
  screenOf(plugin, slug).actions![action](formOf(fields), context('', user));
const show = async (plugin: string, slug: string, query = '', user = boss): Promise<string> =>
  String(await screenOf(plugin, slug).render(context(query, user)));
const settle = (): Promise<void> => new Promise((done) => void setTimeout(done, 40));
const deliverOut = (): Promise<number> => runOutbox(Date.now() + 1000);
const trap = (purpose: string): Record<string, string> => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 5000);
  const html = trapHtml(purpose);
  clock.mockRestore();
  return Object.fromEntries([...html.matchAll(/name="(stamp|check)" value="([^"]*)"/g)].map((match) => [match[1], match[2]]));
};
let turn = 0;
async function call(
  key: string,
  options: {
    fields?: Record<string, string | string[] | File>;
    query?: string;
    method?: string;
    user?: User | null;
    sure?: boolean;
    headers?: Record<string, string>;
    address?: string;
  } = {},
): Promise<Response> {
  const url = new URL(`https://example.com/pressa/${key}${options.query ?? ''}`);
  const method = options.method ?? (options.fields ? 'POST' : 'GET');
  return pluginRoute(key)!({
    request: new Request(url, { method, headers: options.headers, ...(method === 'POST' ? { body: formOf(options.fields ?? {}) } : {}) }),
    url,
    user: options.user ?? null,
    address: options.address ?? `10.2.0.${++turn}`,
    sure: options.sure ?? false,
  });
}
/** Runs work as if a visitor with these cookies had asked for a page. */
const visit = <T>(cookie: string, work: () => Promise<T>, address = '9.9.9.9', headers: Record<string, string> = {}): Promise<T> =>
  duringVisit(
    {
      request: new Request('https://example.com/a/', { headers: { cookie, 'user-agent': 'Test', ...headers } }),
      url: new URL('https://example.com/a/'),
      user: null,
      address,
    } as Parameters<typeof duringVisit>[0],
    work,
  ) as Promise<T>;
const field = (label: string, type: string, more = {}) => ({ label, type, required: false, options: '', ...more });
const contact = (more = {}) => ({
  title: 'Kontakt',
  slug: 'kontakt',
  recipient: '',
  button: '',
  save: true,
  inputs: [field('E-mail', 'email', { required: true }), field('Treść', 'textarea')],
  ...more,
});
const sendForm = async (fields: Record<string, string | string[] | File>, more: Parameters<typeof call>[1] = {}) =>
  (
    await call('forms/send', {
      fields: { ...trap('form'), form: 'kontakt', ...fields },
      headers: { accept: 'application/json', referer: 'https://example.com/contact/' },
      ...more,
    })
  ).json() as Promise<any>;
const person = async (email: string, more = {}): Promise<number> => {
  const id = await insert('nl_people', {
    email,
    name: '',
    status: 'active',
    track: 0,
    hour: null,
    language: 'pl',
    source: '',
    consent: '{}',
    misses: 0,
    asked_at: null,
    confirmed_at: now(),
    left_at: null,
    created_at: now(),
    ...more,
  });
  await insert('nl_links', { person_id: id, list_id: 1, joined_at: now() });
  return id;
};
const letterPost = (more = {}) =>
  savePost({ type: 'newsletter', status: 'draft', title: 'Nowości', content: '<p>Cześć <a href="https://x.pl/a">zobacz</a></p>', ...more });
const plan = { lists: [1], best: false, share: 0, hours: 1, preview: '' };
const ticket = async (more = {}): Promise<Ticket> =>
  (
    await openTicket({
      key: `t${++turn}`,
      subject: 'Faktura',
      name: 'Ola',
      email: 'ola@example.org',
      language: 'pl',
      origin: 'form',
      text: 'Proszę',
      ...more,
    })
  ).ticket;

/** An order written straight into the tables, as the shop leaves it. */
async function shopOrder(more: Record<string, unknown> = {}, product: number | null = null): Promise<number> {
  const id = await insert('shop_orders', {
    number: String(++turn),
    token: `t${turn}`,
    place_key: `p${turn}`,
    status: 'done',
    email: 'ola@example.com',
    currency: 'PLN',
    items_total: 10000,
    shipping_total: 2000,
    total: 12000,
    payment: '',
    shipping: '',
    data: '{}',
    visitor: '',
    created_at: now(),
    updated_at: now(),
    ...more,
  });
  await insert('shop_lines', {
    order_id: id,
    post_id: product,
    name: 'Kubek',
    sku: 'K-1',
    quantity: 2,
    price: 5000,
    total: 10000,
    rate: '23',
    counted: 0,
  });
  return id;
}
describe('a consent taken back', () => {
  it('names every cookie that measuring leaves, and nothing else', () => {
    const jar = ['measure_ok', '_ga', '_ga_ABC', '_gid', '_gat_x', '_gcl_au', '_fbp', '_fbc', 'pressa_session', 'cart'];
    expect(cookiesOf('statistics', jar)).toEqual(['_ga', '_ga_ABC', '_gid', '_gat_x']);
    expect(cookiesOf('marketing', jar)).toEqual(['_gcl_au', '_fbp', '_fbc']);
    expect(cookiesOf('media', jar)).toEqual([]);
  });
});
describe('consents', () => {
  const save = async (choices: Record<string, boolean>, id = crypto.randomUUID()): Promise<void> => {
    const version = /data-version="(\w+)"/.exec(await applyFilters('footer', '', {} as PageContext))![1];
    const url = new URL('https://example.com/pressa/consent/save');
    await pluginRoute('consent/save')!({
      request: new Request(url, { method: 'POST', body: JSON.stringify({ id, version, choices }) }),
      url,
      user: null,
      address: '1.1.1.1',
      sure: false,
    });
  };
  it('show how many people agree, and go out as a file only after the password', async () => {
    await start('consent');
    expect(await show('consent', 'log')).not.toContain('%');
    await save({ statistics: true, marketing: true, media: true });
    await save({ statistics: true, marketing: false, media: false });
    await save({ statistics: false, marketing: false, media: false });
    await save({ statistics: false, marketing: false, media: false });
    const html = await show('consent', 'log');
    expect(
      [...html.matchAll(/<tr><td>([^<]*)<\/td><td class="num">(\d+)<\/td><td class="num">(\d+)%/g)].map((row) => row.slice(1).join(' ')),
    ).toEqual([
      'Statystyki 2 50',
      'Marketing 1 25',
      'Filmy i mapy z innych witryn 1 25',
      'Zgoda na wszystko 1 25',
      'Odmowa wszystkiego 2 50',
    ]);
    expect((await call('consent/export', { user: await account('editor', 'editor'), sure: true })).status).toBe(404);
    expect((await call('consent/export', { user: boss })).headers.get('location')).toContain('/admin/sure');
    const file = await (await call('consent/export', { user: boss, sure: true })).text();
    expect(file.trim().split('\r\n')).toHaveLength(5);
    expect(file).toContain('"tak","nie","nie"');
  });
  it('put what the scan found into a table for visitors, with the words of the owner', async () => {
    await start('consent', {
      cookies: [
        { name: '_ga', owner: 'Google', purpose: 'Liczenie wejść', time: '13 miesięcy' },
        { name: 'bok', owner: '<b>', purpose: '', time: '' },
      ],
    });
    expect(await renderBlock('cookie-table', {}, null)).toContain('Ta witryna');
    const seen = { hosts: {}, traces: { _ga: ['/'], _fbp: ['/'], mine: ['/'] }, days: { _fbp: 90, mine: 0 } };
    await act('consent', 'scan', 'scan', {
      findings: JSON.stringify({ none: { hosts: {}, traces: {} }, all: seen, before: ['mine'], pages: 1 }),
    });
    const html = await renderBlock('cookie-table', {}, null);
    expect(html).toContain('<td><code>_ga</code></td><td>Google</td><td>Liczenie wejść</td><td>13 miesięcy</td>');
    expect(html).toContain('<td><code>_fbp</code></td><td>Meta (Facebook)</td><td>Marketing</td><td>Miesiące: 3</td>');
    expect(html).toContain('<td>&lt;b&gt;</td>');
    expect(html).not.toContain('mine');
  });
  it('say in a known place that the signal of the browser is kept', async () => {
    await start('consent');
    const ask = (path: string) => applyFilters('request', null, new URL(path, 'https://example.com'));
    expect(await (await ask('/.well-known/gpc.json'))!.json()).toEqual({ gpc: true });
    expect(await ask('/')).toBeNull();
    expect(await applyFilters('footer', '', {} as PageContext)).toContain(' data-gpc');
    await setOption('plugin_consent' as never, { gpc: false } as never);
    expect(await ask('/.well-known/gpc.json')).toBeNull();
    expect(await applyFilters('footer', '', {} as PageContext)).not.toContain(' data-gpc ');
  });
  it('let code with two purposes start with either of them, and nothing with an unknown one', async () => {
    await start('consent');
    const gate = (purpose: string) => applyFilters('consent:gate' as never, '<i></i>' as never, purpose as never);
    expect(await gate('statistics marketing')).toBe('<template data-consent="statistics marketing"><i></i></template>');
    expect([await gate('statistics x'), await gate('')]).toEqual(['<i></i>', '<i></i>']);
  });
});
describe('measuring of the shop', () => {
  const footer = async (path: string, post: Post, cookie = ''): Promise<string> => {
    const url = new URL(`https://example.com${path}`);
    const query = {
      kind: 'page',
      title: '',
      path,
      root: false,
      page: 1,
      result: { posts: [], total: 0, pages: 0, page: 1 },
      post,
    } as SiteQuery;
    const page = { context: { url, query }, options: {} };
    return duringVisit({ request: new Request(url, { headers: { cookie } }), url, user: null, address: '1.1.1.1', page }, () =>
      applyFilters('footer', '', page.context),
    );
  };
  const measured = (html: string): any => {
    const found = /data-measure="([^"]*)"/.exec(html);
    return found && JSON.parse(found[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
  };
  it('refuses everything to Google until the visitor answers', async () => {
    await start('tracking', { ga: 'G-1', gtm: 'GTM-1' });
    const post = await savePost({ type: 'page', status: 'publish', title: 'A' });
    expect(await footer('/a/', post)).toBe('');
    await start('consent');
    const wait = await footer('/a/', post);
    const plain = wait.replace(/<template[\s\S]*?<\/template>/g, '');
    expect(plain).toContain(
      "gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied'",
    );
    expect(plain).not.toContain('googletagmanager.com');
    expect(wait).toMatch(/<template data-consent="statistics marketing"><script>dataLayer.push[^]*gtm\.js/);
    await start('tracking', { ga: 'G-1', before: 'early' });
    const early = (await footer('/a/', post)).replace(/<template[\s\S]*?<\/template>/g, '');
    expect(early.indexOf("'default'")).toBeLessThan(early.indexOf('gtag/js?id=G-1'));
    expect(early).not.toContain("document.cookie='measure_ok");
  });
  it('tells what is looked at, put into the basket, ordered and bought', async () => {
    await setOption('active_plugins', ['consent']);
    await start('shop');
    await start('tracking', { ga: 'G-1', pixel: '5', pixel_token: encrypt('t') });
    const product = await savePost(
      {
        type: 'product',
        status: 'publish',
        title: 'Kubek "A"',
        meta: { shop_kind: 'simple', shop_rate: '23', shop_price: '50', shop_sku: 'K-1' },
      },
      undefined,
      boss.id,
    );
    const item = await get<{ id: number; price: number }>('SELECT id, price FROM {shop_items}');
    expect(item!.price).toBe(5000);
    const seen = measured(await footer('/kubek/', product));
    const mug = { item_id: 'K-1', item_name: 'Kubek "A"', price: 50, quantity: 1 };
    expect(seen).toEqual({
      event: { name: 'view_item', params: { currency: 'PLN', value: 50, items: [mug] } },
      things: { [item!.id]: mug },
    });
    const settings = option('plugin_shop' as never, {} as never) as Record<string, number>;
    const checkout = (await findPost(settings.checkout_page))!;
    expect(measured(await footer('/zamowienie/', checkout))).toBeNull();
    const form = new FormData();
    form.set('item', String(item!.id));
    form.set('quantity', '3');
    const url = new URL('https://example.com/pressa/shop/add');
    const added = await pluginRoute('shop/add')!({
      request: new Request(url, { method: 'POST', body: form }),
      url,
      user: null,
      address: '1.1.1.1',
      sure: false,
    });
    const cookie = added.headers
      .getSetCookie()
      .map((one) => one.split(';')[0])
      .join('; ');
    expect(measured(await footer('/zamowienie/', checkout, cookie)).event).toEqual({
      name: 'begin_checkout',
      params: { currency: 'PLN', value: 150, items: [{ ...mug, quantity: 3 }] },
    });
    // The page of an order speaks only once the money is there, or when it comes in another way.
    const token = 'a'.repeat(40);
    const digest = createHash('sha256').update(token).digest('hex');
    const id = await shopOrder({ token: digest, number: '2026/1', payment: 'p24', status: 'new' });
    expect(measured(await footer(`/zamowienie/?order=${token}`, checkout))).toBeNull();
    await run('UPDATE {shop_orders} SET paid_at = ? WHERE id = ?', now(), id);
    const html = await footer(`/zamowienie/?order=${token}`, checkout);
    expect(measured(html).event).toMatchObject({
      name: 'purchase',
      params: { transaction_id: '2026/1', value: 120, items: [{ item_id: 'K-1', quantity: 2, price: 50 }] },
    });
    expect(html).toContain('&quot;server&quot;:[&quot;meta&quot;]');
  });
  it('takes a refund back in Analytics, only for people it has counted', async () => {
    await setOption('active_plugins', ['consent']);
    await start('tracking', { ga: 'G-1', ga_secret: encrypt('s'), pixel: '5', pixel_token: encrypt('t') });
    const order = { id: 3, number: '2026/3', email: 'a@b.pl', total: 20, currency: 'PLN', customer: {}, paid_at: now(), items: [] };
    await visit('measure_ok=statistics; _ga=GA1.1.1.2', () => tell('order.created', order));
    await tell('order.refunded', order);
    await tell('order.refunded', order);
    await tell('order.refunded', { ...order, id: 4 });
    await deliverOut();
    expect(calls.map((one) => one.body.events[0].name)).toEqual(['purchase', 'refund']);
    expect(calls[1].body).toMatchObject({
      client_id: '1.2',
      consent: { ad_user_data: 'DENIED' },
      events: [{ params: { transaction_id: '2026/3', value: 20 } }],
    });
  });
});
describe('own code', () => {
  const page = (path: string, query: Partial<SiteQuery> = {}): PageContext => ({
    url: new URL(`https://example.com${path}`),
    query: { kind: 'page', root: false, page: 1, ...query } as SiteQuery,
  });
  const make = (more: Record<string, string | string[]> = {}, user = boss) =>
    act(
      'insert-code',
      'snippets',
      'save',
      { name: 'Czat', state: 'on', place: 'footer', purpose: '', code: '<b>chat</b>', where: 'all', who: 'all', ...more },
      user,
    );
  it('appears only where, when and to whom it is meant', async () => {
    await start('insert-code');
    await make({ where: 'only', paths: '/sklep/*', kinds: ['front'] });
    const shown = async (context: PageContext) => (await applyFilters('footer', '', context)).includes('chat');
    expect([
      await shown(page('/sklep/kubek/')),
      await shown(page('/o-nas/')),
      await shown(page('/', { root: true, kind: 'front' })),
    ]).toEqual([true, false, true]);
    const [{ id }] = snippets();
    await make({ id, where: 'except', paths: '/sklep/*' });
    expect([await shown(page('/sklep/kubek/')), await shown(page('/o-nas/'))]).toEqual([false, true]);
    await make({ id, from: '2999-01-01' });
    expect(await shown(page('/'))).toBe(false);
    await make({ id, state: 'trial' });
    expect(await shown(page('/'))).toBe(false);
    const url = new URL('https://example.com/');
    expect(await duringVisit({ request: new Request(url), url, user: boss, address: '' }, () => shown(page('/')))).toBe(true);
    await make({ id, who: 'in' });
    expect(await shown(page('/'))).toBe(false);
  });
  it('is checked before it is saved', async () => {
    await start('insert-code');
    for (const [wrong, words] of [
      [{ name: '' }, 'nazwę'],
      [{ code: ' ' }, 'kod'],
      [{ where: 'only' }, 'adres'],
      [{ where: 'only', paths: 'sklep' }, 'ukośnika'],
      [{ from: '2026-02-02', to: '2026-02-01' }, 'wcześniejszy'],
      [{ id: 'x' }, 'Nie ma'],
    ] as const)
      await expect(make(wrong)).rejects.toThrow(words);
    expect(screenOf('insert-code', 'snippets').capability).toBe('manage_plugins');
    expect(await show('insert-code', 'snippets')).toContain('Nie ma jeszcze fragmentów');
  });
  it('keeps earlier versions and brings each of them back, also a removed one', async () => {
    await start('insert-code');
    await make({ code: '<i>one</i>' });
    const [{ id }] = snippets();
    await make({ id, code: '<i>two</i>' });
    const html = await show('insert-code', 'snippets', `id=${id}`);
    expect(html).toContain('&lt;i&gt;one&lt;/i&gt;');
    await act('insert-code', 'snippets', 'restore', { version: /name="version" value="(\d+)"/.exec(html)![1] });
    expect(snippets()[0].code).toBe('<i>one</i>');
    await act('insert-code', 'snippets', 'remove', { id });
    expect(snippets()).toEqual([]);
    const bin = await show('insert-code', 'snippets');
    await act('insert-code', 'snippets', 'restore', { version: /name="version" value="(\d+)"/.exec(bin)![1] });
    expect(snippets()[0]).toMatchObject({ id, code: '<i>one</i>' });
  });
  it('says when it follows people without asking them', async () => {
    await start('insert-code');
    const notice = (): string => noticesFor(boss).find((one) => one.plugin === 'insert-code')?.text ?? '';
    await make();
    expect(notice()).toBe('');
    await make({ name: 'Statystyki', purpose: 'statistics' });
    expect(notice()).toContain('Zgody odwiedzających');
    await start('consent');
    expect(notice()).toBe('');
    expect(await applyFilters('footer', '', page('/'))).toContain('<template data-consent="statistics"><b>chat</b></template>');
  });
});
describe('a form entry let through', () => {
  it('reaches the systems that listen, once', async () => {
    await start('forms', { forms: [contact()] });
    const heard: unknown[] = [];
    const { addAction } = await import('../src/core/hooks.ts');
    addAction('forms:sent', (...args) => void heard.push(args), 10, 'test');
    await sendForm({ f0: 'ola@example.com', f1: 'Hej', website_confirm: 'x' });
    expect(heard).toEqual([]);
    const { id } = (await get("SELECT id FROM {plugin_records} WHERE kind = 'held'"))!;
    await act('forms', 'entries', 'release', { id: String(id) });
    expect(heard).toEqual([
      [
        'Kontakt',
        expect.objectContaining({
          slug: 'kontakt',
          page: '/contact/',
          sender: 'ola@example.com',
          values: [
            expect.objectContaining({ label: 'E-mail', value: 'ola@example.com' }),
            expect.objectContaining({ label: 'Treść', value: 'Hej' }),
          ],
        }),
      ],
    ]);
    await act('forms', 'entries', 'spam', { id: String(id) });
    await act('forms', 'entries', 'release', { id: String(id) });
    expect(heard).toHaveLength(1);
  });
});
describe('forms that end and forms with an inbox', () => {
  const block = (attributes = {}): Promise<string> => renderBlock('form', { form: 'kontakt', ...attributes }, null);
  const list = (query = '', user = boss): Promise<string> => show('forms', 'entries', query, user);
  const kept = async (kind = 'entry') =>
    (await all<{ id: number; data: string }>('SELECT id, data FROM {plugin_records} WHERE kind = ? ORDER BY id', kind)).map((row) => ({
      ...JSON.parse(row.data),
      id: Number(row.id),
    }));
  it('closes after the last place, also when two people take it at once, and opens on demand', async () => {
    await start('forms', { forms: [contact({ limit: 2, closed_text: 'Brak miejsc.' })] });
    expect(await block()).toContain('<form');
    expect(await sendForm({ f0: 'a@example.com' })).toEqual({ state: 'ok' });
    const both = await Promise.all([sendForm({ f0: 'b@example.com' }), sendForm({ f0: 'c@example.com' })]);
    expect(both.map((one) => one.state).sort()).toEqual(['error', 'ok']);
    expect(both.find((one) => one.state === 'error')!.text).toBe('Brak miejsc.');
    expect(await kept()).toHaveLength(2);
    const closed = await block();
    expect(closed).toContain('Brak miejsc.');
    expect(closed).not.toContain('<form');
    expect((await sendForm({ f0: 'd@example.com' })).text).toBe('Brak miejsc.');
    expect(await list()).toContain('Kontakt: przyjęte 2 z 2');
    // A place is free again once an entry is removed by hand.
    await act('forms', 'entries', 'remove', { id: String((await kept())[0].id) });
    expect(await block()).toContain('<form');
    await sendForm({ f0: 'e@example.com' });
    await settle();
    await act('forms', 'entries', 'reset', { form: 'kontakt' });
    expect(await block()).toContain('<form');
  });
  it('keeps a place taken when the entry goes because of its age', async () => {
    await start('forms', { forms: [contact({ limit: 1, keep: 5 }), contact({ title: 'Inny', slug: 'inny' })], keep_days: 100 });
    await sendForm({ f0: 'a@example.com' });
    await sendForm({ f0: 'a@example.com', form: 'inny' });
    await run("UPDATE {plugin_records} SET created_at = ? WHERE kind = 'entry'", new Date(Date.now() - 6 * 864e5).toISOString());
    await runNow('forms/prune');
    await runJobs();
    expect((await kept()).map((row) => row.slug)).toEqual(['inny']);
    expect((await sendForm({ f0: 'b@example.com' })).state).toBe('error');
    await run("UPDATE {plugin_records} SET created_at = ? WHERE kind = 'entry'", new Date(Date.now() - 101 * 864e5).toISOString());
    await runNow('forms/prune');
    await runJobs();
    expect(await kept()).toEqual([]);
  });
  it('takes entries through the last day and not later', async () => {
    const day = (shift: number): string =>
      new Date(Date.now() + shift * 864e5).toLocaleDateString('sv-SE', { timeZone: option('timezone') });
    await start('forms', { forms: [contact({ closes: day(0) })] });
    expect((await sendForm({ f0: 'a@example.com' })).state).toBe('ok');
    await setOption('plugin_forms', { forms: [contact({ closes: day(-1) })] });
    expect(await block()).toContain('nie przyjmuje już zgłoszeń');
    expect((await sendForm({ f0: 'b@example.com' })).state).toBe('error');
    expect(await (await call('forms/draft', { fields: { ...trap('form'), form: 'kontakt', step: 'save', f0: 'x' } })).json()).toMatchObject(
      {
        state: 'error',
      },
    );
    const before = version();
    await runNow('forms/close');
    await runJobs();
    const after = version();
    expect(after).not.toBe(before);
    await runNow('forms/close');
    await runJobs();
    expect(version()).toBe(after);
  });
  it('offers one of several choices with a hint, and takes nothing else', async () => {
    await start('forms', {
      forms: [
        contact({
          prefill: true,
          inputs: [
            field('Rozmiar', 'radio', { required: true, options: 'Mały = 10\nDuży = 20', hint: 'Zmierz <szafę>' }),
            field('Cena', 'calc', { formula: 'rozmiar * 2', unit: 'zł' }),
          ],
        }),
      ],
    });
    const html = await block();
    expect(html.match(/type="radio"[^>]* required/g)).toHaveLength(2);
    expect(html).toContain('aria-describedby="form-kontakt-0-hint"');
    expect(html).toContain('Zmierz &lt;szafę&gt;');
    expect(html).toContain('&quot;prefill&quot;:true');
    expect((await sendForm({ f0: 'Średni' })).text).toContain('Rozmiar');
    expect((await sendForm({})).text).toContain('Rozmiar');
    expect((await sendForm({ f0: 'Duży' })).state).toBe('ok');
    expect((await kept())[0].values[1].value).toBe('40 zł');
  });
  it('leads to a chosen page only while the page is public', async () => {
    const page = await savePost({ type: 'page', status: 'publish', title: 'Dziękujemy' });
    await start('forms', { forms: [contact({ after: page.id })] });
    expect(await sendForm({ f0: 'a@example.com' })).toEqual({ state: 'ok', to: '/dziekujemy/' });
    await savePost({ status: 'draft' }, page.id);
    expect(await sendForm({ f0: 'b@example.com' })).toEqual({ state: 'ok' });
  });
  it('lets the block choose a form from the list', async () => {
    await start('forms', { forms: [contact(), contact({ title: 'Wycena', slug: 'wycena' })] });
    const type = blockTypes().find((one) => one.name === 'form')!;
    expect(type.fields[0]).toMatchObject({ type: 'select', options: { kontakt: 'Kontakt', wycena: 'Wycena' } });
  });
  it('asks for the newsletter only when it works, and signs up only who ticked it', async () => {
    const forms = [
      contact({ inputs: [field('Imię', 'text'), field('E-mail', 'email', { required: true }), field('Chcę listy', 'newsletter')] }),
    ];
    await start('forms', { forms });
    expect(await block()).not.toContain('Chcę listy');
    await start('newsletter');
    expect(await block()).toContain('Chcę listy');
    await sendForm({ f0: 'Ola', f1: 'ola@example.com' });
    expect(await count('SELECT COUNT(*) FROM {nl_people}')).toBe(0);
    await sendForm({ f0: 'Jan', f1: 'jan@example.com', f2: 'Tak' });
    const person = (await get('SELECT * FROM {nl_people}'))!;
    expect(person).toMatchObject({ email: 'jan@example.com', name: 'Jan', status: 'pending', source: '/contact/' });
    expect(JSON.parse(String(person.consent)).text).toBe('Chcę listy');
    await vi.waitFor(() => expect(sent.some((one) => one.to === 'jan@example.com' && one.html.includes('newsletter/confirm'))).toBe(true));
    // What was held signs up only once somebody lets it through.
    await sendForm({ f1: 'ewa@example.com', f2: 'Tak', website_confirm: 'x' });
    expect(await count('SELECT COUNT(*) FROM {nl_people}')).toBe(1);
    await act('forms', 'entries', 'release', { id: String((await kept('held'))[0].id) });
    expect(await count('SELECT COUNT(*) FROM {nl_people}')).toBe(2);
  });
  it('gives an entry a state and a note, and finds it by them', async () => {
    await start('forms', { forms: [contact(), contact({ title: 'Wycena', slug: 'wycena' })] });
    expect(await list()).toContain('Nikt nie wysłał');
    await sendForm({ f0: 'ola@example.com', f1: 'Łódź <b>' });
    await sendForm({ f0: 'jan@example.com', form: 'wycena' });
    const [{ id }] = await kept();
    await act('forms', 'entries', 'note', { id: String(id), state: 'done', note: 'Oddzwonić "jutro"' });
    expect((await kept())[0]).toMatchObject({ state: 'done', note: 'Oddzwonić "jutro"', slug: 'kontakt' });
    await expect(act('forms', 'entries', 'note', { id: String(id), state: 'toString' })).rejects.toThrow('stan');
    await expect(act('forms', 'entries', 'note', { id: '999', state: 'done' })).rejects.toThrow('Nie ma już');
    const names = async (query: string): Promise<string[]> =>
      [...(await list(query)).matchAll(/<strong>([^<]+@[^<]+)<\/strong>/g)].map((one) => one[1]);
    expect(await names('')).toEqual(['jan@example.com', 'ola@example.com']);
    expect(await names('q=lodz')).toEqual(['ola@example.com']);
    expect(await names('q=oddzwonic')).toEqual(['ola@example.com']);
    expect(await names('state=new')).toEqual(['jan@example.com']);
    expect(await names('form=Kontakt')).toEqual(['ola@example.com']);
    expect(await names('q=brak')).toEqual([]);
    const one = await list(`id=${id}`);
    expect(one).toContain('Łódź &lt;b&gt;');
    expect(one).toContain('Oddzwonić &quot;jutro&quot;');
    const reader = await account('reader', 'subscriber');
    const sheet = (user: User) => call('forms/export', { query: '?form=Kontakt', user, sure: true });
    expect((await sheet(reader)).status).toBe(403);
    expect(await (await sheet(boss)).text()).toContain('"Załatwione","Oddzwonić ""jutro"""');
  });
  it('counts how far people get without keeping who they are', async () => {
    const steps = [field('Dane', 'step'), field('E-mail', 'email'), field('Szczegóły', 'step'), field('Opis', 'text')];
    await start('forms', { forms: [contact({ inputs: steps })] });
    const agent = { 'accept-language': 'pl', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0' };
    const step = async (number: string, address: string, headers = agent) =>
      (await call('forms/step', { fields: { form: 'kontakt', step: number }, address, headers })).status;
    expect(await list('list=steps')).toContain('nikt nie zaczął');
    for (const address of ['1.1.1.1', '1.1.1.1', '2.2.2.2']) await step('0', address);
    await step('1', '2.2.2.2');
    for (const wrong of ['9', '-1', 'x', '0.5']) expect(await step(wrong, '3.3.3.3')).toBe(204);
    await step('0', '4.4.4.4', { ...agent, 'user-agent': 'Googlebot/2.1' });
    await sendForm({ f1: 'ola@example.com' });
    const rows = await all('SELECT * FROM {x_forms_steps} ORDER BY step');
    expect(rows.map((row) => [Number(row.step), Number(row.people)])).toEqual([
      [-1, 1],
      [0, 2],
      [1, 1],
    ]);
    expect(JSON.stringify(rows)).not.toContain('2.2.2.2');
    const html = await list('list=steps&days=7');
    expect(html).toMatch(/1\. Dane<\/td><td class="num">2<.*2\. Szczegóły<\/td><td class="num">1<\/td><td class="num">50%/);
  });
});
describe('the profile in Google', () => {
  const MAIN = 'ChIJmain000001';
  const OTHER = 'ChIJother00001';
  const settings = { place: MAIN, branches: [{ name: 'Gdańsk', place: OTHER }], key: encrypt('g-key') };
  const show = async (query: string): Promise<{ status: number; text: string }> => {
    const response = await call('google-place/show', { query });
    return { status: response.status, text: await response.text() };
  };
  const google = (): number => calls.filter((one) => one.url.includes('places.googleapis.com')).length;
  beforeEach(async () => {
    answer = (one) => ({
      body: {
        displayName: { text: one.url.includes(OTHER) ? 'Sklep w Gdańsku' : 'Sklep <główny>' },
        rating: 4.5,
        userRatingCount: one.url.includes(OTHER) ? 7 : 12,
        googleMapsUri: 'https://maps.google.com/?cid=1',
        regularOpeningHours: { weekdayDescriptions: ['poniedziałek: 9-17'] },
      },
    });
    await start('google-place', settings);
  });
  it('leaves a place on the page and never keeps the content there', async () => {
    const html = await visit('', () => renderBlock('google-reviews', { branch: 'gdansk' }, null));
    expect(html).toContain('data-plugin="google-place"');
    expect(html).toContain('gdansk');
    expect(html).toContain(`query_place_id=${OTHER}`);
    expect(html).not.toContain('g-key');
    expect(google()).toBe(0);
    // The editor shows the content at once.
    expect(await renderBlock('google-reviews', {}, null)).toContain('Opinie w Google: 12');
  });
  it('gives each branch or all of them, and asks once for many people', async () => {
    const both = await Promise.all([show('?block=reviews&lang=pl&branch=gdansk&count=3'), show('?block=reviews&lang=pl&branch=gdansk')]);
    expect(both.map((one) => one.text.includes('Opinie w Google: 7'))).toEqual([true, true]);
    expect(google()).toBe(1);
    const all = (await show('?block=hours&lang=pl&branch=all')).text;
    expect(all).toContain('<h3>Sklep &lt;główny&gt;</h3>');
    expect(all).toContain('<h3>Gdańsk</h3>');
    expect(google()).toBe(2);
    expect(calls[0].headers['x-goog-api-key']).toBe('g-key');
  });
  it('shows what it knows while a new version is on its way', async () => {
    await show('?block=reviews&lang=pl');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 36e5);
    let go = (): void => undefined;
    const stub = globalThis.fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      await new Promise<void>((done) => {
        go = done;
      });
      return stub(...args);
    });
    expect((await show('?block=reviews&lang=pl')).text).toContain('Opinie w Google: 12');
    await settle();
    go();
    await settle();
    expect(google()).toBe(2);
    clock.mockRestore();
  });
  it('answers only about its own blocks, and with nothing when Google is silent', async () => {
    expect((await show('?block=constructor&lang=pl')).status).toBe(404);
    expect((await show('?block=reviews&lang=xx')).status).toBe(404);
    answer = () => ({ status: 500 });
    expect((await show('?block=reviews&lang=pl&branch=gdansk')).status).toBe(204);
    await start('google-place', { place: '', key: '' });
    expect(await visit('', () => renderBlock('google-reviews', {}, null))).toBe('');
  });
});
describe('systems that listen', () => {
  const hook = (more = {}) => ({ url: 'https://a.example/in', events: ['form.sent'], secret: '', ...more });
  const news = (): string[] => calls.map((one) => `${new URL(one.url).host} ${one.headers['x-pressa-event'] ?? ''}`.trim());
  it('hear only what they asked for', async () => {
    await start('webhooks', {
      hooks: [
        hook({ only_forms: ['kontakt'] }),
        hook({ url: 'https://b.example/in', events: ['order.status', 'order.created'], only_status: ['paid'], least: 100 }),
        hook({ url: 'https://c.example/in', events: ['post.published'], only_types: ['page'] }),
      ],
    });
    await tell('form.sent', { form: 'Kontakt', form_id: 'kontakt' });
    await tell('form.sent', { form: 'Inny', form_id: 'inny' });
    await tell('order.created', { total: 99 });
    await tell('order.created', { total: 100 });
    await tell('order.status', { total: 500, status: 'shipped' });
    await tell('order.status', { total: 500, status: 'paid' });
    await tell('post.published', { type: 'post' });
    await tell('post.published', { type: 'page' });
    await deliverOut();
    expect(news().sort()).toEqual(['a.example form.sent', 'b.example order.created', 'b.example order.status', 'c.example post.published']);
  });
  it('get a trial message from the panel, signed like every other', async () => {
    await start('webhooks', { hooks: [hook({ secret: encrypt('s3') })] });
    expect(await act('webhooks', 'log', 'test', { hook: '0' })).toContain('a.example');
    expect(calls[0].headers).toMatchObject({ 'x-pressa-event': 'ping', 'x-pressa-signature': expect.any(String) });
    await expect(act('webhooks', 'log', 'test', { hook: '7' })).rejects.toThrow('Nie ma takiego');
    answer = () => ({ status: 500 });
    await expect(act('webhooks', 'log', 'test', { hook: '0' })).rejects.toThrow();
    expect(await show('webhooks', 'log')).toContain('Próba');
    expect(screenOf('webhooks', 'log').capability).toBe('manage_plugins');
    await start('messengers', { channels: [{ name: 'biuro', kind: 'slack', url: encrypt('https://hooks.slack.com/x'), events: [] }] });
    answer = () => ({});
    calls = [];
    expect(await act('messengers', 'channels', 'test', { channel: '0' })).toContain('biuro');
    expect(calls[0].raw).toContain('Powiadomienia działają');
  });
  it('are told about a sign-up, a new account and an alarm in words', async () => {
    const events = ['newsletter.joined', 'user.created', 'alarm.raised', 'order.refunded', 'stock.low', 'booking.cancelled'];
    await start('messengers', { channels: [{ name: 'a', kind: 'slack', url: encrypt('https://hooks.slack.com/x'), events }] });
    await start('webhooks', { hooks: [hook({ events })] });
    watchHappenings();
    await doAction('site:alarm', {
      source: 'backup',
      title: 'Kopie wymagają uwagi',
      text: 'Brak miejsca',
      url: 'https://example.com/admin',
    });
    await settle();
    await deliverOut();
    expect(calls.find((one) => one.url.includes('slack'))!.raw).toContain('Kopie wymagają uwagi');
    expect(calls.find((one) => one.url.includes('a.example'))!.body).toMatchObject({ event: 'alarm.raised', data: { source: 'backup' } });
  });
  it('hear of a part of an order given back, and of a whole one once', async () => {
    await start('messengers', {
      channels: [{ name: 'a', kind: 'slack', url: encrypt('https://hooks.slack.com/x'), events: ['order.refunded'] }],
    });
    watchHappenings();
    const order = { id: 5, number: '5/2026', status: 'paid', email: 'a@example.com', total: 9900, currency: 'PLN', data: {} };
    await doAction('shop:refund', order, { amount: 1500, currency: 'PLN', whole: false });
    await doAction('shop:refund', order, { amount: 9900, currency: 'PLN', whole: true });
    await settle();
    await deliverOut();
    expect(calls).toHaveLength(1);
    expect(calls[0].raw).toContain('5/2026');
    expect(calls[0].raw).toMatch(/15,00/);
  });
  it('keep the secret of each row when another row is taken away', async () => {
    const list: any[] = [
      {
        name: 'hooks',
        label: '',
        type: 'repeater',
        fields: [
          { name: 'url', label: '', type: 'text' },
          { name: 'secret', label: '', type: 'secret' },
        ],
      },
    ];
    const before = {
      hooks: [
        { url: 'a', secret: encrypt('one') },
        { url: 'b', secret: encrypt('two') },
      ],
    };
    const form = formOf({ 'hooks[r1][url]': 'b', 'hooks[r1][secret]': '', 'hooks[r2][url]': 'c', 'hooks[r2][secret]': '' });
    const after = readFields(list, parseForm(form), before) as typeof before;
    expect(after.hooks.map((row) => [row.url, secret(row.secret ?? '')])).toEqual([
      ['b', 'two'],
      ['c', ''],
    ]);
  });
  it('take people of chosen forms to the CRM, with fields where the owner wants them', async () => {
    await start('forms', { forms: [contact(), contact({ title: 'Wycena', slug: 'wycena' })] });
    await start('crm', {
      system: 'hubspot',
      hubspot: encrypt('tok'),
      only: ['wycena'],
      newsletter: true,
      map: [
        { label: 'Budżet', to: 'number', code: 'budget' },
        { label: 'Branża', to: 'own', code: 'industry' },
        { label: 'Kto', to: 'name' },
      ],
    });
    const only = plugins()
      .find((one) => one.slug === 'crm')!
      .settings!.flatMap((group) => group.fields)
      .find((one) => one.name === 'only')!;
    expect(only.options).toEqual({ kontakt: 'Kontakt', wycena: 'Wycena' });
    answer = (one) => ({ body: /upsert/.test(one.url) ? { results: [{ id: '9' }] } : {} });
    const data = { email: 'ola@example.com', fields: { Kto: 'Ola Żak', Budżet: '1 200,50', Branża: 'IT' } };
    await tell('form.sent', { ...data, form: 'Kontakt', form_id: 'kontakt' });
    await tell('form.sent', { ...data, form: 'Wycena', form_id: 'wycena' });
    await deliverOut();
    const people = calls.filter((one) => one.url.includes('upsert'));
    expect(people).toHaveLength(1);
    expect(people[0].body.inputs[0].properties).toMatchObject({ lastname: 'Żak', budget: '1200.5', industry: 'IT' });
    calls = [];
    await tell('newsletter.joined', { email: 'jan@example.com', name: 'Jan' });
    await deliverOut();
    // A sign-up is only a person, without a note about a sale.
    expect(calls.map((one) => one.url.split('/objects/')[1])).toEqual(['contacts/batch/upsert']);
    calls = [];
    expect(await act('crm', 'state', 'test')).toContain('HubSpot');
    expect(calls[0].body.inputs[0].id).toBe(boss.email);
    // Titles typed by hand before become identifiers from the list.
    await start('crm', { system: 'hubspot', hubspot: encrypt('tok'), only: 'Wycena' });
    await doAction('site.ready');
    expect(option<any>('plugin_crm', {}).only).toEqual(['wycena']);
  });
});
describe('posts for social networks', () => {
  const keys = { mastodon_server: 'https://m.example/', mastodon_token: encrypt('t'), x_key: '' };
  const linked = { linkedin_author: 'urn:li:organization:1', linkedin_token: encrypt('l') };
  it('carry their own words, show before they go, and leave a link', async () => {
    await start('social', { ...keys, auto: ['mastodon'] });
    answer = () => ({ body: { id: '77', url: 'https://m.example/@a/77' } });
    const post = await savePost({
      type: 'post',
      title: 'Tytuł <b>',
      status: 'draft',
      author_id: boss.id,
      meta: { social_text: 'Wspólny', social_text_mastodon: 'Tylko dla Mastodona', social_to: ['mastodon', 'bluesky'] },
    });
    const preview = await show('social', 'posts', `post=${post.id}`);
    expect(preview).toContain('Tylko dla Mastodona');
    expect(preview).toContain('Wspólny');
    expect(preview).toContain('Uzupełnij dane tego serwisu');
    expect(preview).not.toContain('Tytuł <b>');
    expect(calls).toEqual([]);
    await savePost({ status: 'publish' }, post.id);
    await deliverOut();
    expect(calls.map((one) => one.body.status)).toEqual([expect.stringContaining('Tylko dla Mastodona')]);
    expect(await show('social', 'posts')).toContain('href="https://m.example/@a/77"');
    // Somebody who may not edit the entry sees nothing of it.
    const other = await account('writer', 'contributor');
    expect(await show('social', 'posts', `post=${post.id}`, other)).not.toContain('Mastodona');
  });
  it('warn before the token of LinkedIn ends, once, and forget it with a new one', async () => {
    await start('social', {});
    await setOption('plugin_social', linked);
    await doAction('option.saved', 'plugin_social', linked, {});
    await runNow('social/token');
    expect(sent).toHaveLength(0);
    await setOption('social_linkedin', { since: new Date(Date.now() - 52 * 864e5).toISOString() });
    await runNow('social/token');
    await runNow('social/token');
    expect(sent.map((one) => one.subject)).toEqual(['Odnów połączenie z LinkedIn']);
    expect(noticesFor(boss).some((one) => one.text.includes('LinkedIn'))).toBe(true);
    await doAction('option.saved', 'plugin_social', { ...linked, linkedin_token: encrypt('new') }, linked);
    expect(noticesFor(boss).some((one) => one.text.includes('LinkedIn'))).toBe(false);
    expect(Date.parse(option<any>('social_linkedin', {}).since)).toBeGreaterThan(Date.now() - 6e4);
  });
});
describe('a site updated with plugins that work already', () => {
  it('gets tables that came with the new version', async () => {
    await start('forms', { forms: [contact()] });
    await setOption('active_plugins', []);
    await run('DROP TABLE {x_forms_steps}');
    const { x_forms_steps: _, ...rest } = option<Record<string, unknown>>('own_tables', {});
    await setOption('own_tables', rest);
    await setOption('active_plugins', ['forms']);
    await expect(all('SELECT * FROM {x_forms_steps}')).rejects.toThrow();
    await updateTables();
    expect(await all('SELECT * FROM {x_forms_steps}')).toEqual([]);
    await updateTables();
  });
});
describe('requests of customers in order', () => {
  const open = async (more = {}): Promise<Ticket> =>
    (
      await openTicket({
        key: `k${Math.random()}`,
        subject: 'Nie działa',
        name: 'Ola',
        email: 'ola@example.org',
        language: 'pl',
        origin: 'form',
        text: 'Pomocy',
        ...more,
      })
    ).ticket;
  const settings = { notify: 'team@example.com', answer_hours: 24, answer_urgent: 4, answer_critical: 1, watch: true };
  beforeEach(() => start('support', settings));
  it('have a time to answer by their importance, and warn once when it passes', async () => {
    const ticket = await open();
    await act('support', 'tickets', 'save', { id: String(ticket.id), status: 'open', urgent: '2', tags: 'Faktury, VIP,faktury' });
    const extra = await extraOf(ticket.id);
    expect(extra.tags).toEqual(['faktury', 'vip']);
    expect(Math.round((Date.parse(extra.due_at!) - Date.parse(extra.waiting_at!)) / 36e5)).toBe(1);
    sent.length = 0;
    await run('UPDATE {x_support_extra} SET due_at = ?', new Date(Date.now() - 1000).toISOString());
    await runNow('support/late');
    await runNow('support/late');
    expect(sent).toHaveLength(1);
    expect(await show('support', 'tickets', 'tag=vip')).toContain('Nie działa');
    await act('support', 'tickets', 'reply', { id: String(ticket.id), text: 'Już naprawione' });
    expect((await extraOf(ticket.id)).due_at).toBeNull();
  });
  it('can be joined, but never those of two people', async () => {
    const [first, second, foreign] = [await open(), await open({ text: 'Drugi list' }), await open({ email: 'jan@example.org' })];
    await expect(act('support', 'tickets', 'merge', { id: String(foreign.id), into: String(first.id) })).rejects.toThrow('tej samej osoby');
    await act('support', 'tickets', 'merge', { id: String(second.id), into: String(first.id) });
    expect((await all('SELECT id FROM {hd_messages} WHERE ticket_id = ?', first.id)).length).toBe(2);
    // The link of the customer to the joined request opens the talk where it goes on.
    expect((await ticketBy(ticketMark(second.id)))!.id).toBe(first.id);
    await expect(act('support', 'tickets', 'merge', { id: String(first.id), into: String(first.id) })).rejects.toThrow('różne');
  });
  it('show that somebody else is answering, only to the staff', async () => {
    const ticket = await open();
    const other = await account('anna', 'administrator');
    const write = (user: User | null) => call('support/typing', { fields: { ticket: String(ticket.id), writes: '1', last: '0' }, user });
    expect((await write(null)).status).toBe(404);
    await write(other);
    expect((await (await write(boss)).json()).text).toContain(other.name);
  });
  it('can be rated with a word of opinion', async () => {
    const ticket = await open();
    await run("UPDATE {hd_tickets} SET status = 'solved' WHERE id = ?", ticket.id);
    sent.length = 0;
    await call('support/rate', { fields: { ticket: ticketMark(ticket.id), good: '0', opinion: 'Za <wolno>' } });
    expect(await findTicket(ticket.id)).toMatchObject({ rating: 0 });
    expect(await show('support', 'opinions')).toContain('Za &lt;wolno&gt;');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
  });
  it('tell people who asked about outages, after they confirmed it', async () => {
    const join = (email: string) =>
      call('support/watch', {
        fields: { ...trap('support-watch'), email, page: '0', language: 'pl' },
        headers: { 'accept-language': 'pl' },
      });
    await join('ewa@example.org');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const link = /watch-on\?p=([^"]+)"/.exec(sent[0].html)![1];
    const outage = () =>
      act('support', 'status', 'save', { title: 'Awaria', state: 'looking', impact: 'down', text: 'Sprawdzamy', tell: '1' });
    sent.length = 0;
    await outage();
    await deliverOut();
    expect(sent.filter((one) => one.to === 'ewa@example.org')).toEqual([]);
    await call('support/watch-on', { fields: { p: link } });
    await outage();
    await deliverOut();
    const letter = sent.find((one) => one.to === 'ewa@example.org')!;
    expect(letter.html).toContain('Sprawdzamy');
    const off = /watch-off\?p=([^>"]+)/.exec(letter.headers!['List-Unsubscribe'])![1];
    await call('support/watch-off', { fields: { p: off } });
    expect(await count('SELECT COUNT(*) FROM {x_support_watchers}')).toBe(0);
  });
});
describe('assistants', () => {
  const ask = async (name: string, args: Record<string, unknown> = {}, access: Record<string, unknown> = {}): Promise<any> => {
    const reply = (await mcp(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      { user: boss, writes: true, via: 'api', address: '127.0.0.1', ...access },
    )) as any;
    if (reply.error) return reply.error.message;
    return reply.result.isError ? reply.result.content[0].text : JSON.parse(reply.result.content[0].text);
  };
  const entry = async (slug: string, answer: string, kind = 'entry'): Promise<number> => {
    await apiFor('forms').records.add(kind, { form: slug, slug, note: 'stara', values: [{ label: 'Treść', value: answer }] }, slug);
    return (await apiFor('forms').records.list(kind, {}))[0].id;
  };
  it('read entries of forms and mark them as done, with the right to entries', async () => {
    await start('forms', { forms: [contact(), contact({ title: 'Wycena', slug: 'wycena' })] });
    expect(await ask('forms_entries')).toMatchObject({ total: 0, pages: 0, entries: [] });
    const first = await entry('kontakt', 'Dzień dobry');
    await entry('kontakt', 'Kup tanio', 'held');
    await entry('wycena', 'Ile to kosztuje');
    expect(await ask('forms_list')).toMatchObject([
      { form: 'kontakt', title: 'Kontakt', entries: 1, waiting: 1 },
      { form: 'wycena', entries: 1 },
    ]);
    const mine = await ask('forms_entries', { form: 'kontakt' });
    expect(mine.entries).toMatchObject([{ id: first, state: 'new', answers: [{ field: 'Treść', answer: 'Dzień dobry' }] }]);
    expect(await ask('forms_entries', { form: 'inny' })).toContain('Nie ma takiego formularza');
    expect(await ask('forms_entries', { since: 'wczoraj' })).toContain('Data jest nieprawidłowa');
    expect(await ask('forms_entries', { since: '2999-01-01' })).toMatchObject({ total: 0 });

    expect(await ask('forms_mark_done', { id: first }, { writes: false })).toContain('Unknown tool');
    expect(await ask('forms_mark_done', { id: first }, { drafts: true })).toEqual({ id: first, state: 'done' });
    expect((await ask('forms_entries', { state: 'done' })).entries).toMatchObject([{ id: first, note: 'stara' }]);
    expect(await ask('forms_mark_done', { id: 99999 })).not.toHaveProperty('id');
    const other = await account('pisze', 'author');
    for (const name of ['forms_list', 'forms_entries', 'forms_mark_done'])
      expect(await ask(name, { id: first }, { user: other })).toContain('Unknown tool');
  });
  it('read statistics next to those of the time before', async () => {
    await start('stats', {});
    expect(await ask('stats_summary')).toMatchObject({ people: 0, change_percent: { people: null }, pages: [] });
    const sum = (people: number, name: string) => [
      { part: 'all' as const, sum: { name: '', people, views: people * 2, value: 0 } },
      { part: 'page' as const, sum: { name: '/o-nas', people, views: people, value: 0 } },
      { part: 'source' as const, sum: { name, people, views: people, value: 0 } },
    ];
    await putSums('2025-03-02', sum(4, ''));
    await putSums('2025-03-04', sum(6, 'Google'));
    const told = await ask('stats_summary', { from: '2025-03-03', to: '2025-03-04', by_day: true });
    expect(told).toMatchObject({
      people: 6,
      views: 12,
      before: { from: '2025-03-01', to: '2025-03-02', people: 4 },
      change_percent: { people: 50, views: 50 },
      pages: [{ page: '/o-nas', people: 6, people_before: 4 }],
      sources: [{ source: 'Google', people: 6, people_before: 0 }],
    });
    expect(told.days).toHaveLength(2);
    expect(await ask('stats_summary', { from: 'marzec' })).toContain('Data jest nieprawidłowa');
    expect(await ask('stats_summary', {}, { user: await account('pisze', 'subscriber') })).toContain('Unknown tool');
  });
});
describe('support', () => {
  const folder = (): string[] => {
    const place = path.join(dataDir(), 'uploads/private/support');
    return existsSync(place) ? readdirSync(place) : [];
  };
  beforeEach(async () => {
    rmSync(path.join(dataDir(), 'uploads/private/support'), { recursive: true, force: true });
    await start('support', { notify: 'team@example.com' });
  });
  it('tells both sides about a request once it is let through, and only once', async () => {
    await call('support/open', {
      fields: { ...trap('form'), subject: 'Oferta', text: 'x', email: 'ola@example.org', language: 'pl', page: '0', website_confirm: 'x' },
    });
    const held = (await get<Ticket>('SELECT * FROM {hd_tickets}'))!;
    expect([held.status, sent.length]).toEqual(['spam', 0]);
    expect(await count('SELECT COUNT(*) FROM {spam_log} WHERE ref = ?', `ticket:${held.id}`)).toBe(1);
    expect(await show('support', 'tickets', 'status=spam')).toContain('Wypełnione ukryte pole');
    await act('support', 'tickets', 'save', { id: String(held.id), status: 'open' });
    expect(sent.map((one) => one.to)).toEqual(['ola@example.org', 'team@example.com']);
    await act('support', 'tickets', 'save', { id: String(held.id), status: 'spam' });
    await act('support', 'tickets', 'many', { ids: [String(held.id)], to: 'open' });
    expect(sent).toHaveLength(2);
  });
  it('writes once a day that something waits among held requests', async () => {
    const { tellHeld } = await import('../plugins/support/mail.ts');
    expect(await tellHeld()).toBe(0);
    await ticket({ spam: true });
    await ticket({ spam: true });
    expect([await tellHeld(), await tellHeld()]).toEqual([2, 0]);
    expect(sent.map((one) => [one.to, one.html.includes('status=spam')])).toEqual([['team@example.com', true]]);
  });
  it('leaves no attachment without a message', async () => {
    const kept = (await keepFile('a.txt', Buffer.from('x')))!;
    await ticket({ key: 'same', files: [kept] });
    const twin = (await keepFile('b.txt', Buffer.from('y')))!;
    await ticket({ key: 'same', files: [twin] });
    expect(folder()).toEqual([kept.file]);
    const own = await ticket();
    await expect(act('support', 'tickets', 'reply', { id: String(own.id), text: 'x', files: new File(['MZ'], 'a.exe') })).rejects.toThrow(
      'a.exe',
    );
    const form = formOf({ id: String(own.id), text: 'x' });
    form.append('files', new File(['dobry'], 'a.txt'));
    form.append('files', new File(['MZ'], 'a.exe'));
    await expect(screenOf('support', 'tickets').actions!.reply(form, context())).rejects.toThrow('a.exe');
    expect(folder()).toEqual([kept.file]);
  });
  it('tells a person about requests given to them in bulk, in one letter', async () => {
    const ola = await account('ola', 'administrator');
    const [a, b] = [await ticket(), await ticket()];
    await act('support', 'tickets', 'many', { ids: [String(a.id), String(b.id)], to: `u${ola.id}` });
    expect(sent.map((one) => one.to)).toEqual(['ola@example.com']);
    expect([sent[0].html.includes(`id=${a.id}`), sent[0].html.includes(`id=${b.id}`)]).toEqual([true, true]);
    await act('support', 'tickets', 'many', { ids: [String(a.id)], to: `u${ola.id}` });
    await act('support', 'tickets', 'many', { ids: [String(a.id)], to: `u${boss.id}` });
    expect(sent).toHaveLength(1);
  });
});
describe('newsletter', () => {
  beforeEach(() => start('newsletter', { hourly: 100_000, address: 'Firma' }));
  it('goes on with a welcome that was stopped, also for people who came in between', async () => {
    await act('newsletter', 'issues', 'welcome', { post: String((await letterPost()).id), lists: '1', days: '0' });
    const [issue] = await issues("kind = 'welcome'");
    await act('newsletter', 'issues', 'pause', { id: String(issue.id) });
    const ola = await person('ola@example.com');
    await welcome(ola, [1]);
    await deliver();
    expect(sent).toHaveLength(0);
    await resume(issue.id);
    expect((await findIssue(issue.id))!.status).toBe('sending');
    await deliver();
    expect(sent.map((one) => one.to)).toEqual(['ola@example.com']);
  });
  it('gives an address up after three letters in a row that came back, and forgets one that arrived', async () => {
    const [ola, jan] = [await person('ola@example.com'), await person('jan@example.com')];
    for (let index = 0; index < 4; index++) {
      const issue = await planIssue(`n${index}`, await letterPost({ title: `N${index}` }), plan, now());
      await address(issue);
      await deliver();
      // Services tell about the same letter more than once.
      await takeReport('ola@example.com', 'soft');
      await takeReport('ola@example.com', 'soft');
      if (index !== 1) await takeReport('jan@example.com', 'soft');
      if (index === 1) expect((await findPerson(ola))!.status).toBe('active');
      if (index === 2) expect((await findPerson(ola))!.status).toBe('bounced');
    }
    expect((await findPerson(jan))!.status).toBe('active');
  });
  it('asks for the password before it gives the list of people out', async () => {
    await person('ola@example.com');
    const first = await call('newsletter/export', { user: boss, query: '?status=active' });
    expect([first.status, first.headers.get('location')!.includes('newsletter')]).toEqual([302, true]);
    expect(await (await call('newsletter/export', { user: boss, sure: true, query: '?status=active' })).text()).toContain(
      'ola@example.com',
    );
    expect((await call('newsletter/export', { sure: true })).status).toBe(404);
  });
  it('lets the owner choose lists of the summary by name and keeps numbers written before', async () => {
    await insert('nl_lists', { name: 'Promocje', about: '', open: 1, created_at: now() });
    await setOption('plugin_newsletter', { ...option<Record<string, unknown>>('plugin_newsletter', {}), digest_lists: '2, 7' });
    await doAction('site.ready');
    expect(option<any>('plugin_newsletter', {}).digest_lists).toEqual(['2']);
    const fields = plugins()
      .find((plugin) => plugin.slug === 'newsletter')!
      .settings!.flatMap((section) => section.fields);
    expect(Object.values(fields.find((one) => one.name === 'digest_lists')!.options!)).toEqual(['Newsletter', 'Promocje']);
    expect(fields.find((one) => one.name === 'digest_best')?.type).toBe('toggle');
  });
  it('asks before it removes, and takes an address back on the word of the owner', async () => {
    const ola = await person('ola@example.com', { status: 'bounced', misses: 3, left_at: now() });
    const html = await show('newsletter', 'people', `id=${ola}`);
    expect(html).toMatch(/<button[^>]*data-confirm-text="[^"]+"[^>]*>Usuń wszystkie dane/);
    expect(await show('newsletter', 'people')).toMatch(/<button[^>]*data-confirm-text="[^"]+"[^>]*>Usuń</);
    await act('newsletter', 'people', 'back', { id: String(ola) });
    expect(await findPerson(ola)).toMatchObject({ status: 'active', misses: 0, left_at: null });
    const gone = await person('jan@example.com', { status: 'out' });
    await expect(act('newsletter', 'people', 'back', { id: String(gone) })).rejects.toThrow();
  });
  it('shows letters beyond the two hundredth', async () => {
    for (let index = 0; index < 205; index++)
      await insert('nl_issues', {
        make_key: `k${index}`,
        kind: 'issue',
        post_id: null,
        status: 'done',
        subject: `Wysyłka ${index}!`,
        second: '',
        html: '',
        text: '',
        links: '[]',
        data: '{}',
        starts_at: now(),
        picked_at: null,
        winner: 0,
        note: '',
        created_at: now(),
        ended_at: now(),
      });
    let found = false;
    for (let page = 1; page < 7 && !found; page++) found = (await show('newsletter', 'issues', `page=${page}`)).includes('Wysyłka 0!');
    expect(found).toBe(true);
    // A letter that waits is started however many there are after it.
    await run("UPDATE {nl_issues} SET status = 'waiting', data = ? WHERE status = 'done'", JSON.stringify(plan));
    await deliver();
    expect(await count("SELECT COUNT(*) FROM {nl_issues} WHERE status = 'waiting'")).toBe(0);
  });
});
describe('newsletter for a part of the list', () => {
  beforeEach(() => start('newsletter', { hourly: 100_000, address: 'Firma' }));
  const post = async (more = {}) => String((await letterPost(more)).id);
  const names = async (): Promise<string[]> => {
    await deliver();
    const to = sent.map((one) => one.to.split('@')[0]).sort();
    sent.length = 0;
    return to;
  };
  it('goes only to those who bought, did not buy or bought a product', async () => {
    await start('shop');
    await setOption('active_plugins', ['newsletter', 'shop']);
    await person('ola@example.com');
    await person('jan@example.com');
    await person('ewa@example.com');
    const other = (await savePost({ type: 'product', status: 'publish', title: 'Talerz', content: '' })).id;
    await shopOrder({ email: 'Ola@example.com' });
    await shopOrder({ email: 'jan@example.com', status: 'cancelled' });
    await shopOrder({ email: 'ewa@example.com', created_at: '2020-01-01T00:00:00.000Z' }, other);
    const send = async (fields: Record<string, string>) => {
      await act('newsletter', 'issues', 'send', { post: await post(), key: String(++turn), lists: '1', ...fields });
      return names();
    };
    expect(await send({ buys: 'bought' })).toEqual(['ewa', 'ola']);
    expect(await send({ buys: 'bought', since: '30' })).toEqual(['ola']);
    expect(await send({ buys: 'not', since: '30' })).toEqual(['ewa', 'jan']);
    expect(await send({ buys: 'never' })).toEqual(['jan']);
    expect(await send({ buys: 'bought', product: String(other) })).toEqual(['ewa']);
    expect(await send({ buys: 'bought', least: '120,01' })).toEqual([]);
    expect(await act('newsletter', 'issues', 'count', { lists: '1', buys: 'bought' })).toContain('2');
    expect(await act('newsletter', 'issues', 'count', { buys: 'bought' })).toContain('0');
  });
  it('knows what somebody reads only when they agreed to it', async () => {
    const [ola, jan, ewa] = [
      await person('ola@example.com', { track: 1 }),
      await person('jan@example.com', { track: 1 }),
      await person('ewa@example.com'),
    ];
    await act('newsletter', 'issues', 'send', { post: await post(), key: 'a', lists: '1' });
    expect(await names()).toEqual(['ewa', 'jan', 'ola']);
    await run('UPDATE {nl_sends} SET opened_at = ? WHERE person_id IN (?, ?)', now(), ola, ewa);
    const send = async (reads: string) => {
      await act('newsletter', 'issues', 'send', { post: await post(), key: `r${reads}`, lists: '1', reads, days: '30' });
      return names();
    };
    expect(await send('opened')).toEqual(['ola']);
    expect(await send('silent')).toEqual(['jan']);
    expect(await send('old')).toEqual([]);
    expect(jan).toBeGreaterThan(0);
  });
  it('goes to everybody in their own language when the letter has translations', async () => {
    await setOption('languages', ['pl', 'en', 'de']);
    await person('ola@example.com');
    await person('ann@example.com', { language: 'en' });
    await person('max@example.com', { language: 'de' });
    const main = await letterPost({ title: 'Nowości', language: 'pl' });
    const english = await letterPost({ title: 'News', language: 'en' });
    await link('posts', main.id, english.id, 'en');
    expect(await show('newsletter', 'issues', `post=${main.id}`)).toContain('value="own"');
    await act('newsletter', 'issues', 'send', { post: String(main.id), key: 'l', lists: '1', language: 'own' });
    await deliver();
    expect(Object.fromEntries(sent.map((one) => [one.to, one.subject]))).toEqual({
      'ola@example.com': 'Nowości',
      'max@example.com': 'Nowości',
      'ann@example.com': 'News',
    });
    sent.length = 0;
    await act('newsletter', 'issues', 'send', { post: String(main.id), key: 'm', lists: '1', language: 'de' });
    expect(await names()).toEqual(['max']);
  });
  it('sends a letter by itself after an event, to people of its lists only', async () => {
    await start('shop');
    await setOption('active_plugins', ['newsletter', 'shop']);
    await person('ola@example.com');
    await person('jan@example.com', { status: 'out' });
    const product = async (title: string): Promise<number> =>
      (await savePost({ type: 'product', status: 'publish', title, content: '' })).id;
    const [cup, plate] = [await product('Kubek'), await product('Talerz')];
    await act('newsletter', 'issues', 'welcome', {
      post: await post(),
      lists: '1',
      days: '0',
      event: 'order.created',
      product: String(cup),
    });
    await act('newsletter', 'issues', 'welcome', {
      post: await post({ title: 'Po kontakcie' }),
      lists: '1',
      days: '2',
      event: 'form.sent',
      form: 'kontakt',
      again: '1',
    });
    const [mine, other] = [await shopOrder({}, cup), await shopOrder({}, plate)];
    await tell('order.created', { id: other, email: 'ola@example.com' });
    expect(await names()).toEqual([]);
    await tell('order.created', { id: mine, email: 'OLA@example.com' });
    await tell('order.created', { id: mine, email: 'jan@example.com' });
    await tell('order.created', { id: mine, email: 'stranger@example.com' });
    expect(await names()).toEqual(['ola']);
    await tell('order.created', { id: mine, email: 'ola@example.com' });
    expect(await names()).toEqual([]);
    await tell('form.sent', { form_id: 'inny', email: 'ola@example.com' });
    await tell('form.sent', { form_id: 'kontakt', email: 'ola@example.com' });
    expect(await names()).toEqual([]);
    expect(
      (await get("SELECT due_at FROM {nl_sends} WHERE status = 'wait'"))!.due_at > new Date(Date.now() + 1.9 * 864e5).toISOString(),
    ).toBe(true);
    // A letter that goes by itself never ends.
    expect(await count("SELECT COUNT(*) FROM {nl_issues} WHERE kind = 'auto' AND status = 'sending'")).toBe(2);
    expect(await show('newsletter', 'issues')).toContain('Zamówienie w sklepie');
  });
  it('marks links to the site and counts who left because of which letter', async () => {
    const ola = await person('ola@example.com');
    await act('newsletter', 'issues', 'send', {
      post: await post({
        content:
          '<p><a href="https://example.com/sklep/?a=1#b">s</a> <a href="https://x.pl/">x</a> <a href="https://example.com/?utm_source=own">o</a></p>',
      }),
      key: 'u',
      lists: '1',
      utm: 'Wiosna 2026',
    });
    await deliver();
    const issue = (await issues())[0];
    expect(issue.links).toContain('https://example.com/sklep/?a=1&utm_source=newsletter&utm_medium=email&utm_campaign=wiosna-2026#b');
    expect(issue.links).toEqual(expect.arrayContaining(['https://x.pl/', 'https://example.com/?utm_source=own']));
    const link = new URL(/<(.+)>/.exec(sent[0].headers!['List-Unsubscribe'])![1]);
    for (let times = 0; times < 2; times++) await call('newsletter/leave', { method: 'POST', query: link.search });
    expect((await findPerson(ola))!.status).toBe('out');
    expect(await get('SELECT hits FROM {nl_hits} WHERE issue_id = ? AND link = -2', issue.id)).toEqual({ hits: 1 });
    expect(await show('newsletter', 'issues', `id=${issue.id}`)).toMatch(/Wypisali się z tego listu<\/th><td>1 \(100%\)/);
    // A mark somebody made up leaves no trace, and the person still leaves.
    const jan = await person('jan@example.com');
    const { markOf } = await import('../plugins/newsletter/people.ts');
    await call('newsletter/leave', { method: 'POST', query: `?p=${markOf(jan)}&i=${issue.id}.0.-2.forged` });
    expect([(await findPerson(jan))!.status, await count('SELECT SUM(hits) FROM {nl_hits} WHERE link = -2')]).toEqual(['out', 1]);
  });
  it('gives the promised file after the address is confirmed, and says nothing to a stranger', async () => {
    const file = await insert('media', {
      file: '2026/12/poradnik.pdf',
      name: 'poradnik.pdf',
      mime: 'application/pdf',
      bytes: 1,
      alt: '',
      title: '',
      caption: '',
      created_at: now(),
    });
    await setOption('plugin_newsletter', {
      ...option<Record<string, unknown>>('plugin_newsletter', {}),
      gifts: [{ list: '1', title: 'Poradnik', file }],
    });
    const join = () =>
      call('newsletter/join', { fields: { ...trap('newsletter'), email: 'ola@example.com', agree: '1', lists: '1', language: 'pl' } });
    const first = await join();
    await settle();
    expect([sent.length, sent[0].html.includes('poradnik.pdf')]).toEqual([1, false]);
    const page = await call('newsletter/confirm', {
      method: 'POST',
      query: new URL(/href="([^"]+)"/.exec(sent[0].html)![1].replaceAll('&amp;', '&')).search,
    });
    await settle();
    expect([(await page.text()).includes('poradnik.pdf'), sent.length, sent[1].html.includes('poradnik.pdf')]).toEqual([true, 2, true]);
    const second = await join();
    await join();
    await settle();
    expect([second.headers.get('location'), sent.length]).toEqual([first.headers.get('location'), 3]);
  });
  it('reads a file with people in the background', async () => {
    const { runJobs } = await import('../src/core/queue.ts');
    const rows = Array.from({ length: 450 }, (_, index) => `p${index}@example.com,Osoba ${index}`).join('\n');
    await act('newsletter', 'people', 'import', { file: new File([`email,name\n${rows}\nzły,x`], 'a.csv'), lists: '1' });
    expect(await count('SELECT COUNT(*) FROM {nl_people}')).toBe(0);
    await runJobs();
    expect(await count("SELECT COUNT(*) FROM {nl_people} WHERE status = 'active'")).toBe(450);
    expect((await get('SELECT note FROM {jobs} ORDER BY id DESC'))!.note).toContain('450');
    await expect(act('newsletter', 'people', 'import', { file: new File(['a,b\n1,2'], 'a.csv'), lists: '1' })).rejects.toThrow('kolumny');
  });
  it('offers in a block only the lists chosen for it', async () => {
    await act('newsletter', 'people', 'list', { name: 'Promocje', open: '1' });
    const { formHtml } = await import('../plugins/newsletter/pages.ts');
    const html = await formHtml({ lists: ['2'] });
    expect([html.includes('name="lists" value="2"'), html.includes('Newsletter<')]).toEqual([true, false]);
  });
});
describe('other systems', () => {
  it('get what was bought together with a purchase', async () => {
    watchHappenings();
    await setOption('active_plugins', ['consent']);
    await start('tracking', { pixel: '55', pixel_token: encrypt('t'), ga: 'G-1', ga_secret: encrypt('s') });
    const order = {
      id: 1,
      number: '7',
      status: 'new',
      email: 'ola@example.com',
      total: 12000,
      currency: 'PLN',
      payment: '',
      shipping: '',
      data: {},
      paid_at: now(),
      created_at: now(),
    };
    await shopOrder({ email: 'ola@example.com' });
    await visit('measure_ok=statistics.marketing; _ga=GA1.1.1.2', async () => {
      await (doAction as any)('shop:order', order);
      await settle();
    });
    await deliverOut();
    const [meta, google] = [calls.find((one) => one.url.includes('facebook'))!, calls.find((one) => one.url.includes('mp/collect'))!];
    expect(meta.body.data[0].custom_data.contents).toEqual([{ id: 'K-1', quantity: 2, item_price: 50 }]);
    expect(google.body.events[0].params.items).toEqual([{ item_id: 'K-1', item_name: 'Kubek', quantity: 2, price: 50 }]);
  });
  it('with the same address are signed each with its own secret', async () => {
    await start('webhooks', {
      hooks: [
        { url: 'https://a.example/x', events: ['post.published'], secret: encrypt('jeden') },
        { url: 'https://a.example/x', events: ['post.published'], secret: encrypt('dwa') },
      ],
    });
    await tell('post.published', { id: 1 });
    await deliverOut();
    const { signBody } = await import('../src/core/happenings.ts');
    expect(calls.map((one) => one.headers['x-pressa-signature']).sort()).toEqual(
      [signBody(calls[0].raw, 'jeden'), signBody(calls[0].raw, 'dwa')].sort(),
    );
  });
  it('without a name get news each on its own channel', async () => {
    await start('messengers', {
      channels: [
        { name: '', kind: 'slack', url: encrypt('https://hooks.slack.com/1'), events: ['form.sent'] },
        { name: '', kind: 'slack', url: encrypt('https://hooks.slack.com/2'), events: ['form.sent'] },
      ],
    });
    await tell('form.sent', { form: 'A', fields: {}, email: '' });
    await deliverOut();
    expect(calls.map((one) => one.url).sort()).toEqual(['https://hooks.slack.com/1', 'https://hooks.slack.com/2']);
  });
  it('get no more words than they take, also when the address stands among them', () => {
    const url = 'https://example.com/wpis/';
    const text = fit({ text: `Zobacz ${url} ${'słowo '.repeat(80)}`, url }, 280, 23);
    expect(text).toContain(url);
    expect([...text].length - url.length + 23).toBeLessThanOrEqual(280);
    const late = fit({ text: `${'słowo '.repeat(80)} ${url}`, url }, 280, 23);
    expect(late.endsWith(url)).toBe(true);
    expect([...late].length - url.length + 23).toBeLessThanOrEqual(280);
  });
  it('hear about the company of a person in Pipedrive', async () => {
    await start('crm', { system: 'pipedrive', pipedrive: encrypt('tok'), pipedrive_company: 'firma' });
    answer = (one) => ({
      body: /search/.test(one.url)
        ? { data: { items: [] } }
        : { data: { id: /organizations$/.test(one.url) ? 8 : /persons$/.test(one.url) ? 5 : 'x' } },
    });
    await tell('form.sent', { form: 'Kontakt', email: 'ola@example.com', fields: { Firma: 'ACME' } });
    await deliverOut();
    const to = (part: string) => calls.find((one) => one.url.endsWith(part));
    expect([to('/organizations')?.body.name, to('/persons')?.body.org_id, to('/leads')?.body.organization_id]).toEqual(['ACME', 8, 8]);
  });
});
describe('scripts on a site in a folder', () => {
  it('ask under the address of the site', async () => {
    expect(readFileSync('plugins/support/client.ts', 'utf8')).not.toMatch(/fetch\(`\/pressa/);
    await start('stats');
    expect(await show('stats', 'stats')).not.toMatch(/fetch\('\/pressa/);
  });
});
describe('statistics', () => {
  const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
  const blank = { path: '', post_id: null, source: '', campaign: '', device: '', country: '', name: '', value: 0 };
  const event = async (day: string, who: string, kind: string, more = {}): Promise<unknown> =>
    insert('st_events', { ...blank, day, at: `${day}T10:00:00.000Z`, who, kind, ...more });
  const crowd = async (day: string, people: number): Promise<void> => {
    for (let index = 0; index < people; index++) await event(day, `${day}-${index}`, 'view', { path: '/' });
  };
  const days = async () => {
    const [{ dayOf }, { nextDay }] = [await import('../plugins/stats/store.ts'), await import('../plugins/stats/report.ts')];
    return (back: number): string => nextDay(dayOf(), -back);
  };
  it('narrows the whole screen to people who have something in common', async () => {
    await start('stats', {});
    const day = (await days())(1);
    await event(day, 'a', 'view', { path: '/', source: 'Google', device: 'phone' });
    await event(day, 'a', 'view', { path: '/oferta/', device: 'phone' });
    await event(day, 'a', 'goal', { name: 'Zakup', value: 10 });
    await event(day, 'b', 'view', { path: '/', source: 'Facebook', device: 'desktop' });
    await event(day, 'c', 'bot', { name: 'GPTBot' });
    const { report } = await import('../plugins/stats/report.ts');
    const of = async (filter?: any) => {
      const { people, views, single, parts } = await report(day, day, filter);
      return [people, views, single, parts.goal.length, parts.bot.length, parts.entry.map((row) => row.name)];
    };
    const wanted = [
      [2, 3, 1, 1, 1, ['/']],
      [1, 2, 0, 1, 0, ['/']],
      [1, 1, 1, 0, 0, ['/']],
      [1, 2, 0, 1, 0, ['/']],
      [1, 2, 0, 1, 0, ['/']],
      [0, 0, 0, 0, 0, []],
    ];
    const ask = async () => [
      await of(),
      await of({ by: 'source', value: 'Google' }),
      await of({ by: 'device', value: 'desktop' }),
      await of({ by: 'goal', value: 'Zakup' }),
      await of({ by: 'page', value: '/oferta/' }),
      await of({ by: 'country', value: 'PL' }),
    ];
    expect(await ask()).toEqual(wanted);
    const { closeDays } = await import('../plugins/stats/store.ts');
    await closeDays();
    expect(await ask()).toEqual(wanted);
    const span = `from=${day}&to=${day}`;
    expect(await show('stats', 'stats', span)).toContain('by=source&amp;is=Google');
    const html = await show('stats', 'stats', `${span}&by=source&is=${encodeURIComponent('<b>Google')}`);
    expect([html.includes('<b>Google'), html.includes('&lt;b&gt;Google')]).toEqual([false, true]);
    // An unknown way of narrowing is no filter at all.
    expect(await show('stats', 'stats', `${span}&by=who&is=a`)).toContain('GPTBot');
  });
  it('keeps the result of a test after its details are gone', async () => {
    await start('stats', { tests: [{ name: 'hero', aim: '/kontakt/' }] });
    const at = await days();
    const { closeDays } = await import('../plugins/stats/store.ts');
    const { testResult, pastTests } = await import('../plugins/stats/report.ts');
    for (const [who, value] of [
      ['a', 0],
      ['b', 1],
    ] as const)
      await event(at(2), who, 'test', { path: '/', name: 'hero', value });
    await event(at(2), 'b', 'view', { path: '/kontakt/' });
    await closeDays();
    await run('DELETE FROM {st_events}');
    await event(at(0), 'd', 'test', { path: '/', name: 'hero', value: 1 });
    expect(await testResult('hero', '/kontakt/')).toMatchObject({
      from: at(2),
      to: at(0),
      versions: [
        { people: 1, done: 0 },
        { people: 2, done: 1 },
      ],
    });
    expect((await pastTests([])).map((test) => [test.name, test.versions[1].people])).toEqual([['hero', 1]]);
    expect(await pastTests(['hero'])).toEqual([]);
  });
  it('counts a click in a phone number or an address, and never which one', async () => {
    await start('stats', {});
    const click = (body: string, agent = CHROME) =>
      pluginRoute('stats/contact')!({
        request: new Request('https://example.com/pressa/stats/contact', {
          method: 'POST',
          body,
          headers: { 'user-agent': agent, 'accept-language': 'pl' },
        }),
        url: new URL('https://example.com/pressa/stats/contact'),
        user: null,
        address: '10.9.9.9',
        sure: false,
      });
    expect((await click('tel')).status).toBe(204);
    await click('mail');
    await click('tel:123456789');
    await click('tel', 'Googlebot/2.1 (+http://www.google.com/bot.html)');
    await settle();
    const { flush } = await import('../plugins/stats/store.ts');
    await flush();
    expect((await all("SELECT name FROM {st_events} WHERE kind = 'goal' ORDER BY id")).map((row) => row.name)).toEqual([
      'Kliknięcie w telefon',
      'Kliknięcie w e-mail',
    ]);
    await setOption('plugin_stats', { contacts: false });
    await click('tel');
    await settle();
    await flush();
    expect(await count("SELECT COUNT(*) FROM {st_events} WHERE kind = 'goal'")).toBe(2);
  });
  it('sends a summary of the week and warns once about a drop', async () => {
    await start('stats', { drop: true, drop_by: 50 });
    const at = await days();
    const { weekly, watchDrop } = await import('../plugins/stats/letters.ts');
    const alarms: string[] = [];
    (await import('../src/core/hooks.ts')).addAction('site:alarm' as any, (alarm: any) => void alarms.push(alarm.title), 10, 'test');
    // A site without readers gives no reason to warn.
    expect([await watchDrop(), alarms]).toEqual([0, []]);
    for (const back of [8, 15, 22, 29]) await crowd(at(back), 30);
    await crowd(at(1), 10);
    await watchDrop();
    await watchDrop();
    expect(alarms).toEqual(['Odwiedziny spadły o 67%']);
    expect(sent.map((message) => message.to)).toEqual(['office@example.com']);
    sent.length = 0;
    await weekly('szef@example.com');
    expect(sent[0]).toMatchObject({ to: 'szef@example.com' });
    expect(sent[0].html).toContain('<strong>10</strong> (-67%)');
  });
});
