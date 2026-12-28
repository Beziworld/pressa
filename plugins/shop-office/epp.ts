import { option } from '@/core/options';
import { taxIn } from '../shop/money';
import { findInvoice, type Invoice, type InvoiceLine, type Seller } from '../shop/invoices';

/**
 * Files in the EDI++ format (EPP), version 1.05, which Subiekt, Rewizor and Rachmistrz read. Texts
 * are in Windows-1250, fields are divided by commas, dates are written as `yyyymmddhhnnss`.
 */
const LETTERS = new Map(
  Array.from({ length: 128 }, (_, index): [string, number] => [
    new TextDecoder('windows-1250').decode(Uint8Array.of(index + 128)),
    index + 128,
  ]),
);
export const inPolish = (text: string): Buffer =>
  Buffer.from(
    [...text.normalize('NFC')].flatMap((letter) =>
      letter.charCodeAt(0) < 128 && letter.length === 1
        ? [letter.charCodeAt(0)]
        : LETTERS.has(letter)
          ? [LETTERS.get(letter)!]
          : [...letter.normalize('NFD')]
              .map((part) => part.charCodeAt(0))
              .filter((code) => code < 128)
              .concat(/\p{L}|\p{M}/u.test(letter) ? [] : [63]),
    ),
  );
type Cell = string | number | boolean | null | { money: number } | { day: string };
const text = (value: string, most: number): string =>
  value
    .replace(/[\r\n]+/g, ' ')
    .replaceAll('"', "''")
    .trim()
    .slice(0, most);
const row = (cells: Cell[]): string =>
  cells
    .map((cell) =>
      cell === null
        ? ''
        : typeof cell === 'string'
          ? cell
            ? `"${cell}"`
            : ''
          : typeof cell === 'boolean'
            ? String(Number(cell))
            : typeof cell === 'number'
              ? String(cell)
              : 'money' in cell
                ? (cell.money / 100).toFixed(4)
                : cell.day
                  ? `${cell.day.replaceAll('-', '')}000000`
                  : '',
    )
    .join(',');
const money = (cents: number): Cell => ({ money: cents });
const plain = (value: number): Cell => ({ money: Math.round(value * 100) });
/** Symbol and height of a rate; special ones have heights below zero. */
export function rateIn(rate: string): [string, number] {
  if (rate === 'zw') return ['zw', -1];
  if (rate === 'wdt') return ['ue', -3];
  const height = rate.includes(':') ? rate.split(':')[1] : rate;
  return [height, Number(height) || 0];
}
const sum = (lines: InvoiceLine[]): { gross: number; tax: number } => {
  const rates = new Map<string, number>();
  for (const line of lines) rates.set(line.rate, (rates.get(line.rate) ?? 0) + line.total);
  return {
    gross: [...rates.values()].reduce((all, one) => all + one, 0),
    tax: [...rates].reduce((all, [rate, gross]) => all + taxIn(gross, rate), 0),
  };
};
const codeOf = (line: InvoiceLine): string => text(line.sku, 20);

function header(invoice: Invoice, parent: Invoice | null, count: number): string {
  const { buyer, order, soldOn, paidOn, payment, lines, before = [], reason = '', note } = invoice.data;
  const [now, then] = [sum(lines), sum(before)];
  const [gross, tax] = [now.gross - then.gross, now.tax - then.tax];
  const [postcode = '', ...city] = buyer.city.split(' ');
  const coded = /\d/.test(postcode);
  const kind = parent ? 'KFS' : 'FS';
  const abroad = lines.some((line) => line.rate === 'wdt') ? 2 : lines.some((line) => line.rate.includes(':')) ? 12 : 0;
  const union = !!buyer.nip && buyer.country !== 'PL';
  const cells: Cell[] = [
    kind,
    1,
    0,
    Number(/\d+/.exec(invoice.number)?.[0] ?? 0),
    '',
    '',
    text(`${kind} ${invoice.number}`, 30),
    parent ? text(`FS ${parent.number}`, 30) : '',
    parent ? { day: parent.issued_on } : null,
    text(order, 30),
    '',
    text(buyer.nip || invoice.data.email || buyer.name, 20),
    text(buyer.name, 40),
    text(buyer.name, 255),
    text(coded ? city.join(' ') : buyer.city, 30),
    coded ? postcode.slice(0, 6) : '',
    text(buyer.street, 50),
    text(buyer.nip, 20),
    '',
    '',
    '',
    { day: invoice.issued_on },
    { day: soldOn || invoice.issued_on },
    { day: invoice.issued_on },
    count,
    false,
    '',
    money(gross - tax),
    money(tax),
    money(gross),
    money(0),
    '',
    money(0),
    text(payment, 30),
    { day: paidOn || invoice.issued_on },
    money(paidOn ? gross : 0),
    money(paidOn ? 0 : gross),
    0,
    0,
    true,
    0,
    '',
    '',
    '',
    money(0),
    money(0),
    'PLN',
    plain(1),
    text([reason, note].filter(Boolean).join(' '), 255),
    '',
    '',
    '',
    0,
    abroad === 2,
    abroad,
    '',
    money(0),
    '',
    money(0),
    buyer.country === 'PL' ? 'Polska' : buyer.country,
    buyer.country,
    union,
  ];
  return row(cells);
}
/** Values by rates, for an accounting office. */
function byRates(invoice: Invoice): string[] {
  const rates = new Map<string, { gross: number; tax: number }>();
  const add = (lines: InvoiceLine[], sign: number): void => {
    for (const rate of new Set(lines.map((line) => line.rate))) {
      const gross = lines.filter((line) => line.rate === rate).reduce((all, line) => all + line.total, 0);
      const known = rates.get(rate) ?? { gross: 0, tax: 0 };
      rates.set(rate, { gross: known.gross + sign * gross, tax: known.tax + sign * taxIn(gross, rate) });
    }
  };
  add(invoice.data.lines, 1);
  add(invoice.data.before ?? [], -1);
  return [...rates]
    .filter(([, { gross, tax }]) => gross || tax || !invoice.parent_id)
    .map(([rate, { gross, tax }]) => {
      const [symbol, height] = rateIn(rate);
      return row([symbol, plain(height), money(gross - tax), money(tax), money(gross)]);
    });
}
/** Every line, for a program that sells. */
function byLines(invoice: Invoice): string[] {
  return invoice.data.lines.flatMap((line, index) => {
    const before = invoice.data.before?.[index];
    if (before && before.quantity === line.quantity && before.total === line.total) return [];
    const one = (from: InvoiceLine): { gross: number; net: number } => {
      const gross = from.quantity ? Math.round(from.total / from.quantity) : from.price;
      return { gross, net: gross - taxIn(gross, from.rate) };
    };
    const [price, tax, height] = [one(line), taxIn(line.total, line.rate), rateIn(line.rate)[1]];
    const code = codeOf(line);
    const cells: Cell[] = [
      index + 1,
      code ? 1 : 2,
      code,
      true,
      true,
      false,
      false,
      money(0),
      money(0),
      'szt.',
      plain(line.quantity),
      plain(line.quantity),
      money(0),
      money(price.net),
      money(price.gross),
      plain(height),
      money(line.total - tax),
      money(tax),
      money(line.total),
      money(0),
      code ? '' : text(line.name, 250),
      code ? '' : text(line.name, 50),
    ];
    if (before) {
      const old = one(before);
      const oldTax = taxIn(before.total, before.rate);
      cells.push(
        money(old.gross),
        money(old.net),
        plain(rateIn(before.rate)[1]),
        plain(before.quantity),
        'szt.',
        money(0),
        money(before.total - oldTax),
        money(oldTax),
        money(before.total),
      );
    }
    return [row(cells)];
  });
}
export interface EppFile {
  office: boolean;
  from: string;
  to: string;
  seller: Seller;
}
export async function epp(ids: number[], { office, from, to, seller }: EppFile): Promise<Buffer> {
  const [postcode = '', ...city] = seller.city.split(' ');
  const parts = [
    '[INFO]',
    row([
      '1.05',
      office ? 0 : 3,
      1250,
      'Pressa',
      '',
      text(seller.name, 40),
      text(seller.name, 80),
      text(city.join(' '), 30),
      postcode.slice(0, 6),
      text(seller.street, 50),
      seller.nip,
      'MAG',
      'Magazyn',
      '',
      '',
      true,
      { day: from },
      { day: to },
      '',
      { day: new Date().toLocaleDateString('sv-SE', { timeZone: option('timezone') }) },
      'Polska',
      'PL',
      seller.nip,
      true,
    ]),
    '',
  ];
  const goods = new Map<string, InvoiceLine>();
  for (const id of ids) {
    const invoice = (await findInvoice(id))!;
    const content = office ? byRates(invoice) : byLines(invoice);
    parts.push(
      '[NAGLOWEK]',
      header(invoice, invoice.parent_id ? await findInvoice(invoice.parent_id) : null, content.length),
      '',
      '[ZAWARTOSC]',
      ...content,
      '',
    );
    if (!office) for (const line of invoice.data.lines) if (codeOf(line)) goods.set(codeOf(line), line);
  }
  // Subiekt has to know a thing before it takes in a document with it.
  if (goods.size)
    parts.push(
      '[NAGLOWEK]',
      '"TOWARY"',
      '',
      '[ZAWARTOSC]',
      ...[...goods].map(([code, line]) => {
        const [symbol, height] = rateIn(line.rate.includes(':') || line.rate === 'wdt' ? '23' : line.rate);
        return row([
          1,
          code,
          '',
          '',
          text(line.name, 50),
          text(line.name, 255),
          text(line.name, 50),
          '',
          '',
          'szt.',
          symbol,
          plain(height),
          symbol,
          plain(height),
          money(0),
          money(0),
          'szt.',
          0,
          'PLN',
          '',
          'szt.',
          money(0),
          0,
          '',
          null,
          0,
          '',
          money(0),
          money(0),
          '',
          false,
          '',
          0,
          false,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
        ]);
      }),
      '',
    );
  return inPolish(`${parts.join('\r\n')}\r\n`);
}
