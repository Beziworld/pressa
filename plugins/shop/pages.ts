import { trapHtml } from '@/core/antispam';
import { json } from '@/core/db';
import { embedSource } from '@/core/embed';
import { language, mainLanguage, t } from '@/core/i18n';
import { findMedia, imageTag, mediaUrl } from '@/core/media';
import { option } from '@/core/options';
import { findPost, meta, permalink, queryPosts, translationOf, type Post } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { MOST, openCart, type FullLine } from './cart';
import { answersHtml, EVERY, everyOff, lineKey, questionsOf, rhythmsOf } from './custom';
import { promiseOf, subscriptionHtml, subscriptionLinks } from './subscriptions';
import { loyaltyOn, valueOf } from './loyalty';
import { lowestBefore, shownItems, needsShipping, originOf, priceOf, today, TYPE, type Item } from './catalog';
import { CASE_KIND, CASE_STATUS, casesOf, findCase, returnable, WANTS, type Case, type CaseKind } from './cases';
import { promosOf, quoteCart, type Quote } from './discounts';
import { expected } from './delivery-date';
import { askOfferHtml, quoteSaid } from './firm-pages';
import { currentClient, priceNow, showsNet } from './firms';
import { againButton } from './again';
import { stepsBelow, tiersIn } from './tiers';
import { mediaTogether, metaTogether, originTogether, pricesTogether, ratingTogether, shownTogether, tiersTogether } from './gather';
import { gatewayOf } from './gateways';
import { durabilityHtml, durabilityOf, noticeHtml } from './guarantee';
import { linkOf, PARCEL_STATUS, parcelsOf } from './parcels';
import { ownPoints } from './points';
import { INVOICE_KIND, invoicesOf, invoiceUrl } from './invoices';
import { money, taxIn, toCents } from './money';
import { refreshPayments } from './payments';
import { ratingOf, reviewsHtml, reviewsOf, reviewsOn, stars } from './reviews';
import { boughtTogether, relatedTo, shownProduct } from './wishes';
import {
  dueOf,
  findOrder,
  fits,
  linesOf,
  newKey,
  orderByToken,
  boxOf,
  orderTable,
  ORDER_STATUS,
  trackingHtml,
  paymentsFor,
  shippingsFor,
  type Order,
  type Shipping,
} from './orders';

type Settings = Record<string, any>;
const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values as Record<string, string>));
const attribute = (value: unknown): string => escapeHtml(JSON.stringify(value));
export const sum = (cents: number): string => escapeHtml(money(cents, 'PLN', language()));

/** Address of the basket or the checkout, in the language of the page. */
export async function pageOf(
  settings: Settings,
  name: 'cart_page' | 'checkout_page' | 'withdraw_page' | 'terms_page' | 'privacy_page' | 'wish_page' | 'compare_page' | 'firm_page',
  code = language(),
): Promise<{ post: Post; path: string } | null> {
  const main = await findPost(settings[name]);
  if (!main) return null;
  const post = code === mainLanguage() ? main : ((await translationOf(main, code)) ?? main);
  return post.status === 'publish' ? { post, path: await permalink(post) } : null;
}
export const countriesOf = (settings: Settings): string[] => {
  const list =
    String(settings.countries ?? '')
      .toUpperCase()
      .match(/\b[A-Z]{2}\b/g) ?? [];
  return list.length ? [...new Set<string>(list)] : ['PL'];
};
const countryName = (code: string): string => {
  try {
    return new Intl.DisplayNames([language()], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};
const hides = (fields: Settings): boolean => !!fields.shop_members && !currentVisit()?.user;

/** What the law and people want to know about a price. */
async function priceHtml(item: Item, fields: Settings, from = false): Promise<string> {
  if (hides(fields)) return `<p class="shop-note"><a href="/admin/login">${say('Zaloguj się, aby zobaczyć cenę.')}</a></p>`;
  const price = priceNow(item);
  const amount = Number(fields.shop_unit_amount) || 0;
  // The price of a kilogram or a litre is worked out from the price people really pay.
  const unit =
    !from && amount > 0 && fields.shop_unit
      ? `<p class="shop-note">${sum(Math.round(price.now / amount))} / ${escapeHtml(String(fields.shop_unit))}</p>`
      : '';
  const steps = from ? [] : stepsBelow(price.now, [...tiersIn(item, fields), ...(await tiersTogether(item.id, currentClient()))]);
  const lowest =
    price.onSale && !from
      ? `<p class="shop-note">${say('Najniższa cena z 30 dni przed obniżką: {price}', { price: money(lowestBefore(await pricesTogether(item.id), item.price), 'PLN', language()) })}</p>`
      : '';
  return `<p class="shop-price">${from ? `<small>${say('od')}</small> ` : ''}${showsNet() ? `${sum(price.now - taxIn(price.now, item.rate))} <small>${say('netto')}</small></p><p class="shop-note">${sum(price.now)} ${say('brutto')}` : sum(price.now)}${price.onSale ? ` <del><span class="visually-hidden">${say('Poprzednia cena:')} </span>${sum(price.regular)}</del>` : ''}</p>${unit}${lowest}${steps.length ? `<table class="shop-tiers"><caption>${say('Kup więcej, zapłać mniej')}</caption><tbody>${steps.map((step) => `<tr><th scope="row">${say('od {count} szt.', { count: step.from })}</th><td>${showsNet() ? `${sum(step.price - taxIn(step.price, item.rate))} ${say('netto')}` : sum(step.price)} / ${say('szt.')}</td></tr>`).join('')}</tbody></table>` : ''}`;
}
const ratingHtml = async (postId: number): Promise<string> => {
  if (!reviewsOn(option('plugin_shop', {}))) return '';
  const { count, average } = await ratingTogether(postId);
  return count ? `<p class="shop-note">${stars(average)} ${average.toLocaleString(language())} (${count})</p>` : '';
};
export async function cardHtml(post: Post): Promise<string> {
  const origin = await originTogether(post);
  const [fields, url] = [await metaTogether(origin.id), await permalink(post)];
  const items = await shownTogether(origin.id, fields);
  if (!items.length) return '';
  const cheapest = [...items].sort((a, b) => priceNow(a).now - priceNow(b).now)[0];
  const differs = items.some((item) => priceNow(item).now !== priceNow(cheapest).now);
  const gone = items.every((item) => item.stock !== null && item.stock < 1);
  return `<article class="shop-card">${post.featured_id ? `<a href="${escapeHtml(url)}" tabindex="-1" aria-hidden="true">${await imageTag(await mediaTogether(post.featured_id), { size: 'medium', sizes: '(min-width: 900px) 280px, 50vw', alt: '' })}</a>` : ''}<h3><a href="${escapeHtml(url)}">${escapeHtml(post.title)}</a></h3>${await ratingHtml(origin.id)}${await priceHtml(cheapest, fields, differs)}${gone ? `<p class="shop-note">${say('Brak w magazynie')}</p>` : ''}</article>`;
}
export async function listHtml({ count = 8, category = '' }: Settings): Promise<string> {
  const { posts } = await queryPosts({
    total: false,
    type: TYPE,
    perPage: Math.min(48, Math.max(1, Number(count) || 8)),
    ...(Number(category) ? { term: Number(category) } : {}),
  });
  const cards = (await Promise.all(posts.map(cardHtml))).filter(Boolean);
  return cards.length ? `<div class="shop-cards">${cards.join('')}</div>` : '';
}

/** Everything about buying, put above the description of a product. */
export async function productHtml(post: Post, cartPath: string): Promise<string> {
  const origin = await originOf(post);
  const fields = await meta(origin.id);
  const items = await shownItems(origin.id, fields);
  if (!items.length) return '';
  const state = (item: Item): string =>
    item.stock === null
      ? ''
      : item.stock < 1
        ? t('Brak w magazynie')
        : item.stock <= Math.max(3, item.low_stock)
          ? t('Ostatnie sztuki: {count}', { count: item.stock })
          : t('W magazynie');
  const label = (item: Item): string =>
    `${t(item.name)}, ${money(priceNow(item).now, 'PLN', language())}${item.stock !== null && item.stock < 1 ? ` (${t('brak')})` : ''}`;
  const first = items.find((item) => item.stock === null || item.stock > 0) ?? items[0];
  const views = await Promise.all(
    items.map(async (item) => ({
      id: item.id,
      price: await priceHtml(item, fields),
      state: escapeHtml(state(item)),
      most: item.stock ?? MOST,
      image: item.image_id ? mediaUrl(await mediaTogether(item.image_id), 'large') : '',
    })),
  );
  const view = views.find((one) => one.id === first.id)!;
  const release = String(fields.shop_release ?? '');
  const early =
    release && release > today()
      ? `<p class="shop-note">${say('Przedsprzedaż. Wyślemy od {date}.', { date: new Date(`${release}T12:00:00Z`).toLocaleDateString(language(), { dateStyle: 'long', timeZone: 'UTC' }) })}</p>`
      : '';
  const step = Math.max(1, Math.trunc(Number(fields.shop_step) || 1));
  const least = Math.max(step, Math.ceil(Math.max(1, Number(fields.shop_min) || 1) / step) * step);
  const questions = questionsOf(fields);
  const asked = questions
    .map((one) => {
      const name = `custom_${one.key}`;
      const label = `${escapeHtml(t(one.label))}${one.price ? ` (+${sum(one.price)})` : ''}`;
      const need = one.required ? ' required' : '';
      return `<label class="shop-ask">${label}${one.type === 'select' ? `<select name="${name}"${need}><option value="">${say('Wybierz')}</option>${one.options.map((option_) => `<option value="${escapeHtml(option_)}">${escapeHtml(t(option_))}</option>`).join('')}</select>` : one.type === 'textarea' ? `<textarea name="${name}" rows="3" maxlength="${one.most}"${need}></textarea>` : one.type === 'file' ? `<input type="file" name="${name}" accept=".jpg,.jpeg,.png,.webp,.svg,.pdf"${need}>` : `<input type="${one.type}" name="${name}" maxlength="${one.most}"${need}>`}</label>`;
    })
    .join('');
  const rhythms = rhythmsOf(fields);
  const repeat = rhythms.length
    ? `<label class="shop-ask">${say('Jak często')}<select name="every"><option value="">${say('Jednorazowo')}</option>${rhythms.map((code) => `<option value="${code}">${say(EVERY[code])}${everyOff(fields) ? ` (-${everyOff(fields)}%)` : ''}</option>`).join('')}</select><small>${say('Zmienisz, wstrzymasz lub zakończysz to w każdej chwili.')}</small></label>`
    : '';
  const buy = hides(fields)
    ? ''
    : `<form method="post" action="/pressa/shop/add"${questions.some((one) => one.type === 'file') ? ' enctype="multipart/form-data"' : ''}>${items.length > 1 ? `<label>${say('Wariant')}<select name="item" data-shop-item>${items.map((item) => `<option value="${item.id}"${item.id === first.id ? ' selected' : ''}>${escapeHtml(label(item))}</option>`).join('')}</select></label>` : `<input type="hidden" name="item" value="${first.id}">`}${asked}${repeat}<label>${say('Liczba')}<input type="number" name="quantity" min="${least}" step="${step}" max="${Math.max(least, view.most)}" value="${least}" required></label><button${first.stock !== null && first.stock < 1 ? ' disabled' : ''}>${early ? say('Zamów w przedsprzedaży') : say('Do koszyka')}</button></form><p class="shop-message is-ok" role="status" data-shop-added hidden>${say('Dodano do koszyka.')} <a href="${escapeHtml(cartPath)}">${say('Zobacz koszyk')}</a></p>`;
  const gallery = await Promise.all(
    json<number[]>(JSON.stringify(fields.shop_gallery ?? []), []).map(async (id) => {
      const media = await findMedia(id);
      return media ? `<li><a href="${escapeHtml(mediaUrl(media))}">${await imageTag(id, { size: 'medium', sizes: '160px' })}</a></li>` : '';
    }),
  );
  const facts: [string, string][] = [
    ...(fields.shop_brand ? [[t('Marka'), String(fields.shop_brand)] as [string, string]] : []),
    ...(Array.isArray(fields.shop_features) ? fields.shop_features : [])
      .filter((row: any) => row?.name && row?.value)
      .map((row: any): [string, string] => [t(row.name), t(row.value)]),
    ...(first.sku ? [[t('Kod produktu'), first.sku] as [string, string]] : []),
    ...(first.ean ? [['EAN', first.ean] as [string, string]] : []),
  ];
  const safety =
    fields.shop_producer || fields.shop_warnings
      ? `<details class="block-details"><summary>${say('Producent i bezpieczeństwo')}</summary><div class="block-details-body">${[
          [t('Producent'), fields.shop_producer],
          [t('Ostrzeżenia'), fields.shop_warnings],
        ]
          .filter(([, text]) => text)
          .map(
            ([name, text]) =>
              `<p><strong>${escapeHtml(String(name))}</strong><br>${escapeHtml(t(String(text))).replace(/\n/g, '<br>')}</p>`,
          )
          .join('')}</div></details>`
      : '';
  // A label has one model on it, so the first variant stands for the others.
  const durable = needsShipping(fields) ? durabilityOf(fields, items[0].sku) : null;
  const guarantee = `${durable ? durabilityHtml(origin.id, durable) : ''}${needsShipping(fields) && option<Settings>('plugin_shop', {}).guarantee !== 'off' ? noticeHtml(false) : ''}`;
  const url = siteUrl(await permalink(post));
  const image = await findMedia(post.featured_id);
  const rated = reviewsOn(option('plugin_shop', {})) ? await ratingOf(origin.id) : { count: 0, average: 0 };
  const data = hides(fields)
    ? ''
    : `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: post.title, url, ...(post.excerpt ? { description: post.excerpt } : {}), ...(image ? { image: siteUrl(mediaUrl(image)) } : {}), ...(first.sku ? { sku: first.sku } : {}), ...(first.ean ? { gtin: first.ean } : {}), ...(fields.shop_brand ? { brand: { '@type': 'Brand', name: String(fields.shop_brand) } } : {}), ...(rated.count ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: rated.average, reviewCount: rated.count }, review: (await reviewsOf(origin.id, 5)).map((one) => ({ '@type': 'Review', author: { '@type': 'Person', name: one.author }, datePublished: today(new Date(one.created_at)), reviewBody: one.text, reviewRating: { '@type': 'Rating', ratingValue: one.rating } })) } : {}), offers: items.map((item) => ({ '@type': 'Offer', url, ...(item.name ? { name: item.name } : {}), price: (priceOf(item).now / 100).toFixed(2), priceCurrency: 'PLN', availability: `https://schema.org/${early ? 'PreOrder' : item.stock !== null && item.stock < 1 ? 'OutOfStock' : 'InStock'}` })) }).replace(/</g, '\\u003c')}</script>`;
  // Shown for everything that has run out, so it works without scripts as well; the script leaves only what fits the chosen variant.
  const missing = hides(fields) ? [] : items.filter((item) => item.stock !== null && item.stock < 1);
  const watch = missing.length
    ? `<form method="post" action="/pressa/shop/watch" class="shop-code" data-shop-watch="${attribute(missing.map((item) => item.id))}"${first.stock !== null && first.stock < 1 ? '' : items.length > 1 ? '' : ' hidden'}><input type="hidden" name="language" value="${language()}">${missing.length > 1 ? `<label>${say('Powiadom, gdy wróci')}<select name="item">${missing.map((item) => `<option value="${item.id}">${escapeHtml(t(item.name))}</option>`).join('')}</select></label>` : `<input type="hidden" name="item" value="${missing[0].id}">`}<label>${missing.length > 1 ? say('Twój e-mail') : missing[0].name ? say('Powiadom, gdy wróci {name}. Twój e-mail', { name: t(missing[0].name) }) : say('Powiadom, gdy wróci. Twój e-mail')}<input type="email" name="email" required maxlength="190" autocomplete="email"></label>${trapHtml('watch')}<button class="ghost">${say('Powiadom mnie')}</button></form>${currentVisit()?.url.searchParams.has('watched') ? `<p class="shop-message is-ok" role="status">${say('Zapisane. Napiszemy raz, gdy produkt wróci.')}</p>` : ''}`
    : '';
  const lists = `<div class="shop-lists"><form method="post" action="/pressa/shop/wish"><input type="hidden" name="product" value="${origin.id}"><button class="ghost" data-shop-list="${say('Zapisano na liście życzeń')}">${say('Do listy życzeń')}</button></form><form method="post" action="/pressa/shop/compare"><input type="hidden" name="product" value="${origin.id}"><button class="ghost" data-shop-list="${say('Dodano do porównania')}">${say('Porównaj')}</button></form></div>`;
  return `<section class="shop-buy" data-plugin="shop" data-shop-views="${attribute(views)}" aria-label="${say('Zakup')}"><div data-shop-price aria-live="polite">${view.price}</div><p class="shop-note" data-shop-state>${view.state}</p>${early}${fields.shop_adult ? `<p class="shop-note">${say('Produkt tylko dla osób pełnoletnich.')}</p>` : ''}${buy}${watch}${lists}</section>${embedSource(String(fields.shop_video ?? '')) ? `<div class="embed"><iframe src="${embedSource(String(fields.shop_video))}" title="${say('Film')}" loading="lazy" allowfullscreen></iframe></div>` : ''}${gallery.some(Boolean) ? `<ul class="shop-gallery">${gallery.join('')}</ul>` : ''}${facts.length ? `<table class="shop-facts"><tbody>${facts.map(([name, value]) => `<tr><th scope="row">${escapeHtml(name)}</th><td>${escapeHtml(value)}</td></tr>`).join('')}</tbody></table>` : ''}${guarantee}${safety}${data}`;
}

const problemOf = (line: FullLine): string =>
  line.problem === 'gone'
    ? `<br><strong class="danger">${say('Zabrakło tego produktu. Usuń go z koszyka.')}</strong>`
    : line.problem === 'few'
      ? `<br><strong class="danger">${say('Najmniej {min}, co {step}.', { min: Math.max(1, Number(line.fields.shop_min) || 1), step: Math.max(1, Number(line.fields.shop_step) || 1) })}</strong>`
      : line.problem === 'short'
        ? `<br><strong class="danger">${say('Zostało tylko: {count}. Zmień liczbę.', { count: line.item.stock! })}</strong>`
        : '';
async function titleOf(line: FullLine): Promise<string> {
  const post = language() === mainLanguage() ? line.post : ((await translationOf(line.post, language())) ?? line.post);
  return `<a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a>${line.item.name ? `<br><small>${escapeHtml(t(line.item.name))}</small>` : ''}`;
}
/** How much is left to a free delivery, for the nearest of them. Nothing when a courier or a point costs nothing already. */
function freeHint(settings: Settings, quote: Quote): string {
  const { lines, total } = quote;
  if (!lines.some((line) => needsShipping(line.fields))) return '';
  const weight = lines.reduce((sum, line) => sum + line.item.weight * line.quantity, 0);
  const ways = shippingsFor(
    settings.shipping ?? [],
    { total, weight, sides: boxOf(lines), free: quote.freeShipping },
    countriesOf(settings)[0],
    toCents,
  ).filter((way) => !way.pickup);
  const [near] = ways.filter((way) => way.lacks).sort((a, b) => a.lacks! - b.lacks!);
  return near && !ways.some((way) => !way.price)
    ? `<p class="shop-message is-ok">${say('Brakuje {amount} do darmowej dostawy: {name}.', { amount: money(near.lacks!, 'PLN', language()), name: t(near.name) })}</p>`
    : '';
}
export async function cartHtml(settings: Settings): Promise<string> {
  const visit = currentVisit();
  // The editor shows what the block looks like without anybody's basket.
  if (!visit) return `<div class="shop-cart"><p>${say('Tu pojawi się koszyk kupującego.')}</p></div>`;
  const cart = await openCart(visit.request, visit.user);
  const quote = await quoteCart(cart?.data ?? { lines: [] }, settings, visit.user?.id ?? null);
  const { lines, lost } = quote;
  const checkout = await pageOf(settings, 'checkout_page');
  if (!lines.length)
    return `<div class="shop-cart"><p>${say('Koszyk jest pusty.')}</p>${lost ? `<p class="shop-note">${say('Produktów, których już nie sprzedajemy, nie pokazujemy.')}</p>` : ''}</div>`;
  const rows = await Promise.all(
    lines.map(
      async (line) =>
        `<li>${(line.item.image_id ?? line.post.featured_id) ? await imageTag(line.item.image_id ?? line.post.featured_id, { size: 'thumbnail', sizes: '72px', alt: '' }) : '<span></span>'}<div>${await titleOf(line)}<br><small>${sum(line.price.now)}</small>${answersHtml(line.custom)}${problemOf(line)}</div><form method="post" action="/pressa/shop/change"><input type="hidden" name="line" value="${lineKey({ item: line.item.id, custom: line.custom })}"><input type="number" name="quantity" min="0" max="${MOST}" value="${line.quantity}" aria-label="${say('Liczba sztuk: {name}', { name: line.post.title })}"><button class="ghost">${say('Zmień')}</button><button class="ghost" name="remove" value="1" aria-label="${say('Usuń z koszyka: {name}', { name: line.post.title })}">${say('Usuń')}</button></form><b>${sum(line.total)}</b></li>`,
    ),
  );
  const missed = visit.url.searchParams.has('again')
    ? `<p class="shop-message">${say('Części produktów z tamtego zamówienia nie możemy już dodać do koszyka.')}</p>`
    : '';
  return `<div class="shop-cart" data-plugin="shop">${missed}${lost ? `<p class="shop-message">${say('Usunęliśmy z koszyka produkty, których już nie sprzedajemy.')}</p>` : ''}<ul class="shop-lines">${rows.join('')}</ul>${discountRow(quote)}${voucherRow(quote, quote.total)}<p class="shop-sum"><span>${say('Razem')}</span><span>${sum(quote.total - Math.min(quote.voucher?.balance ?? 0, quote.total))}</span></p>${freeHint(settings, quote)}${pointsForm(settings, quote, !!cart?.data.points)}${promosOf(settings).some((promo) => promo.code) || settings.vouchers ? codeForm(cart?.data.code ?? '', quote, !!settings.vouchers, cart?.data.voucher ?? '') : ''}<p class="shop-note">${say('Ceny zawierają VAT. Koszt dostawy zobaczysz w następnym kroku.')}</p>${lines.some((line) => line.problem) || !checkout ? '' : `<p><a class="block-button" href="${escapeHtml(checkout.path)}">${say('Przejdź do zamówienia')}</a></p>`}${quoteSaid()}${askOfferHtml(settings)}</div>`;
}

const discountRow = (quote: Quote): string =>
  quote.discount || quote.freeShipping
    ? `<p class="shop-sum is-discount"><span>${say('Rabat')}: ${escapeHtml([...quote.names.map((name) => t(name)), ...(quote.pointsOff ? [t('punkty')] : [])].join(', ') || t('dostawa gratis'))}</span><span>${quote.discount ? `-${sum(quote.discount)}` : ''}</span></p>`
    : '';
/** Points of an account and what they are worth now. */
const pointsForm = (settings: Settings, quote: Quote, on: boolean): string =>
  loyaltyOn(settings) && quote.points
    ? `<form method="post" action="/pressa/shop/points" class="shop-code"><p>${say('Masz punktów: {points}. To {value}.', { points: quote.points, value: money(valueOf(quote.points, settings), 'PLN', language()) })}${on && quote.pointsOff ? ` ${say('Używasz {points}, taniej o {value}.', { points: quote.pointsUsed, value: money(quote.pointsOff, 'PLN', language()) })}` : ''}</p>${on ? '' : '<input type="hidden" name="on" value="1">'}<button class="ghost">${on ? say('Zachowaj punkty') : say('Użyj punktów')}</button></form>`
    : '';
const voucherRow = (quote: Quote, whole: number): string =>
  quote.voucher
    ? `<p class="shop-sum is-discount"><span>${say('Karta podarunkowa')} ${escapeHtml(quote.voucher.code.slice(0, 7))}…</span><span>-${sum(Math.min(quote.voucher.balance, whole))}</span></p>`
    : '';
const codeForm = (code: string, quote: Quote, cards: boolean, card: string): string =>
  `<form method="post" action="/pressa/shop/code" class="shop-code"><label>${cards ? say('Kod rabatowy lub karta podarunkowa') : say('Kod rabatowy')}<input name="code" value="${escapeHtml(code)}" maxlength="40" autocomplete="off"></label><button class="ghost">${say('Użyj')}</button>${quote.problem ? `<p class="shop-message" role="alert">${escapeHtml(quote.problem)}</p>` : quote.code ? `<p class="shop-note" role="status">${say('Kod działa.')}</p>` : ''}${card ? `<p class="${quote.voucherProblem ? 'shop-message' : 'shop-note'}" role="status">${quote.voucher ? say('Na karcie jest {amount}. Zapłacisz nią przy zamówieniu.', { amount: money(quote.voucher.balance, 'PLN', language()) }) : escapeHtml(quote.voucherProblem)} <button class="ghost" name="drop" value="1">${say('Usuń kartę')}</button></p>` : ''}</form>`;

/** Fields of the owner, with names the form uses for them. */
export const extraFields = (settings: Settings): { name: string; label: string; type: string; required: boolean; options: string[] }[] =>
  (Array.isArray(settings.extra) ? settings.extra : [])
    .filter((row: any) => row?.label)
    .map((row: any, index: number) => ({
      name: `extra_${index}`,
      label: String(row.label),
      type: String(row.type || 'text'),
      required: !!row.required,
      options: String(row.options ?? '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    }));
export async function checkoutHtml(settings: Settings): Promise<string> {
  const visit = currentVisit();
  if (!visit) return `<div class="shop-checkout"><p>${say('Tu pojawi się formularz zamówienia.')}</p></div>`;
  const secret = visit.url.searchParams.get('order');
  if (secret) return orderHtml(await orderByToken(secret), secret);
  const repeated = visit.url.searchParams.get('subscription');
  if (repeated) return subscriptionHtml(repeated, visit.url.searchParams.get('said') ?? '');
  const cart = await openCart(visit.request, visit.user);
  const quote = await quoteCart(cart?.data ?? { lines: [] }, settings, visit.user?.id ?? null);
  const { lines, total } = quote;
  const back = await pageOf(settings, 'cart_page');
  if (!lines.length || lines.some((line) => line.problem))
    return `<div class="shop-checkout"><p>${lines.length ? say('Najpierw popraw koszyk.') : say('Koszyk jest pusty.')}${back ? ` <a href="${escapeHtml(back.path)}">${say('Zobacz koszyk')}</a>` : ''}</p></div>`;
  let form = cart?.data.form ?? {};
  const failed = visit.url.searchParams.has('problem') ? (cart?.data.problem ?? '') : '';
  // Somebody ordering for a firm need not type its data again.
  const firm = currentClient()?.firm;
  if (firm && !Object.keys(form).length) {
    const [, postcode = '', city = firm.city] = /^(\d{2}-\d{3})\s+(.+)$/.exec(firm.city) ?? [];
    form = { ...form, invoice: '1', company: firm.name, nip: firm.nip, street: firm.street, postcode, city };
  }
  const value = (name: string, fallback = ''): string => escapeHtml(form[name] ?? fallback);
  const input = (name: string, label: string, more: string, fallback = ''): string =>
    `<label>${escapeHtml(label)}<input name="${name}" value="${value(name, fallback)}" maxlength="200" ${more}></label>`;
  const goods = lines.some((line) => needsShipping(line.fields));
  const weight = lines.reduce((all, line) => all + line.item.weight * line.quantity, 0);
  const countries = countriesOf(settings);
  // Every country has its own list; the browser shows the one that fits and the server checks again.
  const ways = goods
    ? countries.flatMap((country) =>
        shippingsFor(settings.shipping ?? [], { total, weight, sides: boxOf(lines), free: quote.freeShipping }, country, toCents).map(
          (way) => ({ ...way, country }),
        ),
      )
    : [];
  const seen = new Map<string, { way: (typeof ways)[number]; countries: string[] }>();
  for (const way of ways) {
    const same = seen.get(way.id);
    if (same) same.countries.push(way.country);
    else seen.set(way.id, { way, countries: [way.country] });
  }
  if (goods && !seen.size)
    return `<div class="shop-checkout"><p class="shop-message">${say('Tego zamówienia nie możemy dostarczyć żadnym sposobem. Napisz do nas.')}</p></div>`;
  const [open] = seen.values();
  const everyWay = (
    await paymentsFor(settings, open ? { ...open.way, cod: [...seen.values()].some(({ way }) => way.cod), pickup: false } : null, toCents)
  ).filter((way) => fits(way, total + (open?.way.price ?? 0)));
  if (!everyWay.length)
    return `<div class="shop-checkout"><p class="shop-message">${say('Sklep nie ma jeszcze ustawionych płatności.')}</p></div>`;
  const address = (prefix: string, required: boolean): string =>
    `${input(`${prefix}street`, t('Ulica i numer'), `autocomplete="${prefix ? 'shipping' : 'billing'} street-address"${required ? ' required' : ''}`)}<div class="shop-two">${input(`${prefix}postcode`, t('Kod pocztowy'), `autocomplete="${prefix ? 'shipping' : 'billing'} postal-code"${required ? ' required' : ''}`)}${input(`${prefix}city`, t('Miejscowość'), `autocomplete="${prefix ? 'shipping' : 'billing'} address-level2"${required ? ' required' : ''}`)}</div>`;
  const country =
    countries.length > 1
      ? `<label>${say('Kraj')}<select name="country" autocomplete="country" data-shop-country>${countries.map((code) => `<option value="${code}"${(form.country ?? countries[0]) === code ? ' selected' : ''}>${escapeHtml(countryName(code))}</option>`).join('')}</select></label>`
      : `<input type="hidden" name="country" value="${countries[0]}">`;
  const shipping = [...seen.values()]
    .map(
      ({ way, countries: list }, index) =>
        `<div class="shop-choice" data-countries="${list.join(' ')}"><label><input type="radio" name="shipping" value="${way.id}:${way.price}" data-price="${way.price}" data-cod="${Number(way.cod)}" required${form.shipping === `${way.id}:${way.price}` || (!form.shipping && !index) ? ' checked' : ''}><span>${escapeHtml(t(way.name))}${way.about ? `<br><small>${escapeHtml(t(way.about))}</small>` : ''}${promised(settings, way, lines) ? `<br><small>${say('Dostawa:')} ${escapeHtml(daysText(promised(settings, way, lines)!))}</small>` : ''}</span></label><b>${way.price ? sum(way.price) : say('bezpłatnie')}</b></div>`,
    )
    .join('');
  const payment = everyWay
    .map(
      (way, index) =>
        `<div class="shop-choice"${way.id === 'cod' ? ' data-only-cod' : ''}><label><input type="radio" name="payment" value="${escapeHtml(way.id)}" data-price="${way.fee}" required${form.payment === way.id || (!form.payment && !index) ? ' checked' : ''}><span>${escapeHtml(way.name)}${way.about ? `<br><small>${escapeHtml(way.about)}</small>` : ''}</span></label>${way.fee ? `<b>${sum(way.fee)}</b>` : ''}</div>`,
    )
    .join('');
  const link = async (name: 'terms_page' | 'privacy_page', label: string): Promise<string> => {
    const page = await pageOf(settings, name);
    return page ? `<a href="${escapeHtml(page.path)}" target="_blank">${escapeHtml(label)}</a>` : '';
  };
  const terms = await link('terms_page', t('regulamin sklepu'));
  const privacy = await link('privacy_page', t('polityka prywatności'));
  const agree = (name: string, html: string): string =>
    `<label class="shop-agree"><input type="checkbox" name="${name}" value="1" required><span>${html}</span></label>`;
  const digital = lines.some((line) => line.fields.shop_kind === 'digital');
  const extra = extraFields(settings)
    .map((field) => {
      const need = field.required ? ' required' : '';
      if (field.type === 'checkbox')
        return `<label class="shop-agree"><input type="checkbox" name="${field.name}" value="1"${need}${form[field.name] ? ' checked' : ''}><span>${say(field.label)}</span></label>`;
      if (field.type === 'select')
        return `<label>${say(field.label)}<select name="${field.name}"${need}><option value="">${say('Wybierz')}</option>${field.options.map((option) => `<option value="${escapeHtml(option)}"${form[field.name] === option ? ' selected' : ''}>${say(option)}</option>`).join('')}</select></label>`;
      return field.type === 'textarea'
        ? `<label>${say(field.label)}<textarea name="${field.name}" rows="3" maxlength="2000"${need}>${value(field.name)}</textarea></label>`
        : input(field.name, t(field.label), need);
    })
    .join('');
  const rows = (
    await Promise.all(
      lines.map(
        async (line) =>
          `<tr><td>${await titleOf(line)}${answersHtml(line.custom)}</td><td>${line.quantity} × ${sum(line.price.now)}</td><td>${sum(line.total)}</td></tr>`,
      ),
    )
  ).join('');
  return `<form class="shop-checkout" method="post" action="/pressa/shop/order" data-plugin="shop" data-shop-checkout="${attribute({ total, language: language(), card: quote.voucher?.balance ?? 0 })}">
    ${failed ? `<p class="shop-message" role="alert" id="problem" tabindex="-1">${escapeHtml(failed)}</p>` : ''}
    <fieldset><legend>${say('Twoje dane')}</legend><div class="shop-two">${input('email', t('E-mail'), 'type="email" autocomplete="email" required', visit.user?.email)}${input('phone', t('Telefon'), `type="tel" autocomplete="tel"${goods ? ' required' : ''}`)}</div>${settings.remind ? `<label class="shop-agree" data-shop-remind hidden><input type="checkbox"${cart?.data.remind ? ' checked' : ''}><span>${say('Gdy nie skończę zamówienia, przypomnij mi raz e-mailem')}</span></label>` : ''}${input('name', t('Imię i nazwisko'), 'autocomplete="name" required', visit.user?.name)}${country}${address('', true)}
      <label class="shop-agree"><input type="checkbox" name="invoice" value="1" data-shop-open="company"${form.invoice ? ' checked' : ''}><span>${say('Kupuję na firmę')}</span></label><div class="shop-two" id="company">${input('company', t('Nazwa firmy'), 'autocomplete="organization"')}${input('nip', t('NIP'), 'inputmode="numeric" data-shop-nip')}</div>
      ${goods ? `<label class="shop-agree"><input type="checkbox" name="other" value="1" data-shop-open="other"${form.other ? ' checked' : ''}><span>${say('Wyślij na inny adres')}</span></label><div id="other" class="shop-checkout">${input('to_name', t('Imię i nazwisko odbiorcy'), 'autocomplete="shipping name"')}${address('to_', false)}</div>` : ''}</fieldset>
    ${goods ? `<fieldset><legend>${say('Dostawa')}</legend>${shipping}${[...seen.values()].map(({ way }) => pointField(way, form)).join('')}</fieldset>` : ''}
    <fieldset><legend>${say('Płatność')}</legend>${payment}</fieldset>
    <fieldset><legend>${say('Podsumowanie')}</legend><table class="shop-facts"><thead><tr><th scope="col">${say('Produkt')}</th><th scope="col">${say('Liczba')}</th><th scope="col">${say('Razem')}</th></tr></thead><tbody>${rows}</tbody></table>${discountRow(quote)}${goods && settings.guarantee !== 'off' ? noticeHtml(true) : ''}
      ${extra}<label>${say('Uwagi do zamówienia')}<textarea name="note" rows="3" maxlength="2000">${value('note')}</textarea></label>
      ${terms ? agree('terms', `${say('Akceptuję')} ${terms}.`) : ''}${digital ? agree('digital', say('Chcę dostać pliki od razu i wiem, że wtedy tracę prawo odstąpienia od umowy.')) : ''}${promiseOf(lines, null).length ? agree('every', `${say('Zgadzam się na zamówienia cykliczne:')} ${promiseOf(lines, null).map(escapeHtml).join('; ')}. ${say('Zrezygnuję w każdej chwili, bez podania powodu.')}`) : ''}${lines.some((line) => line.fields.shop_adult) ? agree('adult', say('Mam ukończone 18 lat.')) : ''}${privacy ? `<p class="shop-note">${say('Dane przetwarzamy, aby zrealizować zamówienie. Szczegóły:')} ${privacy}.</p>` : ''}
      ${quote.voucher ? `<p class="shop-note">${say('Z karty podarunkowej: do {amount}.', { amount: money(quote.voucher.balance, 'PLN', language()) })}</p>` : ''}<p class="shop-sum" aria-live="polite"><span>${say('Do zapłaty')}</span><span data-shop-total>${sum(Math.max(0, total + (open?.way.price ?? 0) + (everyWay[0]?.fee ?? 0) - (quote.voucher?.balance ?? 0)))}</span></p>
      ${trapHtml('shop')}<input type="hidden" name="seen" value="${total}"><input type="hidden" name="key" value="${newKey()}"><input type="hidden" name="language" value="${language()}"><button>${say('Zamawiam z obowiązkiem zapłaty')}</button></fieldset></form>`;
}

/** When a parcel sent this way should come, or null when the shop does not say. */
export function promised(settings: Settings, way: Shipping, lines: FullLine[]): { from: string; to: string } | null {
  const hour = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: option('timezone') }));
  return expected({
    today: today(),
    hour,
    cutoff: Number(settings.cutoff ?? 12) || 24,
    packing: Math.max(0, Number(settings.packing_days) || 0),
    ...way.days,
    release:
      lines
        .map((line) => String(line.fields.shop_release ?? ''))
        .sort()
        .at(-1) ?? '',
  });
}
export function daysText({ from, to }: { from: string; to: string }): string {
  const say_ = (day: string): string =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(language(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return from === to ? say_(from) : `${say_(from)} - ${say_(to)}`;
}
/** A field for the point, which the script turns into a search. */
function pointField(way: Shipping, form: Record<string, string>): string {
  if (!way.point) return '';
  const name = `point_${way.id}`;
  const value = form[name] ?? '';
  if (way.carrier === 'own')
    return `<div class="shop-point" data-for-way="${way.id}"><label>${say('Punkt odbioru')}<select name="${name}"><option value="">${say('Wybierz')}</option>${ownPoints(
      way.places,
    )
      .map(
        (point) =>
          `<option value="${point.code}"${point.code === value ? ' selected' : ''}>${escapeHtml([point.name, point.address].filter(Boolean).join(', '))}</option>`,
      )
      .join('')}</select></label></div>`;
  const words = {
    carrier: way.carrier,
    // DHL only looks around a postcode.
    search: way.carrier === 'dhl' ? t('Kod pocztowy') : t('Kod pocztowy albo miejscowość'),
    find: t('Szukaj'),
    map: t('Pokaż na mapie'),
    none: t('Nic tu nie ma. Wpisz inny kod albo większą miejscowość.'),
    failed: t('Lista punktów teraz nie odpowiada. Wpisz kod punktu ręcznie.'),
    chosen: t('Wybrano:'),
  };
  return `<div class="shop-point" data-for-way="${way.id}" data-shop-point="${attribute(words)}"><label>${way.carrier === 'inpost' ? say('Kod paczkomatu') : say('Kod punktu')}<input name="${name}" value="${escapeHtml(value)}" maxlength="30" autocomplete="off" autocapitalize="characters" placeholder="${way.carrier === 'inpost' ? 'WAW01A' : ''}"></label></div>`;
}
/** Parcels of an order with the way to follow each of them. */
async function parcelsHtml(order: Order): Promise<string> {
  const parcels = (await parcelsOf(order.id)).filter((one) => !['new', 'unsure', 'cancelled'].includes(one.status));
  const { point, expected: days, tracking } = order.data;
  const where = `${point ? `<p>${say('Punkt odbioru')}: <strong>${escapeHtml(point.name)}</strong>${point.address ? `, ${escapeHtml(point.address)}` : ''}</p>` : ''}${days && ['new', 'paid', 'packing', 'sent'].includes(order.status) ? `<p>${say('Dostawa:')} <strong>${escapeHtml(daysText(days))}</strong></p>` : ''}`;
  if (!parcels.length) return `${where}${tracking ? `<p>${say('Śledzenie przesyłki:')} ${trackingHtml(tracking)}</p>` : ''}`;
  return `${where}<fieldset><legend>${say('Przesyłki')}</legend><ul>${parcels.map((one) => `<li>${linkOf(one) ? `<a href="${escapeHtml(linkOf(one))}" rel="noopener">${escapeHtml(one.tracking || t('Śledź'))}</a>` : escapeHtml(one.tracking)}: <strong>${escapeHtml(PARCEL_STATUS[one.status])}</strong>${parcels.length > 1 ? `<br><small>${one.data.lines.map((line) => `${escapeHtml(line.name)} × ${line.quantity}`).join(', ')}</small>` : ''}</li>`).join('')}</ul></fieldset>`;
}

/** Page of an order for its customer. */
async function orderHtml(order: Order | null, secret: string): Promise<string> {
  if (!order)
    return `<div class="shop-checkout"><p class="shop-message">${say('Nie ma takiego zamówienia. Sprawdź, czy link jest cały.')}</p></div>`;
  // People come back from the operator before its report does, so it is asked here once.
  if (order.status === 'new' && gatewayOf(order.payment)) {
    await refreshPayments(order.id);
    order = (await orderByToken(secret))!;
  }
  const online = order.status === 'new' && !!gatewayOf(order.payment)?.ready(option('plugin_shop', {}));
  const failed = currentVisit()?.url.searchParams.has('failed');
  const lines = await linesOf(order.id);
  const files = order.paid_at && !['cancelled', 'refunded'].includes(order.status) ? await filesOf(lines.map((line) => line.post_id)) : [];
  const { address, delivery } = order.data;
  const place = (one: typeof address): string =>
    [one.name, one.street, `${one.postcode} ${one.city}`, one.country === 'PL' ? '' : countryName(one.country)]
      .filter(Boolean)
      .map(escapeHtml)
      .join('<br>');
  return `<div class="shop-checkout" data-plugin="shop" data-shop-order>${
    order.status === 'cancelled'
      ? `<p class="shop-message">${say('Zamówienie {number} jest anulowane.', { number: order.number })}</p>`
      : order.status === 'refunded'
        ? `<p class="shop-message">${say('Pieniądze za zamówienie {number} są zwrócone.', { number: order.number })}</p>`
        : `<p class="shop-message is-ok">${say('Dziękujemy. Zamówienie {number} jest przyjęte.', { number: order.number })}</p>`
  }<p>${say('Stan')}: <strong>${escapeHtml(ORDER_STATUS[order.status])}</strong></p>
    ${online ? `<form method="post" action="/pressa/shop/pay"><fieldset><legend>${say('Płatność')}</legend>${failed ? `<p class="shop-message" role="alert">${say('Nie udało się otworzyć strony płatności. Spróbuj ponownie za chwilę.')}</p>` : `<p role="status">${say('Jeszcze nie mamy potwierdzenia płatności. Jeśli właśnie płacisz, odśwież stronę za chwilę.')}</p>`}<input type="hidden" name="order" value="${escapeHtml(secret)}"><p><button>${say('Zapłać {total}', { total: money(dueOf(order), order.currency, language()) })}</button></p><p class="shop-note">${say('Dane karty podajesz na stronie operatora. Sklep ich nie widzi.')}</p></fieldset></form>` : ''}
    ${order.status === 'new' && order.data.paymentText ? `<fieldset><legend>${say('Dane do płatności')}</legend><p>${escapeHtml(order.data.paymentText).replace(/\n/g, '<br>')}</p><p>${say('Tytuł: {number}', { number: order.number })}<br>${say('Kwota: {total}', { total: money(dueOf(order), order.currency, language()) })}</p>${order.expires_at ? `<p class="shop-note">${say('Czekamy na wpłatę do {date}.', { date: new Date(order.expires_at).toLocaleDateString(language(), { dateStyle: 'long' }) })}</p>` : ''}</fieldset>` : ''}
    ${files.length ? `<fieldset><legend>${say('Twoje pliki')}</legend><ul>${files.map((file) => `<li><a href="/pressa/shop/file?order=${encodeURIComponent(secret)}&amp;file=${file.id}">${escapeHtml(file.title || file.name)}</a></li>`).join('')}</ul></fieldset>` : ''}
    ${await parcelsHtml(order)}
    ${orderTable(order, lines, language())}<div class="shop-two"><p><strong>${say('Adres')}</strong><br>${place(address)}</p>${delivery ? `<p><strong>${say('Dostawa pod adres')}</strong><br>${place(delivery)}</p>` : ''}</div>${order.data.booking ? `<p><a href="${escapeHtml(order.data.booking.url)}">${say('Zobacz rezerwację')}</a></p>` : ''}${lines.some((line) => line.item_id) ? againButton('order', secret) : ''}${await subscriptionLinks(order)}${await casesHtml(order, secret)}<p class="shop-note">${say('Zapisz ten adres strony. Wysłaliśmy go też na {email}.', { email: order.email })}</p></div>`;
}
/** Files people get with digital products. */
export async function filesOf(posts: (number | null)[]): Promise<{ id: number; name: string; title: string }[]> {
  const found = [];
  for (const id of new Set(posts))
    for (const row of id ? ((await meta(id)).shop_files ?? []) : []) {
      const media = await findMedia(Number(row?.file));
      if (media) found.push({ id: media.id, name: media.name, title: String(row.title ?? '') });
    }
  return found;
}

/** Cases of an order, and the way to begin a new one. */
async function casesHtml(order: Order, secret: string): Promise<string> {
  const page = await pageOf(option('plugin_shop', {}), 'withdraw_page');
  const cases = await casesOf(order.id);
  const items = cases
    .map(
      (item) =>
        `<li>${escapeHtml(CASE_KIND[item.kind])}: <strong>${escapeHtml(CASE_STATUS[item.status])}</strong>${item.data.answer ? `<br>${escapeHtml(item.data.answer).replace(/\n/g, '<br>')}` : ''}</li>`,
    )
    .join('');
  const papers = (await invoicesOf(order.id))
    .filter((one) => one.mailed_at)
    .map(
      (one) =>
        `<li><a href="${escapeHtml(invoiceUrl(one.id))}">${escapeHtml(INVOICE_KIND[one.kind])} ${escapeHtml(one.number)}</a> (PDF)</li>`,
    )
    .join('');
  return `${papers ? `<fieldset><legend>${say('Dokumenty')}</legend><ul>${papers}</ul></fieldset>` : ''}${items ? `<fieldset><legend>${say('Twoje zgłoszenia')}</legend><ul>${items}</ul></fieldset>` : ''}${page && order.status !== 'cancelled' ? `<p><a href="${escapeHtml(page.path)}?order=${encodeURIComponent(secret)}">${say('Odstąp od umowy, zwróć lub zareklamuj')}</a></p>` : ''}`;
}
/** Lets somebody who knows the number and the email of an order fill in the form for it, for an hour. */
export const grantFor = (orderId: number): string => {
  const until = Date.now() + 36e5;
  return `${orderId}.${until}.${sign(`case:${orderId}:${until}`)}`;
};
export function granted(grant: string): number {
  const [id, until, mark = ''] = grant.split('.');
  return Number(until) > Date.now() && signedEquals(`case:${id}:${until}`, mark) ? Number(id) : 0;
}
export const caseLink = (id: number): string => `${id}.${sign(`case-draft:${id}`)}`;
export const caseOfLink = (link: string): number => {
  const [id, mark = ''] = link.split('.');
  return signedEquals(`case-draft:${id}`, mark) ? Number(id) : 0;
};
export const PROBLEMS = (): Record<string, string> => ({
  order: t('Nie znaleźliśmy takiego zamówienia. Sprawdź numer i e-mail, na który przyszło potwierdzenie, albo napisz do nas.'),
  lines: t('Wybierz co najmniej jeden produkt.'),
  data: t('Uzupełnij imię i nazwisko oraz e-mail, a przy reklamacji także opis.'),
  photos: t('Tych zdjęć nie da się odczytać. Dodaj do 4 zdjęć JPG, PNG albo WebP, każde najwyżej 12 MB.'),
  many: t('Za dużo prób. Spróbuj ponownie za kilka minut.'),
});
export async function withdrawHtml(settings: Settings): Promise<string> {
  const visit = currentVisit();
  if (!visit) return `<div class="shop-checkout"><p>${say('Tu pojawi się formularz odstąpienia od umowy i reklamacji.')}</p></div>`;
  const read = (name: string): string => visit.url.searchParams.get(name) ?? '';
  const problem = PROBLEMS()[read('problem')];
  const alert = problem ? `<p class="shop-message" role="alert">${escapeHtml(problem)}</p>` : '';
  if (read('confirm')) return confirmHtml(caseOfLink(read('confirm')), read('confirm'));
  const order = read('order') ? await orderByToken(read('order')) : read('case') ? await findOrder(granted(read('case'))) : null;
  if (!order)
    return `<form class="shop-checkout" method="post" action="/pressa/shop/find">${alert}<p>${say('Podaj numer zamówienia i e-mail, na który przyszło potwierdzenie.')}</p><div class="shop-two"><label>${say('Numer zamówienia')}<input name="number" required maxlength="40" placeholder="2026/00001"></label><label>${say('E-mail')}<input type="email" name="email" required maxlength="190" autocomplete="email"></label></div><p><button>${say('Dalej')}</button></p></form>`;
  const lines = await returnable(order);
  const chosen = (['withdrawal', 'return', 'complaint'] as CaseKind[]).includes(read('kind') as CaseKind) ? read('kind') : 'withdrawal';
  const about: Record<CaseKind, string> = {
    withdrawal: t('Masz na to {days} dni od otrzymania towaru i nie musisz podawać powodu.', {
      days: Number(settings.withdraw_days) || 14,
    }),
    return: t('Gdy termin na odstąpienie minął, a sklep przyjmuje zwroty.'),
    complaint: t('Gdy towar ma wadę albo nie zgadza się z zamówieniem.'),
  };
  const kinds = (Object.keys(about) as CaseKind[])
    .filter((kind) => kind !== 'return' || settings.returns)
    .map(
      (kind) =>
        `<label class="shop-agree"><input type="radio" name="kind" value="${kind}" required${kind === chosen ? ' checked' : ''}><span>${escapeHtml(CASE_KIND[kind])}<br><small>${escapeHtml(about[kind])}</small></span></label>`,
    )
    .join('');
  const rows = lines
    .map(
      (line) =>
        `<label class="shop-choice"><span>${escapeHtml(line.name)}${line.final ? `<br><small>${say('Od umowy o ten produkt nie można odstąpić. Możesz go zareklamować.')}</small>` : line.left < line.quantity ? `<br><small>${say('Zgłoszone wcześniej: {count}', { count: line.quantity - line.left })}</small>` : ''}</span><input type="number" name="line_${line.id}" min="0" max="${line.quantity}" value="0" aria-label="${say('Liczba sztuk: {name}', { name: line.name })}"></label>`,
    )
    .join('');
  return `<form class="shop-checkout" method="post" action="/pressa/shop/case" enctype="multipart/form-data">${alert}<p>${say('Zamówienie {number}', { number: order.number })}</p>
    <fieldset><legend>${say('Co chcesz zrobić')}</legend>${kinds}</fieldset><fieldset><legend>${say('Produkty')}</legend><p class="shop-note">${say('Wpisz, ile sztuk obejmuje zgłoszenie.')}</p>${rows}</fieldset>
    <fieldset><legend>${say('Twoje dane')}</legend><div class="shop-two"><label>${say('Imię i nazwisko')}<input name="name" required maxlength="200" autocomplete="name"></label><label>${say('E-mail do potwierdzenia')}<input type="email" name="email" required maxlength="190" autocomplete="email" value="${read('order') ? escapeHtml(order.email) : ''}"></label></div>
      <label>${say('Opis (przy reklamacji wymagany)')}<textarea name="reason" rows="4" maxlength="5000"></textarea></label><label>${say('Czego oczekujesz przy reklamacji')}<select name="wants"><option value="">${say('Wybierz')}</option>${Object.entries(
        WANTS,
      )
        .map(([key, label]) => `<option value="${key}">${escapeHtml(label)}</option>`)
        .join(
          '',
        )}</select></label><label>${say('Zdjęcia do reklamacji (do 4)')}<input type="file" name="photos" multiple accept="image/jpeg,image/png,image/webp"></label></fieldset>
    <input type="hidden" name="order" value="${escapeHtml(read('order'))}"><input type="hidden" name="case" value="${escapeHtml(read('case'))}"><input type="hidden" name="language" value="${language()}"><p><button>${say('Dalej: sprawdź i potwierdź')}</button></p></form>`;
}
/** Pictures of a case for its customer, under the same signed link as the case. */
const casePhotos = (item: Case, link: string): string =>
  item.data.photos?.length
    ? `<ul class="shop-gallery">${item.data.photos.map((name, index) => `<li><img src="/pressa/shop/photo?name=${name}&amp;confirm=${encodeURIComponent(link)}" alt="${say('Zdjęcie {number}', { number: index + 1 })}" loading="lazy"></li>`).join('')}</ul>`
    : '';
/** The second step the law asks for: what will be sent, and a button that says exactly what it does. */
async function confirmHtml(id: number, link: string): Promise<string> {
  const item = id ? await findCase(id) : null;
  const order = item && (await findOrder(item.order_id));
  if (!item || !order)
    return `<div class="shop-checkout"><p class="shop-message">${say('To zgłoszenie wygasło. Zacznij jeszcze raz.')}</p></div>`;
  const facts: [string, string][] = [
    [t('Zamówienie'), order.number],
    [t('Rodzaj'), CASE_KIND[item.kind]],
    [t('Imię i nazwisko'), item.data.name],
    [t('E-mail'), item.data.email],
    [t('Oczekiwanie'), item.data.wants ? (WANTS[item.data.wants] ?? '') : ''],
    [t('Treść'), item.data.reason],
  ];
  const text = `<table class="shop-facts"><tbody>${facts
    .filter(([, value]) => value)
    .map(([name, value]) => `<tr><th scope="row">${escapeHtml(name)}</th><td>${escapeHtml(value).replace(/\n/g, '<br>')}</td></tr>`)
    .join(
      '',
    )}<tr><th scope="row">${say('Produkty')}</th><td>${item.data.lines.map((line) => `${escapeHtml(line.name)}, ${line.quantity}`).join('<br>')}</td></tr></tbody></table>`;
  if (item.status !== 'draft')
    return `<div class="shop-checkout"><p class="shop-message is-ok" role="status">${say('Zgłoszenie jest wysłane. Potwierdzenie z datą i godziną wysłaliśmy na {email}.', { email: item.data.email })}</p>${text}</div>`;
  const button = item.kind === 'withdrawal' ? say('Potwierdzam odstąpienie od umowy') : say('Wyślij zgłoszenie');
  return `<form class="shop-checkout" method="post" action="/pressa/shop/confirm"><p>${say('Sprawdź, czy wszystko się zgadza.')}</p>${text}${casePhotos(item, link)}<input type="hidden" name="confirm" value="${escapeHtml(link)}"><p><button>${button}</button></p></form>`;
}
/** Products next to a product, and what others say about it. */
export async function afterProduct(post: Post): Promise<string> {
  const origin = await originOf(post);
  const cards = async (title: string, ids: number[]): Promise<string> => {
    const posts = (await Promise.all(ids.map(shownProduct))).filter((one): one is Post => !!one);
    const html = (await Promise.all(posts.map(cardHtml))).join('');
    return html
      ? `<section aria-label="${escapeHtml(title)}"><h2>${escapeHtml(title)}</h2><div class="shop-cards">${html}</div></section>`
      : '';
  };
  const together = await boughtTogether(origin.id);
  const related = (await relatedTo(post)).filter((id) => !together.includes(id));
  return `${await reviewsHtml(origin.id, currentVisit()?.url.searchParams ?? new URLSearchParams(), trapHtml('review'))}${await cards(t('Kupowane razem'), together)}${await cards(t('Zobacz też'), related)}`;
}
export async function wishesHtml(): Promise<string> {
  const visit = currentVisit();
  if (!visit) return `<div class="shop-cart"><p>${say('Tu pojawi się lista życzeń kupującego.')}</p></div>`;
  const ids = (await openCart(visit.request, visit.user))?.data.wishes ?? [];
  const posts = (await Promise.all(ids.map(async (id) => ({ id, post: await shownProduct(id) })))).filter(({ post }) => post);
  if (!posts.length)
    return `<div class="shop-cart"><p>${say('Lista życzeń jest pusta. Dodasz do niej przyciskiem przy produkcie.')}</p></div>`;
  return `<div class="shop-cards" data-plugin="shop">${(await Promise.all(posts.map(async ({ id, post }) => `<div class="shop-wish">${await cardHtml(post!)}<form method="post" action="/pressa/shop/wish"><input type="hidden" name="product" value="${id}"><input type="hidden" name="off" value="1"><button class="ghost">${say('Usuń')}</button></form></div>`))).join('')}</div>${visit.user ? '' : `<p class="shop-note">${say('Zaloguj się, a lista będzie na każdym Twoim urządzeniu.')}</p>`}`;
}
/** Products side by side: every feature any of them has, with the differences marked. */
export async function compareHtml(): Promise<string> {
  const visit = currentVisit();
  if (!visit) return `<div class="shop-cart"><p>${say('Tu pojawi się porównanie wybranych produktów.')}</p></div>`;
  const ids = (await openCart(visit.request, visit.user))?.data.compare ?? [];
  const list = (
    await Promise.all(
      ids.map(async (id) => {
        const post = await shownProduct(id);
        return post ? { id, post, fields: await meta(id), items: await shownItems(id, await meta(id)) } : null;
      }),
    )
  ).filter((one): one is NonNullable<typeof one> => !!one?.items.length);
  if (!list.length)
    return `<div class="shop-cart"><p>${say('Nie masz nic do porównania. Dodasz produkty przyciskiem „Porównaj”.')}</p></div>`;
  const cheapest = (items: Item[]): Item => [...items].sort((a, b) => priceNow(a).now - priceNow(b).now)[0];
  const features = new Map<string, Map<number, string>>();
  const put = (name: string, id: number, value: string): void => {
    if (!name || !value) return;
    if (!features.has(name)) features.set(name, new Map());
    features.get(name)!.set(id, value);
  };
  for (const { id, fields } of list) {
    put(t('Marka'), id, String(fields.shop_brand ?? ''));
    for (const row of Array.isArray(fields.shop_features) ? fields.shop_features : [])
      put(t(String(row?.name ?? '')), id, t(String(row?.value ?? '')));
  }
  const row = (name: string, cells: string[], look = ''): string =>
    `<tr${look}><th scope="row">${escapeHtml(name)}</th>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
  const heads = await Promise.all(
    list.map(
      async ({ id, post }) =>
        `<th scope="col">${post.featured_id ? await imageTag(post.featured_id, { size: 'medium', sizes: '200px', alt: '' }) : ''}<a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a><form method="post" action="/pressa/shop/compare"><input type="hidden" name="product" value="${id}"><input type="hidden" name="off" value="1"><button class="ghost">${say('Usuń')}</button></form></th>`,
    ),
  );
  const ratings = await Promise.all(list.map(({ id }) => ratingHtml(id)));
  return `<div class="shop-compare" data-plugin="shop" role="region" tabindex="0" aria-label="${say('Porównanie produktów')}"><table class="shop-facts"><thead><tr><td></td>${heads.join('')}</tr></thead><tbody>${row(t('Cena'), await Promise.all(list.map(({ items, fields }) => priceHtml(cheapest(items), fields, items.length > 1))))}${ratings.some(Boolean) ? row(t('Ocena'), ratings) : ''}${row(
    t('Dostępność'),
    list.map(({ items }) => (items.some((item) => item.stock === null || item.stock > 0) ? say('W magazynie') : say('Brak w magazynie'))),
  )}${[...features]
    .map(([name, values]) => {
      const cells = list.map(({ id }) => values.get(id) ?? '');
      return row(
        name,
        cells.map((cell) => escapeHtml(cell) || '-'),
        new Set(cells).size > 1 ? ' class="is-different"' : '',
      );
    })
    .join('')}</tbody></table></div>`;
}
