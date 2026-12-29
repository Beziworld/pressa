import { parseCsv } from '@/core/csv';
import { hashKey, STRANGE, words, type NewCode, type NewReview } from './model';

/** Names of columns in the files that apps with reviews give out, and in a query on the database of an old shop. */
const COLUMNS = {
  rating: ['rating', 'review rating', 'grade', 'stars', 'ocena', 'bewertung'],
  text: ['body', 'review body', 'review', 'content', 'comment', 'treść', 'opinia', 'text'],
  author: ['author', 'reviewer_name', 'reviewer name', 'customer_name', 'name', 'imię', 'autor'],
  email: ['email', 'reviewer_email', 'reviewer email', 'e-mail'],
  created: ['created_at', 'review_date', 'review date', 'date_add', 'date', 'data', 'datum'],
  reply: ['reply', 'odpowiedź', 'antwort'],
  status: ['state', 'status', 'curated', 'validate'],
  product: ['product_id', 'product id', 'id_product'],
  slug: ['product_handle', 'product handle', 'handle', 'product_url', 'product url', 'produkt'],
  sku: ['product_sku', 'product sku', 'sku', 'kod produktu'],
  photos: ['picture_urls', 'picture urls', 'photos', 'zdjęcia'],
} as const;
type Column = keyof typeof COLUMNS;
const HIDDEN = new Set(['rejected', 'spam', 'unpublished', 'hidden', 'false', 'no', '0', 'pending', 'hold']);
/** A day as it stands in a file: with the year first, or with the day first as people write it in Europe. */
const dayOf = (text: string): string => {
  const found = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(text);
  return found ? `${found[3]}-${found[2].padStart(2, '0')}-${found[1].padStart(2, '0')}` : text;
};
/** Reads a file with reviews, or gives nothing when it is a file of another kind. */
export function reviewsFrom(text: string, shop: string): NewReview[] | null {
  const [head = [], ...rows] = parseCsv(text.replace(/^\uFEFF/, ''));
  const names = head.map((name) => name.trim().toLowerCase());
  const at = Object.fromEntries(
    (Object.keys(COLUMNS) as Column[]).map((key) => [key, names.findIndex((name) => (COLUMNS[key] as readonly string[]).includes(name))]),
  ) as Record<Column, number>;
  if (at.rating < 0 || at.text < 0 || (at.product < 0 && at.slug < 0 && at.sku < 0)) return null;
  return rows
    .filter((row) => row.some(Boolean))
    .map((row): NewReview => {
      const read = (key: Column): string => (at[key] < 0 ? '' : String(row[at[key]] ?? '').trim());
      const [id, place] = [read('product'), read('slug')];
      const slug = place.split(/[?#]/)[0].replace(/\/+$/, '').split('/').at(-1) ?? '';
      return {
        // The same line gives the same key, so a file sent twice adds nothing.
        key: `${shop}:${hashKey([id, slug, read('sku'), read('author'), read('created'), read('rating'), read('text')].join('\n'))}`,
        product: id ? `${shop}:${id}` : shop === 'shopify' && slug ? `shopify:${slug}` : '',
        slug,
        sku: read('sku'),
        author: words(read('author')),
        email: read('email'),
        rating: Number(/\d([.,]\d+)?/.exec(read('rating'))?.[0].replace(',', '.') ?? 0),
        text: read('text')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, ''),
        reply: read('reply'),
        created: dayOf(read('created')),
        shown: !HIDDEN.has(read('status').toLowerCase()),
        verified: false,
        photos: read('photos')
          .split(/[\s,]+/)
          .filter((url) => /^https?:\/\//.test(url)),
      };
    });
}
/**
 * Codes from the list of discounts that Shopify gives out. Shopify says little about the
 * columns, so only what is plain is taken and anything else is left for a person.
 */
export function codesFrom(rows: Record<string, string>[]): NewCode[] {
  return rows
    .map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name.toLowerCase().replace(/ /g, '_'), value])))
    .filter((row) => row.name && (!row.status || /^active|^scheduled/i.test(row.status)))
    .map((row): NewCode => {
      const kind = /percent/i.test(row.value_type) ? 'percent' : /fixed|amount/i.test(row.value_type) ? 'amount' : 'percent';
      const known = /percent|fixed|amount/i.test(row.value_type);
      const asked = (row.minimum_purchase_requirements ?? '').trim();
      const min = /^\D{0,4}(\d+(?:[.,]\d+)?)\D{0,4}$/.exec(asked)?.[1] ?? '';
      const one = /^(true|yes|1)$/i.test((row.limit_use_to_one_per_customer ?? '').trim());
      const whole = !row.type || /^(all|order|amount off order|entire order)$/i.test(row.type.trim());
      const everybody = !row.customer_selection || /^(all|everyone)$/i.test(row.customer_selection.trim());
      return {
        key: `shopify:${row.name}`,
        code: row.name,
        name: row.name,
        kind,
        value: String(Math.abs(Number(String(row.value ?? '').replace(',', '.')) || 0)),
        min,
        from: /^\d{4}-\d\d-\d\d/.exec(row.start ?? '')?.[0] ?? '',
        to: /^\d{4}-\d\d-\d\d/.exec(row.end ?? '')?.[0] ?? '',
        limit: Number(row.usage_limit_per_code) || 0,
        each: Number(one),
        used: Number(row.times_used_in_total) || 0,
        category: null,
        products: [],
        strange:
          !known || !whole ? STRANGE.kind : !everybody ? STRANGE.people : asked && !min && !/^(none|0)$/i.test(asked) ? STRANGE.rules : '',
      };
    });
}
