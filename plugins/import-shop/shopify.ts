import { codesFrom, reviewsFrom } from './lists';
import { hashKey, rateOf, type NewCode, type NewCustomer, type NewOrder, type NewProduct, type NewReview, type Source } from './model';

/** Reads a sheet with quotes, where a cell may hold commas and line breaks. */
export function readCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let [row, cell, quoted]: [string[], string, boolean] = [[], '', false];
  const source = text.replace(/^\uFEFF/, '');
  for (let at = 0; at < source.length; at++) {
    const letter = source[at];
    if (quoted) {
      if (letter !== '"') cell += letter;
      else if (source[at + 1] === '"') {
        cell += '"';
        at++;
      } else quoted = false;
      continue;
    }
    if (letter === '"') quoted = true;
    else if (letter === ',') {
      row.push(cell);
      cell = '';
    } else if (letter === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cell = '';
    } else cell += letter;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head = [], ...body] = rows;
  return body
    .filter((one) => one.some(Boolean))
    .map((one) => Object.fromEntries(head.map((name, index) => [name.trim(), one[index] ?? ''])));
}
const grams = (row: Record<string, string>): number => Math.round(Number(row['Variant Grams']) || 0);
/** Rows of one product stand together and share a handle; only the first carries its title. */
export function productsFrom(rows: Record<string, string>[]): NewProduct[] {
  const groups = new Map<string, Record<string, string>[]>();
  for (const row of rows) if (row.Handle) groups.set(row.Handle, [...(groups.get(row.Handle) ?? []), row]);
  return [...groups].map(([handle, list]): NewProduct => {
    const [first] = list;
    const sold = list.filter((row) => row['Variant Price']);
    // The older price is the regular one when it is higher.
    const prices = (row: Record<string, string>): { price: string; sale: string } => {
      const [now, before] = [Number(row['Variant Price']) || 0, Number(row['Variant Compare At Price']) || 0];
      return before > now ? { price: String(before), sale: String(now) } : { price: String(now), sale: '' };
    };
    const stock = (row: Record<string, string>): number | null =>
      row['Variant Inventory Tracker'] ? Number(row['Variant Inventory Qty']) || 0 : null;
    const many = sold.length > 1;
    const ean = (row: Record<string, string>): string => (row['Variant Barcode'] ?? '').replace(/\D/g, '');
    return {
      key: `shopify:${handle}`,
      title: first.Title,
      slug: handle,
      html: first['Body (HTML)'] ?? '',
      excerpt: first['SEO Description'] ?? '',
      live: (first.Status || 'active') === 'active' && first.Published !== 'false',
      kind: many ? 'variants' : first['Variant Requires Shipping'] === 'false' ? 'digital' : 'simple',
      categories: first.Type ? [[first.Type]] : [],
      images: list.map((row) => row['Image Src']).filter(Boolean),
      sku: many ? '' : (sold[0]?.['Variant SKU'] ?? '').replace(/^'/, ''),
      ean: many || !sold[0] ? '' : ean(sold[0]),
      brand: first.Vendor ?? '',
      rate: first['Variant Taxable'] === 'false' ? 'zw' : '23',
      ...(sold[0] ? prices(sold[0]) : { price: '', sale: '' }),
      saleFrom: '',
      saleTo: '',
      stock: many || !sold[0] ? null : stock(sold[0]),
      weight: sold[0] ? grams(sold[0]) : 0,
      features: (first.Tags ?? '').trim() ? [{ name: 'Tagi', value: first.Tags }] : [],
      variants: many
        ? sold.map((row) => ({
            name: ['Option1 Value', 'Option2 Value', 'Option3 Value']
              .map((name) => row[name])
              .filter(Boolean)
              .join(', '),
            sku: (row['Variant SKU'] ?? '').replace(/^'/, ''),
            ean: ean(row),
            ...prices(row),
            stock: stock(row),
            weight: grams(row),
            image: row['Variant Image'] ?? '',
          }))
        : [],
      path: `/products/${handle}`,
    };
  });
}
export const customersFrom = (rows: Record<string, string>[]): NewCustomer[] =>
  rows
    .filter((row) => row.Email)
    .map((row) => ({
      key: `shopify:${row.Email.toLowerCase()}`,
      email: row.Email,
      name: [row['First Name'], row['Last Name']].filter(Boolean).join(' '),
    }));
/** An order takes as many rows as it has things; the first carries the rest. */
export function ordersFrom(rows: Record<string, string>[]): NewOrder[] {
  const groups = new Map<string, Record<string, string>[]>();
  for (const row of rows) if (row.Name) groups.set(row.Name, [...(groups.get(row.Name) ?? []), row]);
  return [...groups].map(([number, list]): NewOrder => {
    const [first] = list;
    const [tax, total] = [Number(first.Taxes) || 0, Number(first.Total) || 0];
    const rate = rateOf(total - tax > 0 ? (tax / (total - tax)) * 100 : 0);
    return {
      key: `shopify:${hashKey(number + first['Created at'])}`,
      number,
      status: first['Cancelled at']
        ? 'cancelled'
        : first['Financial Status'] === 'refunded'
          ? 'refunded'
          : ['pending', 'voided', 'expired'].includes(first['Financial Status'])
            ? 'cancelled'
            : 'done',
      email: first.Email ?? '',
      created: first['Created at'],
      paid: first['Paid at'] ?? '',
      currency: first.Currency || 'PLN',
      total: first.Total || '0',
      shipping: first.Shipping || '0',
      discount: first['Discount Amount'] || '0',
      payment: first['Payment Method'] ?? '',
      delivery: first['Shipping Method'] ?? '',
      name: first['Billing Name'] ?? '',
      street: first['Billing Street'] || [first['Billing Address1'], first['Billing Address2']].filter(Boolean).join(' '),
      postcode: (first['Billing Zip'] ?? '').replace(/^'/, ''),
      city: first['Billing City'] ?? '',
      country: first['Billing Country'] || 'PL',
      phone: first.Phone || first['Billing Phone'] || '',
      company: first['Billing Company'] ?? '',
      nip: '',
      note: first.Notes ?? '',
      lines: list
        .filter((row) => row['Lineitem name'])
        .map((row) => ({
          product: '',
          variant: '',
          name: row['Lineitem name'],
          sku: row['Lineitem sku'] ?? '',
          quantity: Number(row['Lineitem quantity']) || 1,
          total: String(
            (Number(row['Lineitem price']) || 0) * (Number(row['Lineitem quantity']) || 1) - (Number(row['Lineitem discount']) || 0),
          ),
          rate,
        })),
    };
  });
}
export const pages =
  <T>(items: T[], size = 50) =>
  async (page: number): Promise<{ items: T[]; more: boolean }> => ({
    items: items.slice((page - 1) * size, page * size),
    more: items.length > page * size,
  });
/** Files exported from Shopify, told apart by their first row. */
export function shopify(files: string[]): Source {
  const [products, customers, orders]: [NewProduct[], NewCustomer[], NewOrder[]] = [[], [], []];
  const [reviews, codes]: [NewReview[], NewCode[]] = [[], []];
  for (const file of files) {
    const said = reviewsFrom(file, 'shopify');
    if (said) {
      reviews.push(...said);
      continue;
    }
    const rows = readCsv(file);
    if (!rows.length) continue;
    if (Object.keys(rows[0]).some((name) => /^value type$/i.test(name))) codes.push(...codesFrom(rows));
    else if ('Handle' in rows[0]) products.push(...productsFrom(rows));
    else if ('Lineitem name' in rows[0]) orders.push(...ordersFrom(rows));
    else if ('Email' in rows[0]) customers.push(...customersFrom(rows));
    else throw new Error('Tego pliku nie znamy. Wgraj eksport produktów, klientów, zamówień, rabatów albo opinii.');
  }
  return { products: pages(products), customers: pages(customers), orders: pages(orders), reviews: pages(reviews), codes: pages(codes) };
}
