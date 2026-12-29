import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** Counts questions to the database asked while `count.on` is set. */
const count = vi.hoisted(() => ({ on: false, n: 0 }));
vi.mock('../src/core/db.ts', async (original) => {
  const module = await original<typeof import('../src/core/db.ts')>();
  const counted =
    (run: any) =>
    (sql: string, ...more: unknown[]) => {
      if (count.on) count.n++;
      return run(sql, ...more);
    };
  return { ...module, all: counted(module.all), get: counted(module.get), count: counted(module.count) };
});
const { itemsOf } = await import('../plugins/shop/catalog.ts');
const { feed } = await import('../plugins/shop/feeds.ts');
const { cardHtml, listHtml } = await import('../plugins/shop/pages.ts');
const { insert, now, update } = await import('../src/core/db.ts');
const { setOption } = await import('../src/core/options.ts');
const { stopPlugin, syncPlugins, togglePlugin } = await import('../src/core/plugins.ts');
const { savePost, saveTerm, setTerms, findPost, link } = await import('../src/core/posts.ts');
const { freshSite } = await import('./setup.ts');

const measured = async <T>(work: () => Promise<T>): Promise<{ n: number; value: T }> => {
  Object.assign(count, { on: true, n: 0 });
  try {
    const value = await work();
    return { n: count.n, value };
  } finally {
    count.on = false;
  }
};
const read = async (kind: 'google' | 'ceneo'): Promise<string> => {
  let text = '';
  for await (const part of feed(kind)) text += part;
  return text;
};
beforeEach(async () => {
  await freshSite();
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', { reviews: true });
  await togglePlugin('shop', true);
});
afterEach(async () => {
  await setOption('active_plugins', []);
  syncPlugins();
});
/** Products of many kinds: with pictures, variants, promotions, opinions and sets. */
async function fill(many: number): Promise<number[]> {
  const parent = await saveTerm({ taxonomy: 'product_category', name: 'Kuchnia' } as any);
  const inner = await saveTerm({ taxonomy: 'product_category', name: 'Kubki', parent_id: parent } as any);
  const media: number[] = [];
  for (let index = 0; index < 5; index++)
    media.push(
      await insert('media', {
        file: `2026/12/${parent}-p${index}.webp`,
        name: `p${index}`,
        mime: 'image/webp',
        bytes: 10,
        width: 1200,
        height: 800,
        title: '',
        caption: '',
        alt: `Zdjęcie ${index}`,
        created_at: now(),
      } as any),
    );
  const ids: number[] = [];
  for (let index = 0; index < many; index++) {
    const post = await savePost({
      type: 'product',
      status: 'publish',
      title: `Produkt ${index}`,
      excerpt: `Opis ${index}`,
      featured_id: media[index % 5],
      meta: {
        shop_kind: index % 10 === 9 ? 'bundle' : 'simple',
        shop_price: String(10 + index),
        shop_sku: `S-${parent}-${index}`,
        ...(index % 3 === 0 ? { shop_sale_price: String(5 + index) } : {}),
        shop_gallery: [media[(index + 1) % 5]],
        ...(index % 10 === 9 ? { shop_bundle: [{ product: ids[0], quantity: 1 }] } : {}),
      },
    } as any);
    await setTerms(post.id, 'product_category', [inner]);
    if (index % 2 === 0)
      await insert('shop_reviews', {
        post_id: post.id,
        order_id: null,
        author: 'Ola',
        email: 'o@example.com',
        rating: 4,
        text: 'ok',
        photos: '[]',
        make_key: `k${post.id}`,
        verified: 0,
        reply: '',
        status: 'approved',
        created_at: now(),
      } as any);
    ids.push(post.id);
  }
  return ids;
}
/** What every query of a list says apart from the list itself; more cards must not mean more of them. */
const CARDS = 16;
const FEED = 14;

it('asks the database the same few times however many cards a list has', async () => {
  await fill(12);
  const few = await measured(() => listHtml({ count: 48 }));
  await fill(36);
  const many = await measured(() => listHtml({ count: 48 }));
  expect(few.value.match(/class="shop-card"/g)).toHaveLength(12);
  expect(many.value.match(/class="shop-card"/g)).toHaveLength(48);
  expect(few.n).toBeLessThanOrEqual(CARDS);
  expect(many.n).toBeLessThanOrEqual(CARDS + 3);
});
it('shows on every card its own facts, the same as when it is made alone', async () => {
  const ids = await fill(20);
  const posts = await Promise.all(ids.map(async (id) => (await findPost(id))!));
  const together = await Promise.all(posts.map(cardHtml));
  for (const [index, post] of posts.entries()) {
    expect(together[index]).toBe(await cardHtml(post));
    expect(together[index]).toContain(`>Produkt ${index}</a>`);
    expect(together[index].includes('(1)')).toBe(index % 2 === 0);
    expect(together[index].includes('Najniższa cena z 30 dni')).toBe(index % 3 === 0);
  }
});
it('makes a file for comparisons with few questions and the right category, picture and stock', async () => {
  const ids = await fill(30);
  const [{ id }] = await itemsOf(ids[0]);
  await update('shop_items', id, { stock: 7 });
  const google = await measured(() => read('google'));
  const ceneo = await measured(() => read('ceneo'));
  expect(google.n).toBeLessThanOrEqual(FEED);
  expect(ceneo.n).toBeLessThanOrEqual(FEED);
  const items = google.value.split('<item>').slice(1);
  expect(items).toHaveLength(30);
  for (const [index, item] of items.entries()) {
    expect(item).toContain(`<![CDATA[Produkt ${index}]]>`);
    expect(item).toContain('<g:product_type><![CDATA[Kuchnia > Kubki]]>');
    expect(item).toMatch(new RegExp(`image_link><!\\[CDATA\\[[^\\]]*p${index % 5}\\.webp`));
  }
  // The set is made of the first product, so there are as many sets as pieces of it.
  expect(ceneo.value.split('<o ')[10]).toContain('stock="7"');
});
it('keeps an empty shop and a product in another language right', async () => {
  expect(await listHtml({ count: 8 })).toBe('');
  expect(await read('google')).not.toContain('<item>');
  await setOption('languages', ['pl', 'en']);
  const [id] = await fill(1);
  const main = (await findPost(id))!;
  const other = await savePost({ type: 'product', status: 'publish', title: 'Mug', language: 'en' } as any);
  await link('posts', main.id, other.id, 'en');
  const html = await cardHtml((await findPost(other.id))!);
  expect(html).toContain('>Mug</a>');
  expect(html).toContain('5,00');
});
