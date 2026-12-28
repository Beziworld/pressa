import { createDecipheriv, createHash, createVerify, constants, privateDecrypt, X509Certificate } from 'node:crypto';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoiceSheet } from '../plugins/shop/admin-invoices.ts';
import { itemsOf, priceOf, setStock } from '../plugins/shop/catalog.ts';
import { fa3Sums } from '../plugins/shop/fa3.ts';
import {
  buyerOf,
  correct,
  correctionsOf,
  findInvoice,
  invoicesOf,
  issue,
  issueFor,
  linesNow,
  patternFor,
  repair,
  verifyUrl,
  type Invoice,
} from '../plugins/shop/invoices.ts';
import { signedRequest, workKsef } from '../plugins/shop/ksef.ts';
import { findOrder, moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { all, get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost } from '../src/core/posts.ts';
import { CERTIFICATE, KEY } from './ksef-certificate.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
const SELLER = { seller_name: 'Sklep Testowy', seller_nip: '1111111111', seller_street: 'Długa 1', seller_city: '00-001 Warszawa' };
const configure = async (more: object): Promise<void> => setOption('plugin_shop', { ...option<object>('plugin_shop', {}), ...more });
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  await setOption('admin_email', 'office@example.com');
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', SELLER);
  await togglePlugin('shop', true);
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        sent.push(message);
      },
    }),
    10,
    'test',
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});

let keys = 0;
async function buy(
  prices: [price: string, quantity: number, rate?: string, discount?: number][],
  data = {},
  shipping = 1500,
): Promise<Order> {
  const key = `i-${++keys}`;
  const lines = [];
  for (const [price, quantity, rate = '23', discount = 0] of prices) {
    const post = await savePost({
      type: 'product',
      status: 'publish',
      title: `Thing & <co> ${key} ${lines.length}`,
      meta: { shop_kind: 'simple', shop_price: price, shop_rate: rate },
    });
    const [item] = await itemsOf(post.id);
    await setStock(item.id, 10, '', null);
    lines.push({
      item: (await itemsOf(post.id))[0],
      post,
      fields: {},
      price: priceOf(item),
      quantity,
      total: priceOf(item).now * quantity,
      discount,
      problem: '' as const,
    });
  }
  return (
    await placeOrder({
      key,
      email: 'ola@example.com',
      userId: null,
      visitor: '',
      lines,
      shipping: {
        id: 's',
        name: 'Kurier',
        price: shipping,
        rate: '23',
        about: '',
        cod: true,
        pickup: false,
        carrier: '',
        point: false,
        places: '',
        days: { from: 0, to: 0 },
      },
      currency: 'PLN',
      payment: { id: 'cod', name: '', about: '', text: '', fee: 0, later: true, hold: 0 },
      data: {
        address: { name: 'Ola Nowak', street: 'Krótka 2', postcode: '00-002', city: 'Warszawa', country: 'PL' },
        phone: '',
        company: 'Firma Oli',
        nip: '5260250274',
        note: '',
        language: 'pl',
        shippingName: 'Kurier',
        paymentName: 'Za pobraniem',
        paymentText: '',
        extra: [],
        consents: [],
        ...data,
      },
    })
  ).order;
}
const parsed = (invoice: Invoice): any => {
  expect(XMLValidator.validate(invoice.xml!)).toBe(true);
  return new XMLParser({ parseTagValue: false }).parse(invoice.xml!).Faktura;
};

it('numbers documents one after another without gaps, also when many are issued at once', async () => {
  const orders = [];
  for (let round = 0; round < 6; round++) orders.push(await buy([['10', 1]]));
  const made = await Promise.all([...orders, ...orders].map((order) => issue(order, 'invoice', null)));
  expect(made.filter((one) => one.fresh)).toHaveLength(6);
  const year = new Date().getFullYear();
  expect((await all<{ number: string }>('SELECT number FROM {shop_invoices}')).map((row) => row.number).sort()).toEqual(
    [1, 2, 3, 4, 5, 6].map((number) => `FV/${number}/${year}`),
  );
  expect(patternFor('invoice', 'A/{nr}/{miesiac}/{rok}', '2026-03-04')).toBe('A/{nr}/03/2026');
  // Without a year the numbers would come round again.
  expect(patternFor('invoice', 'A/{nr}', '2026-03-04')).toBe('FV/{nr}/2026');
});
it('writes sums that agree to the last grosz with what was paid', async () => {
  const order = await buy([
    ['19,99', 3, '23', 500],
    ['7,35', 1, '8'],
    ['12', 2, '5'],
    ['5', 1, '0'],
  ]);
  const { invoice } = await issue(order, 'invoice', null);
  const { Fa, Podmiot2 } = parsed(invoice);
  expect(Podmiot2.DaneIdentyfikacyjne).toEqual({ NIP: '5260250274', Nazwa: 'Firma Oli' });
  const cents = (value: string): number => Math.round(Number(value) * 100);
  expect(cents(Fa.P_15)).toBe(order.total);
  expect(['P_13_1', 'P_14_1', 'P_13_2', 'P_14_2', 'P_13_3', 'P_14_3', 'P_13_6_1'].reduce((sum, name) => sum + cents(Fa[name]), 0)).toBe(
    order.total,
  );
  expect(Fa.FaWiersz.reduce((sum: number, row: any) => sum + cents(row.P_11A), 0)).toBe(order.total);
  expect(Fa.FaWiersz[0]).toMatchObject({ P_9B: '19.99', P_10: '5.00', P_11A: '54.97', P_12: '23' });
  expect(Fa.FaWiersz.at(-1)).toMatchObject({ P_7: 'Dostawa: Kurier', P_11A: '15.00' });
});
it('names buyers from abroad and private people the way the structure wants', async () => {
  const who = async (country: string, nip: string, company = 'Co'): Promise<any> =>
    parsed((await issue(await buy([['10', 1]]), 'invoice', null, { name: company, nip, street: 'A 1', city: 'B', country })).invoice)
      .Podmiot2.DaneIdentyfikacyjne;
  expect(await who('DE', 'DE123456789')).toEqual({ KodUE: 'DE', NrVatUE: '123456789', Nazwa: 'Co' });
  expect(await who('GR', 'EL123456789')).toEqual({ KodUE: 'EL', NrVatUE: '123456789', Nazwa: 'Co' });
  expect(await who('US', '12-345')).toEqual({ KodKraju: 'US', NrID: '12345', Nazwa: 'Co' });
  expect(await who('PL', '')).toEqual({ BrakID: '1', Nazwa: 'Co' });
  await expect(who('PL', '1234567890')).rejects.toThrow('NIP');
});
it('asks for the legal ground before selling without VAT, and then has no tax at all', async () => {
  await configure({ seller_exempt: true });
  const order = await buy([['10', 1]]);
  await expect(issue(order, 'invoice', null)).rejects.toThrow('zwolnienia');
  await configure({ exemption: 'art. 113 ust. 1' });
  const { invoice } = await issue(order, 'invoice', null);
  expect(fa3Sums(invoice.data)).toEqual([{ rate: 'zw', gross: order.total, tax: 0 }]);
  expect(parsed(invoice).Fa.Adnotacje.Zwolnienie).toEqual({ P_19: '1', P_19A: 'art. 113 ust. 1' });
});
it('corrects from the state before, any number of times, and never upwards', async () => {
  const { invoice } = await issue(
    await buy([
      ['10', 3],
      ['20', 1, '8'],
    ]),
    'invoice',
    null,
  );
  const buyer = invoice.data.buyer;
  const change = async (lines: [number, number][], key: string, more = {}) =>
    correct(invoice, { lines: lines.map(([quantity, total]) => ({ quantity, total })), buyer, reason: 'Return', key, ...more }, null);
  const { invoice: first } = await change(
    [
      [2, 2000],
      [1, 2000],
      [1, 1500],
    ],
    'a',
  );
  expect(
    await change(
      [
        [2, 2000],
        [1, 2000],
        [1, 1500],
      ],
      'a',
    ),
  ).toMatchObject({ fresh: false, invoice: { id: first.id } });
  expect(first.total).toBe(-1000);
  const { Fa } = parsed(first);
  expect([Fa.RodzajFaktury, Fa.P_13_1, Fa.P_14_1, Fa.P_13_2, Fa.DaneFaKorygowanej.NrFaKorygowanej]).toEqual([
    'KOR',
    '-8.13',
    '-1.87',
    '0.00',
    invoice.number,
  ]);
  expect(Fa.FaWiersz.map((row: any) => [row.P_8B, row.StanPrzed])).toEqual([
    ['3', '1'],
    ['1', '1'],
    ['1', '1'],
    ['2', undefined],
    ['1', undefined],
    ['1', undefined],
  ]);
  await expect(
    change(
      [
        [3, 3000],
        [1, 2000],
        [1, 1500],
      ],
      'b',
    ),
  ).rejects.toThrow('więcej');
  await expect(
    change(
      [
        [2, 2000],
        [1, 2000],
        [1, 1500],
      ],
      'c',
    ),
  ).rejects.toThrow('niczego');
  const { invoice: moved } = await change(
    [
      [2, 2000],
      [1, 2000],
      [1, 1500],
    ],
    'd',
    { buyer: { ...buyer, street: 'Nowa 9', nip: '1111111111' } },
  );
  // A number of the buyer cannot be corrected, only the rest of the data.
  expect([moved.total, moved.data.buyer.nip, parsed(moved).Fa.Podmiot2K.Adres.AdresL1]).toEqual([0, '5260250274', 'Krótka 2']);
  const { invoice: last } = await change(
    [
      [0, 0],
      [0, 0],
      [0, 0],
    ],
    'e',
    { buyer: moved.data.buyer },
  );
  expect(invoice.total + (await correctionsOf(invoice.id)).reduce((sum, one) => sum + one.total, 0)).toBe(0);
  expect([(await linesNow(invoice)).map((line) => line.total), last.data.lines[0].quantity]).toEqual([[0, 0, 0], 0]);
  // After a full correction the order may get a new invoice, with the right number of the buyer.
  expect((await issue((await findOrder(invoice.order_id!))!, 'invoice', null, { ...buyer, nip: '1111111111' })).fresh).toBe(true);
});
it('issues by itself what the settings say, once, and tells the owner when it cannot', async () => {
  await configure({ invoices: 'receipts', invoice_when: 'sent' });
  const [firm, person] = [await buy([['10', 1]]), await buy([['10', 1]], { company: '', nip: '' })];
  for (const order of [firm, person]) {
    await moveOrder(order, 'sent', null);
    await issueFor((await findOrder(order.id))!);
    await moveOrder((await findOrder(order.id))!, 'done', null);
  }
  expect([(await invoicesOf(firm.id)).map((one) => one.kind), (await invoicesOf(person.id)).map((one) => one.kind)]).toEqual([
    ['invoice'],
    ['receipt'],
  ]);
  expect(sent.filter((message) => message.html.includes('/pressa/shop/invoice?')).length).toBe(2);
  await configure({ seller_nip: '' });
  const other = await buy([['10', 1]]);
  await moveOrder(other, 'sent', null);
  expect((await get('SELECT text FROM {shop_events} WHERE order_id = ? AND kind = ?', other.id, 'note'))!.text).toContain(
    'nie została wystawiona',
  );
});
it('gives a PDF only to somebody with the link, and a sheet without formulas', async () => {
  const { invoice } = await issue(await buy([['10', 1]], { company: '=HYPERLINK("x")' }), 'invoice', null);
  const open = async (query: string): Promise<Response> => {
    const url = new URL(`http://localhost:4321/pressa/shop/invoice?${query}`);
    return pluginRoute('shop/invoice')!({ request: new Request(url), url, user: null, address: '10.0.0.5', sure: false });
  };
  const link = new URL(
    /href="([^"]+)"/.exec((await import('../plugins/shop/invoices.ts')).invoiceUrl(invoice.id).replace(/^/, 'href="').concat('"'))![1],
  ).searchParams;
  const pdf = Buffer.from(await (await open(String(link))).arrayBuffer());
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  link.set('id', String(invoice.id + 1));
  expect([(await open(String(link))).status, (await open(`id=${invoice.id}`)).status]).toEqual([404, 404]);
  expect(await invoiceSheet([invoice.id])).toContain(`"'=HYPERLINK(""x"")"`);
});

/** A stand-in for KSeF that opens what it gets, as the real one does. */
function ministry(answer: (xml: string, turn: number) => { code: number; description?: string; extensions?: object }) {
  const got: string[] = [];
  const state = { down: false, lost: false };
  let key: Buffer;
  let iv: Buffer;
  const say = (body: unknown, status = 200): Response => new Response(status === 204 ? null : JSON.stringify(body), { status });
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    const path = new URL(address).pathname.replace('/v2', '');
    const body = typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : null;
    if (state.down) return say({}, 503);
    if (path === '/auth/challenge') return say({ challenge: 'C', timestampMs: 5 });
    if (path === '/security/public-key-certificates')
      return say([
        {
          certificate: CERTIFICATE.raw.toString('base64'),
          publicKeyId: 'P',
          validFrom: '2020-01-01T00:00:00Z',
          validTo: '2090-01-01T00:00:00Z',
          usage: ['KsefTokenEncryption', 'SymmetricKeyEncryption'],
        },
      ]);
    const opened = (value: string): Buffer =>
      privateDecrypt({ key: KEY, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(value, 'base64'));
    if (path === '/auth/ksef-token') {
      expect(opened(body.encryptedToken).toString()).toBe('secret-token|5');
      return say({ referenceNumber: 'A', authenticationToken: { token: 'T' } }, 202);
    }
    if (path === '/auth/rev2/A') return say({ status: { code: 200, description: 'ok' } });
    if (path === '/auth/token/redeem') return say({ accessToken: { token: 'pass', validUntil: new Date(Date.now() + 9e5).toISOString() } });
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer pass');
    if (path === '/sessions/online') {
      key = opened(body.encryption.encryptedSymmetricKey);
      iv = Buffer.from(body.encryption.initializationVector, 'base64');
      return say({ referenceNumber: 'S' }, 201);
    }
    if (path === '/sessions/online/S/invoices') {
      const cipher = createDecipheriv('aes-256-cbc', key, iv);
      const xml = Buffer.concat([cipher.update(Buffer.from(body.encryptedInvoiceContent, 'base64')), cipher.final()]);
      expect([body.invoiceHash, body.invoiceSize]).toEqual([createHash('sha256').update(xml).digest('base64'), xml.length]);
      got.push(xml.toString());
      if (state.lost) {
        state.lost = false;
        throw new TypeError('fetch failed');
      }
      return say({ referenceNumber: `I${got.length}` }, 202);
    }
    if (path.endsWith('/close')) return say(null, 204);
    if (path.endsWith('/upo')) return new Response('<UPO/>');
    if (path.startsWith('/invoices/ksef/')) return new Response(got[0]);
    const turn = Number(/I(\d+)$/.exec(path)![1]);
    const { code, ...status } = answer(got[turn - 1], turn);
    return say({ ksefNumber: code === 200 ? `K-${turn}` : null, status: { code, description: '', ...status } });
  });
  return { got, state };
}
const ksef = (): Promise<void> => configure({ ksef: 'test', ksef_by: 'token', ksef_token: encrypt('secret-token') });
it('sends invoices to KSeF once, writes the number down and only then tells the customer', async () => {
  await ksef();
  const { got } = ministry(() => ({ code: 200 }));
  const { invoice } = await issue(await buy([['10', 1]]), 'invoice', null);
  const { invoice: consumer } = await issue(await buy([['10', 1]], { company: '', nip: '' }), 'invoice', null);
  expect([invoice.ksef_status, consumer.ksef_status, sent.length]).toEqual(['waiting', '', 0]);
  await expect(
    correct(invoice, { lines: [], buyer: buyerOf((await findOrder(invoice.order_id!))!), reason: 'x', key: 'k' }, null),
  ).rejects.toThrow('KSeF');
  await Promise.all([workKsef(1), workKsef(1), workKsef(1)]);
  const done = (await findInvoice(invoice.id))!;
  expect([got, done.ksef_status, done.ksef_number, done.upo]).toEqual([[invoice.xml], 'done', 'K-1', '<UPO/>']);
  expect(sent.map((message) => message.html.includes('K-1'))).toEqual([true]);
  expect(verifyUrl(done)).toBe(
    `https://qr-test.ksef.mf.gov.pl/invoice/1111111111/${done.issued_on.split('-').reverse().join('-')}/${createHash('sha256').update(done.xml!).digest('base64url')}`,
  );
});
it('waits out a break of KSeF and knows its own invoice after a lost answer', async () => {
  await ksef();
  const { state, got } = ministry((_xml, turn) =>
    turn === 1 ? { code: 200 } : { code: 440, description: 'Duplikat', extensions: { originalKsefNumber: 'K-ORIGINAL' } },
  );
  const { invoice } = await issue(await buy([['11', 1]]), 'invoice', null);
  const again = (): Promise<unknown> => run('UPDATE {shop_invoices} SET ksef_next = NULL');
  state.down = true;
  await workKsef(0);
  expect(await findInvoice(invoice.id)).toMatchObject({
    ksef_status: 'waiting',
    ksef_tries: 1,
    ksef_error: expect.stringContaining('503'),
  });
  await workKsef(0);
  expect((await findInvoice(invoice.id))!.ksef_tries).toBe(1);
  Object.assign(state, { down: false, lost: true });
  await again();
  await workKsef(0);
  await again();
  await workKsef(0);
  expect([got.length, (await findInvoice(invoice.id))!.ksef_status, (await findInvoice(invoice.id))!.ksef_number]).toEqual([
    2,
    'done',
    'K-ORIGINAL',
  ]);
});
it('does not take a stranger with the same number for its own, and sends again after a repair', async () => {
  await ksef();
  let refuse = true;
  const { got } = ministry(() =>
    refuse ? { code: 440, description: 'Duplikat faktury', extensions: { originalKsefNumber: 'K-OTHER' } } : { code: 200 },
  );
  const { invoice } = await issue(await buy([['12', 1]]), 'invoice', null);
  got.push('<other/>');
  await workKsef(0);
  expect(await findInvoice(invoice.id)).toMatchObject({ ksef_status: 'failed', ksef_error: 'Duplikat faktury', ksef_number: '' });
  expect(sent.map((message) => message.to)).toEqual(['office@example.com']);
  refuse = false;
  await repair((await findInvoice(invoice.id))!, { ...invoice.data.buyer, name: 'Lepsza nazwa' });
  await workKsef(0);
  expect(await findInvoice(invoice.id)).toMatchObject({ ksef_status: 'done', number: invoice.number });
  expect(got.at(-1)).toContain('Lepsza nazwa');
});
it('signs the request to sign in so that others can check it', () => {
  const xml = signedRequest('CH-1', '1111111111', { certificate: CERTIFICATE, key: KEY }, new Date('2026-01-02T03:04:05Z'));
  expect(XMLValidator.validate(xml)).toBe(true);
  const info = /<ds:SignedInfo>.*<\/ds:SignedInfo>/
    .exec(xml)![0]
    .replace('<ds:SignedInfo>', '<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">');
  expect(
    createVerify('sha256')
      .update(info)
      .verify(new X509Certificate(CERTIFICATE.raw).publicKey, /<ds:SignatureValue>(.*?)</.exec(xml)![1], 'base64'),
  ).toBe(true);
  expect(info).toContain(
    createHash('sha256')
      .update(xml.replace(/<ds:Signature .*<\/ds:Signature>/, ''))
      .digest('base64'),
  );
});
