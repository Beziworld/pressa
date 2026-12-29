import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountOf,
  askShifts,
  confirmShifts,
  findGift,
  findMember,
  findPlan,
  giftOf,
  minutesOf,
  owes,
  sumsOf,
  type Gift,
} from '../plugins/giving/model.ts';
import { changePlan, give, receive, renewPlans, sendCards, sendYears, type Wish } from '../plugins/giving/money.ts';
import { matchTransfers, readStatement, takeTransfers } from '../plugins/giving/bank.ts';
import { letters, peopleFor, quiet, startMailing } from '../plugins/giving/mailing.ts';
import { reportHtml, taxHtml } from '../plugins/giving/pages.ts';
import { giftPaper, helperPaper, yearPaper } from '../plugins/giving/paper.ts';
import { today } from '../plugins/shop/catalog.ts';
import { findOrder, moveOrder } from '../plugins/shop/orders.ts';
import { report } from '../plugins/shop/reports.ts';
import { nextDay } from '../plugins/shop/subscriptions.ts';
import { expireUnpaid } from '../plugins/shop/payments.ts';
import { trapHtml } from '../src/core/antispam.ts';
import { all, count, get, insert, now, run } from '../src/core/db.ts';
import { addFilter, applyFilters, doAction, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { pdfText } from '../src/core/pdf.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { meta, savePost, type Post } from '../src/core/posts.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
let mailDown = false;
const ORG = {
  name: 'Fundacja Żubr',
  krs: '0000123456',
  address: 'Leśna 1\n16-000 Puszcza',
  bank: 'PL61 1090',
  opp: true,
  signer: 'Anna Nowak',
  yearly: true,
};
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  mailDown = false;
  for (const name of ['shop', 'giving']) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('site_url', 'https://example.com');
  await setOption('timezone', 'Europe/Warsaw');
  await setOption('plugin_shop', {
    transfer: true,
    account: 'Fundacja\nPL61 1090',
    transfer_days: 7,
    invoices: 'all',
    invoice_when: 'paid',
  });
  await setOption('plugin_giving', ORG);
  await togglePlugin('shop', true);
  await togglePlugin('giving', true);
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        if (mailDown) throw new Error('The mail server is down.');
        sent.push(message);
      },
    }),
    10,
    'test',
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});

let keys = 0;
const campaign = (fields: Record<string, unknown> = {}): Promise<Post> =>
  savePost({ type: 'zbiorka', status: 'publish', title: 'Karma na zimę', meta: { gv_goal: '1000', ...fields } });
const wish = (more: Partial<Wish> = {}): Wish => ({
  key: `k${++keys}`,
  post: null,
  amount: 5000,
  way: 'transfer',
  name: 'Ola Żak',
  email: 'ola@example.com',
  shown: '',
  message: '',
  ...more,
  data: { language: 'pl', street: 'Polna 2', postcode: '00-001', city: 'Kraków', nip: '', contact: false, page: 0, ...more.data },
});
const last = async (): Promise<Gift> => giftOf(await get('SELECT * FROM {gv_gifts} ORDER BY id DESC LIMIT 1'));
const pay = async (gift: Gift): Promise<void> => {
  await moveOrder((await findOrder(gift.order_id!))!, 'paid', null);
};
const route = async (path: string, fields: Record<string, string | string[]>, address = '1.2.3.4'): Promise<string> => {
  const url = new URL(`https://example.com/pressa/giving/${path}`);
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) form.append(name, one);
  return (
    (
      await pluginRoute(`giving/${path}`)!({
        request: new Request(url, { method: 'POST', body: form }),
        url,
        user: null,
        address,
        sure: false,
      })
    ).headers.get('location') ?? ''
  );
};

describe('gifts', () => {
  it('go from a promise to thanks and a number, and count towards the aim', async () => {
    const post = await campaign();
    const url = await give(wish({ post: post.id, shown: 'Ola', message: 'Dla żubrów' }));
    const gift = await last();
    expect([url.startsWith('https://example.com/zbiorki/karma-na-zime/?gift='), gift.status, sent.map((one) => one.subject)]).toEqual([
      true,
      'waiting',
      [expect.stringContaining('Dane do przelewu')],
    ]);
    expect((await sumsOf(post.id, await meta(post.id))).raised).toBe(0);
    await pay(gift);
    const paid = (await findGift(gift.id))!;
    expect([paid.status, paid.receipt, paid.paid_on]).toEqual(['paid', `${today().slice(0, 4)}/0001`, today()]);
    expect(await sumsOf(post.id, await meta(post.id))).toMatchObject({ raised: 5000, people: 1, goal: 100000, share: 5, ended: false });
    // The shop keeps quiet: neither its letters nor an invoice belong to a gift.
    expect(sent.slice(1).map((one) => one.subject)).toEqual([expect.stringContaining('Dziękujemy')]);
    expect([
      await count('SELECT COUNT(*) FROM {shop_invoices}'),
      (await report(today(), today())).orders,
      await count('SELECT COUNT(*) FROM {shop_vouchers}'),
    ]).toEqual([0, 0, 0]);
    await moveOrder((await findOrder(gift.order_id!))!, 'refunded', null);
    expect([(await findGift(gift.id))!.status, (await sumsOf(post.id, await meta(post.id))).raised]).toEqual(['refunded', 0]);
  });
  it('sent twice at once make one gift and one order', async () => {
    const one = wish();
    const urls = await Promise.all([give(one), give(one), give(one)]);
    expect([new Set(urls).size, await count('SELECT COUNT(*) FROM {gv_gifts}'), await count('SELECT COUNT(*) FROM {shop_orders}')]).toEqual(
      [1, 1, 1],
    );
  });
  it('have numbers without gaps and repetitions, also when many come together', async () => {
    for (let turn = 0; turn < 12; turn++) await give(wish({ email: `p${turn}@example.com` }));
    const gifts = (await all('SELECT * FROM {gv_gifts}')).map(giftOf);
    await Promise.all([...gifts, ...gifts].map((gift) => receive(gift, '2026-05-01')));
    expect((await all('SELECT number FROM {gv_gifts} ORDER BY number')).map((row) => Number(row.number))).toEqual(
      Array.from({ length: 12 }, (_, index) => index + 1),
    );
    expect(sent.filter((one) => one.subject.startsWith('Dziękujemy'))).toHaveLength(12);
  });
  it('come from the form with a person behind it, an amount and an open collection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const post = await campaign();
    const trap = (): Record<string, string> => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 5000);
      const html = trapHtml('giving');
      clock.mockRestore();
      return Object.fromEntries([...html.matchAll(/name="(stamp|check)" value="([^"]*)"/g)].map((match) => [match[1], match[2]]));
    };
    const base = {
      page: String(post.id),
      post: String(post.id),
      name: 'Ola',
      email: 'Ola@Example.com',
      amount: '50',
      payment: 'transfer',
      language: 'pl',
    };
    const problem = async (more: Record<string, string>, own = trap()): Promise<string> =>
      /problem=([\w-]+)/.exec(await route('give', { ...base, ...own, ...more }, `10.0.0.${++keys}`))?.[1] ?? '';
    expect([
      await problem({}, {}),
      await problem({ email: 'x' }),
      await problem({ own: '1' }),
      await problem({ own: '99999999' }),
      await problem({ payment: 'cod' }),
      await problem({ honour: 'name' }),
    ]).toEqual(['give-slow', 'give-data', 'give-amount', 'give-amount', 'give-pay', 'give-honour']);
    expect(await count('SELECT COUNT(*) FROM {gv_gifts}')).toBe(0);
    // The written amount wins over the chosen one, and pressing twice changes nothing.
    const fields = { ...base, ...trap(), own: '12,50', show: '1', every: 'm1' };
    const [one, two] = [await route('give', fields), await route('give', fields)];
    expect(one).toBe(two);
    expect(await all('SELECT amount, email, shown FROM {gv_gifts}')).toEqual([{ amount: 1250, email: 'ola@example.com', shown: 'Ola' }]);
    expect(await count('SELECT COUNT(*) FROM {gv_plans}')).toBe(1);
    await savePost({ meta: { ...(await meta(post.id)), gv_until: '2020-01-01' } }, post.id);
    expect(await problem({})).toBe('give-over');
  });
  it('made for somebody send a card once, on the chosen day', async () => {
    const honour = { kind: 'name' as const, who: 'Jan', to: 'jan@example.com', text: 'Sto lat <b>', day: '' };
    await give(wish({ data: { honour } as never }));
    await pay(await last());
    const cards = (): Message[] => sent.filter((one) => one.to === 'jan@example.com');
    expect([cards().length, cards()[0].subject, cards()[0].html]).toEqual([
      1,
      'Darowizna w Twoim imieniu od: Ola Żak',
      expect.stringContaining('Sto lat &lt;b&gt;'),
    ]);
    expect(await sendCards()).toBe(0);
    await give(wish({ data: { honour: { ...honour, kind: 'memory', day: nextDay(today(), 'm1') } } as never }));
    await pay(await last());
    expect([await sendCards(), cards().length]).toEqual([0, 1]);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 40 * 864e5);
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    expect([await sendCards(), await sendCards(), cards().length]).toEqual([1, 0, 2]);
    vi.useRealTimers();
  });
  it('give papers with everything a tax office asks about', async () => {
    const post = await campaign();
    await give(wish({ post: post.id }));
    await pay(await last());
    const gift = (await findGift((await last()).id))!;
    const text = await pdfText(await giftPaper(gift, post.title));
    for (const part of ['Fundacja Żubr', 'KRS 0000123456', 'Ola Żak', 'Polna 2', '50,00', 'Karma na zimę', gift.receipt!, 'Anna Nowak'])
      expect(text).toContain(part);
    expect(await pdfText(await yearPaper([gift, { ...gift, amount: 2550 }], new Map([[gift.id, post.title]]), '2026'))).toContain('75,50');
    sent.length = 0;
    expect([await sendYears(today().slice(0, 4)), await sendYears(today().slice(0, 4)), sent.length]).toEqual([1, 0, 1]);
  });
});

describe('regular giving', () => {
  it('asks again every month, moves the day on, and stops after two unpaid gifts', async () => {
    await give(wish({ every: 'm1' }));
    const first = await last();
    expect((await findPlan(first.plan_id!))!.status).toBe('waiting');
    await pay(first);
    const plan = (await findPlan(first.plan_id!))!;
    expect([plan.status, plan.next_on]).toEqual(['active', nextDay(today(), 'm1')]);
    sent.length = 0;
    expect([
      await renewPlans(new Date(Date.parse(plan.next_on) - 2 * 864e5).toISOString().slice(0, 10)),
      sent.map((one) => one.subject),
    ]).toEqual([0, ['Wkrótce kolejna wpłata']]);
    await Promise.all([renewPlans(plan.next_on), renewPlans(plan.next_on)]);
    expect(await count('SELECT COUNT(*) FROM {gv_gifts}')).toBe(2);
    let current = (await findPlan(plan.id))!;
    expect(current.next_on).toBe(nextDay(plan.next_on, 'm1', Number(today().slice(8))));
    for (let turn = 0; turn < 2; turn++) {
      await run("UPDATE {shop_orders} SET expires_at = '2020-01-01T00:00:00.000Z' WHERE status = 'new'");
      await expireUnpaid();
      current = (await findPlan(plan.id))!;
      if (!turn) {
        expect([current.status, current.tries]).toEqual(['active', 1]);
        await renewPlans(current.next_on);
      }
    }
    expect(current.status).toBe('paused');
    await changePlan(current, 'resume');
    await changePlan((await findPlan(plan.id))!, 'amount', 7000);
    await expect(changePlan((await findPlan(plan.id))!, 'amount', 1)).rejects.toThrow('kwota');
    expect(await findPlan(plan.id)).toMatchObject({ status: 'active', tries: 0, amount: 7000 });
    await changePlan((await findPlan(plan.id))!, 'end');
    await expect(changePlan((await findPlan(plan.id))!, 'resume')).rejects.toThrow('zakończone');
  });
  it('ends with the collection it was for', async () => {
    const post = await campaign();
    await give(wish({ post: post.id, every: 'm1' }));
    await pay(await last());
    await savePost({ meta: { ...(await meta(post.id)), gv_until: '2020-01-01' } }, post.id);
    const plan = (await findPlan((await last()).plan_id!))!;
    await renewPlans(plan.next_on);
    expect([(await findPlan(plan.id))!.status, await count('SELECT COUNT(*) FROM {gv_gifts}')]).toEqual(['ended', 1]);
  });
});

describe('faults and money given back', () => {
  it('try a card again after a fault of the mail, also when the yearly letter went out in the meantime', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    await give(wish({ data: { honour: { kind: 'name', who: 'Jan', to: 'jan@example.com', text: '', day } } as never }));
    await pay(await last());
    const year = today().slice(0, 4);
    expect([await sendYears(year), await sendYears(year)]).toEqual([1, 0]);
    vi.useFakeTimers({ now: Date.now() + 6 * 864e5, toFake: ['Date'] });
    mailDown = true;
    expect(await sendCards()).toBe(0);
    mailDown = false;
    expect([await sendCards(), await sendCards()]).toEqual([1, 0]);
    vi.useRealTimers();
    expect(sent.filter((one) => one.to === 'jan@example.com')).toHaveLength(1);
  });
  it('take a period of membership back together with its fee, and only that one', async () => {
    const id = await insert('gv_members', {
      number: '7',
      name: 'Jan Nowak',
      email: 'jan@example.com',
      status: 'active',
      fee: 3000,
      every: 'm1',
      since: '2026-01-10',
      paid_until: null,
      told_on: '',
      note: '',
      created_at: now(),
      updated_at: now(),
    });
    const fee = async (): Promise<Gift> => {
      await give(wish({ member: id, amount: 3000 }));
      const gift = await last();
      await pay(gift);
      return gift;
    };
    const first = await fee();
    const one = (await findMember(id))!.paid_until;
    await fee();
    const two = (await findMember(id))!.paid_until;
    expect([one, two]).toEqual(['2026-02-10', '2026-03-10']);
    await moveOrder((await findOrder(first.order_id!))!, 'refunded', null);
    expect((await findMember(id))!.paid_until).toBe('2026-02-10');
  });
  it('count the money gathered elsewhere and people without an address in the settlement', async () => {
    const post = await campaign({ gv_start: '200' });
    for (const name of ['A', 'B']) {
      await give(wish({ post: post.id, name }));
      await pay(await last());
    }
    await run("UPDATE {gv_gifts} SET email = ''");
    const fields = await meta(post.id);
    expect([(await accountOf(post.id)).raised, (await sumsOf(post.id, fields)).raised]).toEqual([30000, 30000]);
    expect(await accountOf(null)).toMatchObject({ raised: 30000, outside: 20000 });
    expect((await accountOf(post.id, today().slice(0, 4))).raised).toBe(10000);
    expect((await sumsOf(post.id, fields)).people).toBe(2);
  });
});
describe('a statement of the bank', () => {
  const sheet = (rows: string[]): string =>
    ['mBank S.A.;;;;', '#Klient;JAN', '', '#Data operacji;#Opis operacji;#Rachunek;#Kategoria;#Kwota;#Nadawca', ...rows].join('\r\n');
  it('is read from CSV and MT940', () => {
    expect(
      readStatement(sheet(['2026-05-02;"Darowizna; dla kotów";1;x;1 250,50 PLN;ANNA NOWAK', '2026-05-03;Prąd;1;x;-90,00 PLN;ENEA'])),
    ).toEqual([{ day: '2026-05-02', amount: 125050, title: 'Darowizna; dla kotów', from: 'ANNA NOWAK' }]);
    expect(readStatement('Data transakcji,Kwota,Tytuł\n31.05.2026,"2.500,00",Na żubry')).toEqual([
      { day: '2026-05-31', amount: 250000, title: 'Na żubry', from: '' },
    ]);
    const mt =
      ':20:1\n:25:PL61\n:61:2605020502C50,00N944NONREF\n:86:944?00PRZELEW?20Darowizna na?21 karme?32ANNA?33NOWAK\n:61:2605030503D10,00N1\n:86:020?20Oplata\n:62F:C260503PLN1,00\n-';
    expect(readStatement(mt)).toEqual([{ day: '2026-05-02', amount: 5000, title: 'Darowizna na karme', from: 'ANNANOWAK' }]);
    for (const text of ['', 'a;b\n1;2', ':61:zle']) expect(() => readStatement(text)).toThrow('W tym pliku');
  });
  it('finds promised gifts and fees, asks about the rest, and never writes anything down twice', async () => {
    const post = await campaign();
    await give(wish({ post: post.id }));
    const gift = await last();
    const order = (await findOrder(gift.order_id!))!;
    const member = await insert('gv_members', {
      number: 'C-7',
      name: 'Jan Żuk',
      email: 'jan@example.com',
      status: 'active',
      fee: 3000,
      every: 'y1',
      since: '2026-01-10',
      paid_until: null,
      told_on: '',
      note: '',
      created_at: now(),
      updated_at: now(),
    });
    const list = readStatement(
      sheet([
        `2026-05-02;Darowizna ${order.number};1;x;50,00;OLA ZAK`,
        `2026-05-02;${order.number} inna kwota;1;x;40,00;OLA ZAK`,
        '2026-05-03;Składka C-7;1;x;30,00;JAN ZUK',
        '2026-05-04;na zwierzaki;1;x;15,00;ANONIM',
        '2026-05-04;na zwierzaki;1;x;15,00;ANONIM',
      ]),
    );
    const rows = await matchTransfers(list);
    expect(rows.map((row) => row.guess)).toEqual([
      { kind: 'gift', id: gift.id },
      { kind: 'new' },
      { kind: 'fee', id: member },
      { kind: 'new' },
      { kind: 'new' },
    ]);
    const keys: string[] = [];
    const choices = new Map([
      [rows[0].key, `gift:${gift.id}`],
      [rows[2].key, `fee:${member}`],
      [rows[3].key, `new:${post.id}`],
      [rows[4].key, 'new:0'],
    ]);
    const take = (): Promise<number> => takeTransfers(rows, choices, async (key) => void keys.push(key));
    expect([await take(), await take()]).toEqual([4, 0]);
    expect((await findOrder(order.id))!.status).not.toBe('new');
    expect((await findGift(gift.id))!).toMatchObject({ status: 'paid', paid_on: '2026-05-02' });
    expect((await findMember(member))!.paid_until).toBe('2027-01-10');
    expect((await sumsOf(post.id, await meta(post.id))).raised).toBe(6500);
    expect((await matchTransfers(list)).filter((row) => row.guess.kind === 'known')).toHaveLength(3);
  });
  it('goes through the panel, which asks before it writes', async () => {
    const screen = screens().find((one) => one.slug === 'bank')!;
    const context = { url: new URL('https://example.com/admin/x/giving/bank'), user: {} as never, params: new URLSearchParams() };
    const form = new FormData();
    form.set('file', new File([sheet(['2026-05-04;na <b>zwierzaki;1;x;15,00;ANONIM'])], 'b.csv'));
    await screen.actions!.read(form, context);
    const html = await screen.render(context);
    expect(html).toContain('na &lt;b&gt;zwierzaki');
    expect(await count('SELECT COUNT(*) FROM {gv_gifts}')).toBe(0);
    const answer = new FormData();
    answer.set('statement', /name="statement" value="(\d+)"/.exec(html)![1]);
    answer.set(/name="(bank:\w+)"/.exec(html)![1], 'new:0');
    expect(await screen.actions!.take(answer, context)).toBe('Zapisane wpłaty: 1.');
    expect(await screen.render(context)).toContain('Zapisane już wcześniej: 1.');
    await expect((async () => screen.actions!.read(new FormData(), context))()).rejects.toThrow('Wybierz plik');
  });
});
describe('letters to donors', () => {
  const donor = async (email: string, contact: boolean): Promise<void> => {
    await give(wish({ email, data: { contact } as never }));
    await pay(await last());
  };
  const everyone = { post: 0, since: '', regular: false };
  it('go only to people who agreed, once, with a way to take the agreement back', async () => {
    await donor('tak@example.com', true);
    await donor('nie@example.com', false);
    await donor('potem@example.com', true);
    sent.length = 0;
    expect(await peopleFor(everyone)).toEqual(['potem@example.com', 'tak@example.com']);
    expect([
      await peopleFor({ ...everyone, post: 99 }),
      await peopleFor({ ...everyone, regular: true }),
      await peopleFor({ ...everyone, since: '2999-01-01' }),
    ]).toEqual([[], [], []]);
    expect(await startMailing('Co słychać', 'Pierwszy <akapit>\n\nDrugi https://example.com/a.', everyone)).toBe(2);
    await quiet('potem@example.com');
    expect([await letters.send(), await letters.send()]).toEqual([1, 0]);
    expect(sent.map((one) => one.to)).toEqual(['tak@example.com']);
    expect(sent[0].html).toContain('<p>Pierwszy &lt;akapit&gt;</p>');
    expect((await letters.list())[0]).toMatchObject({ status: 'done', sent: 1, all: 2 });
    const url = new URL(sent[0].headers!['List-Unsubscribe'].slice(1, -1));
    const ask = (method: string): Promise<Response> | Response =>
      pluginRoute('giving/quiet')!({ request: new Request(url, { method }), url, user: null, address: '', sure: false });
    expect(await (await ask('GET')).text()).toContain('<form method="post">');
    expect(await peopleFor(everyone)).toEqual(['tak@example.com']);
    expect((await ask('POST')).status).toBe(200);
    expect(await peopleFor(everyone)).toEqual([]);
    const wrong = new URL('https://example.com/pressa/giving/quiet?of=a@b.pl.xxx');
    expect(
      (await pluginRoute('giving/quiet')!({ request: new Request(wrong), url: wrong, user: null, address: '', sure: false })).status,
    ).toBe(404);
    await expect(startMailing('a', 'b', everyone)).rejects.toThrow('Nikt');
  });
  it('wait for the mail to work, and stop when asked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await donor('tak@example.com', true);
    sent.length = 0;
    await startMailing('a', 'b', everyone);
    mailDown = true;
    expect(await letters.send()).toBe(0);
    mailDown = false;
    expect(await letters.send()).toBe(1);
    await startMailing('c', 'd', everyone);
    await letters.stop((await letters.list())[0].id);
    expect(await letters.send()).toBe(0);
  });
});
it('gives the list of gifts of any year, and only to people who may see it', async () => {
  for (const day of ['2024-03-01', '2025-04-01']) {
    await give(wish({ name: day }));
    await receive(await last(), day);
  }
  const csv = async (year: string, role: string | null): Promise<string> => {
    const url = new URL(`https://example.com/pressa/giving/csv?year=${year}`);
    const user = role ? ({ id: 1, role, email: 'a@example.com', name: 'A' } as never) : null;
    return (await pluginRoute('giving/csv')!({ request: new Request(url), url, user, address: '', sure: false })).text();
  };
  expect([(await csv('2024', 'administrator')).split('\n').length, (await csv('all', 'administrator')).split('\n').length]).toEqual([3, 4]);
  expect(await csv('all', null)).not.toContain('2024-03-01');
});
it('shows where the money went', async () => {
  const post = await campaign();
  await give(wish({ post: post.id }));
  await pay(await last());
  await insert('gv_costs', { post_id: post.id, day: '2026-03-01', title: 'Siano <1>', amount: 2000, document: 'FV 1', created_at: now() });
  const html = await reportHtml(post.id, '');
  expect(html).toMatch(/50,00.*20,00.*30,00/s);
  expect(html).toContain('Siano &lt;1&gt;');
  expect(html).not.toContain('FV 1');
  expect(taxHtml('Leczenie')).toMatch(/0000123456.*Leczenie/s);
});

describe('volunteers', () => {
  const shift = (need: number, hours = 48): Promise<number> =>
    insert('gv_shifts', {
      post_id: null,
      title: 'Zbiórka karmy',
      place: 'Rynek',
      about: '',
      start_at: new Date(Date.now() + hours * 36e5).toISOString(),
      end_at: new Date(Date.now() + (hours + 3) * 36e5).toISOString(),
      need,
      created_at: now(),
    });
  it('take a place only after they confirm, and never more than there are', async () => {
    const id = await shift(2);
    const people = await Promise.all(
      Array.from({ length: 6 }, (_, index) => askShifts({ name: `P${index}`, email: `p${index}@example.com`, phone: '' }, [id])),
    );
    expect(await count("SELECT COUNT(*) FROM {gv_signups} WHERE status = 'yes'")).toBe(0);
    const full = await Promise.all(people.map((one) => confirmShifts(one.id)));
    expect([await count("SELECT COUNT(*) FROM {gv_signups} WHERE status = 'yes'"), full.filter((list) => list.length).length]).toEqual([
      2, 4,
    ]);
    // The same person asking twice stays one person.
    expect((await askShifts({ name: 'P0', email: 'p0@example.com', phone: '' }, [id])).id).toBe(people[0].id);
    expect(await count('SELECT COUNT(*) FROM {gv_signups}')).toBe(6);
  });
  it('get a paper about their hours', async () => {
    const id = await shift(0);
    const helper = await askShifts({ name: 'Jan Kot', email: 'jan@example.com', phone: '' }, [id]);
    await run("UPDATE {gv_signups} SET status = 'done', minutes = 210");
    expect(await minutesOf(helper.id)).toBe(210);
    expect(await pdfText(await helperPaper('Jan Kot', 210, [{ title: 'Zbiórka karmy', start_at: now(), minutes: 210 }]))).toMatch(
      /Jan Kot.*3:30/s,
    );
  });
});

it('moves the end of a membership with every fee', async () => {
  const id = await insert('gv_members', {
    number: '7',
    name: 'Ewa',
    email: 'ewa@example.com',
    status: 'active',
    fee: 1000,
    every: 'm1',
    since: '2026-01-31',
    paid_until: null,
    told_on: '',
    note: '',
    created_at: now(),
    updated_at: now(),
  });
  expect(owes((await findMember(id))!, '2026-02-01')).toBe(true);
  for (const until of ['2026-02-28', '2026-03-31']) {
    await give(wish({ member: id, amount: 1000, name: 'Ewa', email: 'ewa@example.com' }));
    await pay(await last());
    expect((await findMember(id))!.paid_until).toBe(until);
  }
  expect([(await last()).kind, owes((await findMember(id))!, '2026-03-15')]).toEqual(['fee', false]);
});

it('gives and removes what is known about a person, but keeps papers the books need', async () => {
  await give(wish({ shown: 'Ola', message: 'Hej' }));
  await pay(await last());
  await give(wish());
  await askShifts({ name: 'Ola', email: 'ola@example.com', phone: '1' }, []);
  const data = (await applyFilters('personal.export', {}, 'ola@example.com')) as Record<string, unknown[]>;
  expect([data.gifts.length, data.volunteer.length]).toEqual([2, 1]);
  let removed = 0;
  await doAction('personal.erase', 'ola@example.com', (number) => {
    removed += number;
  });
  expect(removed).toBeGreaterThan(2);
  expect(await all('SELECT status, name, shown, message FROM {gv_gifts} ORDER BY id')).toEqual([
    { status: 'paid', name: 'Ola Żak', shown: '', message: '' },
    { status: 'waiting', name: '', shown: '', message: '' },
  ]);
  expect(await count('SELECT COUNT(*) FROM {gv_helpers}')).toBe(0);
});
