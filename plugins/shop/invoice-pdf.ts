import { fonts } from '@/core/pdf-font';
import PDFDocument from 'pdfkit';
import { encode } from 'uqr';
import { t, withLanguage } from '@/core/i18n';
import { fa3Sums } from './fa3';
import { INVOICE_KIND, verifyUrl, type Buyer, type Invoice, type InvoiceLine } from './invoices';
import { certificateUrl, isOffline } from './ksef';
import { money } from './money';
import { rateLabel } from './taxes';

const [LEFT, RIGHT, BOTTOM] = [42, 553, 780];
const INK = '#14182a';
const PALE = '#5b6478';

/** Draws a document as a PDF page for people; for KSeF only the XML counts. */
export async function invoicePdf(invoice: Invoice, parent: Invoice | null): Promise<Buffer> {
  const [regular, bold] = await fonts();
  return withLanguage(invoice.data.language, true, () => draw(invoice, parent, regular, bold));
}
async function draw(invoice: Invoice, parent: Invoice | null, regular: Buffer, bold: Buffer): Promise<Buffer> {
  const { data } = invoice;
  const cash = (cents: number): string => money(cents, data.currency, data.language).replace(/[\u202F\u00A0]/g, ' ');
  const title = `${INVOICE_KIND[invoice.kind]} ${invoice.number}`;
  // The library takes a font as bytes, although its types name only paths here.
  const doc = new PDFDocument({
    size: 'A4',
    margin: LEFT,
    bufferPages: true,
    font: regular as unknown as string,
    info: { Title: title, Author: data.seller.name },
  });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const end = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', regular).registerFont('bold', bold);
  const write = (
    text: string,
    x: number,
    y: number,
    { width = RIGHT - LEFT, size = 9.5, font = 'regular', color = INK, align = 'left' as 'left' | 'right' } = {},
  ): number => {
    doc.font(font).fontSize(size).fillColor(color);
    const height = doc.heightOfString(text || ' ', { width });
    doc.text(text || ' ', x, y, { width, align });
    return height;
  };
  const line = (y: number, color = '#d9dde5'): void => {
    doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.7).strokeColor(color).stroke();
  };
  let y = 44;
  const room = (height: number): void => {
    if (y + height > BOTTOM) {
      doc.addPage();
      y = 44;
    }
  };

  y += write(title, LEFT, y, { size: 19, font: 'bold' }) + 8;
  const facts = [
    [t('Data wystawienia'), invoice.issued_on],
    ...(data.soldOn && data.soldOn !== invoice.issued_on ? [[t('Data sprzedaży'), data.soldOn]] : []),
    ...(data.order ? [[t('Zamówienie'), data.order]] : []),
    ...(parent ? [[t('Do faktury'), `${parent.number}, ${parent.issued_on}`]] : []),
    ...(parent?.ksef_number ? [[t('Numer KSeF tej faktury'), parent.ksef_number]] : []),
    ...(data.reason ? [[t('Przyczyna korekty'), data.reason]] : []),
  ];
  for (const [name, value] of facts) {
    write(name, LEFT, y, { width: 130, color: PALE });
    y += write(value, LEFT + 135, y, { width: 370 }) + 3;
  }
  y += 14;
  const party = (name: string, one: Buyer | (typeof data)['seller'], x: number, top: number): number => {
    let at = top;
    at += write(name, x, at, { width: 240, size: 8.5, color: PALE }) + 3;
    at += write(one.name, x, at, { width: 240, size: 11, font: 'bold' }) + 2;
    for (const text of [one.street, one.city, 'country' in one && one.country !== 'PL' ? one.country : '', one.nip && `NIP: ${one.nip}`])
      if (text) at += write(text, x, at, { width: 240 }) + 1;
    return at;
  };
  y = Math.max(party(t('Sprzedawca'), data.seller, LEFT, y), party(t('Nabywca'), data.buyer, 310, y)) + 12;
  if (data.buyerBefore) y = party(t('Nabywca przed korektą'), data.buyerBefore, 310, y) + 12;

  const COLUMNS = [
    [LEFT, 20],
    [LEFT + 24, 205],
    [276, 40],
    [320, 64],
    [388, 60],
    [452, 36],
    [490, 63],
  ] as const;
  const table = (name: string, lines: InvoiceLine[]): void => {
    room(60);
    if (name) y += write(name, LEFT, y, { font: 'bold', size: 11 }) + 6;
    const head = (): void => {
      const tall = [t('Lp.'), t('Nazwa'), t('Liczba'), t('Cena brutto'), t('Rabat'), t('VAT'), t('Wartość brutto')].map((text, index) =>
        write(text, COLUMNS[index][0], y, { width: COLUMNS[index][1], size: 8, color: PALE, align: index > 1 ? 'right' : 'left' }),
      );
      y += Math.max(...tall) + 4;
      line(y, INK);
      y += 5;
    };
    head();
    lines.forEach((one, index) => {
      doc.font('regular').fontSize(9.5);
      const tall = doc.heightOfString(one.name, { width: COLUMNS[1][1] });
      if (y + tall + 8 > BOTTOM) {
        doc.addPage();
        y = 44;
        head();
      }
      [
        String(index + 1),
        one.name,
        String(one.quantity),
        cash(one.price),
        one.discount ? cash(one.discount) : '',
        rateLabel(one.rate),
        cash(one.total),
      ].forEach((text, column) => write(text, COLUMNS[column][0], y, { width: COLUMNS[column][1], align: column > 1 ? 'right' : 'left' }));
      y += tall + 5;
      line(y);
      y += 5;
    });
    y += 10;
  };
  if (data.before) {
    table(t('Przed korektą'), data.before);
    table(t('Po korekcie'), data.lines);
  } else table('', data.lines);

  if (invoice.kind !== 'receipt') {
    const sums = fa3Sums(data).filter((one) => one.gross || one.tax || !data.before);
    room(40 + sums.length * 16);
    const row = (cells: string[], look = {}): void => {
      let tall = 0;
      cells.forEach((text, index) => {
        tall = Math.max(tall, write(text, 290 + index * 66, y, { width: 63, align: 'right', ...look }));
      });
      y += tall + 4;
    };
    row([data.before ? t('Zmiana, VAT') : t('Stawka VAT'), t('Netto'), t('VAT'), t('Brutto')], { size: 8, color: PALE });
    for (const one of sums) row([rateLabel(one.rate), cash(one.gross - one.tax), cash(one.tax), cash(one.gross)]);
    y += 6;
  }
  room(70);
  write(data.before ? t('Zmiana kwoty należności') : t('Razem'), 230, y + 2, { width: 180, align: 'right', size: 11 });
  y += write(cash(invoice.total), 415, y, { width: 138, align: 'right', size: 14, font: 'bold' }) + 10;
  const notes = [
    data.payment && !data.before ? `${t('Sposób płatności')}: ${data.payment}` : '',
    data.due && !data.paidOn && !data.before ? `${t('Termin płatności')}: ${data.due}` : '',
    data.account && !data.paidOn && !data.before ? `${t('Dane do przelewu')}:\n${data.account}` : '',
    data.paidOn && !data.before ? `${t('Zapłacono')}: ${data.paidOn}` : '',
    data.exemption && [...data.lines, ...(data.before ?? [])].some((one) => one.rate === 'zw')
      ? `${t('Podstawa zwolnienia z VAT')}: ${data.exemption}`
      : '',
    invoice.kind === 'proforma' ? t('Proforma nie jest fakturą VAT. Po wpłacie wystawimy fakturę.') : '',
    invoice.kind === 'receipt' ? t('Ten dokument potwierdza zakup. Nie jest paragonem fiskalnym ani fakturą.') : '',
    data.lines.some((one) => one.rate === 'wdt') ? t('Wewnątrzwspólnotowa dostawa towarów, stawka 0%.') : '',
    data.note,
  ];
  for (const text of notes)
    if (text) {
      room(24);
      y += write(text, LEFT, y) + 3;
    }

  const first = verifyUrl(invoice);
  const waits = !!first && !invoice.ksef_number;
  const offline = waits && isOffline(invoice);
  /** A picture without both codes must not reach the buyer, so it says that it only shows how the invoice looks. */
  if (waits && !offline) {
    room(40);
    y += 12;
    y += write(t('PODGLĄD. Ta faktura czeka na numer KSeF. Nie przekazuj jej jeszcze klientowi.'), LEFT, y, {
      font: 'bold',
      color: '#a4131f',
    });
  }
  const code = (link: string, name: string, about: string): void => {
    room(130);
    y += 12;
    const { data: cells, size } = encode(link, { border: 2, ecc: 'M' });
    const step = 104 / size;
    doc.rect(LEFT, y, 104, 104).fill('#ffffff');
    cells.forEach((rowOf, up) =>
      rowOf.forEach((on, across) => {
        if (on) doc.rect(LEFT + across * step, y + up * step, step + 0.05, step + 0.05);
      }),
    );
    doc.fill('#000000');
    write(name, LEFT + 116, y + 14, { width: 380, font: 'bold' });
    write(about, LEFT + 116, y + 30, { width: 380, color: PALE });
    write(link, LEFT + 116, y + 46, { width: 380, size: 7, color: PALE });
    if (invoice.ksef_env !== 'prod')
      write(t('Środowisko testowe KSeF. Ten dokument nie ma mocy prawnej.'), LEFT + 116, y + 74, {
        width: 380,
        font: 'bold',
        color: '#a4131f',
      });
    y += 108;
  };
  if (invoice.ksef_number || offline) code(first, invoice.ksef_number || 'OFFLINE', t('Zeskanuj kod, aby sprawdzić tę fakturę w KSeF.'));
  if (offline) code(certificateUrl(invoice), 'CERTYFIKAT', t('Zeskanuj kod, aby sprawdzić, kto wystawił tę fakturę.'));
  const { count: pages } = doc.bufferedPageRange();
  if (pages > 1)
    for (let page = 0; page < pages; page++) {
      doc.switchToPage(page);
      doc
        .font('regular')
        .fontSize(8)
        .fillColor(PALE)
        .text(`${page + 1} / ${pages}`, LEFT, 806, { width: RIGHT - LEFT, align: 'right', lineBreak: false, height: 12 });
    }
  doc.end();
  return end;
}
