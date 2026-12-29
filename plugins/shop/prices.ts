import { all, get, insert, json, now, run, transaction } from '@/core/db';
import { findPost, meta, setMeta } from '@/core/posts';
import { syncProduct, TYPE } from './catalog';
import { percentOf, toCents } from './money';

export interface PriceChange {
  category: number;
  brand: string;
  how: 'percent' | 'amount' | 'set' | 'clear';
  /** Percent times a hundred or an amount in the smallest unit; may be negative. */ by: number;
  field: 'price' | 'sale';
  round: 'none' | '99' | '00';
  from: string;
  to: string;
  /** Narrows the change to one product, or to one variant of it. */ only?: { post: number; variant: string };
}
/** One price of a product or a variant before and after. `place` is the number of the variant, or -1 for the product. */
export interface PriceStep {
  post: number;
  title: string;
  variant: string;
  place: number;
  key: 'price' | 'sale_price';
  before: string;
  after: string;
}
const text = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2).replace('.', ','));
/** Endings people are used to: 19.99 or full amounts. A price never goes down to nothing. */
export function rounded(cents: number, how: PriceChange['round']): number {
  if (how === '99') return Math.max(99, Math.round((cents + 1) / 100) * 100 - 1);
  if (how === '00') return Math.max(100, Math.round(cents / 100) * 100);
  return Math.max(1, cents);
}
function changed(change: PriceChange, regular: number | null): number | null {
  if (change.how === 'clear') return change.field === 'sale' ? null : regular;
  if (regular === null) return null;
  // A promotion is worked out from the regular price, so doing it twice does not lower it twice.
  const next =
    change.how === 'set' ? change.by : change.how === 'percent' ? regular + percentOf(regular, change.by / 100) : regular + change.by;
  return next <= 0 ? null : rounded(next, change.round);
}
async function chosen(change: PriceChange): Promise<number[]> {
  if (change.only) return [change.only.post];
  const parts = ["p.type = ? AND p.status != 'trash'"];
  const params: (string | number)[] = [TYPE];
  if (change.category) {
    parts.push(
      'p.id IN (WITH RECURSIVE tree AS (SELECT id FROM {terms} WHERE id = ? UNION SELECT t.id FROM {terms} t JOIN tree ON t.parent_id = tree.id) SELECT post_id FROM {term_links} WHERE term_id IN (SELECT id FROM tree))',
    );
    params.push(change.category);
  }
  if (change.brand) {
    parts.push("EXISTS (SELECT 1 FROM {post_meta} m WHERE m.post_id = p.id AND m.name = 'shop_brand' AND LOWER(m.value) = LOWER(?))");
    params.push(JSON.stringify(change.brand));
  }
  // Versions in other languages take prices from the main one, so only products with items count.
  parts.push('EXISTS (SELECT 1 FROM {shop_items} i WHERE i.post_id = p.id AND i.active = 1)');
  return (await all<{ id: number }>(`SELECT p.id FROM {posts} p WHERE ${parts.join(' AND ')} ORDER BY p.title, p.id`, ...params)).map(
    (row) => Number(row.id),
  );
}
/** What a change would do, without doing it. */
export async function planPrices(change: PriceChange): Promise<PriceStep[]> {
  const steps: PriceStep[] = [];
  const key = change.field === 'sale' ? 'sale_price' : 'price';
  for (const post of await chosen(change)) {
    const [fields, title] = [await meta(post), (await findPost(post))?.title ?? ''];
    const step = (place: number, variant: string, regular: unknown, sale: unknown): void => {
      const [now_, off] = [toCents(regular), toCents(sale)];
      const before = change.field === 'sale' ? off : now_;
      const after = changed(change, now_);
      // A promotion that is not lower than the price would only confuse people.
      if (
        after === before ||
        (after === null && change.how !== 'clear') ||
        (change.field === 'sale' && after !== null && now_ !== null && after >= now_)
      )
        return;
      steps.push({ post, title, variant, place, key, before: text(before), after: text(after) });
    };
    if (fields.shop_kind !== 'variants' || toCents(fields.shop_price) !== null) step(-1, '', fields.shop_price, fields.shop_sale_price);
    if (fields.shop_kind === 'variants')
      (Array.isArray(fields.shop_variants) ? fields.shop_variants : []).forEach((row: any, place: number) => {
        if (toCents(row?.price) !== null) step(place, String(row.name ?? ''), row.price, row.sale_price);
      });
  }
  return change.only ? steps.filter((step) => step.variant.trim().slice(0, 200) === change.only!.variant) : steps;
}
/** Writes prices of one product; only those still at the expected value, so nobody's later correction is lost. */
async function write(post: number, steps: PriceStep[], back: boolean, dates?: { from: string; to: string }): Promise<number> {
  const fields = await meta(post);
  const variants = Array.isArray(fields.shop_variants) ? fields.shop_variants.map((row: any) => ({ ...row })) : [];
  let done = 0;
  for (const step of steps) {
    const [expected, wanted] = back ? [step.after, step.before] : [step.before, step.after];
    const holder = step.place < 0 ? fields : variants[step.place];
    const name = step.place < 0 ? `shop_${step.key}` : step.key;
    if (!holder || (step.place >= 0 && String(holder.name ?? '') !== step.variant) || toCents(holder[name]) !== toCents(expected)) continue;
    holder[name] = wanted;
    if (step.place < 0) await setMeta(post, name, wanted);
    done++;
  }
  if (done && steps.some((step) => step.place >= 0)) await setMeta(post, 'shop_variants', variants);
  if (done && dates) {
    await setMeta(post, 'shop_sale_from', dates.from);
    await setMeta(post, 'shop_sale_to', dates.to);
  }
  if (done) await syncProduct((await findPost(post))!);
  return done;
}
const grouped = (steps: PriceStep[]): Map<number, PriceStep[]> => {
  const map = new Map<number, PriceStep[]>();
  for (const step of steps) map.set(step.post, [...(map.get(step.post) ?? []), step]);
  return map;
};
export async function applyPrices(change: PriceChange, label: string, userId: number | null): Promise<{ id: number; done: number }> {
  const steps = await planPrices(change);
  if (!steps.length) throw new Error('Ta zmiana niczego nie zmienia.');
  // Written down first, so even a half-finished change can be taken back.
  const id = await insert('shop_price_changes', {
    label: label.slice(0, 300),
    steps: JSON.stringify(steps),
    user_id: userId,
    undone_at: null,
    created_at: now(),
  });
  let done = 0;
  // The days of a promotion belong to the whole product, so a change of one variant leaves them to the others.
  const dated = change.field === 'sale' && change.how !== 'clear' && !change.only?.variant;
  for (const [post, list] of grouped(steps))
    done += await transaction(() => write(post, list, false, dated ? { from: change.from, to: change.to } : undefined));
  return { id, done };
}
export async function undoPrices(id: number): Promise<{ done: number; left: number }> {
  const row = await get<{ steps: string }>('SELECT steps FROM {shop_price_changes} WHERE id = ? AND undone_at IS NULL', id);
  if (!row || !(await run('UPDATE {shop_price_changes} SET undone_at = ? WHERE id = ? AND undone_at IS NULL', now(), id)).changes)
    throw new Error('Ta zmiana jest już cofnięta.');
  const steps = json<PriceStep[]>(row.steps, []);
  let done = 0;
  for (const [post, list] of grouped(steps)) if (await findPost(post)) done += await transaction(() => write(post, list, true));
  return { done, left: steps.length - done };
}
export interface PastChange {
  id: number;
  label: string;
  count: number;
  undone_at: string | null;
  created_at: string;
  author: string | null;
}
export const pastChanges = async (): Promise<PastChange[]> =>
  (
    await all<any>(
      'SELECT c.*, u.name AS author FROM {shop_price_changes} c LEFT JOIN {users} u ON u.id = c.user_id ORDER BY c.id DESC LIMIT 20',
    )
  ).map(({ steps, ...row }) => ({ ...row, count: json<unknown[]>(steps, []).length }));
