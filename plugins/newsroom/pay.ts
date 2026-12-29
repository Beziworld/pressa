import { all, json } from '@/core/db';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { authorsOf } from '@/core/authors';
import { contentTypes } from '@/core/types';
import type { Post } from '@/core/posts';
import { plain } from '@/core/util';
import { iso, local, moment } from '../booking/time';
import { toCents } from '../shop/money';

/** Pay for texts. A page of typescript has 1800 signs with spaces, as is the custom in Polish press. */
export const PAGE = 1800;
export interface Rate {
  /** For a page, for a whole text, or for a thousand signs. */ kind: 'page' | 'text' | 'thousand';
  amount: number;
}
export const RATES = 'nr_rates';
export const ratesOf = (): { usual: Rate; people: Record<string, Rate> } => ({
  usual: { kind: 'page', amount: 0 },
  people: {},
  ...option<object>(RATES, {}),
});
export const signsOf = (post: Pick<Post, 'title' | 'excerpt' | 'content'>): number =>
  [post.title, post.excerpt, plain(post.content)]
    .map((text) =>
      String(text ?? '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join(' ').length;
export const feeOf = (rate: Rate, signs: number): number =>
  rate.kind === 'text' ? rate.amount : Math.round((rate.amount * signs) / (rate.kind === 'page' ? PAGE : 1000));
export interface Line {
  post: Pick<Post, 'id' | 'type' | 'title' | 'published_at'>;
  signs: number;
  fee: number;
  /** Agreed for this one text. */ own: boolean;
}
export interface Bill {
  id: number;
  name: string;
  lines: Line[];
  signs: number;
  fee: number;
}
const shortly = ({ id, type, title, published_at }: Post): Line['post'] => ({ id, type, title, published_at });
/** A month that has been settled. Its amounts stay as they were, whatever happens later to texts and rates. */
export interface Closed {
  at: string;
  by: string;
  bills: Bill[];
}
const KIND = 'pay';
export const closedMonth = async (api: PluginApi, month: string): Promise<(Closed & { id: number }) | null> => {
  const [row] = await api.records.list<Closed>(KIND, { ref: month, perPage: 1 });
  return row ? { ...row.data, id: row.id } : null;
};
export async function closeMonth(api: PluginApi, month: string, by: string): Promise<void> {
  if (local(Date.now(), option('timezone')).slice(0, 7) <= month) throw new Error('Ten miesiąc jeszcze trwa.');
  if (await closedMonth(api, month)) throw new Error('Ten miesiąc jest już zamknięty.');
  const bills = await billsFor(month);
  if (!bills.length) throw new Error('W tym miesiącu nie ma czego rozliczyć.');
  await api.records.add(KIND, { at: new Date().toISOString(), by, bills } satisfies Closed, month);
}
export async function openMonth(api: PluginApi, month: string): Promise<void> {
  for (const row of await api.records.list(KIND, { ref: month })) await api.records.remove(row.id);
}
/** Authors whose pay would be different if a closed month were counted today. */
export function differences(closed: Bill[], today: Bill[]): { name: string; was: number; now: number }[] {
  const people = new Map<number, { name: string; was: number; now: number }>();
  for (const bill of closed) people.set(bill.id, { name: bill.name, was: bill.fee, now: 0 });
  for (const bill of today) people.set(bill.id, { name: bill.name, was: people.get(bill.id)?.was ?? 0, now: bill.fee });
  return [...people.values()].filter((row) => row.was !== row.now);
}
/** Everything published in a month of the clocks of the site, divided among authors. Several authors of one text share its pay equally. */
export async function billsFor(month: string): Promise<Bill[]> {
  const names = contentTypes()
    .filter((type) => type.name !== 'page' && type.supports.includes('editor'))
    .map((type) => type.name);
  const zone = option('timezone');
  const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)).toISOString().slice(0, 7);
  const posts = await all<Post>(
    `SELECT * FROM {posts} WHERE status = 'publish' AND type IN (${names.map(() => '?').join(', ')}) AND published_at >= ? AND published_at < ? ORDER BY published_at LIMIT 5000`,
    ...names,
    iso(moment(`${month}-01T00:00`, zone)),
    iso(moment(`${next}-01T00:00`, zone)),
  );
  const own = new Map(
    (posts.length ? await all("SELECT post_id, value FROM {post_meta} WHERE name = 'nr_fee'") : []).map((row) => [
      row.post_id as number,
      toCents(String(json<unknown>(row.value, '') ?? '')),
    ]),
  );
  const { usual, people } = ratesOf();
  const bills = new Map<number, Bill>();
  for (const post of posts) {
    const authors = await authorsOf(post);
    const signs = signsOf(post);
    const agreed = own.get(post.id) ?? null;
    let left = agreed ?? 0;
    authors.forEach((author, index) => {
      const share =
        agreed === null
          ? Math.round(feeOf(people[author.id] ?? usual, signs) / authors.length)
          : index === authors.length - 1
            ? left
            : Math.round(agreed / authors.length);
      left -= share;
      const bill = bills.get(author.id) ?? { id: author.id, name: author.name, lines: [], signs: 0, fee: 0 };
      bill.lines.push({ post: shortly(post), signs: Math.round(signs / authors.length), fee: share, own: agreed !== null });
      bill.signs += Math.round(signs / authors.length);
      bill.fee += share;
      bills.set(author.id, bill);
    });
  }
  return [...bills.values()].sort((a, b) => a.name.localeCompare(b.name));
}
