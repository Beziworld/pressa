import { writeWholeSync } from '@/core/whole-file';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { all, dataDir, json } from '@/core/db';
import { labels, t } from '@/core/i18n';
import { escapeHtml } from '@/core/util';
import { today } from './catalog';
import { toCents } from './money';

/** A question about a product, such as the text of an engraving. */
export interface Question {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'email' | 'date' | 'file';
  required: boolean;
  price: number;
  most: number;
  options: string[];
}
/** What the customer has answered, with what it adds to the price of a piece. */
export interface Answer {
  label: string;
  value: string;
  price: number;
  /** Name of the stored file. */ file?: string;
  /** Marks answers the shop itself understands. */ key?: string;
  /** Rhythm of deliveries that repeat. */ code?: string;
}
/** How often a delivery may repeat: weeks, months or a year. */
export const EVERY = labels({
  w1: 'Co tydzień',
  w2: 'Co 2 tygodnie',
  m1: 'Co miesiąc',
  m2: 'Co 2 miesiące',
  m3: 'Co 3 miesiące',
  m6: 'Co pół roku',
  y1: 'Co rok',
});
export type Every = keyof typeof EVERY;
/** Rhythms of a product, in the order from the shortest one. */
export const rhythmsOf = (fields: Record<string, any>): Every[] =>
  fields.shop_kind === 'voucher'
    ? []
    : (Object.keys(EVERY) as Every[]).filter((code) => Array.isArray(fields.shop_every) && fields.shop_every.includes(code));
/** Percent taken off a price for people who come back. */
export const everyOff = (fields: Record<string, any>): number => Math.min(90, Math.max(0, Number(fields.shop_every_off) || 0));
const TYPES = ['text', 'textarea', 'select', 'file'];
export function questionsOf(fields: Record<string, any>): Question[] {
  const own = (Array.isArray(fields.shop_custom) ? fields.shop_custom : [])
    .filter((row: any) => String(row?.label ?? '').trim())
    .slice(0, 10)
    .map((row: any, index: number): Question => ({
      key: `c${index}`,
      label: String(row.label).trim().slice(0, 100),
      type: TYPES.includes(row.type) ? row.type : 'text',
      required: !!row.required,
      price: toCents(row.price) ?? 0,
      most: Math.min(2000, Math.max(1, Number(row.most) || (row.type === 'textarea' ? 500 : 100))),
      options: String(row.options ?? '')
        .split('\n')
        .map((line: string) => line.trim())
        .filter(Boolean),
    }));
  if (fields.shop_kind !== 'voucher') return own;
  return [
    {
      key: 'to',
      label: t('E-mail obdarowanego (puste: karta przyjdzie do Ciebie)'),
      type: 'email',
      required: false,
      price: 0,
      most: 190,
      options: [],
    },
    {
      key: 'day',
      label: t('Kiedy wysłać kartę (puste: od razu)'),
      type: 'date',
      required: false,
      price: 0,
      most: 10,
      options: [],
    },
    { key: 'wish', label: t('Życzenia'), type: 'textarea', required: false, price: 0, most: 500, options: [] },
  ];
}
/** A day from today up to a year ahead. */
export const isComing = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  value >= today() &&
  value <= today(new Date(Date.now() + 366 * 864e5));
const folder = (): string => {
  const place = dataDir('uploads', 'private', 'shop-custom');
  if (!existsSync(place)) mkdirSync(place, { recursive: true, mode: 0o700 });
  return place;
};
const NAME = /^[a-f0-9]{32}\.(jpg|jpeg|png|webp|pdf|svg)$/;
const KINDS: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  svg: 'image/svg+xml',
};
export function readCustomFile(name: string): { bytes: Buffer; type: string } | null {
  const file = path.join(folder(), name);
  return NAME.test(name) && existsSync(file) ? { bytes: readFileSync(file), type: KINDS[name.split('.')[1]] } : null;
}
/** Reads the answers of a form and refuses what does not fit the questions. */
export async function readAnswers(questions: Question[], form: FormData, rhythms: Every[] = []): Promise<Answer[]> {
  const answers: Answer[] = [];
  const files: { answer: Answer; bytes: Buffer }[] = [];
  for (const { key, label, type, required, price, most, options } of questions) {
    const given = form.get(`custom_${key}`);
    if (type === 'file') {
      if (!(given instanceof File) || !given.size) {
        if (required) throw new Error('Dodaj plik do produktu.');
        continue;
      }
      const kind = path.extname(given.name).slice(1).toLowerCase();
      if (!(kind in KINDS) || given.size > 15 * 1048576)
        throw new Error('Ten plik nie pasuje. Dodaj JPG, PNG, WebP, SVG albo PDF, najwyżej 15 MB.');
      const answer: Answer = {
        label,
        value: given.name.replace(/[\\/\u0000-\u001f]/g, '_').slice(-120),
        price,
        file: `${randomBytes(16).toString('hex')}.${kind}`,
      };
      files.push({ answer, bytes: Buffer.from(await given.arrayBuffer()) });
      answers.push(answer);
      continue;
    }
    const value = typeof given === 'string' ? given.replace(/\r/g, '').trim() : '';
    if (!value) {
      if (required) throw new Error('Uzupełnij wymagane pola przy produkcie.');
      continue;
    }
    if (
      value.length > most ||
      (type === 'select' && !options.includes(value)) ||
      (type === 'date' && !isComing(value)) ||
      (type === 'email' && !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value))
    )
      throw new Error('Popraw pola przy produkcie.');
    answers.push({ label, value, price, ...(key.startsWith('c') ? {} : { key }) });
  }
  const rhythm = form.get('every');
  if (typeof rhythm === 'string' && rhythm) {
    if (!rhythms.includes(rhythm as Every)) throw new Error('Popraw pola przy produkcie.');
    answers.push({ label: t('Dostawa cykliczna'), value: t(EVERY[rhythm as Every]), price: 0, key: 'every', code: rhythm });
  }
  // Nothing is written until every answer is right.
  for (const { answer, bytes } of files) writeWholeSync(path.join(folder(), answer.file!), bytes, 0o600);
  return answers;
}
export const extraOf = (answers: Answer[] = []): number => answers.reduce((sum, one) => sum + one.price, 0);
/** Two pieces with different texts are two lines of a basket. */
export const lineKey = (line: { item: number; custom?: Answer[] }): string =>
  line.custom?.length
    ? `${line.item}-${createHash('sha256').update(JSON.stringify(line.custom)).digest('hex').slice(0, 12)}`
    : String(line.item);
export const answersHtml = (answers: Answer[] = [], links = false): string =>
  answers
    .map(
      (one) =>
        `<br><small>${escapeHtml(one.label)}: ${one.file && links ? `<a href="/pressa/shop/custom?name=${one.file}">${escapeHtml(one.value)}</a>` : escapeHtml(one.value).replace(/\n/g, '<br>')}</small>`,
    )
    .join('');
export const answersOf = (value: unknown): Answer[] => json<Answer[]>(typeof value === 'string' ? value : null, []);
/** Removes files of baskets that never became an order. */
export async function pruneCustomFiles(): Promise<number> {
  let gone = 0;
  for (const name of readdirSync(folder())) {
    if (!NAME.test(name) || Date.now() - statSync(path.join(folder(), name)).mtimeMs < 65 * 864e5) continue;
    if ((await all('SELECT id FROM {shop_lines} WHERE custom LIKE ? LIMIT 1', `%${name}%`)).length) continue;
    rmSync(path.join(folder(), name), { force: true });
    gone++;
  }
  return gone;
}
