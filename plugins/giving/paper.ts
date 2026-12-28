import PDFDocument from 'pdfkit';
import { mainLanguage, t } from '@/core/i18n';
import { formatDate } from '@/core/posts';
import { fonts } from '@/core/pdf-font';
import { money } from '../shop/money';
import { hoursText, settingsOf, type Gift } from './model';

const say = (text: string, values?: Record<string, string | number>): string => t(text, values, mainLanguage());
const dayText = (day: string): string =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(mainLanguage(), { dateStyle: 'long', timeZone: 'UTC' });
async function paper(
  title: string,
  write: (
    doc: PDFKit.PDFDocument,
    line: (text: string, options?: { bold?: boolean; size?: number; gap?: number; muted?: boolean }) => void,
  ) => void,
): Promise<Buffer> {
  const [regular, bold] = await fonts();
  const settings = settingsOf();
  const doc = new PDFDocument({
    size: 'A4',
    margin: 60,
    font: regular as unknown as string,
    info: { Title: title, Author: String(settings.name ?? '') },
  });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const end = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', regular).registerFont('bold', bold);
  const line = (text: string, { bold: strong = false, size = 11, gap = 4, muted = false } = {}): void => {
    doc
      .font(strong ? 'bold' : 'regular')
      .fontSize(size)
      .fillColor(muted ? '#5b6472' : '#1b2433')
      .text(text, 60, doc.y, { width: doc.page.width - 120 });
    doc.y += gap;
  };
  line(String(settings.name ?? ''), { bold: true, size: 12 });
  line(
    [
      settings.address && String(settings.address).replace(/\s*\n\s*/g, ', '),
      settings.krs && `KRS ${settings.krs}`,
      settings.nip && `NIP ${settings.nip}`,
      settings.regon && `REGON ${settings.regon}`,
    ]
      .filter(Boolean)
      .join('   '),
    { size: 9, muted: true, gap: 40 },
  );
  line(title, { bold: true, size: 20, gap: 22 });
  write(doc, line);
  doc.end();
  return end;
}
const donor = (gift: Gift, line: (text: string, options?: object) => void): void => {
  line(say('Darczyńca'), { bold: true });
  line(
    [gift.name, gift.data.street, [gift.data.postcode, gift.data.city].filter(Boolean).join(' '), gift.data.nip && `NIP ${gift.data.nip}`]
      .filter(Boolean)
      .join('\n'),
    { gap: 18 },
  );
};
const foot = (line: (text: string, options?: object) => void): void => {
  const { bank, opp, signer } = settingsOf();
  if (opp) line(say('Organizacja pożytku publicznego.'), { gap: 8 });
  if (bank) line(say('Rachunek odbiorcy: {number}', { number: bank }), { gap: 8 });
  line(say('Darowiznę można odliczyć od dochodu na zasadach z ustawy o podatku dochodowym. Zachowaj też dowód wpłaty na rachunek.'), {
    size: 9,
    muted: true,
    gap: 40,
  });
  if (signer) line(signer, { gap: 2 });
};
/** Confirmation of one gift. */
export const giftPaper = (gift: Gift, title: string): Promise<Buffer> =>
  paper(`${gift.kind === 'fee' ? say('Potwierdzenie składki') : say('Potwierdzenie darowizny')} ${gift.receipt}`, (_, line) => {
    donor(gift, line);
    line(say('Kwota: {amount}', { amount: money(gift.amount, 'PLN', mainLanguage()) }), { bold: true, size: 14, gap: 8 });
    line(say('Data wpłaty: {day}', { day: dayText(gift.paid_on!) }));
    line(say('Cel: {title}', { title }));
    line(say('Sposób wpłaty: {way}', { way: gift.way }), { gap: 24 });
    if (gift.kind === 'gift') foot(line);
    else if (settingsOf().signer) line(settingsOf().signer);
  });
/** All gifts of a person in a year. */
export const yearPaper = (gifts: Gift[], titles: Map<number, string>, year: string): Promise<Buffer> =>
  paper(say('Darowizny w roku {year}', { year }), (doc, line) => {
    donor([...gifts].reverse().find((gift) => gift.data.street) ?? gifts.at(-1)!, line);
    for (const gift of gifts) {
      if (doc.y > doc.page.height - 120) doc.addPage();
      const top = doc.y;
      doc
        .font('regular')
        .fontSize(10)
        .fillColor('#1b2433')
        .text(gift.paid_on!, 60, top, { width: 80 })
        .text(gift.receipt ?? '', 140, top, { width: 80 })
        .text(titles.get(gift.id) ?? '', 220, top, { width: 220, height: 14, ellipsis: true })
        .text(money(gift.amount, 'PLN', mainLanguage()), 440, top, { width: 95, align: 'right' });
      doc.y = top + 20;
    }
    doc.y += 8;
    line(
      say('Razem: {amount}', {
        amount: money(
          gifts.reduce((sum, gift) => sum + gift.amount, 0),
          'PLN',
          mainLanguage(),
        ),
      }),
      { bold: true, size: 14, gap: 24 },
    );
    foot(line);
  });
/** Hours somebody has given, for a school or an employer. */
export const helperPaper = (
  name: string,
  minutes: number,
  shifts: { title: string; start_at: string; minutes: number }[],
): Promise<Buffer> =>
  paper(say('Zaświadczenie o wolontariacie'), (doc, line) => {
    line(name, { bold: true, size: 15, gap: 10 });
    line(say('Przepracowane godziny: {hours}', { hours: hoursText(minutes) }), { gap: 18 });
    for (const shift of shifts) {
      if (doc.y > doc.page.height - 110) doc.addPage();
      line(`${formatDate(shift.start_at, { dateStyle: 'medium' })}   ${shift.title}   ${hoursText(shift.minutes)}`, { size: 10, gap: 2 });
    }
    doc.y += 40;
    line(say('Wystawiono: {day}', { day: dayText(new Date().toISOString().slice(0, 10)) }), { size: 9, muted: true, gap: 14 });
    if (settingsOf().signer) line(settingsOf().signer);
  });
