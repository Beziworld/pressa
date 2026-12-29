import type { OrderStatus } from '../shop/orders';
import type { NewCategory, NewCode, NewOrder, NewProduct, NewVariant, Page, Source } from './model';
import { rateOf, STRANGE, words } from './model';
import type { Ask } from './woo';

const PER = 50;
const list = (data: any, name: string): any[] => {
  const rows = data?.[name] ?? [];
  return Array.isArray(rows) ? rows : Object.values(rows);
};
/** Texts come alone in a shop with one language and as a list in one with many. */
const said = (value: any): string => (Array.isArray(value) ? String(value[0]?.value ?? '') : value === false ? '' : String(value ?? ''));
const inside = (row: any, name: string): any[] => {
  const rows = row?.associations?.[name] ?? [];
  return Array.isArray(rows) ? rows : Object.values(rows);
};
const when = (value: unknown): string => {
  const text = String(value ?? '');
  return /^\d{4}-/.test(text) && !text.startsWith('0000') ? text.replace(' ', 'T') : '';
};

/** Reads a PrestaShop through its webservice, with a key that may only read. */
export function presta(ask: Ask, base: string, settings: { rates: Record<string, number> }): Source {
  const cache = new Map<string, Promise<any[]>>();
  /** Short lists read whole and kept: categories, brands, values of features and options. */
  const whole = (name: string, display: string): Promise<any[]> => {
    let found = cache.get(name);
    if (!found) {
      found = (async () => {
        const rows: any[] = [];
        for (let at = 0; at < 200; at++) {
          const { data } = await ask(`${name}?output_format=JSON&display=${display}&limit=${at * 500},500`);
          const part = list(data, name);
          rows.push(...part);
          if (part.length < 500) break;
        }
        return rows;
      })();
      cache.set(name, found);
    }
    return found;
  };
  const named = async (name: string, display: string, id: unknown): Promise<any> =>
    (await whole(name, display)).find((row) => String(row.id) === String(id));
  const pathOf = async (id: unknown): Promise<string[]> => {
    const path: string[] = [];
    let row = await named('categories', '[id,name,id_parent,level_depth,is_root_category]', id);
    while (row && Number(row.level_depth) > 1 && path.length < 8) {
      path.unshift(said(row.name));
      row = await named('categories', '[id,name,id_parent,level_depth,is_root_category]', row.id_parent);
    }
    return path;
  };
  const rows = async (name: string, number: number): Promise<{ rows: any[]; more: boolean }> => {
    const { data } = await ask(`${name}?output_format=JSON&display=full&sort=[id_ASC]&limit=${(number - 1) * PER},${PER}`);
    const part = list(data, name);
    return { rows: part, more: part.length === PER };
  };
  let states: Map<string, OrderStatus> | undefined;
  const stateOf = async (id: unknown): Promise<OrderStatus> => {
    if (!states) {
      states = new Map();
      for (const row of await whole('order_states', 'full'))
        states.set(
          String(row.id),
          /anul|cancel|error|błąd/i.test(said(row.name)) ? 'cancelled' : /zwr|refund/i.test(said(row.name)) ? 'refunded' : 'done',
        );
    }
    return states.get(String(id)) ?? 'done';
  };
  const yes = (value: unknown): boolean => String(value ?? '0') === '1';
  return {
    categories: async (number): Promise<Page<NewCategory>> => {
      const { rows: found, more } = await rows('categories', number);
      return {
        more,
        items: (
          await Promise.all(
            found.map(async (row) => ({
              key: `presta:${row.id}`,
              names: await pathOf(row.id),
              slug: said(row.link_rewrite),
              text: words(said(row.description)),
              paths: said(row.link_rewrite) ? [`/${row.id}-${said(row.link_rewrite)}`] : [],
            })),
          )
        ).filter((one) => one.names.length),
      };
    },
    codes: async (number): Promise<Page<NewCode>> => {
      const { rows: found, more } = await rows('cart_rules', number);
      return {
        more,
        // A rule without a code works by itself and is not a code.
        items: found
          .filter((row) => String(row.code ?? '').trim() && yes(row.active))
          .map((row) => {
            const [percent, amount] = [Number(row.reduction_percent) || 0, Number(row.reduction_amount) || 0];
            const product = Number(row.reduction_product) || 0;
            const gift = Number(row.gift_product) > 0;
            const one = percent > 0 || amount > 0;
            return {
              key: `presta:${row.id}`,
              code: String(row.code),
              name: said(row.name),
              kind: percent > 0 ? ('percent' as const) : amount > 0 ? ('amount' as const) : ('shipping' as const),
              value: String(percent || amount),
              min: Number(row.minimum_amount) > 0 ? String(row.minimum_amount) : '',
              from: when(row.date_from).slice(0, 10),
              to: when(row.date_to).slice(0, 10),
              // Here the number says how many uses are left, and each order takes one off.
              limit: Number(row.quantity) || 0,
              each: Number(row.quantity_per_user) || 0,
              used: 0,
              category: null,
              products: product > 0 ? [`presta:${product}`] : [],
              strange:
                gift || product < 0 || (one && yes(row.free_shipping)) || (!one && !yes(row.free_shipping))
                  ? STRANGE.kind
                  : Number(row.id_customer) > 0 || yes(row.group_restriction)
                    ? STRANGE.people
                    : yes(row.country_restriction) ||
                        yes(row.carrier_restriction) ||
                        yes(row.product_restriction) ||
                        yes(row.reduction_exclude_special) ||
                        Number(row.quantity) < 1
                      ? STRANGE.rules
                      : (amount > 0 && !yes(row.reduction_tax)) || (Number(row.minimum_amount) > 0 && !yes(row.minimum_amount_tax))
                        ? STRANGE.net
                        : '',
            };
          }),
      };
    },
    products: async (number): Promise<Page<NewProduct>> => {
      const { rows: products, more } = await rows('products', number);
      const items: NewProduct[] = [];
      for (const row of products) {
        const percent = settings.rates[String(row.id_tax_rules_group)] ?? (Number(row.id_tax_rules_group) ? 23 : 0);
        const gross = (net: unknown): string => {
          const amount = Number(net) || 0;
          return amount > 0 ? (amount * (1 + percent / 100)).toFixed(2) : '';
        };
        const { data: stocks } = await ask(
          `stock_availables?output_format=JSON&display=[id_product_attribute,quantity]&filter[id_product]=${row.id}`,
        );
        const stockOf = (id: unknown): number | null => {
          const found = list(stocks, 'stock_availables').find((one) => String(one.id_product_attribute) === String(id));
          return found ? Number(found.quantity) || 0 : null;
        };
        const variants: NewVariant[] = [];
        if (inside(row, 'combinations').length) {
          const { data } = await ask(`combinations?output_format=JSON&display=full&filter[id_product]=${row.id}`);
          for (const one of list(data, 'combinations')) {
            const names = await Promise.all(
              inside(one, 'product_option_values').map(async (value) =>
                said((await named('product_option_values', '[id,name]', value.id))?.name),
              ),
            );
            const picture = inside(one, 'images')[0]?.id;
            variants.push({
              name: names.filter(Boolean).join(', ') || String(one.id),
              sku: String(one.reference ?? ''),
              ean: String(one.ean13 ?? ''),
              price: gross((Number(row.price) || 0) + (Number(one.price) || 0)),
              sale: '',
              stock: stockOf(one.id),
              weight: Math.round(((Number(row.weight) || 0) + (Number(one.weight) || 0)) * 1000),
              image: picture ? `${base}/api/images/products/${row.id}/${picture}` : '',
            });
          }
        }
        const features = await Promise.all(
          inside(row, 'product_features').map(async (one) => ({
            name: said((await named('product_features', '[id,name]', one.id))?.name),
            value: said((await named('product_feature_values', '[id,value]', one.id_feature_value))?.value),
          })),
        );
        const slug = said(row.link_rewrite);
        items.push({
          key: `presta:${row.id}`,
          title: said(row.name),
          slug,
          html: said(row.description),
          excerpt: words(said(row.description_short)).slice(0, 600),
          live: String(row.active) === '1',
          kind: variants.length ? 'variants' : String(row.is_virtual) === '1' ? 'digital' : 'simple',
          categories: (await Promise.all(inside(row, 'categories').map((one) => pathOf(one.id)))).filter((path) => path.length),
          images: inside(row, 'images').map((one) => `${base}/api/images/products/${row.id}/${one.id}`),
          sku: String(row.reference ?? ''),
          ean: String(row.ean13 ?? ''),
          brand: said(row.manufacturer_name) || said((await named('manufacturers', '[id,name]', row.id_manufacturer))?.name),
          rate: percent ? rateOf(percent) : '0',
          price: gross(row.price),
          sale: '',
          saleFrom: '',
          saleTo: '',
          stock: variants.length ? null : stockOf(0),
          weight: Math.round((Number(row.weight) || 0) * 1000),
          features: features.filter((one) => one.name && one.value),
          variants,
          path: slug ? `/${row.id}-${slug}.html` : '',
        });
      }
      return { items, more };
    },
    customers: async (number) => {
      const { rows: people, more } = await rows('customers', number);
      return {
        more,
        items: people
          .filter((row) => String(row.is_guest) !== '1')
          .map((row) => ({
            key: `presta:${row.id}`,
            email: String(row.email ?? ''),
            name: [row.firstname, row.lastname].filter(Boolean).join(' '),
          })),
      };
    },
    orders: async (number): Promise<Page<NewOrder>> => {
      const { rows: orders, more } = await rows('orders', number);
      const items: NewOrder[] = [];
      for (const row of orders) {
        const [person, address] = await Promise.all([
          ask(`customers/${row.id_customer}?output_format=JSON`)
            .then(({ data }) => data.customer ?? {})
            .catch(() => ({})),
          ask(`addresses/${row.id_address_invoice}?output_format=JSON`)
            .then(({ data }) => data.address ?? {})
            .catch(() => ({})),
        ]);
        const country = said((await named('countries', '[id,iso_code]', address.id_country))?.iso_code) || 'PL';
        items.push({
          key: `presta:${row.id}`,
          number: String(row.reference || row.id),
          status: await stateOf(row.current_state),
          email: String(person.email ?? ''),
          created: when(row.date_add),
          paid: Number(row.total_paid_real) > 0 ? when(row.invoice_date) || when(row.date_add) : '',
          currency: said((await named('currencies', '[id,iso_code]', row.id_currency))?.iso_code) || 'PLN',
          total: String(row.total_paid_tax_incl ?? row.total_paid ?? 0),
          shipping: String(row.total_shipping_tax_incl ?? 0),
          discount: String(row.total_discounts_tax_incl ?? 0),
          payment: String(row.payment ?? ''),
          delivery: said((await named('carriers', '[id,name]', row.id_carrier))?.name),
          name: [address.firstname, address.lastname].filter(Boolean).join(' '),
          street: [address.address1, address.address2].filter(Boolean).join(' '),
          postcode: String(address.postcode ?? ''),
          city: String(address.city ?? ''),
          country,
          phone: String(address.phone_mobile || address.phone || ''),
          company: String(address.company ?? ''),
          nip: String(address.vat_number ?? ''),
          note: '',
          lines: inside(row, 'order_rows').map((line) => {
            const [net, all_] = [Number(line.unit_price_tax_excl) || 0, Number(line.unit_price_tax_incl) || 0];
            const quantity = Number(line.product_quantity) || 1;
            return {
              product: `presta:${line.product_id}`,
              variant: Number(line.product_attribute_id) ? String(line.product_attribute_id) : '',
              name: String(line.product_name ?? ''),
              sku: String(line.product_reference ?? ''),
              quantity,
              total: (all_ * quantity).toFixed(2),
              rate: rateOf(net ? (all_ / net - 1) * 100 : 0),
            };
          }),
        });
      }
      return { items, more };
    },
  };
}
