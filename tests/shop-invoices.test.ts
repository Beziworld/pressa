import { createDecipheriv, createHash, createVerify, constants, privateDecrypt, verify, X509Certificate } from 'node:crypto';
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
  invoiceUrl,
  issue,
  issueFor,
  issueLoose,
  linesNow,
  patternFor,
  repair,
  verifyUrl,
  type Invoice,
} from '../plugins/shop/invoices.ts';
import { certificateDays, certificateUrl, signedRequest, workKsef } from '../plugins/shop/ksef.ts';
import { findOrder, moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { all, get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { noticesFor } from '../src/core/notices.ts';
import { savePost } from '../src/core/posts.ts';
import { runNow } from '../src/core/schedule.ts';
import { CERTIFICATE, KEY } from './ksef-certificate.ts';
import { account, freshSite } from './setup.ts';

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
it('hands out an invoice without a number only as an offline one, with both codes', async () => {
  await ksef();
  const { state, got } = ministry(() => ({ code: 200 }));
  const modes: unknown[] = [];
  const inner = fetch;
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    if (address.endsWith('/sessions/online/S/invoices')) modes.push(JSON.parse(String(init.body)).offlineMode);
    return inner(address, init);
  });
  const { invoice } = await issue(await buy([['10', 1]]), 'invoice', null);
  const read = async (user: any = null): Promise<{ status: number; text: string }> => {
    const url = new URL(invoiceUrl(invoice.id));
    const response = await pluginRoute('shop/invoice')!({ request: new Request(url), url, user, address: '10.0.0.5', sure: false });
    const { extractText } = await import('unpdf');
    return {
      status: response.status,
      text:
        response.headers.get('content-type') === 'application/pdf'
          ? (await extractText(new Uint8Array(await response.arrayBuffer()), { mergePages: true })).text
          : await response.text(),
    };
  };
  state.down = true;
  await workKsef(0);
  // Without the certificate the buyer waits and the owner sees only a preview.
  expect(await read()).toMatchObject({ status: 409, text: expect.stringContaining('czeka na numer') });
  const owner = await read(await account('boss', 'administrator'));
  expect([owner.text.includes('PODGLĄD'), owner.text.includes('OFFLINE')]).toEqual([true, false]);
  const pem = (type: string, der: Buffer): string => `-----BEGIN ${type}-----\n${der.toString('base64')}\n-----END ${type}-----`;
  await configure({
    ksef_offline_cert: pem('CERTIFICATE', CERTIFICATE.raw),
    ksef_offline_key: encrypt(pem('PRIVATE KEY', KEY.export({ format: 'der', type: 'pkcs8' }) as Buffer)),
  });
  const link = certificateUrl((await findInvoice(invoice.id))!);
  const [, path, signature] = /^https:\/\/(.+)\/([\w-]+)$/.exec(link)!;
  expect(path).toBe(`qr-test.ksef.mf.gov.pl/certificate/Nip/1111111111/1111111111/${CERTIFICATE.serialNumber}/${invoice.hash}`);
  expect(
    verify(
      'sha256',
      Buffer.from(path),
      { key: CERTIFICATE.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
      Buffer.from(signature, 'base64url'),
    ),
  ).toBe(true);
  const { text } = await read();
  expect([text.includes('OFFLINE'), text.includes('CERTYFIKAT'), text.includes('PODGLĄD')]).toEqual([true, true, false]);
  // A longer break sends the offline picture by itself, and the one with the number comes when KSeF is back.
  for (let turn = 0; turn < 5; turn++) {
    await run('UPDATE {shop_invoices} SET ksef_next = NULL');
    await workKsef(0);
  }
  expect(sent.filter((message) => message.html.includes('OFFLINE')).length).toBe(1);
  state.down = false;
  await run('UPDATE {shop_invoices} SET ksef_next = NULL');
  await workKsef(1);
  expect([got.length, modes]).toEqual([1, [true]]);
  const done = await read();
  expect([done.text.includes('K-1'), done.text.includes('CERTYFIKAT')]).toEqual([true, false]);
  expect(sent.filter((message) => message.html.includes('K-1')).length).toBe(1);
});
it('never hands out an invoice KSeF has refused', async () => {
  await ksef();
  ministry(() => ({ code: 430, description: 'Błąd' }));
  const { invoice } = await issue(await buy([['10', 1]]), 'invoice', null);
  await workKsef(0);
  const url = new URL(invoiceUrl(invoice.id));
  const response = await pluginRoute('shop/invoice')!({ request: new Request(url), url, user: null, address: '10.0.0.5', sure: false });
  expect(response.status).toBe(409);
});
it('warns before the certificate for KSeF ends', async () => {
  const pem = `-----BEGIN CERTIFICATE-----\n${CERTIFICATE.raw.toString('base64')}\n-----END CERTIFICATE-----`;
  await configure({ ksef: 'test', ksef_by: 'certificate', ksef_cert: pem });
  const user = await account('boss', 'administrator');
  await runNow('shop/certificates');
  expect(noticesFor(user).filter((one) => one.plugin === 'shop')).toEqual([]);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(CERTIFICATE.validTo) - 13.5 * 864e5 - 5e3 });
  try {
    expect(certificateDays(option('plugin_shop', {}))[0].days).toBe(13);
    vi.setSystemTime(Date.parse(CERTIFICATE.validTo) - 14.5 * 864e5);
    await runNow('shop/certificates');
  } finally {
    vi.useRealTimers();
  }
  expect(noticesFor(user).find((one) => one.plugin === 'shop')?.text).toContain('za 14 dni');
  expect(sent.map((message) => message.subject)).toEqual(['Certyfikat KSeF wymaga wymiany']);
});

const LOOSE = {
  kind: 'invoice' as const,
  buyer: { name: 'Firma Jana', nip: '526-025-02-74', street: 'Polna 3', city: '00-003 Warszawa', country: 'PL' },
  email: 'jan@example.com',
  lines: [{ name: 'Montaż', quantity: 2, price: 12300, rate: '23' }],
  payment: 'Przelew',
  soldOn: '2027-01-02',
  due: '2027-01-20',
  paidOn: '',
  note: '',
  key: 'k'.repeat(24),
};
it('issues a proforma that never reaches KSeF or the accounting', async () => {
  await configure({ ksef: 'test', account: 'Bank 11 2222' });
  const order = await buy([['100', 1]]);
  const { invoice } = await issue(order, 'proforma', null);
  expect([invoice.number.slice(0, 4), invoice.xml, invoice.ksef_status, invoice.ksef_env]).toEqual(['PRO/', null, '', '']);
  // The invoice comes later, next to the proforma, and takes the first number of its own series.
  const real = await issue(order, 'invoice', null);
  expect([real.fresh, real.invoice.number.slice(0, 5), real.invoice.ksef_status]).toEqual([true, 'FV/1/', 'waiting']);
  expect((await issue(order, 'proforma', null)).invoice.id).toBe(invoice.id);
  await expect(correct(invoice, { lines: [], buyer: invoice.data.buyer, reason: 'x', key: 'k' }, null)).rejects.toThrow('tylko fakturę');
  const boss = await account('boss', 'administrator');
  const month = invoice.issued_on.slice(0, 7);
  const url = new URL(`http://localhost/x?month=${month}`);
  const answer = await pluginRoute('shop/invoices')!({ request: new Request(url), url, user: boss, address: '10.0.0.5', sure: false });
  const sheet = await answer.text();
  expect(sheet).toContain(real.invoice.number);
  expect(sheet).not.toContain('PRO/');
  const { invoicePdf } = await import('../plugins/shop/invoice-pdf.ts');
  const { extractText } = await import('unpdf');
  const { text } = await extractText(new Uint8Array(await invoicePdf(invoice, null)), { mergePages: true });
  expect(text).toContain('Proforma nie jest fakturą VAT');
});
it('issues an invoice for a sale outside the shop', async () => {
  await configure({ ksef: 'test', account: 'Bank 11 2222' });
  const boss = await account('boss', 'administrator');
  const { invoice, fresh } = await issueLoose(LOOSE, boss.id);
  expect([fresh, invoice.total, invoice.order_id, invoice.ksef_status, invoice.data.buyer.nip]).toEqual([
    true,
    24600,
    null,
    'waiting',
    '5260250274',
  ]);
  const { Fa } = parsed(invoice);
  expect(Fa.Platnosc).toEqual({ TerminPlatnosci: { Termin: '2027-01-20' }, PlatnoscInna: '1', OpisPlatnosci: 'Przelew' });
  expect([Fa.P_13_1, Fa.P_14_1, Fa.P_15, Fa.DodatkowyOpis]).toEqual(['200.00', '46.00', '246.00', undefined]);
  // The same form sent twice makes one document.
  expect((await issueLoose(LOOSE, boss.id)).invoice.id).toBe(invoice.id);
  const wrong = (more: object): Promise<unknown> => issueLoose({ ...LOOSE, key: 'other-key', ...more }, boss.id);
  await expect(wrong({ lines: [] })).rejects.toThrow('pozycję');
  await expect(wrong({ lines: [{ ...LOOSE.lines[0], quantity: 1.5 }] })).rejects.toThrow('Liczba');
  await expect(wrong({ lines: [{ ...LOOSE.lines[0], price: 0 }] })).rejects.toThrow('kwotę');
  await expect(wrong({ lines: [{ ...LOOSE.lines[0], rate: '99' }] })).rejects.toThrow('stawkę');
  await expect(wrong({ buyer: { ...LOOSE.buyer, nip: '123' } })).rejects.toThrow('NIP');
  await expect(wrong({ paidOn: '2999-01-01' })).rejects.toThrow('przyszłości');
  await expect(wrong({ due: 'soon' })).rejects.toThrow('datę');
  await expect(wrong({ key: '' })).rejects.toThrow('ważność');
});
it('makes an invoice from a proforma on the screen and sends the link', async () => {
  const boss = await account('boss', 'administrator');
  const screen = screens().find((one) => one.slug === 'invoices')!;
  const params = new URLSearchParams('new=1&kind=proforma');
  const context = { url: new URL('http://localhost/admin'), user: boss, params } as never;
  const form = new FormData();
  for (const [name, value] of Object.entries({
    kind: 'proforma',
    name: '<b>Jan</b>',
    city: '00-003 Warszawa',
    country: 'PL',
    email: 'jan@example.com',
    name_0: 'Montaż <x>',
    quantity_0: '2',
    price_0: '123,00',
    rate_0: '23',
    payment: 'Gotówka',
    key: 'screen-key-1',
  }))
    form.set(name, value);
  const bad = new FormData();
  form.forEach((value, name) => bad.set(name, value));
  bad.set('price_0', 'dużo');
  await expect(screen.actions!.loose(bad, context)).rejects.toThrow('kwotę');
  // What was typed is still there after the error.
  expect(await screen.render(context)).toContain('value="Montaż &lt;x&gt;"');
  const answer = (await screen.actions!.loose(form, context)) as { to: string };
  const id = Number(answer.to.split('=').at(-1));
  expect(sent.map((one) => [one.to, one.subject.slice(0, 20)])).toEqual([['jan@example.com', 'Faktura proforma PRO']]);
  expect(sent[0].html).not.toContain('do zamówienia');
  const show = (query: string): Promise<string> =>
    Promise.resolve(screen.render({ url: new URL('http://localhost/admin'), user: boss, params: new URLSearchParams(query) } as never));
  const page = await show(`id=${id}`);
  expect(page).toContain(`?new=${id}`);
  expect(page).not.toContain('<b>Jan</b>');
  const next = await show(`new=${id}`);
  expect(next).toContain('value="123,00"');
  expect(next).toContain('<option value="invoice" selected>');
});
