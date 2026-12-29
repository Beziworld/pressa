import { language } from '@/core/i18n';
import { option } from '@/core/options';
import { isActive } from '@/core/plugins';
import { meta } from '@/core/posts';
import { currentVisit } from '@/core/visit';
import { openCart } from '../shop/cart';
import { originOf, shownItems, TYPE } from '../shop/catalog';
import { quoteCart } from '../shop/discounts';
import { priceNow } from '../shop/firms';
import { linesOf, orderByToken } from '../shop/orders';
import { pageOf } from '../shop/pages';

/** A thing in the form shared by Google and Meta. The number is the same one a purchase reported by the server has. */
export interface Thing {
  item_id: string;
  item_name: string;
  item_variant?: string;
  price: number;
  quantity: number;
}
export interface PageEvent {
  name: 'view_item' | 'view_cart' | 'begin_checkout' | 'purchase';
  params: { currency: string; value: number; items: Thing[]; transaction_id?: string; coupon?: string };
}
export interface Measured {
  event?: PageEvent;
  /** Everything that can be put into the basket on this page, by its number in the shop. */ things?: Record<string, Thing>;
}
const CURRENCY = 'PLN';
const thing = (item: { sku: string; post_id: number | null; name?: string; price: number }, title: string, quantity = 1): Thing => ({
  item_id: item.sku || String(item.post_id ?? ''),
  item_name: title,
  ...(item.name ? { item_variant: item.name } : {}),
  price: item.price / 100,
  quantity,
});

/** What the page being made says about shopping, or null when there is nothing to report. */
export async function shopping(): Promise<Measured | null> {
  const visit = currentVisit();
  const post = visit?.page?.context.query.post;
  if (!visit || !post || !isActive('shop')) return null;
  if (post.type === TYPE) {
    const origin = await originOf(post);
    const fields = await meta(origin.id);
    // Prices for signed-in people only stay between them and the shop.
    if (fields.shop_members && !visit.user) return null;
    const items = await shownItems(origin.id, fields);
    if (!items.length) return null;
    const things = Object.fromEntries(items.map((item) => [item.id, thing({ ...item, price: priceNow(item).now }, origin.title)]));
    const first = things[(items.find((item) => item.stock === null || item.stock > 0) ?? items[0]).id];
    return { event: { name: 'view_item', params: { currency: CURRENCY, value: first.price, items: [first] } }, things };
  }
  const settings = option('plugin_shop', {});
  const [cart, checkout] = [await pageOf(settings, 'cart_page', language()), await pageOf(settings, 'checkout_page', language())];
  const token = visit.url.searchParams.get('order');
  if (post.id === checkout?.post.id && token) {
    const order = await orderByToken(token);
    // An online payment that has not come yet is not a purchase; a transfer and cash follow later, away from the browser.
    if (!order || order.data.giving || !(order.paid_at || (['transfer', 'cod'].includes(order.payment) && order.status !== 'cancelled')))
      return null;
    const items = (await linesOf(order.id)).map((line) => thing({ ...line, name: '' }, line.name, line.quantity));
    return {
      event: {
        name: 'purchase',
        params: { transaction_id: String(order.number), currency: order.currency, value: order.total / 100, items },
      },
    };
  }
  const name = post.id === checkout?.post.id ? 'begin_checkout' : post.id === cart?.post.id ? 'view_cart' : null;
  if (!name || visit.url.searchParams.has('subscription')) return null;
  const quote = await quoteCart((await openCart(visit.request, visit.user))?.data ?? { lines: [] }, settings, visit.user?.id ?? null);
  if (!quote.lines.length) return null;
  const items = quote.lines.map((line) => thing({ ...line.item, price: line.price.now }, line.post.title, line.quantity));
  return { event: { name, params: { currency: CURRENCY, value: quote.total / 100, items } } };
}
