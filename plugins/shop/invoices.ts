import { createHash, randomBytes } from 'node:crypto';
import { all, count, get, insert, json, now, run, transaction } from '@/core/db';
import { labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { today } from './catalog';
import { fa3 } from './fa3';
import { isNip, RATES } from './money';
import { addNote, linesOf, patiently, shippingRate, type Order } from './orders';

export type InvoiceKind = 'invoice' | 'correction' | 'receipt' | 'proforma';
export const INVOICE_KIND: Record<InvoiceKind, string> = labels({
  invoice: 'Faktura',
  correction: 'Faktura korygująca',
  receipt: 'Potwierdzenie sprzedaży',
  proforma: 'Faktura proforma',
});
export type KsefStatus = '' | 'waiting' | 'sending' | 'sent' | 'done' | 'failed';
export const KSEF_STATUS: Record<KsefStatus, string> = labels({
  '': 'Poza KSeF',
  waiting: 'Czeka na wysłanie',
  sending: 'Wysyłana',
  sent: 'Czeka na numer',
  done: 'W KSeF',
  failed: 'Odrzucona',
});
export interface Buyer {
  name: string;
  nip: string;
  street: string;
  city: string;
  country: string;
}
export interface Seller {
  name: string;
  nip: string;
  street: string;
  city: string;
}
export interface InvoiceLine {
  name: string;
  sku: string;
  quantity: number;
  /** Gross price of one piece before a discount. */ price: number;
  discount: number;
  /** Gross value after the discount. */ total: number;
  rate: string;
}
export interface InvoiceData {
  seller: Seller;
  buyer: Buyer;
  lines: InvoiceLine[];
  currency: string;
  language: string;
  email: string;
  order: string;
  soldOn: string;
  paidOn: string;
  payment: string;
  /** Last day for paying. */ due?: string;
  /** Where to send a transfer. */ account?: string;
  /** Legal ground for selling without VAT. */
  exemption: string;
  note: string;
  /** What a correction changes: the lines and, when they differ, the data of the buyer from before it. */
  before?: InvoiceLine[];
  buyerBefore?: Buyer;
  reason?: string;
  /** When the buyer got the picture without a KSeF number. */ handed?: string;
}
export interface Invoice {
  id: number;
  order_id: number | null;
  parent_id: number | null;
  kind: InvoiceKind;
  number: string;
  issued_on: string;
  total: number;
  data: InvoiceData;
  xml: string | null;
  hash: string;
  ksef_env: string;
  ksef_status: KsefStatus;
  ksef_number: string;
  ksef_session: string;
  ksef_reference: string;
  ksef_error: string;
  ksef_tries: number;
  ksef_next: string | null;
  upo: string | null;
  mailed_at: string | null;
  created_at: string;
}
type Settings = Record<string, any>;
const settingsOf = (): Settings => option<Settings>('plugin_shop', {});
export const hydrateInvoice = (row: any): Invoice => ({ ...row, data: json(row.data, {}) });
export const findInvoice = async (id: number): Promise<Invoice | null> => {
  const row = await get('SELECT * FROM {shop_invoices} WHERE id = ?', id);
  return row ? hydrateInvoice(row) : null;
};
export const invoicesOf = async (orderId: number): Promise<Invoice[]> =>
  (await all('SELECT * FROM {shop_invoices} WHERE order_id = ? ORDER BY id', orderId)).map(hydrateInvoice);
export const correctionsOf = async (id: number): Promise<Invoice[]> =>
  (await all('SELECT * FROM {shop_invoices} WHERE parent_id = ? ORDER BY id', id)).map(hydrateInvoice);

export const sellerOf = (settings: Settings): Seller => ({
  name: String(settings.seller_name ?? '').trim(),
  nip: String(settings.seller_nip ?? '')
    .replace(/^PL/i, '')
    .replace(/[\s-]/g, ''),
  street: String(settings.seller_street ?? '').trim(),
  city: String(settings.seller_city ?? '').trim(),
});
export const canInvoice = (settings: Settings): boolean => {
  const seller = sellerOf(settings);
  return !!seller.name && isNip(seller.nip) && !!seller.street && !!seller.city;
};
const PATTERN: Record<InvoiceKind, string> = {
  invoice: 'FV/{nr}/{rok}',
  correction: 'KOR/{nr}/{rok}',
  receipt: 'PS/{nr}/{rok}',
  proforma: 'PRO/{nr}/{rok}',
};
/** Pattern of numbers for a day. The year and the place for the number are always there, or numbers would repeat. */
export function patternFor(kind: InvoiceKind, own: unknown, day: string): string {
  const text = String(own ?? '')
    .replace(/\s+/g, '')
    .slice(0, 60);
  const pattern = text.includes('{nr}') && text.includes('{rok}') ? text : PATTERN[kind];
  return pattern.replaceAll('{rok}', day.slice(0, 4)).replaceAll('{miesiac}', day.slice(5, 7)).replaceAll('{miesiąc}', day.slice(5, 7));
}
export const buyerOf = (order: Order): Buyer => {
  const { address, company, nip } = order.data;
  return {
    name: company || address.name,
    nip: company ? nip : '',
    street: address.street,
    city: `${address.postcode} ${address.city}`.trim(),
    country: address.country || 'PL',
  };
};
/** Where a document goes. Invoices for consumers go to KSeF only when the shop wants it, as the law leaves it open. */
function ksefFor(kind: InvoiceKind, buyer: Buyer, settings: Settings, parent?: Invoice): string {
  // A proforma is only an offer to pay, so KSeF never sees it.
  if (kind === 'receipt' || kind === 'proforma' || !settings.ksef || settings.ksef === 'off') return '';
  return buyer.nip || settings.ksef_people || parent?.ksef_number ? String(settings.ksef) : '';
}
export const hashOf = (xml: string): string => createHash('sha256').update(xml).digest('base64url');

/**
 * Gives the next number and writes the document down in one step, so numbers have no gaps and no
 * document comes twice for one `key`.
 */
async function write(
  kind: InvoiceKind,
  key: string,
  data: InvoiceData,
  order: number | null,
  userId: number | null,
  parent?: Invoice,
): Promise<{ invoice: Invoice; fresh: boolean }> {
  const settings = settingsOf();
  const known = async (): Promise<Invoice | null> => {
    const row = await get('SELECT * FROM {shop_invoices} WHERE make_key = ?', key);
    return row ? hydrateInvoice(row) : null;
  };
  const made = await known();
  if (made) return { invoice: made, fresh: false };
  const day = today();
  const series = patternFor(kind, settings[`number_${kind}`], day);
  if (!(await get('SELECT 1 AS found FROM {shop_series} WHERE name = ?', series)))
    await insert('shop_series', { name: series, last: 0 }).catch(() => undefined);
  const sum = (lines: InvoiceLine[] = []): number => lines.reduce((all_, line) => all_ + line.total, 0);
  const total = sum(data.lines) - sum(data.before);
  const env = ksefFor(kind, data.buyer, settings, parent);
  try {
    const id = await patiently(() =>
      transaction(async () => {
        await run('UPDATE {shop_series} SET last = last + 1 WHERE name = ?', series);
        const number = series.replace('{nr}', String((await get('SELECT last FROM {shop_series} WHERE name = ?', series))!.last));
        const xml =
          kind === 'receipt' || kind === 'proforma'
            ? null
            : fa3({
                number,
                issuedOn: day,
                total,
                data,
                made: new Date(),
                ...(parent ? { parent: { number: parent.number, issuedOn: parent.issued_on, ksef: parent.ksef_number } } : {}),
              });
        return insert('shop_invoices', {
          order_id: order,
          parent_id: parent?.id ?? null,
          kind,
          number,
          make_key: key,
          issued_on: day,
          total,
          data: JSON.stringify(data),
          xml,
          hash: xml ? hashOf(xml) : '',
          ksef_env: env,
          ksef_status: env ? 'waiting' : '',
          ksef_number: '',
          ksef_session: '',
          ksef_reference: '',
          ksef_error: '',
          ksef_tries: 0,
          ksef_next: null,
          upo: null,
          mailed_at: null,
          user_id: userId,
          created_at: now(),
        });
      }),
    );
    return { invoice: (await findInvoice(id))!, fresh: true };
  } catch (error) {
    const other = await known();
    if (other) return { invoice: other, fresh: false };
    throw error;
  }
}

const left = (invoice: Invoice, corrections: Invoice[]): InvoiceLine[] => (corrections.at(-1) ?? invoice).data.lines;
/** Lines of an invoice as they stand after every correction. */
export const linesNow = async (invoice: Invoice): Promise<InvoiceLine[]> => left(invoice, await correctionsOf(invoice.id));
export const buyerNow = async (invoice: Invoice): Promise<Buyer> => ((await correctionsOf(invoice.id)).at(-1) ?? invoice).data.buyer;

export function checkBuyer(buyer: Buyer): Buyer {
  const clean: Buyer = {
    name: buyer.name.trim().slice(0, 300),
    nip: buyer.nip.replace(/[\s-]/g, '').toUpperCase().slice(0, 30),
    street: buyer.street.trim().slice(0, 300),
    city: buyer.city.trim().slice(0, 200),
    country: buyer.country.trim().toUpperCase(),
  };
  if (clean.country === 'PL') clean.nip = clean.nip.replace(/^PL/, '');
  if (!clean.name || !clean.city || !/^[A-Z]{2}$/.test(clean.country)) throw new Error('Uzupełnij nazwę i adres nabywcy.');
  if (clean.nip && clean.country === 'PL' && !isNip(clean.nip)) throw new Error('Ten NIP jest błędny.');
  return clean;
}
/** Issues an invoice or a receipt for an order; for an order that has one already gives that one. */
export async function issue(
  order: Order,
  kind: 'invoice' | 'receipt' | 'proforma',
  userId: number | null,
  buyer = buyerOf(order),
): Promise<{ invoice: Invoice; fresh: boolean }> {
  const settings = settingsOf();
  if (!canInvoice(settings)) throw new Error('Uzupełnij dane sprzedawcy w ustawieniach sklepu.');
  if (order.currency !== 'PLN') throw new Error('Faktury wystawiamy tylko w złotych. Do tego zamówienia wystaw ją w programie księgowym.');
  if (order.status === 'cancelled' || order.total <= 0) throw new Error('Do tego zamówienia nie wystawimy dokumentu.');
  const mine = (await invoicesOf(order.id)).filter((one) => one.kind === kind);
  for (const one of mine)
    if (kind === 'receipt' || (await linesNow(one)).some((line) => line.total > 0)) return { invoice: one, fresh: false };
  const exempt = !!settings.seller_exempt;
  const lines: InvoiceLine[] = (await linesOf(order.id))
    .filter((line) => line.rate !== 'np')
    .map(({ name, sku, quantity, price, discount, total, rate }) => ({
      name,
      sku,
      quantity: Number(quantity),
      price: Number(price),
      discount: Number(discount),
      total: Number(total),
      rate: exempt ? 'zw' : rate,
    }));
  if (!lines.length) throw new Error('Sprzedaży karty podarunkowej nie dokumentuje faktura. Wystawisz ją do zakupu opłaconego kartą.');
  if (order.shipping_total)
    lines.push({
      name: t(order.data.shippingName ? 'Dostawa: {name}' : 'Dostawa i płatność', { name: order.data.shippingName }, mainLanguage()),
      sku: '',
      quantity: 1,
      price: Number(order.shipping_total),
      discount: 0,
      total: Number(order.shipping_total),
      rate: order.data.shippingRate ?? shippingRate(),
    });
  if (lines.some((line) => line.rate === 'zw') && !String(settings.exemption ?? '').trim() && kind !== 'receipt')
    throw new Error('Wpisz w ustawieniach podstawę prawną zwolnienia z VAT.');
  const sent = await get<{ created_at: string }>(
    "SELECT created_at FROM {shop_events} WHERE order_id = ? AND kind = 'status' AND (text = 'sent' OR text = 'done') ORDER BY id LIMIT 1",
    order.id,
  );
  const data: InvoiceData = {
    seller: sellerOf(settings),
    buyer: checkBuyer(buyer),
    lines,
    currency: order.currency,
    language: order.data.language || mainLanguage(),
    email: order.email,
    order: order.number,
    soldOn: sent ? today(new Date(sent.created_at)) : '',
    paidOn: order.paid_at ? today(new Date(order.paid_at)) : '',
    payment: order.data.paymentName,
    ...(order.payment === 'transfer' && !order.paid_at ? { account: String(settings.account ?? '').trim() } : {}),
    exemption: String(settings.exemption ?? '').trim(),
    note: String(settings.invoice_note ?? '').trim(),
  };
  const done = await write(kind, `${kind}:${order.id}:${mine.length}`, data, order.id, userId);
  if (done.fresh)
    await insert('shop_events', {
      order_id: order.id,
      kind: 'invoice',
      text: `${done.invoice.id}:${done.invoice.number}`,
      user_id: userId,
      created_at: now(),
    });
  return done;
}

export interface Loose {
  kind: 'invoice' | 'proforma';
  buyer: Buyer;
  email: string;
  lines: { name: string; quantity: number; price: number; rate: string }[];
  payment: string;
  soldOn: string;
  due: string;
  paidOn: string;
  note: string;
  /** Guards against the same form sent twice. */ key: string;
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value: string): boolean => DAY.test(value) && !Number.isNaN(Date.parse(value));
/** Issues a document for something sold outside the shop, so no order stands behind it. */
export async function issueLoose(input: Loose, userId: number): Promise<{ invoice: Invoice; fresh: boolean }> {
  const settings = settingsOf();
  if (!canInvoice(settings)) throw new Error('Uzupełnij dane sprzedawcy w ustawieniach sklepu.');
  if (!/^[\w-]{8,40}$/.test(input.key)) throw new Error('Formularz stracił ważność. Otwórz go jeszcze raz.');
  const email = input.email.trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Podaj poprawny adres e-mail.');
  for (const day of [input.soldOn, input.due, input.paidOn]) if (day && !isDay(day)) throw new Error('Podaj poprawną datę.');
  if (input.paidOn > today()) throw new Error('Data zapłaty nie może być z przyszłości.');
  const lines = input.lines.map(({ name, quantity, price, rate }): InvoiceLine => {
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!clean) throw new Error('Podaj nazwę każdej pozycji.');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) throw new Error('Liczba musi być całkowita i większa od zera.');
    if (!Number.isInteger(price) || price < 1 || price * quantity > 1e11) throw new Error('Wpisz poprawną kwotę.');
    if (!(RATES as string[]).includes(rate)) throw new Error('Wybierz stawkę VAT.');
    return { name: clean, sku: '', quantity, price, discount: 0, total: price * quantity, rate: settings.seller_exempt ? 'zw' : rate };
  });
  if (!lines.length) throw new Error('Dodaj przynajmniej jedną pozycję.');
  if (lines.some((line) => line.rate === 'zw') && !String(settings.exemption ?? '').trim())
    throw new Error('Wpisz w ustawieniach podstawę prawną zwolnienia z VAT.');
  return write(
    input.kind,
    `loose:${input.kind}:${input.key}`,
    {
      seller: sellerOf(settings),
      buyer: checkBuyer(input.buyer),
      lines,
      currency: 'PLN',
      language: mainLanguage(),
      email,
      order: '',
      soldOn: input.kind === 'invoice' ? input.soldOn : '',
      paidOn: input.kind === 'invoice' ? input.paidOn : '',
      payment: input.payment.trim().slice(0, 100),
      due: input.paidOn ? '' : input.due,
      account: input.paidOn ? '' : String(settings.account ?? '').trim(),
      exemption: String(settings.exemption ?? '').trim(),
      note: [input.note.trim().slice(0, 1000), String(settings.invoice_note ?? '').trim()].filter(Boolean).join('\n'),
    },
    null,
    userId,
  );
}

export interface Change {
  /** Pieces and gross value of each line after the correction. */ lines: { quantity: number; total: number }[];
  buyer: Buyer;
  reason: string;
  /** Guards against the same form sent twice. */ key: string;
}
/** Issues a correction. It states every line from before and after, and may only take value away. */
export async function correct(invoice: Invoice, change: Change, userId: number | null): Promise<{ invoice: Invoice; fresh: boolean }> {
  if (invoice.kind !== 'invoice') throw new Error('Skorygować można tylko fakturę.');
  const earlier = await correctionsOf(invoice.id);
  const again = earlier.length
    ? await get('SELECT * FROM {shop_invoices} WHERE make_key = ?', `correction:${invoice.id}:${change.key}`)
    : null;
  if (again) return { invoice: hydrateInvoice(again), fresh: false };
  // KSeF wants the number of the document being corrected, and the state it was in.
  if ([invoice, ...earlier].some((one) => one.ksef_status && one.ksef_status !== 'done'))
    throw new Error('Poczekaj, aż KSeF nada numer poprzedniemu dokumentowi.');
  const before = left(invoice, earlier);
  const buyerBefore = (earlier.at(-1) ?? invoice).data.buyer;
  const reason = change.reason.trim().slice(0, 250);
  if (!reason) throw new Error('Podaj przyczynę korekty.');
  const lines = before.map((line, index): InvoiceLine => {
    const { quantity, total } = change.lines[index] ?? line;
    if (
      !Number.isInteger(quantity) ||
      quantity < 0 ||
      quantity > line.quantity ||
      !Number.isInteger(total) ||
      total < 0 ||
      total > line.total ||
      (!quantity && total)
    )
      throw new Error('Po korekcie nie może być więcej sztuk ani większej kwoty niż przed nią.');
    return { ...line, quantity, total, discount: Math.max(0, quantity * line.price - total) };
  });
  const buyer = checkBuyer({ ...change.buyer, nip: buyerBefore.nip });
  const other = (['name', 'street', 'city', 'country'] as const).some((name) => buyer[name] !== buyerBefore[name]);
  const changed = lines.some((line, index) => line.quantity !== before[index].quantity || line.total !== before[index].total);
  if (!changed && !other) throw new Error('Ta korekta niczego nie zmienia.');
  const { buyerBefore: _old, ...base } = invoice.data;
  const done = await write(
    'correction',
    `correction:${invoice.id}:${change.key}`,
    { ...base, seller: invoice.data.seller, buyer, lines, before, reason, ...(other ? { buyerBefore } : {}) },
    invoice.order_id,
    userId,
    invoice,
  );
  if (done.fresh && invoice.order_id)
    await insert('shop_events', {
      order_id: invoice.order_id,
      kind: 'invoice',
      text: `${done.invoice.id}:${done.invoice.number}`,
      user_id: userId,
      created_at: now(),
    });
  return done;
}
/** Corrects the buyer of an invoice KSeF has refused and queues it again. Such an invoice was never issued, so its number stays. */
export async function repair(invoice: Invoice, buyer: Buyer): Promise<void> {
  if (invoice.ksef_status !== 'failed') throw new Error('Ta faktura nie jest odrzucona.');
  const parent = invoice.parent_id ? await findInvoice(invoice.parent_id) : null;
  const settings = settingsOf();
  const data: InvoiceData = {
    ...invoice.data,
    seller: parent ? invoice.data.seller : sellerOf(settings),
    buyer: checkBuyer(parent ? { ...buyer, nip: invoice.data.buyer.nip } : buyer),
    exemption: String(settings.exemption ?? '').trim() || invoice.data.exemption,
    handed: undefined,
  };
  const day = today();
  const xml = fa3({
    number: invoice.number,
    issuedOn: day,
    total: invoice.total,
    data,
    made: new Date(),
    ...(parent ? { parent: { number: parent.number, issuedOn: parent.issued_on, ksef: parent.ksef_number } } : {}),
  });
  const env = ksefFor(invoice.kind, data.buyer, settings, parent ?? undefined);
  await run(
    "UPDATE {shop_invoices} SET data = ?, xml = ?, hash = ?, issued_on = ?, ksef_env = ?, ksef_status = ?, ksef_error = '', ksef_tries = 0, ksef_next = NULL, ksef_session = '', ksef_reference = '' WHERE id = ? AND ksef_status = 'failed'",
    JSON.stringify(data),
    xml,
    hashOf(xml),
    day,
    env,
    env ? 'waiting' : '',
    invoice.id,
  );
}

/** What the buyer reads above the link; a document without an order must not mention one. */
const readyText = ({ number, data }: Invoice): string =>
  data.order
    ? t('Dokument {number} do zamówienia {order} jest gotowy.', { number, order: data.order })
    : t('Dokument {number} jest gotowy.', { number });
export const newChange = (): string => randomBytes(12).toString('hex');
/** Address of the document for its buyer; the signature stands in for signing in. */
export const invoiceUrl = (id: number, form = 'pdf'): string =>
  siteUrl(`/pressa/shop/invoice?id=${id}&as=${form}&mark=${sign(`invoice:${id}`)}`);
export const mayOpen = (id: number, mark: string): boolean => signedEquals(`invoice:${id}`, mark);
const VERIFY: Record<string, string> = {
  test: 'https://qr-test.ksef.mf.gov.pl',
  demo: 'https://qr-demo.ksef.mf.gov.pl',
  prod: 'https://qr.ksef.mf.gov.pl',
};
/** The link of the code KSeF wants on every picture of an invoice. */
export const verifyUrl = (invoice: Invoice): string =>
  invoice.ksef_env && invoice.hash
    ? `${VERIFY[invoice.ksef_env] ?? VERIFY.prod}/invoice/${invoice.data.seller.nip}/${invoice.issued_on.split('-').reverse().join('-')}/${invoice.hash}`
    : '';

/** Sends the link to the buyer, once. */
export async function mailInvoice(id: number, again = false): Promise<void> {
  if (!(await run(`UPDATE {shop_invoices} SET mailed_at = ? WHERE id = ?${again ? '' : ' AND mailed_at IS NULL'}`, now(), id)).changes)
    return;
  const invoice = (await findInvoice(id))!;
  if (!invoice.data.email) return;
  await withLanguage(invoice.data.language, true, () =>
    sendMail({
      to: invoice.data.email,
      subject: `${INVOICE_KIND[invoice.kind]} ${invoice.number}`,
      html: `<p>${escapeHtml(readyText(invoice))}</p><p><a href="${escapeHtml(invoiceUrl(id))}">${escapeHtml(t('Pobierz PDF'))}</a></p>${invoice.ksef_number ? `<p>${escapeHtml(t('Numer w KSeF: {number}', { number: invoice.ksef_number }))}</p>` : ''}`,
    }),
  ).catch((error) => console.error('[shop]', error.message));
}
/** Sends the picture marked as offline while KSeF does not answer; the one with the number comes later as usual. */
export async function mailOffline(invoice: Invoice): Promise<void> {
  if (!invoice.data.email) return;
  await withLanguage(invoice.data.language, true, () =>
    sendMail({
      to: invoice.data.email,
      subject: `${INVOICE_KIND[invoice.kind]} ${invoice.number}`,
      html: `<p>${escapeHtml(readyText(invoice))}</p><p>${escapeHtml(t('KSeF teraz nie odpowiada, dlatego faktura ma oznaczenie OFFLINE. Gdy dostanie numer, wyślemy ją jeszcze raz.'))}</p><p><a href="${escapeHtml(invoiceUrl(invoice.id))}">${escapeHtml(t('Pobierz PDF'))}</a></p>`,
    }),
  ).catch((error) => console.error('[shop]', error.message));
}
/** Issues what the settings say when an order reaches the state they name. */
export async function issueFor(order: Order): Promise<Invoice | null> {
  const settings = settingsOf();
  const who = String(settings.invoices ?? 'off');
  const at = settings.invoice_when === 'paid' ? ['paid'] : ['sent', 'done'];
  if (who === 'off' || order.data.giving || !at.includes(order.status) || order.total <= 0 || (who === 'companies' && !order.data.company))
    return null;
  try {
    const { invoice, fresh } = await issue(order, who === 'receipts' && !order.data.company ? 'receipt' : 'invoice', null);
    if (fresh && !invoice.ksef_status) await mailInvoice(invoice.id);
    return fresh ? invoice : null;
  } catch (error) {
    await addNote(
      order.id,
      t('Faktura nie została wystawiona: {reason}', { reason: t((error as Error).message, {}, mainLanguage()) }, mainLanguage()),
      null,
    );
    return null;
  }
}
export const failedCount = (): Promise<number> => count("SELECT COUNT(*) FROM {shop_invoices} WHERE ksef_status = 'failed'");
