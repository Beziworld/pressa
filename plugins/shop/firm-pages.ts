import { all, insert, now, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { isLanguage, language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { judge, trapHtml, visitorKey } from '@/core/antispam';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import type { PluginApi, RequestContext } from '@/core/plugins';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { againButton, repeatable } from './again';
import { changeCart, fullLines, openCart, putInto, type CartData } from './cart';
import { offerOf, today } from './catalog';
import { questionsOf } from './custom';
import { clientOf, creditLeft, currentClient, debtOf, findQuotation, payBy, type OfferData, type Quotation } from './firms';
import { firmOf, townsOf } from './lookup';
import { money } from './money';
import { dueOf, findOrder, linesOf, moveOrder, nameOf, ORDER_STATUS, type Order } from './orders';

const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values as Record<string, string>));
const sum = (cents: number): string => escapeHtml(money(cents, 'PLN', language()));
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** Codes and numbers of pieces, one in a line, as they come from a sheet. */
export function readCodes(text: string): { code: string; quantity: number }[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 200)
    .map((line) => {
      const found = /^(.+?)[\s;,\t]+(\d{1,5})$/.exec(line);
      return found ? { code: found[1].trim(), quantity: Number(found[2]) } : { code: line, quantity: 1 };
    });
}
/** Finds things by code or EAN; what cannot be bought this way is told apart. */
export async function findCodes(
  list: { code: string; quantity: number }[],
  signedIn: boolean,
): Promise<{ found: { item: number; quantity: number }[]; missing: string[] }> {
  const found: { item: number; quantity: number }[] = [];
  const missing: string[] = [];
  for (const { code, quantity } of list) {
    const rows = await all<{ id: number }>(
      "SELECT i.id FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id WHERE i.active = 1 AND p.status = 'publish' AND ((LOWER(i.sku) = LOWER(?) AND i.sku != '') OR (i.ean = ? AND i.ean != '')) LIMIT 2",
      code,
      code,
    );
    const offer = rows.length === 1 && quantity > 0 ? await offerOf(Number(rows[0].id)) : null;
    if (
      !offer ||
      ((offer.fields.shop_members || offer.fields.shop_secret) && !signedIn) ||
      questionsOf(offer.fields).some((one) => one.required)
    )
      missing.push(code.slice(0, 60));
    else found.push({ item: offer.item.id, quantity });
  }
  return { found, missing };
}
export function quickHtml(): string {
  const missing = currentVisit()?.url.searchParams.get('missing') ?? '';
  return `<form method="post" action="/pressa/shop/quick" class="shop-checkout">${missing ? `<p class="shop-message" role="alert">${say('Tych kodów nie znaleźliśmy: {codes}', { codes: missing })}</p>` : ''}<label>${say('Kody i liczba sztuk, jeden produkt w wierszu')}<textarea name="codes" rows="8" required placeholder="ABC-1; 10"></textarea></label><p><button>${say('Do koszyka')}</button></p></form>`;
}

/** Orders of a firm for its people: what waits for consent, what is on the way and what is still to be paid. */
export async function firmHtml(): Promise<string> {
  const visit = currentVisit();
  if (!visit) return `<div class="shop-cart"><p>${say('Tu pojawią się zamówienia firmy.')}</p></div>`;
  if (!visit.user)
    return `<div class="shop-cart"><p><a href="/admin/login">${say('Zaloguj się, aby zobaczyć zamówienia firmy.')}</a></p></div>`;
  const client = await clientOf(visit.user.id);
  if (!client)
    return `<div class="shop-cart"><p>${say('Twoje konto nie należy do żadnej firmy. Napisz do nas, jeśli kupujesz na firmę.')}</p></div>`;
  const orders = await all<any>(
    `SELECT o.*, u.name AS author FROM {shop_orders} o LEFT JOIN {users} u ON u.id = o.user_id WHERE o.firm_id = ?${client.member.approver ? '' : ' AND o.user_id = ?'} ORDER BY o.id DESC LIMIT 100`,
    client.firm.id,
    ...(client.member.approver ? [] : [visit.user.id]),
  );
  const again = await repeatable(orders.map((order) => Number(order.id)));
  const row = async (order: any): Promise<string> => {
    const open = order.payment === 'credit' && !order.paid_at && !['cancelled', 'refunded', 'held'].includes(order.status);
    return `<tr><td>${escapeHtml(order.number)}<br><small>${escapeHtml(order.author ?? '')}</small>${order.status === 'held' ? `<br><small>${(await linesOf(order.id)).map((line) => `${escapeHtml(line.name)} × ${line.quantity}`).join('<br>')}</small>` : ''}</td><td>${sum(Number(order.total))}</td><td>${escapeHtml(ORDER_STATUS[order.status as Order['status']])}${open ? `<br><small>${say('zapłać do {date}', { date: payBy(order, client.firm.days) })}</small>` : ''}</td><td>${order.status === 'held' && client.member.approver ? `<form method="post" action="/pressa/shop/consent" class="shop-lists"><input type="hidden" name="order" value="${order.id}"><button name="yes" value="1">${say('Zgadzam się')}</button><button class="ghost" name="no" value="1">${say('Odrzuć')}</button></form>` : again.has(Number(order.id)) ? againButton('id', order.id) : ''}</td></tr>`;
  };
  const credit = client.firm.credit
    ? `<p>${say('Limit kupiecki: {limit}. Do wykorzystania: {left}. Do zapłaty: {debt}.', { limit: money(client.firm.credit, 'PLN', language()), left: money(await creditLeft(client.firm), 'PLN', language()), debt: money(await debtOf(client.firm.id), 'PLN', language()) })}</p>`
    : '';
  return `<div class="shop-cart" data-plugin="shop"><h2>${escapeHtml(client.firm.name)}</h2>${credit}${orders.length ? `<div class="shop-compare"><table class="shop-facts"><thead><tr><th scope="col">${say('Zamówienie')}</th><th scope="col">${say('Kwota')}</th><th scope="col">${say('Stan')}</th><td></td></tr></thead><tbody>${(await Promise.all(orders.map(row))).join('')}</tbody></table></div>` : `<p>${say('Nie ma jeszcze zamówień.')}</p>`}</div>`;
}
/** Decides about an order that waits. Goods paid for later go to packing at once, others wait for the money. */
export async function consent(order: Order, yes: boolean, userId: number): Promise<void> {
  if (order.status !== 'held') throw new Error('To zamówienie nie czeka na zgodę.');
  if (!yes) {
    await moveOrder(order, 'cancelled', userId);
    return;
  }
  const later = ['cod', 'credit'].includes(order.payment) || !dueOf(order);
  if (!(await moveOrder(order, later ? 'paid' : 'new', userId)) || later) return;
  const days = Math.max(1, Number(option<Record<string, any>>('plugin_shop', {}).transfer_days) || 7);
  await run(
    "UPDATE {shop_orders} SET expires_at = ? WHERE id = ? AND status = 'new'",
    new Date(Date.now() + days * 864e5).toISOString(),
    order.id,
  );
}

export const offerMark = (id: number): string => `${id}.${sign(`offer:${id}`)}`;
const offerTable = (offer: Quotation, code: string): string =>
  `<table width="100%" cellpadding="6" style="border-collapse:collapse">${offer.data.lines.map((line) => `<tr><td>${escapeHtml(line.name)}</td><td style="text-align:right">${line.quantity} × ${escapeHtml(money(line.price, 'PLN', code))}</td><td style="text-align:right"><strong>${escapeHtml(money(line.price * line.quantity, 'PLN', code))}</strong></td></tr>`).join('')}<tr><td colspan="2">${escapeHtml(t('Razem'))}</td><td style="text-align:right"><strong>${escapeHtml(
    money(
      offer.data.lines.reduce((all_, line) => all_ + line.price * line.quantity, 0),
      'PLN',
      code,
    ),
  )}</strong></td></tr></table>`;
/** Sends an offer with a link that fills the basket at the agreed prices. */
export async function sendOffer(id: number, prices: number[], validTo: string, answer: string): Promise<void> {
  const offer = await findQuotation(id);
  if (!offer || !['asked', 'sent'].includes(offer.status)) throw new Error('Tej oferty nie można już zmienić.');
  if (prices.length !== offer.data.lines.length || prices.some((price) => !Number.isInteger(price) || price < 1))
    throw new Error('Wpisz cenę każdego produktu.');
  if (!/^\d{4}-\d\d-\d\d$/.test(validTo) || validTo < today()) throw new Error('Podaj dzień, do którego oferta jest ważna.');
  const data: OfferData = {
    ...offer.data,
    answer: answer.trim().slice(0, 3000),
    lines: offer.data.lines.map((line, index) => ({ ...line, price: prices[index] })),
  };
  // The prices stay also when the letter fails, so nobody types them again.
  await run('UPDATE {shop_offers} SET data = ?, valid_to = ? WHERE id = ?', JSON.stringify(data), validTo, id);
  const code = data.language || mainLanguage();
  await withLanguage(code, true, () =>
    sendMail({
      to: offer.email,
      subject: t('Oferta: {site}', { site: option('site_title') }),
      html: `${data.answer ? `<p>${escapeHtml(data.answer).replace(/\n/g, '<br>')}</p>` : ''}${offerTable({ ...offer, data }, code)}<p>${escapeHtml(t('Oferta jest ważna do {date}.', { date: validTo }))}</p><p><a href="${escapeHtml(siteUrl(`/pressa/shop/offer?take=${offerMark(id)}`))}">${escapeHtml(t('Zamawiam na tych warunkach'))}</a></p>`,
    }),
  ).catch((error) => {
    console.error('[shop]', error.message);
    throw new Error('Ceny są zapisane, ale wiadomość z ofertą nie wyszła. Sprawdź ustawienia poczty i wyślij ją jeszcze raz.');
  });
  await run("UPDATE {shop_offers} SET status = 'sent' WHERE id = ? AND status = 'asked'", id);
}
/** A form under the basket that asks for a price instead of ordering. */
export const askOfferHtml = (settings: Record<string, any>): string =>
  settings.quotes
    ? `<details class="shop-ask-offer"><summary>${say('Poproś o wycenę')}</summary><form method="post" action="/pressa/shop/quote" class="shop-checkout">${currentVisit()?.user ? '' : `<label>${say('E-mail')}<input type="email" name="email" required maxlength="190" autocomplete="email"></label>`}<div class="shop-two"><label>${say('Imię i nazwisko')}<input name="name" required maxlength="200" autocomplete="name" value="${escapeHtml(currentVisit()?.user?.name ?? '')}"></label><label>${say('Firma')}<input name="company" maxlength="200" autocomplete="organization" value="${escapeHtml(currentClient()?.firm.name ?? '')}"></label></div><label>${say('Telefon')}<input type="tel" name="phone" maxlength="40" autocomplete="tel"></label><label>${say('Czego potrzebujesz')}<textarea name="message" rows="3" maxlength="3000"></textarea></label>${trapHtml('quote')}<p><button class="ghost">${say('Wyślij prośbę')}</button></p></form></details>`
    : '';

export function addFirmRoutes(
  api: PluginApi,
  tools: {
    go: (to: string, cookies?: string[]) => Response;
    backTo: (context: RequestContext) => string;
    page: (name: 'cart_page' | 'firm_page') => Promise<string>;
  },
): void {
  const { go, backTo, page } = tools;
  const settings = api.settings;
  /** Questions to registers are answered to people at the checkout, not to programs collecting data. */
  const spare = async (kind: string, address: string, most: number): Promise<boolean> => {
    const ref = visitorKey(`shop-${kind}`, address);
    if ((await api.records.count('lookup', { ref, since: new Date(Date.now() - 36e5).toISOString() })) >= most) return false;
    await api.records.add('lookup', {}, ref);
    return true;
  };
  api.addRoute('town', async ({ url }) =>
    Response.json(await townsOf(url.searchParams.get('code') ?? ''), { headers: { 'cache-control': 'public, max-age=86400' } }),
  );
  api.addRoute('nip', async ({ url, address }) => {
    if (settings().nip_lookup === false || !(await spare('nip', address, 20))) return Response.json(null, { status: 429 });
    return Response.json(await firmOf(url.searchParams.get('n') ?? '').catch(() => null), {
      headers: { 'cache-control': 'private, max-age=600' },
    });
  });
  api.addRoute('quick', async (context) => {
    const { request, user } = context;
    if (request.method !== 'POST') return go('/');
    const { found, missing } = await findCodes(readCodes(String((await request.formData()).get('codes') ?? '')), !!user);
    const cookies = found.length
      ? await changeCart(request, user, (data) => found.reduce<CartData>((all_, one) => putInto(all_, one.item, one.quantity), data))
      : [];
    return go(
      missing.length ? `${backTo(context)}?${new URLSearchParams({ missing: missing.join(', ').slice(0, 900) })}` : await page('cart_page'),
      cookies,
    );
  });
  api.addRoute('consent', async ({ request, user }) => {
    if (request.method !== 'POST' || !user) return go('/');
    const form = await request.formData();
    const [client, order] = [await clientOf(user.id), await findOrder(Number(form.get('order')))];
    if (!client?.member.approver || !order || order.firm_id !== client.firm.id) return errorResponse(403, { request });
    await consent(order, form.has('yes'), user.id).catch((error) => console.error('[shop]', error.message));
    return go(await page('firm_page'));
  });
  api.addRoute('firm', async () => go(await page('firm_page')));
  api.addRoute('quote', async (context) => {
    const { request, user, address } = context;
    if (request.method !== 'POST' || !settings().quotes) return go('/');
    const form = await request.formData();
    const read = (name: string, most = 200): string =>
      String(form.get(name) ?? '')
        .trim()
        .slice(0, most);
    const email = (user?.email ?? read('email', 190)).toLowerCase();
    const cart = await openCart(request, user);
    const { lines } = await fullLines(cart?.data ?? { lines: [] });
    if (
      judge('quote', (name) => read(name, 500)) !== 'human' ||
      !EMAIL.test(email) ||
      !read('name') ||
      !lines.length ||
      !(await spare('quote', address, 10))
    )
      return go(`${backTo(context)}?quote=no`);
    const code = isLanguage(language()) ? language() : mainLanguage();
    const data: OfferData = {
      name: read('name'),
      company: read('company'),
      phone: read('phone', 40),
      message: read('message', 3000),
      language: code,
      lines: lines.map((line) => ({
        item: line.item.id,
        name: nameOf(line),
        quantity: line.quantity,
        usual: line.price.now,
        price: line.price.now,
      })),
    };
    const id = await insert('shop_offers', {
      email,
      user_id: user?.id ?? null,
      status: 'asked',
      data: JSON.stringify(data),
      valid_to: '',
      created_at: now(),
    });
    const to = settings().notify || option('admin_email');
    if (to)
      await withLanguage(mainLanguage(), true, () =>
        sendMail({
          to,
          replyTo: email,
          subject: t('Prośba o wycenę: {name}', { name: data.company || data.name }),
          html: `<p>${escapeHtml(data.message).replace(/\n/g, '<br>')}</p><p><a href="${siteUrl(`/admin/x/shop/offers?id=${id}`)}">${escapeHtml(t('Otwórz w panelu'))}</a></p>`,
        }),
      ).catch((error) => console.error('[shop]', error.message));
    return go(`${backTo(context)}?quote=ok`);
  });
  api.addRoute('offer', async ({ request, url, user }) => {
    const [id, mark = ''] = (url.searchParams.get('take') ?? '').split('.');
    const offer = signedEquals(`offer:${id}`, mark) ? await findQuotation(Number(id)) : null;
    if (offer?.status !== 'sent' || offer.valid_to < today())
      return errorResponse(410, { request, title: t('Ta oferta nie jest już ważna') });
    return go(
      await page('cart_page'),
      await changeCart(request, user, (data) => ({
        ...data,
        code: undefined,
        offer: offer.id,
        lines: offer.data.lines.map((line) => ({ item: line.item, quantity: line.quantity })),
      })),
    );
  });
}
export const quoteSaid = (): string => {
  const said = currentVisit()?.url.searchParams.get('quote');
  return said === 'ok'
    ? `<p class="shop-message is-ok" role="status">${say('Dziękujemy. Odpowiemy e-mailem z ceną.')}</p>`
    : said
      ? `<p class="shop-message" role="alert">${say('Nie udało się wysłać prośby. Sprawdź pola i spróbuj za chwilę.')}</p>`
      : '';
};
