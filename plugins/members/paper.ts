import PDFDocument from 'pdfkit';
import { mainLanguage, own, t } from '@/core/i18n';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { fonts } from '@/core/pdf-font';
import type { Paper } from './course';

/** A certificate on one page, with an address where anybody can check it. */
export async function paperPdf(paper: Paper, teacher: string): Promise<Buffer> {
  const [regular, bold] = await fonts();
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 60,
    font: regular as unknown as string,
    info: { Title: `${paper.title}: ${paper.name}`, Author: own(option('site_title')) },
  });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const end = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', regular).registerFont('bold', bold);
  const { width, height } = doc.page;
  const say = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());
  const line = (text: string, y: number, size: number, font = 'regular', color = '#1b2433'): number => {
    doc.font(font).fontSize(size).fillColor(color);
    const tall = doc.heightOfString(text, { width: width - 160, align: 'center' });
    doc.text(text, 80, y, { width: width - 160, align: 'center' });
    return y + tall;
  };
  doc
    .rect(28, 28, width - 56, height - 56)
    .lineWidth(1.5)
    .strokeColor('#1f46d6')
    .stroke();
  let y = line(own(option('site_title')), 78, 14, 'bold', '#5b6472') + 34;
  y = line(say('Zaświadczenie'), y, 34, 'bold') + 26;
  y = line(paper.name, y, 26, 'bold', '#1f46d6') + 16;
  y = line(say('ukończył(a) kurs'), y, 14) + 12;
  y = line(paper.title, y, 20, 'bold') + 26;
  line(
    [
      new Date(`${paper.made_on}T12:00:00Z`).toLocaleDateString(mainLanguage(), { dateStyle: 'long', timeZone: 'UTC' }),
      teacher ? say('Prowadzący: {name}', { name: teacher }) : '',
    ]
      .filter(Boolean)
      .join('   '),
    y,
    12,
  );
  line(
    say('Sprawdź na {url}, kod {code}', { url: siteUrl('/pressa/members/check'), code: paper.code }),
    height - 78,
    9,
    'regular',
    '#5b6472',
  );
  doc.end();
  return end;
}
