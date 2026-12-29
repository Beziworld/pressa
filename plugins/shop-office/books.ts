import { secret } from '@/core/fields';
import { mainLanguage, t } from '@/core/i18n';
import { findInvoice, type Invoice, type InvoiceLine } from '../shop/invoices';
import { askService, linkOf, Refused, type Link } from '../shop/links';
import { findOrder } from '../shop/orders';

type Settings = Record<string, any>;
export interface Books {
  name: string;
  /** Asks for something small, to see whether the key works. */ check: (settings: Settings) => Promise<void>;
  send: (settings: Settings, invoice: Invoice, again: boolean, parent: { invoice: Invoice; outside: string } | null) => Promise<string>;
}
const zl = (cents: number): string => (cents / 100).toFixed(2);
/** Rate as other programs write it. */
const rateOf = (rate: string): string => (rate.includes(':') ? rate.split(':')[1] : rate);
const changed = (invoice: Invoice): { before: InvoiceLine; after: InvoiceLine; index: number }[] =>
  invoice.data.lines
    .map((after, index) => ({ before: invoice.data.before?.[index] ?? { ...after, quantity: 0, total: 0 }, after, index }))
    .filter(
      ({ before, after }) =>
        before.quantity !== after.quantity || before.total !== after.total || before.rate !== after.rate || before.name !== after.name,
    );

/** Account name in Fakturownia, also when somebody pastes the whole address. */
export const accountOf = (value: unknown): string =>
  /^(?:https?:\/\/)?([a-z0-9-]+)(?:\.fakturownia\.pl)?\/?$/i.exec(String(value ?? '').trim())?.[1]?.toLowerCase() ?? '';
async function fakt(settings: Settings, path: string, body?: unknown): Promise<any> {
  const account = accountOf(settings.fakturownia_account);
  if (!account || !secret(settings.fakturownia_token)) throw new Refused('Wpisz nazwę konta i klucz do Fakturowni.');
  return (
    await askService('Fakturownia', `https://${account}.fakturownia.pl/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${secret(settings.fakturownia_token).trim()}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  ).data;
}
const faktRate = (rate: string): string => (rate === 'wdt' ? '0' : rateOf(rate));
export const fakturownia: Books = {
  name: 'Fakturownia',
  check: async (settings) => {
    await fakt(settings, 'invoices.json?period=this_month&page=1&per_page=1');
  },
  async send(settings, invoice, again, parent) {
    // The number of the document is its name there as well, so one asked for twice is found.
    if (again) {
      const known = await fakt(settings, `invoices.json?period=all&number=${encodeURIComponent(invoice.number)}`);
      const same = Array.isArray(known) ? known.find((one: any) => one.oid === invoice.number || one.number === invoice.number) : null;
      if (same) return String(same.id);
    }
    const { buyer, seller, order, soldOn, paidOn, payment, language, reason, note, exemption } = invoice.data;
    const [postcode = '', ...city] = buyer.city.split(' ');
    const common = {
      number: invoice.number,
      issue_date: invoice.issued_on,
      sell_date: soldOn || invoice.issued_on,
      currency: invoice.data.currency,
      lang: language === 'pl' ? 'pl' : 'en',
      oid: invoice.number,
      oid_unique: 'yes',
      seller_name: seller.name,
      seller_tax_no: seller.nip,
      buyer_name: buyer.name,
      buyer_tax_no: buyer.nip,
      buyer_company: !!buyer.nip,
      buyer_street: buyer.street,
      buyer_post_code: /\d/.test(postcode) ? postcode : '',
      buyer_city: /\d/.test(postcode) ? city.join(' ') : buyer.city,
      buyer_country: buyer.country,
      buyer_email: invoice.data.email,
      payment_type: payment,
      description: [order ? t('Zamówienie {number}', { number: order }) : '', note, exemption].filter(Boolean).join('\n'),
      ...(paidOn ? { status: 'paid', paid_date: paidOn } : {}),
      ...(invoice.data.lines.some((line) => line.rate.includes(':')) ? { use_oss: true } : {}),
    };
    if (parent) {
      const side = (line: InvoiceLine, kind: string): object => ({
        name: line.name,
        quantity: String(line.quantity),
        total_price_gross: zl(line.total),
        tax: faktRate(line.rate),
        kind,
      });
      const made = await fakt(settings, 'invoices.json', {
        invoice: {
          ...common,
          kind: 'correction',
          correction_reason: reason,
          invoice_id: parent.outside,
          from_invoice_id: parent.outside,
          positions: changed(invoice).map(({ before, after }) => ({
            name: after.name,
            quantity: after.quantity - before.quantity,
            total_price_gross: zl(after.total - before.total),
            tax: faktRate(after.rate),
            kind: 'correction',
            correction_before_attributes: side(before, 'correction_before'),
            correction_after_attributes: side(after, 'correction_after'),
          })),
        },
      });
      return String(made.id);
    }
    const made = await fakt(settings, 'invoices.json', {
      invoice: {
        ...common,
        kind: 'vat',
        positions: invoice.data.lines.map((line) => ({
          name: line.name,
          code: line.sku,
          quantity: line.quantity,
          total_price_gross: zl(line.total),
          tax: faktRate(line.rate),
        })),
      },
    });
    return String(made.id);
  },
};

/** Lists come from wFirma as objects with numbers for names, next to `parameters`. */
const rows = (data: any, module: string, record: string): any[] =>
  Object.entries(data?.[module] ?? {})
    .filter(([name]) => /^\d+$/.test(name))
    .map(([, value]: [string, any]) => value?.[record])
    .filter(Boolean);
async function wf(settings: Settings, module: string, action: string, body?: unknown): Promise<any> {
  const [access, key, app] = [settings.wfirma_access, settings.wfirma_secret, settings.wfirma_app].map((value) => secret(value).trim());
  if (!access || !key || !app) throw new Refused('Wpisz wszystkie trzy klucze do wFirmy.');
  const company = String(settings.wfirma_company ?? '').replace(/\D/g, '');
  const { data } = await askService(
    'wFirma',
    `https://api2.wfirma.pl/${module}/${action}?inputFormat=json&outputFormat=json${company ? `&company_id=${company}` : ''}`,
    {
      method: 'POST',
      headers: { accessKey: access, secretKey: key, appKey: app, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body ?? {}),
    },
  );
  const code = String(data?.status?.code ?? '');
  if (code === 'OK') return data;
  // Errors of fields hide inside of the record.
  const said: string[] = [];
  const look = (value: any): void => {
    if (!value || typeof value !== 'object') return;
    for (const [name, part] of Object.entries<any>(value))
      if (name === 'errors') {
        for (const one of Object.values<any>(part ?? {}))
          if (one?.error?.message) said.push(`${one.error.field ?? ''}: ${one.error.message}`);
      } else look(part);
  };
  look(data);
  const reason = t('{name} odpowiada: {reason}', {
    name: 'wFirma',
    reason: [code || '?', data?.status?.message, ...said].filter(Boolean).join(', ').slice(0, 300),
  });
  throw ['ERROR', 'INPUT ERROR', 'NOT FOUND', 'ACTION NOT FOUND'].includes(code) ? new Refused(reason) : new Error(reason);
}
const search = (field: string, value: string): object => ({
  conditions: { 0: { condition: { field, operator: 'eq', value } } },
  page: 1,
  limit: 1,
});
/** Ways of paying of a document without an order. Its form writes them down in the language of the site. */
const looseMethod = (payment: string): string =>
  (['Gotówka', 'Karta'].find((name) => t(name, {}, mainLanguage()) === payment) ?? '')
    .replace('Gotówka', 'cash')
    .replace('Karta', 'payment_card') || 'transfer';
/**
 * Way of paying in the words of wFirma. Transfers made through an operator reach the bank account
 * as transfers; only Stripe takes the money from cards.
 */
async function methodOf({ order_id: id, data }: Invoice): Promise<string> {
  if (!id) return looseMethod(data.payment);
  const payment = (await findOrder(id))?.payment;
  return payment === 'cod' ? 'cod' : payment === 'stripe' ? 'payment_card' : 'transfer';
}
export const wfirma: Books = {
  name: 'wFirma',
  check: async (settings) => {
    await wf(settings, 'invoices', 'find', { invoices: { parameters: { page: 1, limit: 1 } } });
  },
  async send(settings, invoice, again, parent) {
    if (again) {
      const same = rows(
        await wf(settings, 'invoices', 'find', { invoices: { parameters: search('Invoice.id_external', invoice.number) } }),
        'invoices',
        'invoice',
      )[0];
      if (same) return String(same.id);
    }
    const { buyer, order, soldOn, reason } = invoice.data;
    const [postcode = '', ...city] = buyer.city.split(' ');
    const contractor = {
      name: buyer.name,
      altname: buyer.name,
      tax_id_type: buyer.nip ? (buyer.country === 'PL' ? 'nip' : 'vat') : 'none',
      ...(buyer.nip ? { nip: buyer.nip } : {}),
      street: buyer.street,
      zip: /\d/.test(postcode) ? postcode : '',
      city: /\d/.test(postcode) ? city.join(' ') : buyer.city,
      country: buyer.country,
      email: invoice.data.email,
    };
    const vat = (rate: string): string => (rate === 'wdt' ? 'WDT' : rate === 'zw' ? 'ZW' : rateOf(rate));
    const content = (line: InvoiceLine, more: object = {}): object => {
      // A price that does not divide evenly would change the sum, so such a line goes as one set.
      const whole = line.quantity > 0 && line.total % line.quantity !== 0;
      return {
        invoicecontent: {
          ...more,
          name: whole ? `${line.name} (${line.quantity} szt.)` : line.name,
          unit: whole ? 'kpl.' : 'szt.',
          count: whole ? '1' : String(line.quantity),
          price: zl(whole ? line.total : line.quantity ? line.total / line.quantity : line.price),
          vat: vat(line.rate),
        },
      };
    };
    // Rates of other countries are kept in wFirma under numbers of its own, which nobody here can know.
    if (invoice.data.lines.some((line) => line.rate.includes(':')))
      throw new Refused('Fakturę ze stawką innego kraju (OSS) dodaj w wFirmie ręcznie.');
    const head = {
      contractor,
      date: invoice.issued_on,
      id_external: invoice.number,
      price_type: 'brutto',
      currency: invoice.data.currency,
    };
    if (parent) {
      const had = rows(await wf(settings, 'invoices', `get/${encodeURIComponent(parent.outside)}`), 'invoices', 'invoice')[0];
      const lines = Object.entries<any>(had?.invoicecontents ?? {})
        .filter(([name]) => /^\d+$/.test(name))
        .map(([, value]) => value.invoicecontent);
      const contents = changed(invoice).map(({ after, index }) => {
        if (!lines[index]) throw new Refused('W wFirmie ta faktura ma inne pozycje. Wystaw tam korektę ręcznie.');
        return content(after, { parent_id: Number(lines[index].id) });
      });
      if (!contents.length) throw new Refused('Ta korekta zmienia tylko dane nabywcy. W wFirmie popraw je ręcznie.');
      return String(
        rows(
          await wf(settings, 'invoices', 'add', {
            invoices: {
              0: {
                invoice: {
                  ...head,
                  type: 'correction',
                  parent_id: Number(parent.outside),
                  description: `${invoice.number}. ${reason ?? ''}`.trim(),
                  invoicecontents: { ...contents },
                },
              },
            },
          }),
          'invoices',
          'invoice',
        )[0]?.id ?? '',
      );
    }
    const made = rows(
      await wf(settings, 'invoices', 'add', {
        invoices: {
          0: {
            invoice: {
              ...head,
              type: 'normal',
              paymentmethod: await methodOf(invoice),
              disposaldate: soldOn || invoice.issued_on,
              paymentdate: invoice.data.paidOn || invoice.data.due || invoice.issued_on,
              ...(invoice.data.paidOn ? { alreadypaid_initial: zl(invoice.total) } : {}),
              description: order
                ? t('Numer w sklepie: {number}. Zamówienie {order}.', { number: invoice.number, order })
                : t('Numer w sklepie: {number}.', { number: invoice.number }),
              invoicecontents: { ...invoice.data.lines.map((line) => content(line)) },
            },
          },
        },
      }),
      'invoices',
      'invoice',
    )[0];
    if (!made?.id) throw new Error(t('{name} odpowiada: {reason}', { name: 'wFirma', reason: '?' }));
    return String(made.id);
  },
};
export const BOOKS: Record<string, Books> = { fakturownia, wfirma };

/** Sends one invoice, after the one it corrects. */
export async function sendInvoice(target: string, settings: Settings, link: Link, again: boolean): Promise<string> {
  const invoice = await findInvoice(link.ref);
  if (!invoice) throw new Refused('Nie ma takiej faktury.');
  if (!invoice.parent_id) return BOOKS[target].send(settings, invoice, again, null);
  const parent = await linkOf(target, 'invoice', invoice.parent_id);
  if (parent?.status !== 'done') throw new Error('Najpierw musi przejść faktura, którą ta korekta zmienia.');
  return BOOKS[target].send(settings, invoice, again, { invoice: (await findInvoice(invoice.parent_id))!, outside: parent.outside_id });
}
