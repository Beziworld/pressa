import { all } from '@/core/db';
import { today } from './catalog';
import { taxIn } from './money';

export interface Report {
  orders: number;
  pieces: number;
  /** Gross amounts in the smallest unit. */ revenue: number;
  goods: number;
  shipping: number;
  discounts: number;
  tax: number;
  /** Money given back and orders it came from. */ refunded: number;
  returns: number;
  /** Net goods less what they cost, counted only for pieces with a known cost. */ margin: number;
  costed: number;
  days: { day: string; revenue: number; orders: number }[];
  products: { name: string; pieces: number; revenue: number; margin: number | null }[];
  payments: { name: string; orders: number; revenue: number }[];
  fresh: number;
  regular: number;
  /** Sales taxed in other countries, for the quarterly OSS return. */
  abroad: { country: string; rate: string; net: number; tax: number }[];
}
/** States in which nothing is sold: not paid for, waiting for a consent, called off or with all the money given back. */
const UNSOLD = "'held', 'new', 'cancelled', 'refunded'";
/** Whether a text names a day of the calendar; the database refuses the thirty-first of February. */
export const isDay = (day: string): boolean =>
  /^(?!0000)\d{4}-\d\d-\d\d$/.test(day) &&
  !Number.isNaN(Date.parse(`${day}T12:00:00Z`)) &&
  new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) === day;
const dayAfter = (day: string): string => new Date(Date.parse(`${day}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
/** Sales between two days, both included, by the clock of the shop. Only what was really sold counts. */
export async function report(from: string, to: string): Promise<Report> {
  // Taken a day wider and cut by the local date below, because the database keeps universal time.
  const [first, last] = [
    new Date(Date.parse(`${from}T00:00:00Z`) - 864e5).toISOString(),
    new Date(Date.parse(`${to}T00:00:00Z`) + 2 * 864e5).toISOString(),
  ];
  const orders = (
    await all<any>(
      `SELECT id, email, total, shipping_total, discount_total, payment, data, created_at FROM {shop_orders} WHERE status NOT IN (${UNSOLD}) AND created_at >= ? AND created_at < ? ORDER BY id`,
      first,
      last,
    )
  )
    .map((order) => ({ ...order, id: Number(order.id), total: Number(order.total), day: today(new Date(order.created_at)) }))
    .filter(({ day, data }) => day >= from && day <= to && !JSON.parse(data).giving);
  const days = new Map<string, { day: string; revenue: number; orders: number }>();
  for (let day = from; day <= to && days.size < 800; day = dayAfter(day)) days.set(day, { day, revenue: 0, orders: 0 });
  const result: Report = {
    orders: orders.length,
    pieces: 0,
    revenue: 0,
    goods: 0,
    shipping: 0,
    discounts: 0,
    tax: 0,
    refunded: 0,
    returns: 0,
    margin: 0,
    costed: 0,
    days: [],
    products: [],
    payments: [],
    fresh: 0,
    regular: 0,
    abroad: [],
  };
  const abroad = new Map<string, { country: string; rate: string; net: number; tax: number }>();
  const note = (rate: string, gross: number): void => {
    if (!rate.includes(':')) return;
    const row = abroad.get(rate) ?? { country: rate.split(':')[0], rate: rate.split(':')[1], net: 0, tax: 0 };
    const tax = taxIn(gross, rate);
    row.net += gross - tax;
    row.tax += tax;
    abroad.set(rate, row);
  };
  const ways = new Map<string, { name: string; orders: number; revenue: number }>();
  for (const order of orders) {
    result.revenue += order.total;
    result.shipping += Number(order.shipping_total);
    result.discounts += Number(order.discount_total);
    const rate = JSON.parse(order.data).shippingRate ?? '23';
    result.tax += taxIn(Number(order.shipping_total), rate);
    note(rate, Number(order.shipping_total));
    const day = days.get(order.day);
    if (day) {
      day.revenue += order.total;
      day.orders++;
    }
    const way = ways.get(order.payment) ?? { name: (JSON.parse(order.data).paymentName as string) || order.payment, orders: 0, revenue: 0 };
    way.orders++;
    way.revenue += order.total;
    ways.set(order.payment, way);
  }
  const products = new Map<string, { name: string; pieces: number; revenue: number; margin: number; costed: boolean }>();
  for (let at = 0; at < orders.length; at += 500) {
    const ids = orders.slice(at, at + 500).map(({ id }) => id);
    for (const line of await all<any>(
      `SELECT post_id, name, quantity, total, rate, cost FROM {shop_lines} WHERE order_id IN (${ids.map(() => '?').join(', ')})`,
      ...ids,
    )) {
      const [quantity, total] = [Number(line.quantity), Number(line.total)];
      const tax = taxIn(total, line.rate);
      result.pieces += quantity;
      result.goods += total;
      result.tax += tax;
      note(line.rate, total);
      const key = String(line.post_id ?? line.name);
      const row = products.get(key) ?? { name: String(line.name).split(', ')[0], pieces: 0, revenue: 0, margin: 0, costed: false };
      row.pieces += quantity;
      row.revenue += total;
      if (line.cost !== null) {
        const gain = total - tax - Number(line.cost) * quantity;
        row.margin += gain;
        row.costed = true;
        result.margin += gain;
        result.costed += quantity;
      }
      products.set(key, row);
    }
  }
  const back = await all<any>(
    "SELECT r.amount, r.created_at, p.order_id FROM {shop_refunds} r JOIN {shop_payments} p ON p.id = r.payment_id WHERE r.status != 'failed' AND r.created_at >= ? AND r.created_at < ?",
    first,
    last,
  );
  const inside = back.filter((row) => {
    const day = today(new Date(row.created_at));
    return day >= from && day <= to;
  });
  result.refunded = inside.reduce((sum, row) => sum + Number(row.amount), 0);
  result.returns = new Set(inside.map((row) => row.order_id)).size;
  const emails = [...new Set(orders.map((order) => String(order.email).toLowerCase()))];
  const known = new Set<string>();
  for (let at = 0; at < emails.length; at += 500) {
    const part = emails.slice(at, at + 500);
    for (const row of await all<any>(
      `SELECT DISTINCT LOWER(email) AS email FROM {shop_orders} WHERE LOWER(email) IN (${part.map(() => '?').join(', ')}) AND id < ? AND status NOT IN (${UNSOLD})`,
      ...part,
      orders[0]?.id ?? 0,
    ))
      known.add(row.email);
  }
  result.regular = known.size;
  result.fresh = emails.length - known.size;
  result.days = [...days.values()];
  result.products = [...products.values()]
    .sort((a, b) => b.revenue - a.revenue)
    .map(({ costed, ...row }) => ({ ...row, margin: costed ? row.margin : null }));
  result.abroad = [...abroad.values()].sort((a, b) => a.country.localeCompare(b.country));
  result.payments = [...ways.values()].sort((a, b) => b.revenue - a.revenue);
  return result;
}
