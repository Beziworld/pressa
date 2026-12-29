import type { NewCategory, NewCode, NewOrder, NewProduct, NewReview, NewVariant, Page, Source } from './model';
import { dayBefore, rateOf, STRANGE, words } from './model';
import { today } from '../shop/catalog';
import type { OrderStatus } from '../shop/orders';

export type Ask = (path: string) => Promise<{ data: any; headers: Record<string, unknown> }>;
const STATUS: Record<string, OrderStatus> = {
  pending: 'cancelled',
  processing: 'paid',
  'on-hold': 'new',
  completed: 'done',
  cancelled: 'cancelled',
  refunded: 'refunded',
  failed: 'cancelled',
  'checkout-draft': 'cancelled',
};
const day = (value: unknown): string => String(value ?? '').slice(0, 10);
const PER = 50;

/** Reads a WooCommerce shop through its own interface (version 3), with a key that may only read. */
export function woo(ask: Ask, settings: { /** Whether prices in that shop are entered with tax. */ gross: boolean }): Source {
  let categories: Map<number, { name: string; parent: number; slug: string; text: string }> | undefined;
  const known = async (): Promise<NonNullable<typeof categories>> => {
    if (!categories) {
      categories = new Map();
      for (let page = 1; page < 200; page++) {
        const { data } = await ask(`products/categories?per_page=100&page=${page}`);
        for (const row of data)
          categories.set(Number(row.id), {
            name: words(row.name),
            parent: Number(row.parent),
            slug: String(row.slug ?? ''),
            text: words(row.description),
          });
        if (data.length < 100) break;
      }
    }
    return categories;
  };
  /** The categories from the top one down to this one. */
  const lineOf = async (id: number): Promise<{ name: string; slug: string }[]> => {
    const all = await known();
    const line: { name: string; slug: string }[] = [];
    for (let at = id; all.has(at) && line.length < 8; at = all.get(at)!.parent) line.unshift(all.get(at)!);
    return line;
  };
  const pathOf = async (id: number): Promise<string[]> => (await lineOf(id)).map((one) => one.name);
  const codeOf = async (row: any): Promise<NewCode> => {
    const list = (name: string): any[] => (Array.isArray(row[name]) ? row[name] : []);
    const [amount, ends] = [Number(row.amount) || 0, String(row.date_expires ?? '')];
    const categoryIds = list('product_categories');
    const strange =
      !['percent', 'fixed_cart'].includes(row.discount_type) || (row.free_shipping && amount > 0)
        ? STRANGE.kind
        : list('email_restrictions').length
          ? STRANGE.people
          : list('excluded_product_ids').length ||
              list('excluded_product_categories').length ||
              categoryIds.length > 1 ||
              (categoryIds.length && list('product_ids').length) ||
              row.exclude_sale_items ||
              Number(row.maximum_amount) > 0 ||
              Number(row.limit_usage_to_x_items) > 0
            ? STRANGE.rules
            : '';
    return {
      key: `woo:${row.id}`,
      code: String(row.code ?? ''),
      name: words(row.description) || String(row.code ?? ''),
      kind: row.free_shipping ? 'shipping' : row.discount_type === 'percent' ? 'percent' : 'amount',
      value: String(amount),
      min: Number(row.minimum_amount) > 0 ? String(row.minimum_amount) : '',
      from: '',
      // A date without an hour means the first minute of that day.
      to: !ends ? '' : /T(?!00:00)/.test(ends) ? day(ends) : dayBefore(day(ends)),
      limit: Number(row.usage_limit) || 0,
      each: Number(row.usage_limit_per_user) || 0,
      used: Number(row.usage_count) || 0,
      category: categoryIds.length ? await pathOf(Number(categoryIds[0])) : null,
      products: list('product_ids').map((id) => `woo:${id}`),
      strange,
    };
  };
  const priced = (value: unknown, rate: string): string => {
    const amount = Number(value) || 0;
    return !amount ? '' : (settings.gross ? amount : amount * (1 + (Number(rate) || 0) / 100)).toFixed(2);
  };
  const rateOfClass = (row: any): string =>
    row.tax_status === 'none'
      ? 'zw'
      : /reduc|8/i.test(String(row.tax_class))
        ? '8'
        : /zero|^0/i.test(String(row.tax_class))
          ? '0'
          : /5/.test(String(row.tax_class))
            ? '5'
            : '23';
  const grams = (value: unknown): number => Math.round((Number(value) || 0) * 1000);
  const page = async (path: string, number: number): Promise<{ rows: any[]; more: boolean }> => {
    const { data, headers } = await ask(`${path}${path.includes('?') ? '&' : '?'}per_page=${PER}&page=${number}`);
    return {
      rows: Array.isArray(data) ? data : [],
      more: number < (Number(headers['x-wp-totalpages']) || (data.length === PER ? number + 1 : number)),
    };
  };
  return {
    categories: async (): Promise<Page<NewCategory>> => ({
      more: false,
      items: await Promise.all(
        [...(await known())].map(async ([id, one]) => {
          const line = await lineOf(id);
          const slugs = line.map((step) => step.slug);
          return {
            key: `woo:${id}`,
            names: line.map((step) => step.name),
            slug: one.slug,
            text: one.text,
            // Shops in Polish begin these addresses with a Polish word.
            paths: slugs.every(Boolean) ? ['product-category', 'kategoria-produktu'].map((base) => `/${base}/${slugs.join('/')}/`) : [],
          };
        }),
      ),
    }),
    reviews: async (number): Promise<Page<NewReview>> => {
      const { rows, more } = await page('products/reviews?status=all&orderby=id&order=asc', number);
      return {
        more,
        items: rows
          .filter((row) => ['approved', 'hold'].includes(row.status))
          .map((row) => ({
            key: `woo:${row.id}`,
            product: `woo:${row.product_id}`,
            slug: '',
            sku: '',
            author: words(row.reviewer),
            email: String(row.reviewer_email ?? ''),
            rating: Number(row.rating) || 0,
            text: String(row.review ?? '')
              .replace(/<\/p>|<br\s*\/?>/gi, '\n')
              .split('\n')
              .map(words)
              .join('\n')
              .trim(),
            reply: '',
            created: row.date_created_gmt ? `${row.date_created_gmt}Z` : String(row.date_created ?? ''),
            shown: row.status === 'approved',
            verified: !!row.verified,
            photos: [],
          })),
      };
    },
    codes: async (number): Promise<Page<NewCode>> => {
      const { rows, more } = await page('coupons?orderby=id&order=asc', number);
      return { more, items: await Promise.all(rows.map(codeOf)) };
    },
    products: async (number): Promise<Page<NewProduct>> => {
      const { rows, more } = await page('products?status=any&orderby=id&order=asc', number);
      const items: NewProduct[] = [];
      for (const row of rows) {
        const rate = rateOfClass(row);
        const variants: NewVariant[] = [];
        const days: { variant: NewVariant; from: string; to: string }[] = [];
        if (row.type === 'variable')
          for (let at = 1; at < 20; at++) {
            const { data } = await ask(`products/${row.id}/variations?per_page=100&page=${at}`);
            for (const one of data) {
              const variant: NewVariant = {
                name:
                  (one.attributes ?? [])
                    .map((part: any) => String(part.option))
                    .filter(Boolean)
                    .join(', ') || String(one.id),
                sku: String(one.sku ?? ''),
                ean: String(one.global_unique_id ?? ''),
                price: priced(one.regular_price, rate),
                sale: priced(one.sale_price, rate),
                stock: one.manage_stock === true ? Number(one.stock_quantity) || 0 : one.stock_status === 'outofstock' ? 0 : null,
                weight: grams(one.weight),
                image: String(one.image?.src ?? ''),
              };
              variants.push(variant);
              if (variant.sale) days.push({ variant, from: day(one.date_on_sale_from), to: day(one.date_on_sale_to) });
            }
            if (data.length < 100) break;
          }
        const uneven = days.some((one) => one.from !== days[0].from || one.to !== days[0].to);
        const runs = ({ from, to }: { from: string; to: string }): boolean => from <= today() && (!to || to >= today());
        // The days belong to the whole product here. When they differ, only what runs now is taken, until the first of them ends.
        if (uneven) for (const one of days) if (!runs(one)) one.variant.sale = '';
        const [from, to] = uneven
          ? [
              '',
              days
                .filter((one) => runs(one) && one.to)
                .map((one) => one.to)
                .sort()[0] ?? '',
            ]
          : [days[0]?.from ?? '', days[0]?.to ?? ''];
        const attributes: any[] = row.attributes ?? [];
        const brand = attributes.find((one) => /^(marka|brand|producent)$/i.test(one.name))?.options?.[0] ?? row.brands?.[0]?.name ?? '';
        items.push({
          key: `woo:${row.id}`,
          title: words(row.name),
          slug: String(row.slug ?? ''),
          html: String(row.description ?? ''),
          excerpt: words(row.short_description).slice(0, 600),
          live: row.status === 'publish',
          kind: row.type === 'variable' && variants.length ? 'variants' : row.downloadable ? 'digital' : row.virtual ? 'service' : 'simple',
          categories: await Promise.all((row.categories ?? []).map((one: any) => pathOf(Number(one.id)))),
          images: (row.images ?? []).map((one: any) => String(one.src)),
          sku: String(row.sku ?? ''),
          ean: String(row.global_unique_id ?? ''),
          brand: String(brand),
          rate,
          price: priced(row.regular_price || (row.type === 'variable' ? '' : row.price), rate),
          sale: priced(row.sale_price, rate),
          saleFrom: variants.length ? from : day(row.date_on_sale_from),
          saleTo: variants.length ? to : day(row.date_on_sale_to),
          uneven,
          stock: row.manage_stock ? Number(row.stock_quantity) || 0 : row.stock_status === 'outofstock' ? 0 : null,
          weight: grams(row.weight),
          features: attributes
            .filter((one) => !one.variation && one.options?.length && one.name && !/^(marka|brand|producent)$/i.test(one.name))
            .map((one) => ({ name: String(one.name), value: one.options.map(String).join(', ') })),
          variants,
          path: URL.canParse(row.permalink) ? new URL(row.permalink).pathname : '',
        });
      }
      return { items, more };
    },
    customers: async (number) => {
      const { rows, more } = await page('customers?role=customer&orderby=id&order=asc', number);
      return {
        more,
        items: rows.map((row) => ({
          key: `woo:${row.id}`,
          email: String(row.email ?? ''),
          name: [row.first_name, row.last_name].filter(Boolean).join(' ') || String(row.username ?? ''),
        })),
      };
    },
    orders: async (number): Promise<Page<NewOrder>> => {
      const { rows, more } = await page('orders?orderby=id&order=asc', number);
      return {
        more,
        items: rows.map((row) => {
          const address = row.billing ?? {};
          const nip =
            (row.meta_data ?? []).find((one: any) => /nip|vat/i.test(one.key) && /^\D{0,3}\d{8,12}$/.test(String(one.value)))?.value ?? '';
          return {
            key: `woo:${row.id}`,
            number: String(row.number ?? row.id),
            status: STATUS[row.status] ?? 'done',
            email: String(address.email ?? ''),
            created: row.date_created_gmt ? `${row.date_created_gmt}Z` : String(row.date_created ?? ''),
            paid: row.date_paid_gmt ? `${row.date_paid_gmt}Z` : '',
            currency: String(row.currency ?? 'PLN'),
            total: String(row.total ?? 0),
            shipping: String((Number(row.shipping_total) || 0) + (Number(row.shipping_tax) || 0)),
            discount: String((Number(row.discount_total) || 0) + (Number(row.discount_tax) || 0)),
            payment: String(row.payment_method_title ?? ''),
            delivery: String(row.shipping_lines?.[0]?.method_title ?? ''),
            name: [address.first_name, address.last_name].filter(Boolean).join(' '),
            street: [address.address_1, address.address_2].filter(Boolean).join(' '),
            postcode: String(address.postcode ?? ''),
            city: String(address.city ?? ''),
            country: String(address.country ?? 'PL'),
            phone: String(address.phone ?? ''),
            company: String(address.company ?? ''),
            nip: String(nip),
            note: String(row.customer_note ?? ''),
            lines: (row.line_items ?? []).map((line: any) => {
              const [net, tax] = [Number(line.total) || 0, Number(line.total_tax) || 0];
              return {
                product: line.product_id ? `woo:${line.product_id}` : '',
                variant: line.variation_id ? String(line.variation_id) : '',
                name: words(line.name),
                sku: String(line.sku ?? ''),
                quantity: Number(line.quantity) || 1,
                total: (net + tax).toFixed(2),
                rate: rateOf(net ? (tax / net) * 100 : 0),
              };
            }),
          };
        }),
      };
    },
  };
}
