import { t } from '@/core/i18n';
import { option } from '@/core/options';
import { isActive } from '@/core/plugins';
import { gatewayOf } from '../shop/gateways';
import { toCents } from '../shop/money';
import { findOrder, fits, moveOrder, paymentsFor, placeOrder, type Order, type Payment } from '../shop/orders';
import { startPayment } from '../shop/payments';

/** Ways to pay for more photographs than the price holds. No courier comes here, so there is nobody to take cash. */
export const waysFor = async (amount: number): Promise<Payment[]> =>
  isActive('shop') && amount > 0
    ? (await paymentsFor(option('plugin_shop', {}), null, toCents)).filter(
        (way) => !['cod', 'credit'].includes(way.id) && fits(way, amount),
      )
    : [];
const found = async (ids: number[]): Promise<Order[]> =>
  isActive('shop') && ids.length ? (await Promise.all(ids.map((id) => findOrder(id)))).filter((order): order is Order => !!order) : [];
/** What has come for a gallery, less what was given back, and the order that still waits for its money. */
export async function moneyOf(ids: number[]): Promise<{ paid: number; waiting: Order | null; orders: Order[] }> {
  const orders = await found(ids);
  return {
    orders,
    paid: orders
      .filter((order) => order.paid_at && !['cancelled', 'refunded'].includes(order.status))
      .reduce((sum, order) => sum + Number(order.items_total), 0),
    waiting: orders.find((order) => order.status === 'new' && !order.paid_at) ?? null,
  };
}
export interface Charge {
  gallery: number;
  title: string;
  count: number;
  amount: number;
  way: string;
  name: string;
  email: string;
  language: string;
  rate: string;
  back: string;
  orders: number[];
}
/** Makes an order for the additional photographs and gives the address where to pay for it. */
export async function charge(input: Charge, keep: (order: number) => Promise<void>): Promise<string> {
  const way = (await waysFor(input.amount)).find((one) => one.id === input.way);
  if (!way) throw new Error('Wybierz sposób płatności.');
  const { waiting, orders } = await moneyOf(input.orders);
  let order = waiting?.payment === way.id && Number(waiting.items_total) === input.amount ? waiting : null;
  // Only one order may wait, so that nobody pays twice for the same photographs.
  if (waiting && !order) await moveOrder(waiting, 'cancelled', null);
  if (!order) {
    order = (
      await placeOrder({
        key: `proof:${input.gallery}:${orders.length}:${input.amount}:${way.id}`,
        email: input.email,
        userId: null,
        visitor: '',
        lines: [],
        loose: [
          {
            name: t('Dodatkowe zdjęcia ({count}): {title}', { count: input.count, title: input.title }).slice(0, 180),
            sku: '',
            quantity: 1,
            total: input.amount,
            rate: input.rate,
          },
        ],
        shipping: null,
        payment: way,
        currency: 'PLN',
        data: {
          address: { name: input.name, street: '', postcode: '', city: '', country: 'PL' },
          phone: '',
          company: '',
          nip: '',
          note: '',
          language: input.language,
          shippingName: '',
          paymentName: way.name,
          paymentText: way.text,
          extra: [],
          consents: [],
        },
      })
    ).order;
    await keep(order.id);
  }
  return order.status === 'new' && gatewayOf(way.id) ? startPayment(order, input.back) : input.back;
}
