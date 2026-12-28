import { beforeEach, expect, it } from 'vitest';
import { itemsOf, setStock } from '../plugins/shop/catalog.ts';
import { createBackup, readBackup, removeBackup, restoreBackup } from '../src/core/archive.ts';
import { all, dialect, get, insert, now, run } from '../src/core/db.ts';
import { ties } from '../src/core/keep.ts';
import { option, setOption } from '../src/core/options.ts';
import { stopPlugin, togglePlugin } from '../src/core/plugins.ts';
import { deletePost, findPost, savePost } from '../src/core/posts.ts';
import { saveUser } from '../src/core/users.ts';
import { freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', {});
  await togglePlugin('shop', true);
});
const user = (login: string, role = 'subscriber'): Promise<number> =>
  saveUser({ login, email: `${login}@example.com`, name: login, role, password: 'something-long-55' } as any);
const order = async (number: string, userId: number | null, item: number, post: number): Promise<number> => {
  const id = await insert('shop_orders', {
    number,
    token: number,
    place_key: number,
    status: 'paid',
    email: 'a@example.com',
    user_id: userId,
    currency: 'PLN',
    items_total: 1,
    shipping_total: 0,
    total: 1,
    payment: 'cod',
    shipping: '',
    data: '{}',
    visitor: '',
    created_at: now(),
    updated_at: now(),
  });
  await insert('shop_lines', {
    order_id: id,
    item_id: item,
    post_id: post,
    name: 'x',
    sku: '',
    quantity: 1,
    price: 1,
    total: 1,
    rate: '23',
    counted: 1,
  });
  await insert('shop_moves', {
    item_id: item,
    change_by: -1,
    after_stock: 1,
    reason: 'sale',
    order_id: id,
    user_id: null,
    created_at: now(),
  });
  return id;
};
it('knows which columns point where', async () => {
  const map = ties(await dialect());
  expect(map.get('shop_lines')).toEqual(
    expect.arrayContaining([
      { column: 'order_id', target: 'shop_orders', required: true },
      { column: 'item_id', target: 'shop_items', required: false },
    ]),
  );
  expect(map.get('shop_moves')).toEqual(expect.arrayContaining([{ column: 'item_id', target: 'shop_items', required: true }]));
});
it('brings content and goods from a test copy to the live site and keeps orders, accounts and stock', async () => {
  const boss = await user('boss', 'administrator');
  const goods = async (title: string): Promise<{ post: number; item: number }> => {
    const post = await savePost(
      { type: 'product', status: 'publish', title, meta: { shop_kind: 'simple', shop_price: '10' } },
      undefined,
      boss,
    );
    return { post: post.id, item: (await itemsOf(post.id))[0].id };
  };
  const [cup, gone] = [await goods('Cup'), await goods('Gone')];
  await setStock(cup.item, 10, '', null);
  await order('OLD', null, cup.item, cup.post);
  const start = await createBackup();
  // Work on the test copy: a new title, a thing removed, a new one, an author and an invented order.
  await setOption('environment', 'test');
  await setOption('plugin_shop', { stripe: false, payu_sandbox: true });
  await savePost({ title: 'Better cup' }, cup.post, boss);
  await deletePost(gone.post);
  const fresh = await goods('Fresh');
  const writer = await user('writer', 'editor');
  const article = await savePost({ type: 'post', status: 'publish', title: 'News' }, undefined, writer);
  await order('INVENTED', writer, fresh.item, fresh.post);
  await setStock(cup.item, 77, '', null);
  const test = await readBackup(await createBackup());
  // Meanwhile on the live site: a customer takes the same number as the author, buys, comments, and stock goes down.
  await setOption('environment', 'production');
  await restoreBackup(await readBackup(start));
  await setOption('plugin_shop', { stripe: true });
  // Another installation gives numbers on its own, so both can hand out the same one.
  await run('UPDATE {users} SET id = ? WHERE id = ?', writer, await user('customer'));
  const customer = writer;
  await order('LIVE', customer, cup.item, cup.post);
  const second = await order('LIVE2', customer, gone.item, gone.post);
  await run('UPDATE {shop_items} SET stock = 8 WHERE id = ?', cup.item);
  await insert('comments', {
    post_id: cup.post,
    parent_id: null,
    user_id: customer,
    author: 'c',
    email: 'c@example.com',
    url: '',
    content: 'good',
    status: 'approved',
    created_at: now(),
  });
  await insert('comments', {
    post_id: gone.post,
    parent_id: null,
    user_id: customer,
    author: 'c',
    email: 'c@example.com',
    url: '',
    content: 'lost',
    status: 'approved',
    created_at: now(),
  });
  await restoreBackup(test);
  expect((await all('SELECT number FROM {shop_orders} ORDER BY id')).map((row) => row.number)).toEqual(['OLD', 'LIVE', 'LIVE2']);
  expect((await all('SELECT user_id FROM {shop_orders} ORDER BY id')).map((row) => row.user_id)).toEqual([null, customer, customer]);
  expect((await all('SELECT login FROM {users} ORDER BY id')).map((row) => row.login)).toEqual(['boss', 'customer']);
  expect([
    (await findPost(cup.post))!.title,
    (await findPost(gone.post)) ?? null,
    (await findPost(article.id))!.title,
    (await findPost(article.id))!.author_id,
  ]).toEqual(['Better cup', null, 'News', boss]);
  expect([
    (await get('SELECT stock FROM {shop_items} WHERE id = ?', cup.item))!.stock,
    await get('SELECT item_id, name FROM {shop_lines} WHERE order_id = ?', second),
  ]).toMatchObject([8, { item_id: null, name: 'x' }]);
  expect((await all('SELECT content FROM {comments}')).map((row) => row.content)).toEqual(['good']);
  expect([option<any>('plugin_shop', {}), option('environment')]).toEqual([{ stripe: true }, 'production']);
  // New rows still get free numbers.
  await order('NEXT', customer, fresh.item, fresh.post);
  for (const name of [start]) removeBackup(name);
});
it('restores an ordinary copy as it is', async () => {
  const boss = await user('boss', 'administrator');
  const name = await createBackup();
  await order('LATER', boss, 1, 1).catch(() => undefined);
  await restoreBackup(await readBackup(name));
  expect(await all('SELECT id FROM {shop_orders}')).toEqual([]);
  removeBackup(name);
});

it('every table is known either as content of a test copy or as data born on the live site', async () => {
  const { schema, TABLES } = await import('../src/core/schema.ts');
  const { FROM_TEST, isKept } = await import('../src/core/keep.ts');
  expect(TABLES.filter((table) => isKept(table) === FROM_TEST.includes(table))).toEqual([]);
  expect(schema('sqlite').flat().length).toBeGreaterThan(100);
});
