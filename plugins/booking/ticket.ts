import PDFDocument from 'pdfkit';
import { encode } from 'uqr';
import { own, t } from '@/core/i18n';
import { option } from '@/core/options';
import { fonts } from '@/core/pdf-font';
import { findPost } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { about, eventOf, markOf, type Booking } from './model';
import { whenFor } from './tell';

/** Address behind the code of a ticket; it opens the screen of the entrance for the staff only. */
export const doorUrl = (one: Booking): string => siteUrl(`/admin/x/booking/door?code=${encodeURIComponent(markOf(one.id))}`);
/** A ticket on one page, with the same code as on the page of the booking. */
export async function ticketPdf(one: Booking): Promise<Buffer> {
  const [regular, bold] = await fonts();
  const post = await findPost(one.post_id);
  const event = post ? eventOf((await about(post)).fields) : null;
  const doc = new PDFDocument({
    size: 'A5',
    margin: 40,
    font: regular as unknown as string,
    info: { Title: `${t('Bilet')}: ${one.data.title}`, Author: own(option('site_title')) },
  });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const end = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', regular).registerFont('bold', bold);
  const wide = doc.page.width - 80;
  const line = (text: string, size: number, font = 'regular', color = '#14182a', gap = 6): void => {
    if (!text) return;
    // A very long name is cut, so the code always stays on the same page.
    doc
      .font(font)
      .fontSize(size)
      .fillColor(color)
      .text(text, 40, doc.y, { width: wide, height: size * 3.9, ellipsis: true });
    doc.y += gap;
  };
  line(own(option('site_title')), 11, 'bold', '#5b6478', 12);
  line(one.data.title, 20, 'bold', '#14182a', 10);
  line(await whenFor(one), 13);
  line([event?.place, event?.address].filter(Boolean).join(', '), 11, 'regular', '#5b6478', 12);
  line(one.name, 14, 'bold');
  line([one.ticket ? t(one.ticket) : '', t('Liczba osób: {count}', { count: one.people })].filter(Boolean).join(', '), 11);
  const { data: cells, size } = encode(doorUrl(one), { border: 2, ecc: 'M' });
  const step = 190 / size;
  const top = doc.y + 10;
  doc.rect(40, top, 190, 190).fill('#ffffff');
  cells.forEach((row, up) =>
    row.forEach((on, across) => {
      if (on) doc.rect(40 + across * step, top + up * step, step + 0.05, step + 0.05);
    }),
  );
  doc.fill('#000000');
  doc.y = top + 198;
  line(t('Pokaż ten kod na wejściu.'), 10, 'regular', '#5b6478', 2);
  line(markOf(one.id), 8, 'regular', '#5b6478');
  doc.end();
  return end;
}
