import { writeWholeSync } from '@/core/whole-file';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { all, count, dataDir, get, insert, json, now, run } from '@/core/db';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { touchContent } from '@/core/page-cache';
import { findPost, permalink, translationOf } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { findOrder, linesOf, type Order } from './orders';

export type ReviewStatus = 'pending' | 'approved' | 'rejected';
export interface Review {
  id: number;
  post_id: number;
  order_id: number | null;
  author: string;
  email: string;
  rating: number;
  text: string;
  photos: string[];
  status: ReviewStatus;
  verified: number;
  reply: string;
  created_at: string;
}
type Settings = Record<string, any>;
const settingsOf = (): Settings => option<Settings>('plugin_shop', {});
const hydrate = (row: any): Review => ({ ...row, rating: Number(row.rating), photos: json(row.photos, []) });
export const reviewsOn = (settings: Settings): boolean => settings.reviews !== 'off';
export const findReview = async (id: number): Promise<Review | null> => {
  const row = await get('SELECT * FROM {shop_reviews} WHERE id = ?', id);
  return row ? hydrate(row) : null;
};
export const reviewsOf = async (postId: number, limit = 50): Promise<Review[]> =>
  (
    await all(
      "SELECT * FROM {shop_reviews} WHERE post_id = ? AND status = 'approved' ORDER BY verified DESC, id DESC LIMIT ?",
      postId,
      limit,
    )
  ).map(hydrate);
export async function ratingOf(postId: number): Promise<{ count: number; average: number }> {
  const row = await get<{ n: number; a: number | null }>(
    "SELECT COUNT(*) AS n, AVG(rating * 1.0) AS a FROM {shop_reviews} WHERE post_id = ? AND status = 'approved'",
    postId,
  );
  return { count: Number(row?.n ?? 0), average: Math.round(Number(row?.a ?? 0) * 10) / 10 };
}

/** Lets the buyer of an order review what was in it, without an account. */
export const reviewKey = (orderId: number): string => `${orderId}.${sign(`review:${orderId}`)}`;
export const orderOfKey = (key: string): number => {
  const [id, mark = ''] = key.split('.');
  return signedEquals(`review:${id}`, mark) ? Number(id) : 0;
};

/** Pictures lie among the uploads, so backups hold them, but only the shop shows them, and only accepted ones. */
const folder = (): string => {
  const place = dataDir('uploads', 'private', 'shop-reviews');
  if (!existsSync(place)) mkdirSync(place, { recursive: true, mode: 0o700 });
  return place;
};
const NAME = /^[a-f0-9]{32}\.webp$/;
export const readPhoto = (name: string): Buffer | null => {
  const file = path.join(folder(), name);
  return NAME.test(name) && existsSync(file) ? readFileSync(file) : null;
};
const PHOTOS = 4;
const HEAVY = 12 * 1048576;
/** Draws pictures anew: smaller, and without the place and the camera hidden inside. */
async function storePhotos(files: File[]): Promise<string[]> {
  const ready: Buffer[] = [];
  for (const file of files.slice(0, PHOTOS)) {
    if (file.size > HEAVY) throw new Error('To zdjęcie jest za duże. Najwyżej 12 MB.');
    try {
      ready.push(
        await sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 60_000_000 })
          .rotate()
          .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer(),
      );
    } catch {
      throw new Error('Tego zdjęcia nie da się odczytać. Dodaj JPG, PNG albo WebP.');
    }
  }
  return ready.map((bytes) => {
    const name = `${randomBytes(16).toString('hex')}.webp`;
    writeWholeSync(path.join(folder(), name), bytes, 0o600);
    return name;
  });
}
export interface ReviewInput {
  postId: number;
  orderId: number;
  author: string;
  email: string;
  rating: number;
  text: string;
  photos: File[];
}
/** Takes a review. One from the link of an order is marked as the word of a buyer, and there is one for each product of an order. */
export async function addReview(input: ReviewInput): Promise<Review> {
  const settings = settingsOf();
  const author = input.author.trim().slice(0, 80);
  const text = input.text.trim().slice(0, 5000);
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new Error('Wybierz ocenę od 1 do 5.');
  if (!author || text.length < 3) throw new Error('Podaj imię i napisz kilka słów.');
  const order = input.orderId ? await findOrder(input.orderId) : null;
  const bought =
    !!order &&
    !['new', 'cancelled'].includes(order.status) &&
    (await linesOf(order.id)).some((line) => Number(line.post_id) === input.postId);
  if (!bought && settings.reviews !== 'all') throw new Error('Opinie dodają tylko osoby, które kupiły ten produkt.');
  if (!bought && !/^\S+@\S+\.\S+$/.test(input.email)) throw new Error('Podaj poprawny adres e-mail.');
  const key = bought ? `order:${order!.id}:${input.postId}` : `open:${randomBytes(12).toString('hex')}`;
  if (await get('SELECT 1 AS found FROM {shop_reviews} WHERE make_key = ?', key))
    throw new Error('Ten produkt już masz oceniony. Dziękujemy.');
  const photos = await storePhotos(input.photos);
  let id: number;
  try {
    id = await insert('shop_reviews', {
      post_id: input.postId,
      order_id: bought ? order!.id : null,
      make_key: key,
      author,
      email: (bought ? order!.email : input.email).trim().toLowerCase().slice(0, 190),
      rating: input.rating,
      text,
      photos: JSON.stringify(photos),
      status: 'pending',
      verified: Number(bought),
      reply: '',
      created_at: now(),
    });
  } catch (error) {
    photos.forEach((name) => rmSync(path.join(folder(), name), { force: true }));
    throw error;
  }
  const to = settings.notify || option('admin_email');
  const post = await findPost(input.postId);
  if (to)
    await withLanguage(mainLanguage(), true, () =>
      sendMail({
        to,
        subject: t('Nowa opinia: {title}', { title: post?.title ?? '' }),
        html: `<p>${'★'.repeat(input.rating)}${'☆'.repeat(5 - input.rating)} ${escapeHtml(author)}</p><p>${escapeHtml(text).replace(/\n/g, '<br>')}</p><p><a href="${siteUrl('/admin/x/shop/reviews')}">${escapeHtml(t('Otwórz w panelu'))}</a></p>`,
      }),
    ).catch((error) => console.error('[shop]', error.message));
  return (await findReview(id))!;
}
export async function setReview(id: number, status: ReviewStatus, reply?: string): Promise<void> {
  await run(
    'UPDATE {shop_reviews} SET status = ?, reply = COALESCE(?, reply) WHERE id = ?',
    status,
    reply === undefined ? null : reply.trim().slice(0, 3000),
    id,
  );
  await touchContent();
}
export async function deleteReview(review: Review): Promise<void> {
  await run('DELETE FROM {shop_reviews} WHERE id = ?', review.id);
  for (const name of review.photos) if (NAME.test(name)) rmSync(path.join(folder(), name), { force: true });
  await touchContent();
}
export const pendingReviews = (): Promise<number> => count("SELECT COUNT(*) FROM {shop_reviews} WHERE status = 'pending'");

/** Asks buyers once for a word about what they have got, some days after it came. */
export async function askForReviews(): Promise<number> {
  const settings = settingsOf();
  if (!settings.review_ask || !reviewsOn(settings)) return 0;
  const days = Math.max(1, Number(settings.review_days) || 7);
  const [to, from] = [new Date(Date.now() - days * 864e5).toISOString(), new Date(Date.now() - (days + 14) * 864e5).toISOString()];
  const rows = await all<{ id: number }>(
    "SELECT o.id FROM {shop_orders} o WHERE o.status = 'done' AND EXISTS (SELECT 1 FROM {shop_events} e WHERE e.order_id = o.id AND e.kind = 'status' AND e.text = 'done' AND e.created_at <= ? AND e.created_at >= ?) AND NOT EXISTS (SELECT 1 FROM {shop_events} a WHERE a.order_id = o.id AND a.kind = 'asked') LIMIT 100",
    to,
    from,
  );
  let sent = 0;
  for (const { id } of rows) {
    const order = (await findOrder(Number(id)))!;
    await insert('shop_events', { order_id: order.id, kind: 'asked', text: '', user_id: null, created_at: now() });
    if (await askOne(order)) sent++;
  }
  return sent;
}
async function askOne(order: Order): Promise<boolean> {
  if (order.data.market) return false;
  return withLanguage(order.data.language || mainLanguage(), true, async () => {
    const links: string[] = [];
    for (const id of new Set((await linesOf(order.id)).map((line) => line.post_id))) {
      const main = await findPost(id);
      const post = main && language() !== mainLanguage() ? ((await translationOf(main, language())) ?? main) : main;
      if (post?.status === 'publish')
        links.push(
          `<li><a href="${escapeHtml(`${siteUrl(await permalink(post))}?review=${reviewKey(order.id)}#review`)}">${escapeHtml(post.title)}</a></li>`,
        );
    }
    if (!links.length) return false;
    await sendMail({
      to: order.email,
      subject: t('Jak się sprawdza zakup? Zamówienie {number}', { number: order.number }),
      html: `<p>${escapeHtml(t('Napisz kilka słów o tym, co od nas masz. Twoja opinia pomoże innym wybrać.'))}</p><ul>${links.join('')}</ul><p>${escapeHtml(t('To jedyna taka wiadomość w sprawie tego zamówienia.'))}</p>`,
    }).catch((error) => console.error('[shop]', error.message));
    return true;
  });
}

export const stars = (rating: number): string =>
  `<span class="shop-stars" role="img" aria-label="${escapeHtml(t('Ocena {rating} na 5', { rating: String(rating) }))}" style="--rating:${Math.round(rating * 20)}%"></span>`;
/** Reviews of a product with the form for a new one, when the visitor may write it. */
export async function reviewsHtml(postId: number, params: URLSearchParams, trap: string): Promise<string> {
  const settings = settingsOf();
  if (!reviewsOn(settings)) return '';
  const say = (text: string, values?: Record<string, string>): string => escapeHtml(t(text, values));
  const [list, { count: total, average }] = [await reviewsOf(postId), await ratingOf(postId)];
  const key = params.get('review') ?? '';
  const order = key ? orderOfKey(key) : 0;
  const problem = params.get('problem') ?? '';
  const open = !!order || settings.reviews === 'all';
  const thanks = params.has('reviewed')
    ? `<p class="shop-message is-ok" role="status">${say('Dziękujemy. Opinia pojawi się, gdy ją przeczytamy.')}</p>`
    : '';
  if (!list.length && !open && !thanks) return '';
  const form =
    !open || thanks
      ? ''
      : `<form method="post" action="/pressa/shop/review" enctype="multipart/form-data" class="shop-checkout" id="review"><h3>${say('Dodaj opinię')}</h3>${problem ? `<p class="shop-message" role="alert">${escapeHtml(t(problem))}</p>` : ''}<input type="hidden" name="product" value="${postId}"><input type="hidden" name="review" value="${escapeHtml(order ? key : '')}"><input type="hidden" name="language" value="${language()}">
    <fieldset class="shop-rate"><legend>${say('Ocena')}</legend>${[5, 4, 3, 2, 1].map((value) => `<label><input type="radio" name="rating" value="${value}" required><span>${stars(value)}</span></label>`).join('')}</fieldset>
    <label>${say('Imię')}<input name="author" required maxlength="80" autocomplete="given-name"></label>${order ? '' : `<label>${say('E-mail (nie pokażemy go)')}<input type="email" name="email" required maxlength="190" autocomplete="email"></label>`}<label>${say('Opinia')}<textarea name="text" rows="5" required maxlength="5000"></textarea></label><label>${say('Zdjęcia (do 4)')}<input type="file" name="photos" multiple accept="image/jpeg,image/png,image/webp"></label>${order ? '' : trap}<p><button>${say('Wyślij opinię')}</button></p></form>`;
  const items = list
    .map(
      (one) =>
        `<article class="shop-review"><p>${stars(one.rating)} <strong>${escapeHtml(one.author)}</strong>${one.verified ? ` <span class="shop-bought">${say('Kupione w tym sklepie')}</span>` : ''}<br><small><time datetime="${one.created_at}">${new Date(one.created_at).toLocaleDateString(language(), { dateStyle: 'long' })}</time></small></p><p>${escapeHtml(one.text).replace(/\n/g, '<br>')}</p>${one.photos.length ? `<ul class="shop-gallery">${one.photos.map((name, index) => `<li><a href="/pressa/shop/photo?name=${name}"><img src="/pressa/shop/photo?name=${name}" alt="${say('Zdjęcie {number} od {author}', { number: String(index + 1), author: one.author })}" loading="lazy"></a></li>`).join('')}</ul>` : ''}${one.reply ? `<blockquote><strong>${say('Odpowiedź sklepu')}</strong><br>${escapeHtml(one.reply).replace(/\n/g, '<br>')}</blockquote>` : ''}</article>`,
    )
    .join('');
  // The law wants it said whether and how the shop makes sure that reviews come from buyers.
  const how = list.length
    ? `<p class="shop-note">${settings.reviews === 'all' ? say('Opinie z oznaczeniem „Kupione w tym sklepie” dodały osoby z linku wysłanego do ich zamówienia. Pozostałych nie sprawdzamy.') : say('Opinie dodają tylko kupujący, z linku wysłanego do ich zamówienia.')}</p>`
    : '';
  return `<section class="shop-reviews" aria-label="${say('Opinie')}"><h2>${say('Opinie')}</h2>${total ? `<p>${stars(average)} <strong>${average.toLocaleString(language())}</strong> / 5, ${say('opinii: {count}', { count: String(total) })}</p>` : ''}${how}${thanks}${items}${form}</section>`;
}
