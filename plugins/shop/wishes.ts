import { all, insert, now, run } from '@/core/db';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { findPost, meta, permalink, queryPosts, translationOf, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { findItem, originOf, TYPE } from './catalog';

/** A product in the language of the page, or nothing when it is not on sale. */
export async function shownProduct(id: number): Promise<Post | null> {
  const main = await findPost(id);
  if (main?.type !== TYPE || main.status !== 'publish' || (!currentVisit()?.user && (await meta(main.id)).shop_secret)) return null;
  return language() === (main.language || mainLanguage()) ? main : ((await translationOf(main, language())) ?? main);
}
/** Remembers who wants to know that something is back. */
export async function watchItem(itemId: number, email: string, code: string): Promise<boolean> {
  const item = await findItem(itemId);
  if (!item?.active || item.stock === null || item.stock > 0) return false;
  const [known] = await all('SELECT id FROM {shop_watch} WHERE item_id = ? AND email = ?', itemId, email);
  if (!known) await insert('shop_watch', { item_id: itemId, email, language: code, created_at: now() });
  return true;
}
/** Writes to people who wait for things that are in stock again. Each request is answered once and forgotten. */
export async function tellWatchers(): Promise<number> {
  await run('DELETE FROM {shop_watch} WHERE created_at < ?', new Date(Date.now() - 365 * 864e5).toISOString());
  const rows = await all<{ id: number; email: string; language: string; post_id: number; name: string }>(
    'SELECT w.id, w.email, w.language, i.post_id, i.name FROM {shop_watch} w JOIN {shop_items} i ON i.id = w.item_id WHERE i.active = 1 AND (i.stock IS NULL OR i.stock > 0) ORDER BY w.id LIMIT 100',
  );
  let sent = 0;
  for (const row of rows) {
    // Taken off first: two servers at work at once must not write twice.
    if (!(await run('DELETE FROM {shop_watch} WHERE id = ?', row.id)).changes) continue;
    await withLanguage(row.language || mainLanguage(), true, async () => {
      const post = await shownProduct(row.post_id);
      if (!post) return;
      await sendMail({
        to: row.email,
        subject: t('Znów dostępne: {title}', { title: post.title }),
        html: `<p>${escapeHtml(t('Produkt, na który czekasz, jest znów w sklepie. Liczba sztuk jest ograniczona.'))}</p><p><a href="${escapeHtml(siteUrl(await permalink(post)))}">${escapeHtml(row.name ? `${post.title}, ${t(row.name)}` : post.title)}</a></p><p>${escapeHtml(t('Twój adres usunęliśmy z listy oczekujących.'))}</p>`,
      }).catch((error) => console.error('[shop]', error.message));
      sent++;
    });
  }
  return sent;
}
/** What others took together with this, by the number of orders. */
export async function boughtTogether(postId: number, limit = 4): Promise<number[]> {
  return (
    await all<{ post_id: number }>(
      "SELECT b.post_id, COUNT(DISTINCT b.order_id) AS n FROM {shop_lines} a JOIN {shop_lines} b ON b.order_id = a.order_id AND b.post_id != a.post_id JOIN {shop_orders} o ON o.id = a.order_id WHERE a.post_id = ? AND b.post_id IS NOT NULL AND o.status NOT IN ('new', 'cancelled') GROUP BY b.post_id HAVING COUNT(DISTINCT b.order_id) > 1 ORDER BY n DESC, b.post_id LIMIT ?",
      postId,
      limit,
    )
  ).map((row) => Number(row.post_id));
}
/** Products under a product: chosen by the owner, or from the same category. */
export async function relatedTo(post: Post, limit = 4): Promise<number[]> {
  const origin = await originOf(post);
  const own = (await meta(origin.id)).shop_related;
  const chosen = (Array.isArray(own) ? own : []).map(Number).filter((id) => id && id !== origin.id);
  if (chosen.length) return chosen.slice(0, 12);
  const [term] = await all<{ term_id: number }>(
    "SELECT l.term_id FROM {term_links} l JOIN {terms} t ON t.id = l.term_id WHERE l.post_id = ? AND t.taxonomy = 'product_category' ORDER BY l.term_id DESC LIMIT 1",
    origin.id,
  );
  return term
    ? (
        await queryPosts({ total: false, type: TYPE, term: Number(term.term_id), exclude: [origin.id], perPage: limit, language: null })
      ).posts.map((one) => one.id)
    : [];
}
