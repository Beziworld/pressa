import { all, json } from '@/core/db';
import { mainLanguage } from '@/core/i18n';
import type { Media } from '@/core/media';
import { findPost, type Post } from '@/core/posts';
import { itemsOf, originOf, shownItems, type Item } from './catalog';
import { loadedTiers, type Tier } from './tiers';
import type { Client } from './firms';

/** The most values in one question; every database takes that many. */
const MOST = 500;
type Load<V> = (ids: number[], group: string) => Promise<Map<number, V>>;
/**
 * Reads the same thing about many rows with one question.
 *
 * Cards of a list are made at the same time and each asks only about itself. The
 * questions asked until the program has nothing else to do go to the database as one.
 * Meant for showing only: inside of a transaction the usual functions have to be used,
 * as the answer may be read outside of it.
 */
function gather<V>(load: Load<V>): (id: number, group?: string) => Promise<V | undefined> {
  const open = new Map<string, { ids: Set<number>; answer: Promise<Map<number, V>> }>();
  return async (id, group = '') => {
    let batch = open.get(group);
    if (!batch || batch.ids.size >= MOST) {
      const ids = new Set<number>();
      const answer = new Promise<void>((resolve) => {
        setImmediate(resolve);
      }).then(() => {
        if (open.get(group)?.ids === ids) open.delete(group);
        return load([...ids], group);
      });
      batch = { ids, answer };
      open.set(group, batch);
    }
    batch.ids.add(id);
    return (await batch.answer).get(id);
  };
}
const marks = (ids: unknown[]): string => ids.map(() => '?').join(', ');
/** Rows of a question put under the id that each belongs to. */
const grouped = <T, V>(rows: T[], idOf: (row: T) => unknown, valueOf: (row: T) => V): Map<number, V[]> => {
  const found = new Map<number, V[]>();
  for (const row of rows) {
    const id = Number(idOf(row));
    const list = found.get(id);
    if (list) list.push(valueOf(row));
    else found.set(id, [valueOf(row)]);
  }
  return found;
};
const byId = <T extends { id: number }>(rows: T[]): Map<number, T> => new Map(rows.map((row) => [Number(row.id), row]));

const metas = gather<Record<string, any>>(async (ids) => {
  const rows = await all(`SELECT post_id, name, value FROM {post_meta} WHERE post_id IN (${marks(ids)})`, ...ids);
  const found = grouped(
    rows,
    (row) => row.post_id,
    (row) => [row.name, json<unknown>(row.value, null)] as const,
  );
  return new Map([...found].map(([id, list]) => [id, Object.fromEntries(list)]));
});
export const metaTogether = async (postId: number): Promise<Record<string, any>> => (await metas(Number(postId))) ?? {};

const items = gather<Item[]>(async (ids) =>
  grouped(
    await all<Item>(`SELECT * FROM {shop_items} WHERE post_id IN (${marks(ids)}) AND active = 1 ORDER BY position, id`, ...ids),
    (row) => row.post_id,
    (row) => row,
  ),
);
const itemsTogether: typeof itemsOf = async (postId) => (await items(Number(postId))) ?? [];

const media = gather<Media>(async (ids) => byId(await all<Media>(`SELECT * FROM {media} WHERE id IN (${marks(ids)})`, ...ids)));
export const mediaTogether = async (id: number | null | undefined): Promise<Media | undefined> => (id ? media(Number(id)) : undefined);

const ratings = gather<{ count: number; average: number }>(
  async (ids) =>
    new Map(
      (
        await all<{ post_id: number; n: number; a: number | null }>(
          `SELECT post_id, COUNT(*) AS n, AVG(rating * 1.0) AS a FROM {shop_reviews} WHERE post_id IN (${marks(ids)}) AND status = 'approved' GROUP BY post_id`,
          ...ids,
        )
      ).map((row) => [Number(row.post_id), { count: Number(row.n), average: Math.round(Number(row.a ?? 0) * 10) / 10 }]),
    ),
);
export const ratingTogether = async (postId: number): Promise<{ count: number; average: number }> =>
  (await ratings(Number(postId))) ?? { count: 0, average: 0 };

const histories = gather<{ price: number; since: string }[]>(async (ids) =>
  grouped(
    await all(`SELECT item_id, price, since FROM {shop_prices} WHERE item_id IN (${marks(ids)}) ORDER BY id`, ...ids),
    (row) => row.item_id,
    (row) => ({ price: Number(row.price), since: row.since }),
  ),
);
export const pricesTogether = async (itemId: number): Promise<{ price: number; since: string }[]> =>
  (await histories(Number(itemId))) ?? [];

const tiers = gather<Tier[]>((ids, group) => loadedTiers(ids, group ? ({ group: { key: group } } as Client) : null));
export const tiersTogether = async (itemId: number, client: Client | null): Promise<Tier[]> =>
  (await tiers(Number(itemId), client?.group?.key ?? '')) ?? [];

const versions = gather<Post[]>(async (ids) =>
  grouped(
    await all<Post>(`SELECT * FROM {posts} WHERE translation IN (${marks(ids)}) ORDER BY id`, ...ids),
    (row) => row.translation,
    (row) => row,
  ),
);
/** The version of a product in the main language, which holds its prices and stock. */
export const originTogether: typeof originOf = async (post) => {
  if (!post.translation || (post.language || mainLanguage()) === mainLanguage()) return post;
  const others = (await versions(Number(post.translation))) ?? [];
  return others.find((one) => one.id !== post.id && (one.language || mainLanguage()) === mainLanguage()) ?? post;
};

const products = gather<Post>(async (ids) => byId(await all<Post>(`SELECT * FROM {posts} WHERE id IN (${marks(ids)})`, ...ids)));
export const postTogether: typeof findPost = async (id) => (id ? products(Number(id)) : undefined);

/** Things on sale of a product, read together with those of its neighbours. */
export const shownTogether = (postId: number, fields: Record<string, any>): Promise<Item[]> =>
  shownItems(postId, fields, { items: itemsTogether, post: postTogether, meta: metaTogether });

const categories = gather<number>(
  async (ids) =>
    // Later rows replace the earlier ones, so the category added last stays.
    new Map(
      (
        await all<{ post_id: number; term_id: number }>(
          `SELECT l.post_id, l.term_id FROM {term_links} l JOIN {terms} t ON t.id = l.term_id WHERE l.post_id IN (${marks(ids)}) AND t.taxonomy = 'product_category' ORDER BY l.term_id`,
          ...ids,
        )
      ).map((row) => [Number(row.post_id), Number(row.term_id)]),
    ),
);
export const categoryTogether = (postId: number): Promise<number | undefined> => categories(Number(postId));
