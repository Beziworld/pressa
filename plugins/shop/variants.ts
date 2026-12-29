import { meta, setMeta, type Post } from '@/core/posts';
import { slugify } from '@/core/util';
import { TYPE } from './catalog';
import { toCents } from './money';

const MOST = 100;
interface Choice {
  name: string;
  extra: number;
}
/** Values of one property, one in a line or after commas. A plus with an amount at the end raises the price. */
export const choicesOf = (text: unknown): Choice[] =>
  (String(text ?? '').match(/[^,;\n]+?\s\+\s*\d+,\d{2}(?=\s*(?:[,;\n]|$))|[^,;\n]+/g) ?? []).flatMap((part): Choice[] => {
    const [, name, extra] = /^(.*?)(?:\s\+\s*(\d+(?:[.,]\d{1,2})?))?$/.exec(part.trim()) ?? [];
    return name ? [{ name: name.trim(), extra: toCents(extra) ?? 0 }] : [];
  });
/**
 * Adds the variants a product lacks, one for each combination of its properties. Those already there
 * keep their prices and codes, because each of them has its own stock.
 */
export function missingVariants(fields: Record<string, any>): Record<string, unknown>[] {
  const properties = (Array.isArray(fields.shop_options) ? fields.shop_options : [])
    .map((row: any) => choicesOf(row?.values))
    .filter((choices) => choices.length);
  if (!properties.length) return [];
  const present = Array.isArray(fields.shop_variants) ? fields.shop_variants.filter((row: any) => String(row?.name ?? '').trim()) : [];
  // Long lists multiply quickly, and nobody can use more than the product takes anyway.
  const all = properties.reduce<Choice[][]>(
    (rows, choices) => rows.flatMap((row) => choices.map((one) => [...row, one])).slice(0, MOST * 10),
    [[]],
  );
  const codeOf = (name: string): string => slugify(name).slice(0, 180);
  const taken = new Set(present.map((row: any) => codeOf(String(row.name))));
  const base = toCents(fields.shop_price);
  const start = String(fields.shop_code_start ?? '').trim();
  return all
    .flatMap((row) => {
      const name = row
        .map((one) => one.name)
        .join(', ')
        .slice(0, 200);
      const code = codeOf(name);
      if (!code || taken.has(code)) return [];
      taken.add(code);
      const extra = row.reduce((sum, one) => sum + one.extra, 0);
      return [
        {
          name,
          price: extra && base !== null ? ((base + extra) / 100).toFixed(2).replace('.', ',') : '',
          sku: start ? `${start}-${row.map((one) => slugify(one.name).toUpperCase()).join('-')}`.slice(0, 100) : '',
        },
      ];
    })
    .slice(0, Math.max(0, MOST - present.length));
}
/** Does what the owner has asked for in the fields of a product, once, so a variant removed later stays away. */
export async function growVariants(post: Post): Promise<void> {
  if (post.type !== TYPE) return;
  const fields = await meta(post.id);
  if (!fields.shop_grow) return;
  await setMeta(post.id, 'shop_grow', false);
  const fresh = fields.shop_kind === 'variants' ? missingVariants(fields) : [];
  if (fresh.length) await setMeta(post.id, 'shop_variants', [...(fields.shop_variants ?? []), ...fresh]);
}
