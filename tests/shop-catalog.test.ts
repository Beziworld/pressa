import sharp from 'sharp';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { itemsOf, priceOf, setStock } from '../plugins/shop/catalog.ts';
import { feed } from '../plugins/shop/feeds.ts';
import { filtersHtml, paramsOf, readChosen } from '../plugins/shop/filters.ts';
import { placeOrder, type Order } from '../plugins/shop/orders.ts';
import {
  addReview,
  askForReviews,
  findReview,
  orderOfKey,
  ratingOf,
  readPhoto,
  reviewKey,
  reviewsHtml,
  setReview,
} from '../plugins/shop/reviews.ts';
import { boughtTogether, relatedTo, tellWatchers, watchItem } from '../plugins/shop/wishes.ts';
import { get, run } from '../src/core/db.ts';
import { addFilter, applyFilters, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { saveTerm, savePost, type Post } from '../src/core/posts.ts';
import { resolve, type SiteQuery } from '../src/core/query.ts';
import { duringVisit } from '../src/core/visit.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  await setOption('admin_email', 'office@example.com');
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', {});
  await togglePlugin('shop', true);
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        sent.push(message);
      },
    }),
    10,
    'test',
  );
});
afterEach(async () => {
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});

const product = async (
  title: string,
  price: string,
  features: Record<string, string> = {},
  more = {},
  terms: number[] = [],
): Promise<Post> =>
  savePost({
    type: 'product',
    status: 'publish',
    title,
    terms: { product_category: terms },
    meta: {
      shop_kind: 'simple',
      shop_price: price,
      shop_features: Object.entries(features).map(([name, value]) => ({ name, value })),
      ...more,
    },
  } as Parameters<typeof savePost>[0]);
const visit = <T>(query: string, work: (found: SiteQuery) => T | Promise<T>, path = '/produkt/'): Promise<T> => {
  const url = new URL(`http://localhost:4321${path}${query}`);
  return duringVisit({ request: new Request(url), url, user: null, address: '' } as Parameters<typeof duringVisit>[0], async () =>
    work(await resolve(url)),
  ) as Promise<T>;
};
const titles = (query: string, path?: string): Promise<string[]> =>
  visit(query, (found) => found.result.posts.map((post) => post.title), path);

it('narrows a list by features, price and stock, and sorts by the price people pay', async () => {
  await product('A', '10', { Kolor: 'czerwony, zielony', Materiał: 'len' });
  await product('B', '30', { Kolor: 'zielony', Materiał: 'wełna' }, { shop_sale_price: '5' });
  const c = await product('C', '20', { Kolor: 'niebieski', Materiał: 'len' });
  await setStock((await itemsOf(c.id))[0].id, 0, '', null);
  expect(await titles('?sort=price')).toEqual(['B', 'A', 'C']);
  expect(await titles('?sort=-price')).toEqual(['C', 'A', 'B']);
  expect((await titles('?f_kolor=zielony')).sort()).toEqual(['A', 'B']);
  expect((await titles('?f_kolor=zielony&f_kolor=niebieski')).sort()).toEqual(['A', 'B', 'C']);
  expect(await titles('?f_kolor=zielony&f_material=len')).toEqual(['A']);
  expect((await titles('?min=6&max=20')).sort()).toEqual(['A', 'C']);
  expect(await titles('?min=6&max=20&stock=1')).toEqual(['A']);
  expect(await titles('?sale=1')).toEqual(['B']);
  // Anything else in the address changes nothing and reaches no query.
  expect((await titles("?f_kolor=x'--&sort=drop&min=abc&f_%27=1")).length).toBe(3);
});
it('counts what is behind each value and keeps the choice on other pages', async () => {
  await product('A', '10', { Kolor: 'czerwony', Materiał: 'len' });
  await product('B', '10', { Kolor: 'zielony', Materiał: 'wełna' });
  await product('C', '10', { Kolor: 'zielony', Materiał: 'len' });
  const html = await visit('?f_kolor=zielony', filtersHtml);
  const n = (key: string, value: string): string | undefined =>
    new RegExp(`name="f_${key}" value="${value}"[^>]*><span>[^<]*<small>(\\d+)`).exec(html)?.[1];
  // Other colours are counted as if none was chosen, materials within the chosen one.
  expect([n('kolor', 'czerwony'), n('kolor', 'zielony'), n('material', 'len'), n('material', 'welna')]).toEqual(['1', '2', '1', '1']);
  expect(await visit('?f_kolor=zielony&sort=price&x=1', (found) => applyFilters('list.params', [], found))).toEqual([
    ['f_kolor', 'zielony'],
    ['sort', 'price'],
  ]);
  expect(paramsOf(readChosen(new URLSearchParams('min=1,5&max=20&stock=1')))).toEqual([
    ['min', '1.5'],
    ['max', '20'],
    ['stock', '1'],
  ]);
  await savePost({ type: 'post', status: 'publish', title: 'Entry' });
  expect(await visit('?sort=price', filtersHtml, '/')).toBe('');
});

let keys = 0;
async function buy(posts: Post[], status = 'done'): Promise<Order> {
  const lines = await Promise.all(
    posts.map(async (post) => {
      const [item] = await itemsOf(post.id);
      return { item, post, fields: {}, price: priceOf(item), quantity: 1, total: priceOf(item).now, problem: '' as const };
    }),
  );
  const { order } = await placeOrder({
    key: `c-${++keys}`,
    email: 'ola@example.com',
    userId: null,
    visitor: '',
    lines,
    shipping: null,
    currency: 'PLN',
    payment: { id: 'cod', name: '', about: '', text: '', fee: 0, later: true, hold: 0 },
    data: {
      address: { name: 'Ola', street: '', postcode: '', city: '', country: 'PL' },
      phone: '',
      company: '',
      nip: '',
      note: '',
      language: 'pl',
      shippingName: '',
      paymentName: '',
      paymentText: '',
      extra: [],
      consents: [],
    },
  });
  await run('UPDATE {shop_orders} SET status = ? WHERE id = ?', status, order.id);
  return { ...order, status: status as Order['status'] };
}
const input = (postId: number, orderId: number, more = {}) => ({
  postId,
  orderId,
  author: 'Ola',
  email: '',
  rating: 4,
  text: 'Good <b>thing</b>',
  photos: [] as File[],
  ...more,
});
it('takes the word of a buyer once, marks it, and shows it only after it is accepted', async () => {
  const [a, b] = [await product('A', '10'), await product('B', '10')];
  const order = await buy([a]);
  await expect(addReview(input(a.id, 0))).rejects.toThrow('kupiły');
  await expect(addReview(input(b.id, order.id))).rejects.toThrow('kupiły');
  await expect(addReview(input(a.id, order.id, { rating: 6 }))).rejects.toThrow('ocenę');
  const picture = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: '#a00' } })
    .withExif({ IFD0: { Make: 'SecretCamera' } })
    .jpeg()
    .toBuffer();
  await expect(addReview(input(a.id, order.id, { photos: [new File(['<svg onload=x>'], 'x.jpg')] }))).rejects.toThrow('zdjęcia');
  const review = await addReview(input(a.id, order.id, { photos: [new File([new Uint8Array(picture)], 'x.jpg')] }));
  await expect(addReview(input(a.id, order.id))).rejects.toThrow('już');
  expect(await ratingOf(a.id)).toEqual({ count: 0, average: 0 });
  const kept = readPhoto(review.photos[0])!;
  expect([(await sharp(kept).metadata()).width, kept.includes('SecretCamera'), readPhoto('../../../pressa.db')]).toEqual([
    1600,
    false,
    null,
  ]);
  await setReview(review.id, 'approved', 'Thanks');
  const html = await reviewsHtml(a.id, new URLSearchParams(), '');
  for (const part of ['Kupione w tym sklepie', 'Good &lt;b&gt;', 'Thanks', 'Opinie dodają tylko kupujący']) expect(html).toContain(part);
  expect([
    html.includes('<form'),
    (await reviewsHtml(a.id, new URLSearchParams({ review: reviewKey(order.id) }), '')).includes('<form'),
  ]).toEqual([false, true]);
  expect([orderOfKey(reviewKey(7)), orderOfKey(reviewKey(7).replace('7', '8'))]).toEqual([7, 0]);
  await setOption('plugin_shop', { reviews: 'all' });
  const other = await addReview(input(b.id, 0, { email: 'x@example.com' }));
  expect((await findReview(other.id))!.verified).toBe(0);
});
it('asks for a review once, and only when the owner wants it', async () => {
  const a = await product('A', '10');
  const order = await buy([a]);
  await run(
    "INSERT INTO {shop_events} (order_id, kind, text, created_at) VALUES (?, 'status', 'done', ?)",
    order.id,
    new Date(Date.now() - 8 * 864e5).toISOString(),
  );
  expect(await askForReviews()).toBe(0);
  await setOption('plugin_shop', { review_ask: true, review_days: 7 });
  expect([await askForReviews(), await askForReviews()]).toEqual([1, 0]);
  expect(sent.at(-1)!.html).toContain(`review=${reviewKey(order.id)}`);
});
it('writes once to people who wait for something that is back', async () => {
  const [item] = await itemsOf((await product('A', '10')).id);
  expect(await watchItem(item.id, 'a@example.com', 'pl')).toBe(false);
  await setStock(item.id, 0, '', null);
  for (const email of ['a@example.com', 'a@example.com', 'b@example.com']) expect(await watchItem(item.id, email, 'pl')).toBe(true);
  expect(await tellWatchers()).toBe(0);
  await setStock((await itemsOf(item.post_id))[0].id, 5, '', null);
  await Promise.all([tellWatchers(), tellWatchers()]);
  expect(sent.map((message) => message.to).sort()).toEqual(['a@example.com', 'b@example.com']);
  expect(Number((await get('SELECT COUNT(*) AS n FROM {shop_watch}'))!.n)).toBe(0);
});
it('finds what is bought together and what else is in the category', async () => {
  const term = await saveTerm({ taxonomy: 'product_category', name: 'Things' } as Parameters<typeof saveTerm>[0]);
  const [a, b, c] = [await product('A', '10', {}, {}, [term]), await product('B', '10', {}, {}, [term]), await product('C', '10')];
  await buy([a, b]);
  await buy([a, b, c]);
  await buy([a, c], 'cancelled');
  expect(await boughtTogether(a.id)).toEqual([b.id]);
  expect(await relatedTo(a)).toEqual([b.id]);
  await savePost(
    { ...a, meta: { shop_kind: 'simple', shop_price: '10', shop_related: [c.id, a.id] } } as Parameters<typeof savePost>[0],
    a.id,
  );
  expect(await relatedTo((await visit('', (found) => found.result.posts.find((post) => post.id === a.id)))!)).toEqual([c.id]);
});
it('writes feeds that hold what is really on sale', async () => {
  await product('A & <B> ]]>', '10', { Kolor: 'red' }, { shop_brand: 'Br&nd', shop_ean: '5901234123457', shop_sale_price: '8' });
  await product('Hidden', '10', {}, { shop_members: true });
  const gone = await product('Gone', '10');
  await setStock((await itemsOf(gone.id))[0].id, 0, '', null);
  const read = async (kind: 'google' | 'ceneo'): Promise<any> => {
    let text = '';
    for await (const part of feed(kind)) text += part;
    expect(XMLValidator.validate(text)).toBe(true);
    expect(text).not.toContain('Hidden');
    return new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      parseTagValue: false,
      isArray: (name) => ['item', 'o'].includes(name),
    }).parse(text);
  };
  const google = (await read('google')).rss.channel.item;
  expect(google.map((one: any) => [one['g:title'], one['g:price'], one['g:sale_price'], one['g:availability']])).toEqual([
    ['A & <B> ]]>', '10.00 PLN', '8.00 PLN', 'in_stock'],
    ['Gone', '10.00 PLN', undefined, 'out_of_stock'],
  ]);
  const ceneo = (await read('ceneo')).offers.o;
  expect(ceneo.map((one: any) => [one.name, one.price, one.basket])).toEqual([['A & <B> ]]>', '8.00', '1']]);
});
it('keeps a product for signed-in people away from everybody else', async () => {
  await product('Open', '10');
  const secret = await product('Secret', '10', {}, { shop_secret: true });
  expect(await titles('')).toEqual(['Open']);
  const look = (user: unknown): Promise<unknown> => {
    const url = new URL(`http://localhost:4321/produkt/${secret.slug}/`);
    return duringVisit({ request: new Request(url), url, user, address: '' } as Parameters<typeof duringVisit>[0], () =>
      applyFilters('request', null, url),
    ) as Promise<unknown>;
  };
  expect([((await look(null)) as Response).status, await look({ id: 1 })]).toEqual([303, null]);
});
it('leaves the codes of a product and its variants out of a copy', async () => {
  const [plain, many] = [
    { shop_kind: 'simple', shop_price: '10', shop_sku: 'A1', shop_ean: '5901234123457' },
    { shop_kind: 'variants', shop_price: '10', shop_variants: [{ name: 'M', sku: 'A1-M', ean: '5901234123457', price: '12' }] },
  ].map((meta) => ({ meta }));
  const post = { type: 'product' } as Post;
  expect(await applyFilters('post.copy', plain.meta, post)).toEqual({ shop_kind: 'simple', shop_price: '10' });
  expect(await applyFilters('post.copy', many.meta, post)).toMatchObject({ shop_variants: [{ name: 'M', sku: '', ean: '', price: '12' }] });
  expect(await applyFilters('post.copy', { shop_sku: 'x' }, { type: 'post' } as Post)).toEqual({ shop_sku: 'x' });
});
