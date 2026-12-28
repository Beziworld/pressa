import { createHash, randomBytes } from 'node:crypto';
import { get, insert, now, run } from '@/core/db';
import { storeFile } from '@/core/media';
import { download } from '@/core/outside';
import { savePost, saveTerm } from '@/core/posts';
import { baseSlug } from '@/core/i18n';
import { cleanPath, followMoves } from '@/core/redirects';
import { adoptPassword, digest, saveUser } from '@/core/users';
import { slugify } from '@/core/util';
import { itemsOf, TYPE } from '../shop/catalog';
import type { OrderStatus } from '../shop/orders';

/** A product as other shops describe it, already in our words. Prices are gross, as text with a comma or a dot. */
export interface NewVariant {
  name: string;
  sku: string;
  ean: string;
  price: string;
  sale: string;
  stock: number | null;
  weight: number;
  image: string;
}
export interface NewProduct {
  key: string;
  title: string;
  slug: string;
  html: string;
  excerpt: string;
  live: boolean;
  kind: 'simple' | 'variants' | 'digital' | 'service';
  categories: string[][];
  images: string[];
  sku: string;
  ean: string;
  brand: string;
  rate: string;
  price: string;
  sale: string;
  saleFrom: string;
  saleTo: string;
  stock: number | null;
  weight: number;
  features: { name: string; value: string }[];
  variants: NewVariant[];
  /** Address in the old shop. */ path: string;
}
export interface NewCustomer {
  key: string;
  email: string;
  name: string;
}
export interface NewOrder {
  key: string;
  number: string;
  status: OrderStatus;
  email: string;
  created: string;
  paid: string;
  currency: string;
  total: string;
  shipping: string;
  discount: string;
  payment: string;
  delivery: string;
  name: string;
  street: string;
  postcode: string;
  city: string;
  country: string;
  phone: string;
  company: string;
  nip: string;
  note: string;
  lines: { product: string; variant: string; name: string; sku: string; quantity: number; total: string; rate: string }[];
}
export interface Page<T> {
  items: T[];
  /** Whether something comes after this page. */ more: boolean;
}
/** A shop to take from. Pages count from one. */
export interface Source {
  products: (page: number) => Promise<Page<NewProduct>>;
  customers: (page: number) => Promise<Page<NewCustomer>>;
  orders: (page: number) => Promise<Page<NewOrder>>;
}
export interface Tally {
  products: number;
  customers: number;
  orders: number;
  pictures: number;
  skipped: number;
  redirects: number;
  problems: string[];
}
export const emptyTally = (): Tally => ({ products: 0, customers: 0, orders: 0, pictures: 0, skipped: 0, redirects: 0, problems: [] });

const cents = (value: string): number =>
  Math.round(
    (Number(
      String(value || 0)
        .replace(/\s/g, '')
        .replace(',', '.'),
    ) || 0) * 100,
  );
const typed = (value: string): string => {
  const amount = cents(value);
  return amount > 0 ? (amount / 100).toFixed(2).replace('.', ',') : '';
};
const say = (tally: Tally, text: string): void => {
  if (tally.problems.length < 100) tally.problems.push(text.slice(0, 300));
};
/** Known by the number from the old shop, so an import repeated after a break goes on instead of doubling things. */
export const importedPost = async (key: string): Promise<number | null> => {
  const row = await get<{ post_id: number }>(
    "SELECT post_id FROM {post_meta} WHERE name = '_import_key' AND value = ?",
    JSON.stringify(key),
  );
  return row ? Number(row.post_id) : null;
};

const TERMS = new Map<string, number>();
async function categoryOf(path: string[]): Promise<number | null> {
  let parent: number | null = null;
  for (const name of path
    .map((part) => part.trim().slice(0, 190))
    .filter(Boolean)
    .slice(0, 6)) {
    const key: string = `${parent ?? 0}:${name.toLowerCase()}`;
    let id = TERMS.get(key);
    if (id && !(await get('SELECT 1 AS found FROM {terms} WHERE id = ?', id))) id = undefined;
    id ??=
      Number(
        (
          await get<{ id: number }>(
            "SELECT id FROM {terms} WHERE taxonomy = 'product_category' AND LOWER(name) = LOWER(?) AND COALESCE(parent_id, 0) = ?",
            name,
            parent ?? 0,
          )
        )?.id,
      ) || undefined;
    id ??= await saveTerm({ taxonomy: 'product_category', name, parent_id: parent } as Parameters<typeof saveTerm>[0]);
    TERMS.set(key, id);
    parent = id;
  }
  return parent;
}
/** Brings a picture once, however many products show it. */
async function pictureOf(url: string, title: string, userId: number, tally: Tally): Promise<number | null> {
  if (!url) return null;
  const known = await get<{ id: number }>('SELECT id FROM {media} WHERE source_url = ?', url);
  if (known) return Number(known.id);
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').at(-1) || 'photo.jpg');
    const media = await storeFile(
      /\.\w{3,4}$/.test(name) ? name : `${name}.jpg`,
      await download(url, 25 * 1048576, AbortSignal.timeout(30_000)),
      userId,
      { alt: title, source_url: url },
    );
    tally.pictures++;
    return media.id;
  } catch (error) {
    say(tally, `${title}: ${url}: ${(error as Error).message}`);
    return null;
  }
}
export async function bringProduct(product: NewProduct, userId: number, tally: Tally): Promise<void> {
  if (await importedPost(product.key)) {
    tally.skipped++;
    return;
  }
  const pictures: number[] = [];
  for (const url of [...new Set(product.images)].slice(0, 20)) {
    const id = await pictureOf(url, product.title, userId, tally);
    if (id) pictures.push(id);
  }
  const variants = [];
  for (const row of product.variants)
    variants.push({
      name: row.name,
      price: typed(row.price),
      sale_price: typed(row.sale),
      sku: row.sku,
      ean: row.ean,
      weight: row.weight || '',
      image: await pictureOf(row.image, product.title, userId, tally),
    });
  const terms = (await Promise.all(product.categories.map(categoryOf))).filter((id): id is number => !!id);
  const post = await savePost({
    type: TYPE,
    status: product.live ? 'publish' : 'draft',
    title: product.title.slice(0, 400) || product.key,
    slug: slugify(product.slug || product.title),
    content: product.html,
    excerpt: product.excerpt,
    featured_id: pictures[0] ?? null,
    author_id: userId,
    terms: { product_category: [...new Set(terms)] },
    meta: {
      _import_key: product.key,
      shop_kind: product.kind,
      shop_price: typed(product.price),
      shop_sale_price: typed(product.sale),
      shop_sale_from: product.saleFrom,
      shop_sale_to: product.saleTo,
      shop_rate: product.rate,
      shop_sku: product.sku,
      shop_ean: product.ean,
      shop_brand: product.brand,
      shop_weight: product.weight || '',
      shop_features: product.features,
      shop_gallery: pictures.slice(1),
      ...(variants.length ? { shop_variants: variants } : {}),
    },
  } as Parameters<typeof savePost>[0]);
  // The first number of pieces is an opening balance and not a change made by somebody.
  const items = await itemsOf(post.id);
  for (const [index, item] of items.entries()) {
    const stock =
      product.kind === 'variants'
        ? product.variants.find((row) => slugify(row.name).slice(0, 180) === item.code)?.stock
        : index
          ? undefined
          : product.stock;
    if (stock !== null && stock !== undefined)
      await run('UPDATE {shop_items} SET stock = ? WHERE id = ?', Math.max(0, Math.trunc(stock)), item.id);
  }
  if (product.path && product.live) {
    const target = `/${baseSlug('produkt')}/${post.slug}/`;
    if (cleanPath(product.path).toLowerCase() !== cleanPath(target).toLowerCase()) {
      await followMoves([[product.path, target]]);
      tally.redirects++;
    }
  }
  tally.products++;
}
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
export async function bringCustomer(customer: NewCustomer, tally: Tally): Promise<void> {
  const email = customer.email.trim().toLowerCase();
  if (!EMAIL.test(email)) return;
  // An account that is here already may belong to the team and is left alone.
  if (await get('SELECT 1 AS found FROM {users} WHERE LOWER(email) = ?', email)) {
    tally.skipped++;
    return;
  }
  await saveUser({
    login: email.slice(0, 60),
    email,
    name: customer.name.trim() || email.split('@')[0],
    role: 'subscriber',
    password: randomBytes(24).toString('base64url'),
  })
    .then(() => {
      tally.customers++;
    })
    .catch((error) => say(tally, `${email}: ${error.message}`));
}
/** Writes an old order down. Nothing else happens: no message goes out, no stock changes and no document is made. */
export async function bringOrder(order: NewOrder, tally: Tally): Promise<void> {
  const place = digest(`import:${order.key}`);
  if (await get('SELECT 1 AS found FROM {shop_orders} WHERE place_key = ?', place)) {
    tally.skipped++;
    return;
  }
  const email = order.email.trim().toLowerCase();
  const user = await get<{ id: number }>('SELECT id FROM {users} WHERE LOWER(email) = ?', email);
  const at = Number.isNaN(Date.parse(order.created)) ? now() : new Date(order.created).toISOString();
  const [total, shipping] = [cents(order.total), cents(order.shipping)];
  const data = {
    address: { name: order.name, street: order.street, postcode: order.postcode, city: order.city, country: order.country || 'PL' },
    phone: order.phone,
    company: order.company,
    nip: order.nip,
    note: order.note,
    language: 'pl',
    shippingName: order.delivery,
    paymentName: order.payment,
    paymentText: '',
    extra: [],
    consents: [],
    imported: true,
  };
  const id = await insert('shop_orders', {
    number: order.number.slice(0, 40),
    token: digest(randomBytes(24).toString('hex')),
    place_key: place,
    status: order.status,
    email,
    user_id: user?.id ?? null,
    currency: (order.currency || 'PLN').slice(0, 3),
    items_total: total - shipping,
    shipping_total: shipping,
    discount_total: cents(order.discount),
    code: null,
    total,
    payment: 'imported',
    shipping: '',
    data: JSON.stringify(data),
    visitor: '',
    paid_at: order.paid && !Number.isNaN(Date.parse(order.paid)) ? new Date(order.paid).toISOString() : null,
    expires_at: null,
    created_at: at,
    updated_at: at,
  });
  for (const line of order.lines) {
    const post = line.product ? await importedPost(line.product) : null;
    const item = post ? (await itemsOf(post, false)).find((one) => (line.sku ? one.sku === line.sku : !line.variant)) : undefined;
    const quantity = Math.max(1, Math.trunc(line.quantity) || 1);
    await insert('shop_lines', {
      order_id: id,
      item_id: item?.id ?? null,
      post_id: post,
      name: line.name.slice(0, 480),
      sku: line.sku.slice(0, 100),
      quantity,
      price: Math.round(cents(line.total) / quantity),
      discount: 0,
      total: cents(line.total),
      rate: line.rate,
      counted: 0,
    });
  }
  await insert('shop_events', { order_id: id, kind: 'status', text: order.status, user_id: null, created_at: at });
  tally.orders++;
}
/** Reads "email,hash" lines from a query on the old database and takes the passwords over. */
export async function bringPasswords(csv: string): Promise<{ done: number; unknown: number; strange: number }> {
  const result = { done: 0, unknown: 0, strange: 0 };
  for (const line of csv.split(/\r?\n/).slice(0, 500_000)) {
    const found = /^\s*"?([^",;\t]+@[^",;\t]+)"?\s*[,;\t]\s*"?([^",;\t\s]+)"?\s*$/.exec(line);
    if (!found) continue;
    // Only accounts of customers that have never signed in here; nobody's present password may be replaced by a file.
    const user = await get<{ id: number }>(
      "SELECT u.id FROM {users} u WHERE LOWER(u.email) = ? AND u.role = 'subscriber' AND NOT EXISTS (SELECT 1 FROM {sessions} s WHERE s.user_id = u.id)",
      found[1].toLowerCase(),
    );
    if (!user) result.unknown++;
    else if (await adoptPassword(Number(user.id), found[2])) result.done++;
    else result.strange++;
  }
  return result;
}
/** Plain text out of HTML; other shops give names with entities in them. */
export const words = (html: unknown): string =>
  String(html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Math.min(0x10ffff, Number(code))))
    .replace(/&(lt|gt|quot|apos);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'" })[name]!)
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
export const hashKey = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 24);
export const rateOf = (percent: number): string =>
  Math.abs(percent - 23) < 0.6 ? '23' : Math.abs(percent - 8) < 0.6 ? '8' : Math.abs(percent - 5) < 0.6 ? '5' : percent > 0.5 ? '23' : '0';
