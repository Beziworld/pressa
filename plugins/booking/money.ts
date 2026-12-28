import { run } from '@/core/db';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import { isActive } from '@/core/plugins';
import { siteUrl } from '@/core/render';
import { gatewayOf } from '../shop/gateways';
import { money, toCents } from '../shop/money';
import { addNote, findOrder, fits, orderUrl, paymentsFor, placeOrder, type Order, type Payment } from '../shop/orders';
import { paymentsOf, refundPayment, startPayment } from '../shop/payments';
import { pageOf } from '../shop/pages';
import { bookingsWhere, setStatus, type Booking } from './model';
import { local } from './time';

const shopSettings = (): Record<string, any> => option('plugin_shop', {});
/** Ways to pay for a booking. There is no courier to take the money. */
export const waysFor = async (amount: number): Promise<Payment[]> =>
  isActive('shop') && amount > 0
    ? (await paymentsFor(shopSettings(), null, toCents)).filter((way) => way.id !== 'cod' && way.id !== 'credit' && fits(way, amount))
    : [];
/** Makes an order of the shop for bookings and gives the address where to pay. Invoices, refunds and reports then work as for goods. */
export async function payFor(bookings: Booking[], due: number, wayId: string, page: string, rate: string): Promise<string> {
  const way = (await waysFor(due)).find((one) => one.id === wayId);
  if (!way) throw new Error('Wybierz sposób płatności.');
  const [first] = bookings;
  const { address } = first.data;
  const total = bookings.reduce((sum, one) => sum + one.price, 0);
  const zone = option('timezone');
  const part = due < total ? `${t('Zaliczka')}: ` : '';
  let left = due;
  const loose = bookings.map((one, index) => {
    const amount = index === bookings.length - 1 ? left : Math.round((due * one.price) / total);
    left -= amount;
    return {
      name: `${part}${one.data.title}${one.ticket ? `, ${one.ticket}` : ''}, ${local(one.start_at, zone).replace('T', ' ')}`,
      sku: '',
      quantity: 1,
      total: amount,
      rate,
    };
  });
  const { order, token } = await placeOrder({
    key: `booking:${first.make_key}`,
    email: first.email,
    userId: null,
    visitor: '',
    lines: [],
    loose,
    shipping: null,
    payment: way,
    currency: 'PLN',
    data: {
      address: {
        name: first.name,
        street: address?.street ?? '',
        postcode: address?.postcode ?? '',
        city: address?.city ?? '',
        country: 'PL',
      },
      phone: first.phone,
      company: address?.company ?? '',
      nip: address?.nip ?? '',
      note: first.data.note,
      language: first.data.language,
      shippingName: '',
      paymentName: way.name,
      paymentText: way.text,
      extra: [],
      consents: [],
      booking: { id: first.id, url: siteUrl(page) },
    },
  });
  // From now on the order says how long the time is kept.
  for (const one of bookings)
    await run("UPDATE {bk_bookings} SET order_id = ?, expires_at = NULL WHERE id = ? AND status = 'held'", order.id, one.id);
  if (order.status === 'cancelled') throw new Error('Czas na płatność minął. Zarezerwuj jeszcze raz.');
  const back = orderUrl((await pageOf(shopSettings(), 'checkout_page', first.data.language))?.path ?? '/', token);
  if (order.status !== 'new') {
    await followPayment(order);
    return siteUrl(page);
  }
  return gatewayOf(way.id)
    ? startPayment(order, siteUrl(page)).catch((error) => {
        console.error('[booking]', error);
        return back;
      })
    : back;
}
/** Goes with what happens to the order of a booking. */
export async function followPayment(order: Order): Promise<void> {
  const bookings = order.data.booking ? await bookingsWhere("order_id = ? AND status = 'held'", order.id) : [];
  for (const one of bookings) {
    if (['paid', 'packing', 'sent', 'done'].includes(order.status)) await setStatus(one, 'confirmed', 'paid');
    else if (order.status === 'cancelled') await setStatus(one, 'cancelled', 'unpaid');
  }
}
/** Gives back what was paid for one booking, once. Money that came outside of an operator has to be sent by a person. */
export async function refundFor(one: Booking): Promise<string> {
  const order = one.order_id ? await findOrder(one.order_id) : null;
  if (!order?.paid_at) return '';
  const all = await bookingsWhere('order_id = ? ORDER BY id', order.id);
  const total = all.reduce((sum, other) => sum + other.price, 0) || 1;
  const amount = Math.round((Number(order.total) * one.price) / total);
  const online = (await paymentsOf(order.id)).find((payment) => payment.status === 'paid' && payment.amount - payment.refunded >= amount);
  const text = money(amount, order.currency, one.data.language);
  if (!amount) return '';
  if (online)
    try {
      await refundPayment(online.id, amount, null);
      return text;
    } catch (error) {
      console.error('[booking]', (error as Error).message);
    }
  await addNote(order.id, t('Odwołana rezerwacja: zwróć klientowi {amount}.', { amount: text }), null);
  return text;
}
