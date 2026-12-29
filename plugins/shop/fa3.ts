import { taxes } from './money';
import { UNION } from './taxes';
import type { Buyer, InvoiceData, InvoiceLine } from './invoices';

/** Characters KSeF refuses, next to those XML itself does not allow. */
const FORBIDDEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F\uFDD0-\uFDEF\uFFFE\uFFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g;
/** Text for the schema: without line breaks and double spaces, never longer than allowed. */
const text = (value: string, most = 256): string =>
  value
    .replace(FORBIDDEN, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, most)
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
const tag = (name: string, value: string | number): string => `<${name}>${value}</${name}>`;
const maybe = (name: string, value: string, most?: number): string => {
  const clean = text(value, most);
  return clean ? tag(name, clean) : '';
};
const amount = (cents: number): string => (cents / 100).toFixed(2);

function identity(buyer: Buyer): string {
  const number = buyer.nip.replace(/[\s.-]/g, '').toUpperCase();
  if (!number) return tag('BrakID', 1);
  if (buyer.country === 'PL') return tag('NIP', number.replace(/^PL/, ''));
  // Greece has its own prefix in tax numbers.
  const prefix = buyer.country === 'GR' ? 'EL' : buyer.country;
  if (UNION.includes(buyer.country)) return tag('KodUE', prefix) + tag('NrVatUE', text(number.replace(new RegExp(`^${prefix}`), ''), 12));
  return tag('KodKraju', buyer.country) + tag('NrID', text(number, 50));
}
const place = (one: { country: string; street: string; city: string }): string =>
  `${tag('KodKraju', one.country)}${tag('AdresL1', text(one.street || one.city || '-', 512))}${one.street ? maybe('AdresL2', one.city, 512) : ''}`;
const person = (buyer: Buyer): string =>
  `${tag('DaneIdentyfikacyjne', identity(buyer) + maybe('Nazwa', buyer.name, 512))}${tag('Adres', place(buyer))}`;

const RATE: Record<string, string> = { 23: '23', 8: '8', 5: '5', 0: '0 KR', zw: 'zw', wdt: '0 WDT' };
function row(line: InvoiceLine, index: number, before: boolean): string {
  return tag(
    'FaWiersz',
    `${tag('NrWierszaFa', index)}${maybe('P_7', line.name, 512)}${maybe('Indeks', line.sku, 50)}${tag('P_8A', 'szt.')}${tag('P_8B', line.quantity)}${tag('P_9B', amount(line.price))}${line.discount ? tag('P_10', amount(line.discount)) : ''}${tag('P_11A', amount(line.total))}${line.rate.includes(':') ? tag('P_12_XII', line.rate.split(':')[1]) + tag('Procedura', 'WSTO_EE') : tag('P_12', RATE[line.rate] ?? '23')}${before ? tag('StanPrzed', 1) : ''}`,
  );
}
/** Net and tax by rate; for a correction what it changes. */
export function fa3Sums(data: InvoiceData): { rate: string; gross: number; tax: number }[] {
  const after = taxes(data.lines);
  if (!data.before) return after;
  const before = taxes(data.before);
  return [...new Set([...before, ...after].map(({ rate }) => rate))].map((rate) => {
    const [was, is] = [before, after].map((list) => list.find((one) => one.rate === rate) ?? { gross: 0, tax: 0 });
    return { rate, gross: is.gross - was.gross, tax: is.tax - was.tax };
  });
}
function totals(data: InvoiceData): string {
  const by = new Map(fa3Sums(data).map((one) => [one.rate, one]));
  const taxed = (
    [
      ['23', 1],
      ['8', 2],
      ['5', 3],
    ] as const
  )
    .map(([rate, field]) => {
      const one = by.get(rate);
      return one ? tag(`P_13_${field}`, amount(one.gross - one.tax)) + tag(`P_14_${field}`, amount(one.tax)) : '';
    })
    .join('');
  // Sales taxed abroad go to one field, whatever the country.
  const abroad = [...by.values()].filter((one) => one.rate.includes(':'));
  const add = (pick: (one: { gross: number; tax: number }) => number): string => amount(abroad.reduce((all_, one) => all_ + pick(one), 0));
  return `${taxed}${
    abroad.length
      ? tag(
          'P_13_5',
          add((one) => one.gross - one.tax),
        ) +
        tag(
          'P_14_5',
          add((one) => one.tax),
        )
      : ''
  }${by.has('0') ? tag('P_13_6_1', amount(by.get('0')!.gross)) : ''}${by.has('wdt') ? tag('P_13_6_2', amount(by.get('wdt')!.gross)) : ''}${by.has('zw') ? tag('P_13_7', amount(by.get('zw')!.gross)) : ''}`;
}

/** Writes an invoice down in the structure FA(3) of the Ministry of Finance. */
export function fa3(input: {
  number: string;
  issuedOn: string;
  total: number;
  data: InvoiceData;
  made: Date;
  parent?: { number: string; issuedOn: string; ksef: string };
}): string {
  const { data, parent } = input;
  const exempt = [...data.lines, ...(data.before ?? [])].some((line) => line.rate === 'zw');
  const rows = [
    ...(data.before ?? []).map((line, index) => row(line, index + 1, true)),
    ...data.lines.map((line, index) => row(line, index + 1, false)),
  ].join('');
  const correction = parent
    ? `${maybe('PrzyczynaKorekty', data.reason ?? '')}${tag('DaneFaKorygowanej', `${tag('DataWystFaKorygowanej', parent.issuedOn)}${tag('NrFaKorygowanej', text(parent.number))}${parent.ksef ? tag('NrKSeF', 1) + tag('NrKSeFFaKorygowanej', parent.ksef) : tag('NrKSeFN', 1)}`)}${data.buyerBefore ? tag('Podmiot2K', person(data.buyerBefore)) : ''}`
    : '';
  const paying = parent
    ? ''
    : tag(
        'Platnosc',
        `${data.paidOn ? tag('Zaplacono', 1) + tag('DataZaplaty', data.paidOn) : ''}${data.due && !data.paidOn ? tag('TerminPlatnosci', tag('Termin', data.due)) : ''}${data.payment ? tag('PlatnoscInna', 1) + tag('OpisPlatnosci', text(data.payment)) : ''}`,
      );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/">${tag('Naglowek', `<KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</KodFormularza>${tag('WariantFormularza', 3)}${tag('DataWytworzeniaFa', `${input.made.toISOString().slice(0, 19)}Z`)}${tag('SystemInfo', 'Pressa')}`)}${tag(
    'Podmiot1',
    `${[...data.lines, ...(data.before ?? [])].some((line) => line.rate === 'wdt') ? tag('PrefiksPodatnika', 'PL') : ''}${tag('DaneIdentyfikacyjne', tag('NIP', data.seller.nip) + tag('Nazwa', text(data.seller.name, 512)))}${tag('Adres', place({ ...data.seller, country: 'PL' }))}`,
  )}${tag('Podmiot2', `${person(data.buyer)}${tag('JST', 2)}${tag('GV', 2)}`)}${tag(
    'Fa',
    `${tag('KodWaluty', data.currency)}${tag('P_1', input.issuedOn)}${tag('P_2', text(input.number))}${data.soldOn && data.soldOn !== input.issuedOn ? tag('P_6', data.soldOn) : ''}${totals(data)}${tag('P_15', amount(input.total))}${tag(
      'Adnotacje',
      `${tag('P_16', 2)}${tag('P_17', 2)}${tag('P_18', 2)}${tag('P_18A', 2)}${tag('Zwolnienie', exempt ? tag('P_19', 1) + tag('P_19A', text(data.exemption || '-')) : tag('P_19N', 1))}${tag('NoweSrodkiTransportu', tag('P_22N', 1))}${tag('P_23', 2)}${tag('PMarzy', tag('P_PMarzyN', 1))}`,
    )}${tag(
      'RodzajFaktury',
      parent ? 'KOR' : 'VAT',
    )}${correction}${data.order ? tag('DodatkowyOpis', tag('Klucz', 'Zamówienie') + tag('Wartosc', text(data.order))) : ''}${rows}${paying}`,
  )}</Faktura>`;
}
