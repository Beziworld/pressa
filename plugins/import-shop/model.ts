import { createHash, randomBytes } from 'node:crypto';
import { all, get, insert, now, run } from '@/core/db';
import { storeFile } from '@/core/media';
import { download } from '@/core/outside';
import { findPost, findTerm, meta, savePost, saveTerm, termLink } from '@/core/posts';
import { baseSlug, labels, t } from '@/core/i18n';
import { option, setOption } from '@/core/options';
import { touchContent } from '@/core/page-cache';
import { cleanPath, followMoves } from '@/core/redirects';
import { adoptPassword, digest, saveUser } from '@/core/users';
import { slugify } from '@/core/util';
import { itemsOf, setStock, today, TYPE } from '../shop/catalog';
import { cleanCode, promosOf } from '../shop/discounts';
import { photoStore, PHOTOS } from '../shop/photos';
import type { OrderStatus } from '../shop/orders';

/** A product as other shops describe it, already in our words. Prices are gross, as text with a comma or a dot. */
export interface NewVariant {
  name: string;
  sku: string;
  ean: string;
  price: string;
  /** Left out when the other shop does not tell about promotions, so those set here stay. */
  sale?: string;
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
  /** Left out, with its days, when the other shop does not tell about promotions. */
  sale?: string;
  saleFrom?: string;
  saleTo?: string;
  /** Promotions of the variants last until different days, which one product cannot hold. */
  uneven?: boolean;
  stock: number | null;
  weight: number;
  features: { name: string; value: string }[];
  variants: NewVariant[];
  /** Address in the old shop. */ path: string;
}
export interface NewCategory {
  key: string;
  /** Names from the top one down to this one. */ names: string[];
  slug: string;
  text: string;
  /** Addresses it had in the old shop. */ paths: string[];
}
export interface NewReview {
  key: string;
  /** Number of the product in the old shop, with the name of the shop before it. */ product: string;
  slug: string;
  sku: string;
  author: string;
  email: string;
  rating: number;
  text: string;
  reply: string;
  created: string;
  shown: boolean;
  verified: boolean;
  photos: string[];
}
export interface NewCode {
  key: string;
  code: string;
  name: string;
  kind: 'percent' | 'amount' | 'shipping';
  value: string;
  min: string;
  from: string;
  to: string;
  limit: number;
  each: number;
  used: number;
  category: string[] | null;
  products: string[];
  /** A condition that cannot be kept here. Such a code is not taken, as it would give more than its owner wanted. */ strange: string;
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
  categories?: (page: number) => Promise<Page<NewCategory>>;
  reviews?: (page: number) => Promise<Page<NewReview>>;
  codes?: (page: number) => Promise<Page<NewCode>>;
}
/** Conditions of codes that the shop does not know, in words for the owner. */
export const STRANGE: Record<string, string> = labels({
  kind: 'tego rodzaju zniżki tu nie ma.',
  people: 'działa tylko dla wybranych klientów.',
  rules: 'ma warunki, których tu nie ma.',
  net: 'jego kwota jest netto.',
});
/** The day before a date: a code that ends at the beginning of a day works for the last time on the day before. */
export const dayBefore = (date: string): string => new Date(Date.parse(`${date}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
/** How the things are brought. */
export interface Way {
  /** Only counts what would happen and writes nothing. */ trial?: boolean;
  /** Takes prices and stock of products that are here already. */ update?: boolean;
  /** Products come in the same run, so a trial cannot know them yet. */ products?: boolean;
}
export interface Tally {
  products: number;
  customers: number;
  orders: number;
  pictures: number;
  skipped: number;
  redirects: number;
  categories: number;
  reviews: number;
  codes: number;
  updated: number;
  problems: string[];
  /** The first products as they were read, to look at before anything is written. */ sample: {
    title: string;
    price: string;
    stock: string;
    category: string;
  }[];
}
export const emptyTally = (): Tally => ({
  products: 0,
  customers: 0,
  orders: 0,
  pictures: 0,
  skipped: 0,
  redirects: 0,
  categories: 0,
  reviews: 0,
  codes: 0,
  updated: 0,
  problems: [],
  sample: [],
});

const cents = (value: string): number =>
  Math.round(
    (Number(
      String(value || 0)
        .replace(/\s/g, '')
        .replace(',', '.'),
    ) || 0) * 100,
  );
const typed = (value = ''): string => {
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
/** The category of a path of names; those that are missing are made, unless `make` is off. The last one may bring its own details. */
async function categoryOf(path: string[], make = true, last?: { slug: string; description: string }): Promise<number | null> {
  let parent: number | null = null;
  const names = path
    .map((part) => part.trim().slice(0, 190))
    .filter(Boolean)
    .slice(0, 6);
  for (const [index, name] of names.entries()) {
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
    if (!id && !make) return null;
    id ??= await saveTerm({
      taxonomy: 'product_category',
      name,
      parent_id: parent,
      ...(last && index === names.length - 1 ? last : {}),
    });
    TERMS.set(key, id);
    parent = id;
  }
  return parent;
}
/** Brings a category with its description and leads its old addresses to it. */
export async function bringCategory(category: NewCategory, tally: Tally, way: Way = {}): Promise<void> {
  if (!category.names.some((name) => name.trim())) return;
  const known = await categoryOf(category.names, false);
  if (known) tally.skipped++;
  else tally.categories++;
  if (way.trial) return;
  const id = await categoryOf(category.names, true, { slug: category.slug, description: category.text });
  const term = id ? await findTerm(id) : null;
  if (!term) return;
  if (known && !term.description && category.text)
    await saveTerm(
      { taxonomy: term.taxonomy, name: term.name, slug: term.slug, parent_id: term.parent_id, description: category.text },
      term.id,
    );
  const target = termLink(term);
  const moves = category.paths.filter((path) => cleanPath(path).toLowerCase() !== cleanPath(target).toLowerCase());
  if (moves.length && !known) {
    await followMoves(moves.map((path) => [path, target]));
    tally.redirects += moves.length;
  }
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
const stockIn = (product: NewProduct, item: { code: string; sku: string }, index: number): number | null | undefined =>
  product.kind === 'variants' ? variantOf(product, item)?.stock : index ? undefined : product.stock;
const variantOf = (product: NewProduct, item: { code: string; sku: string }): NewVariant | undefined =>
  product.variants.find((row) => row.sku && row.sku === item.sku) ??
  product.variants.find((row) => slugify(row.name).slice(0, 180) === item.code);
/** Takes the present prices and stock of a product brought before. Its texts, pictures and categories stay as they are here. */
async function renewProduct(id: number, product: NewProduct, userId: number, tally: Tally, trial: boolean): Promise<void> {
  const [post, fields] = [await findPost(id), await meta(id)];
  if (!post || post.status === 'trash') {
    tally.skipped++;
    return;
  }
  const wanted: Record<string, unknown> = {};
  const set = (name: string, value: unknown): void => {
    if (String(fields[name] ?? '') !== String(value ?? '')) wanted[name] = value;
  };
  if (product.kind === 'variants' && Array.isArray(fields.shop_variants)) {
    const rows = fields.shop_variants as Record<string, any>[];
    const next = rows.map((row) => {
      const found = variantOf(product, { code: slugify(String(row.name ?? '')).slice(0, 180), sku: String(row.sku ?? '') });
      return found && typed(found.price)
        ? { ...row, price: typed(found.price), ...(found.sale === undefined ? {} : { sale_price: typed(found.sale) }) }
        : row;
    });
    if (JSON.stringify(next) !== JSON.stringify(rows)) wanted.shop_variants = next;
    const known = new Set(rows.flatMap((row) => [String(row.sku ?? ''), slugify(String(row.name ?? '')).slice(0, 180)]).filter(Boolean));
    for (const row of product.variants)
      if (!known.has(row.sku) && !known.has(slugify(row.name).slice(0, 180)))
        say(tally, t('{title}: nowy wariant „{name}” dodaj ręcznie.', { title: post.title, name: row.name }));
  } else if (product.kind !== 'variants' && typed(product.price)) {
    set('shop_price', typed(product.price));
    if (product.sale !== undefined) set('shop_sale_price', typed(product.sale));
  }
  if (product.saleFrom !== undefined && (typed(product.price) || product.kind === 'variants')) {
    set('shop_sale_from', product.saleFrom);
    set('shop_sale_to', product.saleTo);
  }
  let changed = Object.keys(wanted).length > 0;
  if (changed && !trial) await savePost({ meta: wanted }, id, userId);
  for (const [index, item] of (await itemsOf(id)).entries()) {
    const stock = stockIn(product, item, index);
    if (stock === null || stock === undefined) continue;
    const next = Math.max(0, Math.trunc(stock));
    if (next === item.stock) continue;
    changed = true;
    if (!trial) await setStock(item.id, next, 'import', userId, { quiet: true });
  }
  if (changed) {
    tally.updated++;
    if (!trial) await touchContent();
  } else tally.skipped++;
}
const tellUneven = (product: NewProduct, tally: Tally): void => {
  if (product.uneven) say(tally, t('{title}: promocje wariantów mają różne terminy, więc ustaw je ręcznie.', { title: product.title }));
};
/** Says what somebody should look at before the products are really brought. */
function lookOver(product: NewProduct, tally: Tally): void {
  const priced = product.kind === 'variants' ? product.variants.every((row) => typed(row.price)) : typed(product.price);
  if (!priced) say(tally, t('{title}: brak ceny, więc nie da się go kupić.', { title: product.title }));
  const codes = product.variants.map((row) => slugify(row.name).slice(0, 180));
  if (new Set(codes).size < codes.length) say(tally, t('{title}: dwa warianty mają tę samą nazwę.', { title: product.title }));
  if (tally.sample.length < 10) {
    const counted = (product.kind === 'variants' ? product.variants.map((row) => row.stock) : [product.stock]).filter(
      (one) => one !== null,
    );
    tally.sample.push({
      title: product.title.slice(0, 120),
      price: [...new Set((product.kind === 'variants' ? product.variants : [product]).map((row) => typed(row.sale) || typed(row.price)))]
        .slice(0, 4)
        .join(' / '),
      stock: counted.length ? String(counted.reduce((sum, one) => sum + Math.max(0, one), 0)) : '',
      category: product.categories
        .map((path) => path.join(' / '))
        .join(', ')
        .slice(0, 200),
    });
  }
}
export async function bringProduct(product: NewProduct, userId: number, tally: Tally, way: Way = {}): Promise<void> {
  const present = await importedPost(product.key);
  if (!present || way.update) tellUneven(product, tally);
  if (present && way.update) return renewProduct(present, product, userId, tally, !!way.trial);
  if (present) {
    tally.skipped++;
    return;
  }
  if (way.trial) {
    lookOver(product, tally);
    tally.products++;
    tally.pictures += new Set([...product.images.slice(0, 20), ...product.variants.map((row) => row.image)].filter(Boolean)).size;
    if (product.path && product.live) tally.redirects++;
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
  const terms = (await Promise.all(product.categories.map((path) => categoryOf(path)))).filter((id): id is number => !!id);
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
      shop_sale_from: product.saleFrom ?? '',
      shop_sale_to: product.saleTo ?? '',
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
    const stock = stockIn(product, item, index);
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
export async function bringCustomer(customer: NewCustomer, tally: Tally, way: Way = {}): Promise<void> {
  const email = customer.email.trim().toLowerCase();
  if (!EMAIL.test(email)) return;
  // An account that is here already may belong to the team and is left alone.
  if (await get('SELECT 1 AS found FROM {users} WHERE LOWER(email) = ?', email)) {
    tally.skipped++;
    return;
  }
  if (way.trial) {
    tally.customers++;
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
export async function bringOrder(order: NewOrder, tally: Tally, way: Way = {}): Promise<void> {
  const place = digest(`import:${order.key}`);
  if (await get('SELECT 1 AS found FROM {shop_orders} WHERE place_key = ?', place)) {
    tally.skipped++;
    return;
  }
  if (way.trial) {
    tally.orders++;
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
const pictures = photoStore('shop-reviews');
/** The product that a review or a code from the old shop is about. */
async function productOf(review: Pick<NewReview, 'product' | 'slug' | 'sku'>): Promise<number | null> {
  const known = review.product ? await importedPost(review.product) : null;
  if (known) return known;
  const [found] = [
    ...(review.sku
      ? await all<{ id: number }>('SELECT post_id AS id FROM {shop_items} WHERE sku = ? ORDER BY id LIMIT 1', review.sku)
      : []),
    ...(review.slug
      ? await all<{ id: number }>(
          "SELECT id FROM {posts} WHERE type = ? AND slug = ? AND status <> 'trash' ORDER BY id LIMIT 1",
          TYPE,
          review.slug,
        )
      : []),
  ];
  return found ? Number(found.id) : null;
}
/** Writes an old review down with its day and its answer. Nobody gets a message about it. */
export async function bringReview(review: NewReview, tally: Tally, way: Way = {}): Promise<void> {
  const rating = Math.round(review.rating);
  const text = review.text.trim().slice(0, 5000);
  const name = review.author.trim() || t('Klient');
  // A comment without stars is a question or an answer and not a review.
  if (!(rating >= 1 && rating <= 5)) return;
  const key = `import:${digest(review.key).slice(0, 40)}`;
  if (await get('SELECT 1 AS found FROM {shop_reviews} WHERE make_key = ?', key)) {
    tally.skipped++;
    return;
  }
  const post = await productOf(review);
  if (!post && !(way.trial && way.products)) {
    say(tally, t('Opinia ({name}): nie ma produktu, którego dotyczy.', { name }));
    return;
  }
  tally.reviews++;
  if (way.trial) return;
  const files: File[] = [];
  for (const url of review.photos.slice(0, PHOTOS))
    try {
      files.push(new File([new Uint8Array(await download(url, 10 * 1048576, AbortSignal.timeout(30_000)))], 'photo'));
    } catch (error) {
      say(tally, `${name}: ${url}: ${(error as Error).message}`);
    }
  const photos = await pictures.store(files).catch((error: Error) => {
    say(tally, `${name}: ${error.message}`);
    return [] as string[];
  });
  const at = Date.parse(review.created);
  await insert('shop_reviews', {
    post_id: post,
    order_id: null,
    make_key: key,
    author: name.slice(0, 80),
    email: review.email.trim().toLowerCase().slice(0, 190),
    rating,
    text,
    photos: JSON.stringify(photos),
    status: review.shown ? 'approved' : 'pending',
    verified: Number(review.verified),
    reply: review.reply.trim().slice(0, 3000),
    created_at: Number.isNaN(at) ? now() : new Date(at).toISOString(),
  });
  await touchContent();
}
/** Adds a discount code to the promotions of the shop, together with how many times it was used. */
export async function bringCode(given: NewCode, tally: Tally, way: Way = {}): Promise<void> {
  const code = cleanCode(given.code);
  if (!code) return;
  const settings = option<Record<string, any>>('plugin_shop', {});
  if (promosOf(settings).some((promo) => promo.code === code) || (given.to && given.to < today())) {
    tally.skipped++;
    return;
  }
  if (given.strange) {
    say(tally, t('Kod {code} dodaj ręcznie: {reason}', { code, reason: t(given.strange) }));
    return;
  }
  const waits = !!way.trial && !!way.products;
  const products: number[] = [];
  for (const key of given.products) {
    const id = await importedPost(key);
    if (id) products.push(id);
  }
  const category = given.category ? await categoryOf(given.category, false) : null;
  if (!waits && ((given.products.length && products.length < given.products.length) || (given.category && !category))) {
    say(tally, t('Kod {code} dodaj ręcznie: {reason}', { code, reason: t('nie ma tu produktu albo kategorii, których dotyczy.') }));
    return;
  }
  const row = {
    name: given.name.trim().slice(0, 190) || code,
    code,
    kind: given.kind,
    value: given.kind === 'percent' ? String(Number(given.value) || 0) : given.kind === 'amount' ? typed(given.value) : '',
    min: typed(given.min),
    category,
    products,
    from: given.from,
    to: given.to,
    limit: Math.max(0, Math.trunc(given.limit) || 0),
    limit_each: Math.max(0, Math.trunc(given.each) || 0),
  };
  if (!promosOf({ promos: [row] }).length) {
    say(tally, t('Kod {code} dodaj ręcznie: {reason}', { code, reason: t('nie ma wartości zniżki.') }));
    return;
  }
  tally.codes++;
  if (way.trial) return;
  await setOption('plugin_shop', { ...settings, promos: [...(Array.isArray(settings.promos) ? settings.promos : []), row] });
  if (given.used > 0) {
    await run('DELETE FROM {shop_codes} WHERE code = ?', code);
    await insert('shop_codes', { code, used: Math.trunc(given.used) });
  }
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
