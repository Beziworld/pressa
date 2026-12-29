import { all } from '@/core/db';
import type { PluginApi } from '@/core/plugins';
import { findPost, meta } from '@/core/posts';
import { can, type User } from '@/core/users';
import { findItem, priceOf, setStock, today, TYPE, type Item } from './catalog';
import { ordersWhere } from './hand';
import { hasLots } from './lots';
import { toCents } from './money';
import { eventsOf, findOrder, linesOf, moveOrder, NEXT, ORDER_STATUS, setTracking, type Order, type OrderStatus } from './orders';
import { applyPrices } from './prices';
import { isDay, report } from './reports';

const PAGE = 50;
const string = (description: string) => ({ type: 'string', description });
const number = (description: string) => ({ type: 'integer', description });
const amount = (cents: number): number => Number(cents) / 100;
const paged = (total: number, page: unknown) => {
  const pages = Math.ceil(total / PAGE);
  const here = Math.min(Math.max(1, Number(page) || 1), Math.max(1, pages));
  return { total, page: here, pages };
};
const day = (value: unknown): string => {
  if (value === undefined || value === '') return '';
  if (!isDay(String(value))) throw new Error('Data jest nieprawidłowa.');
  return String(value);
};
/** What everybody who may see sales sees of an order. Who bought is told only to those who work with orders. */
const brief = (order: Order, user: User) => ({
  id: Number(order.id),
  number: order.number,
  status: order.status,
  placed_at: order.created_at,
  paid_at: order.paid_at,
  total: amount(order.total),
  currency: order.currency,
  ...(can(user, 'shop_orders') ? { customer: order.data.company || order.data.address.name } : {}),
});
const goods = (item: Item, title: string, status: string) => {
  const price = priceOf(item);
  return {
    item: Number(item.id),
    product: Number(item.post_id),
    title,
    variant: item.name,
    sku: item.sku,
    published: status === 'publish',
    price: amount(price.now),
    regular_price: amount(price.regular),
    sale_price: item.sale_price === null ? null : amount(item.sale_price),
    ...(item.sale_from ? { sale_from: item.sale_from } : {}),
    ...(item.sale_to ? { sale_to: item.sale_to } : {}),
    // Without a number nobody counts the pieces and the product never runs out.
    stock: item.stock === null ? null : Number(item.stock),
    low_stock: Number(item.low_stock),
  };
};
async function chosen(id: unknown): Promise<{ item: Item; title: string; status: string }> {
  const item = await findItem(Number(id));
  const post = item?.active ? await findPost(item.post_id) : null;
  if (!item || !post || post.status === 'trash') throw new Error('Nie ma takiego produktu.');
  return { item, title: post.title, status: post.status };
}
async function order(id: unknown): Promise<Order> {
  const found = await findOrder(Number(id));
  if (!found) throw new Error('Nie ma takiego zamówienia.');
  return found;
}
/** Changes the state on the way the screen of orders goes, so the letters, the stock and the history follow. */
async function move(one: Order, status: OrderStatus, user: User, reason = ''): Promise<object> {
  if (!(await moveOrder(one, status, user.id, reason)))
    throw new Error('Ktoś zmienił ten stan przed chwilą. Sprawdź zamówienie jeszcze raz.');
  return { id: Number(one.id), number: one.number, status, before: one.status };
}

/** Orders, products and sales for assistants, each with the right of the screen that shows the same. */
export function addTools(api: PluginApi): void {
  const sees = (user: User): boolean => can(user, 'shop_orders') || can(user, 'shop_reports');
  api.addTool({
    name: 'orders',
    title: 'List orders',
    description:
      'Newest orders of the shop, 50 on a page. Statuses: held waits for a consent in the company, new waits for payment, paid is to be packed, then packing, sent, done, cancelled and refunded. Customers are named only for accounts with the right to orders.',
    input: {
      properties: {
        status: { type: 'string', enum: Object.keys(ORDER_STATUS) },
        from: string('First day, as in 2026-01-31'),
        to: string('Last day, as in 2026-01-31'),
        search: string('Number of an order, name, company, e-mail or tracking number; only with the right to orders'),
        page: number('Page, from 1'),
      },
    },
    allowed: sees,
    run: async (args, access) => {
      const user = access.user!;
      // Looking for an address would tell that it has bought something here.
      if (args.search && !can(user, 'shop_orders')) throw new Error('Nie masz uprawnień do tej operacji.');
      const params = new URLSearchParams({ status: args.status ?? '', from: day(args.from), to: day(args.to), q: args.search ?? '' });
      const { where, values } = ordersWhere(params);
      const [{ n }] = await all<{ n: number }>(`SELECT COUNT(*) AS n FROM {shop_orders} WHERE ${where}`, ...values);
      const place = paged(Number(n), args.page);
      const rows = await all<{ id: number }>(
        `SELECT id FROM {shop_orders} WHERE ${where} ORDER BY id DESC LIMIT ${PAGE} OFFSET ${(place.page - 1) * PAGE}`,
        ...values,
      );
      const orders = await Promise.all(rows.map(({ id }) => findOrder(id)));
      return { ...place, orders: orders.flatMap((one) => (one ? [brief(one, user)] : [])) };
    },
  });
  api.addTool({
    name: 'order',
    title: 'Read an order',
    description:
      'One order with everything bought and the statuses it may go to next. The address, e-mail, phone, note, tracking number and history are given only to accounts with the right to orders.',
    input: { properties: { id: number('Number id of the order, as given by the list') }, required: ['id'] },
    allowed: sees,
    run: async (args, access) => {
      const user = access.user!;
      const one = await order(args.id);
      const { data } = one;
      const works = can(user, 'shop_orders');
      return {
        ...brief(one, user),
        may_become: NEXT[one.status],
        goods: amount(one.items_total),
        discount: amount(one.discount_total),
        shipping: amount(one.shipping_total),
        gift_card: amount(one.voucher_total ?? 0),
        payment: data.paymentName || one.payment,
        delivery: data.shippingName,
        country: (data.delivery ?? data.address).country,
        lines: (await linesOf(one.id)).map((line) => ({
          item: line.item_id === null ? null : Number(line.item_id),
          name: line.name,
          sku: line.sku,
          quantity: Number(line.quantity),
          price: amount(line.price),
          total: amount(line.total),
        })),
        ...(works
          ? {
              email: one.email,
              phone: data.phone,
              nip: data.nip,
              address: data.address,
              ...(data.delivery ? { delivery_address: data.delivery } : {}),
              customer_note: data.note,
              tracking: data.tracking ?? '',
              history: (await eventsOf(one.id)).map(({ kind, text, created_at }) => ({ kind, text, at: created_at })),
            }
          : {}),
      };
    },
  });
  api.addTool({
    name: 'products',
    title: 'List products with stock and prices',
    description:
      'Things on sale with their price and number of pieces, 50 on a page. A product with variants gives one row for each. Use the number in "item" to change the stock or the price. Stock null means that nobody counts the pieces.',
    input: {
      properties: {
        search: string('Part of the title, of the variant or of the code'),
        stock: { type: 'string', enum: ['low', 'out'], description: 'Only what runs low, or only what is gone' },
        page: number('Page, from 1'),
      },
    },
    allowed: (user) => can(user, 'shop_stock'),
    run: async (args) => {
      const parts = ["i.active = 1 AND p.type = ? AND p.status <> 'trash'"];
      const values: (string | number)[] = [TYPE];
      const search = String(args.search ?? '')
        .trim()
        .slice(0, 100)
        .toLowerCase();
      if (search) {
        const like = `%${search.replace(/[%_!]/g, '!$&')}%`;
        parts.push("(LOWER(p.title) LIKE ? ESCAPE '!' OR LOWER(i.name) LIKE ? ESCAPE '!' OR LOWER(i.sku) LIKE ? ESCAPE '!')");
        values.push(like, like, like);
      }
      if (args.stock === 'out') parts.push('i.stock IS NOT NULL AND i.stock <= 0');
      if (args.stock === 'low') parts.push('i.stock IS NOT NULL AND i.stock <= i.low_stock');
      const from = `FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id WHERE ${parts.join(' AND ')}`;
      const [{ n }] = await all<{ n: number }>(`SELECT COUNT(*) AS n ${from}`, ...values);
      const place = paged(Number(n), args.page);
      const rows = await all<Item & { title: string; status: string }>(
        `SELECT i.*, p.title, p.status ${from} ORDER BY p.title, i.position, i.id LIMIT ${PAGE} OFFSET ${(place.page - 1) * PAGE}`,
        ...values,
      );
      return { ...place, currency: 'PLN', products: rows.map((row) => goods(row, row.title, row.status)) };
    },
  });
  api.addTool({
    name: 'sales',
    title: 'Sales in a stretch of days',
    description:
      'Orders paid for, turnover, tax, money given back, margin, best selling products and ways of paying between two days, both included. Without dates the last 30 days.',
    input: {
      properties: {
        from: string('First day, as in 2026-01-31'),
        to: string('Last day, as in 2026-01-31'),
        most: number('How many products to give, 10 when left out and 100 at most'),
        by_day: { type: 'boolean', description: 'Adds the numbers of every day' },
      },
    },
    allowed: (user) => can(user, 'shop_reports'),
    run: async (args) => {
      const to = day(args.to) || today();
      const from = day(args.from) || new Date(Date.parse(`${to}T12:00:00Z`) - 29 * 864e5).toISOString().slice(0, 10);
      if (from > to || Date.parse(to) - Date.parse(from) > 366 * 864e5) throw new Error('Podaj okres nie dłuższy niż rok.');
      const found = await report(from, to);
      const most = Math.min(100, Math.max(1, args.most ?? 10));
      return {
        from,
        to,
        currency: 'PLN',
        orders: found.orders,
        pieces: found.pieces,
        turnover: amount(found.revenue),
        goods: amount(found.goods),
        shipping: amount(found.shipping),
        discounts: amount(found.discounts),
        tax: amount(found.tax),
        refunded: amount(found.refunded),
        orders_with_refunds: found.returns,
        // Pieces without a known cost are left out, and a margin of nothing would be read as a loss.
        margin: found.costed ? amount(found.margin) : null,
        new_customers: found.fresh,
        returning_customers: found.regular,
        products: found.products.slice(0, most).map((row) => ({
          name: row.name,
          pieces: row.pieces,
          turnover: amount(row.revenue),
          margin: row.margin === null ? null : amount(row.margin),
        })),
        payments: found.payments.map((row) => ({ name: row.name, orders: row.orders, turnover: amount(row.revenue) })),
        ...(args.by_day ? { days: found.days.map((row) => ({ day: row.day, orders: row.orders, turnover: amount(row.revenue) })) } : {}),
      };
    },
  });
  api.addTool({
    name: 'set_stock',
    title: 'Set the number of pieces',
    description:
      'Writes how many pieces of a thing there are now. Customers see it at once. Give in "seen" the number you read before, and the change is refused when somebody has bought or changed something since.',
    writes: true,
    input: {
      properties: {
        item: number('Number from the field "item" of the product'),
        stock: number('Pieces in stock, from 0'),
        seen: number('Pieces the product had when you read it'),
        reason: string('Why, for the history of the stock'),
      },
      required: ['item', 'stock'],
    },
    allowed: (user) => can(user, 'shop_stock'),
    run: async (args, access) => {
      const { item, title, status } = await chosen(args.item);
      if (args.stock < 0 || args.stock > 9_999_999) throw new Error('Podaj liczbę sztuk.');
      if (await hasLots(item.id)) throw new Error('Te sztuki są rozłożone na partie. Zmień liczbę przy partii, w historii produktu.');
      const seen = args.seen === undefined ? {} : { seen: Number(args.seen) };
      await setStock(item.id, args.stock, String(args.reason ?? '').trim() || 'hand', access.user!.id, seen);
      return goods((await findItem(item.id))!, title, status);
    },
  });
  api.addTool({
    name: 'set_price',
    title: 'Change a price',
    description:
      'Sets the regular or the promotional price of one thing, with tax, in the currency of the shop. Customers see it at once. The change lands on the screen of price changes, where a person can take it back. Zero as the promotional price ends the promotion.',
    writes: true,
    input: {
      properties: {
        item: number('Number from the field "item" of the product'),
        price: { type: 'number', description: 'New price, as in 49.99' },
        kind: { type: 'string', enum: ['regular', 'sale'], description: 'Which price; regular when left out' },
        from: string('First day of the promotion, as in 2026-01-31'),
        to: string('Last day of the promotion, as in 2026-01-31'),
      },
      required: ['item', 'price'],
    },
    allowed: (user) => can(user, 'shop_stock'),
    run: async (args, access) => {
      const { item, title, status } = await chosen(args.item);
      const cents = Math.round(args.price * 100);
      const sale = args.kind === 'sale';
      const [from, to] = [day(args.from), day(args.to)];
      if (!Number.isSafeInteger(cents) || cents < 0 || cents > 1e9 || (!cents && !sale)) throw new Error('Podaj poprawną cenę.');
      if (sale && cents >= item.price) throw new Error('Cena promocyjna musi być niższa od zwykłej.');
      if ((from && to && from > to) || (!sale && (from || to))) throw new Error('Data jest nieprawidłowa.');
      if ((from || to) && item.name) throw new Error('Dni promocji są wspólne dla wszystkich wariantów. Ustaw je w produkcie.');
      const fields = await meta(item.post_id);
      const own = item.name ? (fields.shop_variants ?? []).find((row: any) => String(row?.name ?? '').trim() === item.name) : null;
      if (own && toCents(own.price) === null) throw new Error('Ten wariant bierze cenę z produktu. Wpisz mu własną cenę w produkcie.');
      const { id } = await applyPrices(
        {
          category: 0,
          brand: '',
          how: sale && !cents ? 'clear' : 'set',
          by: cents,
          field: sale ? 'sale' : 'price',
          round: 'none',
          from,
          to,
          only: { post: Number(item.post_id), variant: item.name },
        },
        [title, item.name].filter(Boolean).join(', '),
        access.user!.id,
      );
      return { change: id, ...goods((await findItem(item.id))!, title, status) };
    },
  });
  api.addTool({
    name: 'set_status',
    title: 'Change the status of an order',
    description:
      'Moves an order on. The customer gets the same message as after a change made in the panel. "paid" says that the money has come, so use it only when it has. Money is given back only by a person in the panel.',
    writes: true,
    input: {
      properties: {
        id: number('Number id of the order'),
        status: { type: 'string', enum: ['paid', 'packing', 'sent', 'done'] },
        tracking: string('Tracking number of the parcel, told to the customer with "sent"'),
      },
      required: ['id', 'status'],
    },
    allowed: (user) => can(user, 'shop_orders'),
    run: async (args, access) => {
      const one = await order(args.id);
      if (!NEXT[one.status].includes(args.status)) throw new Error('Tego stanu nie można teraz ustawić.');
      // Written down first, because the message about sending carries it.
      if (args.tracking) await setTracking(one, args.tracking);
      return move((await findOrder(one.id))!, args.status, access.user!);
    },
  });
  api.addTool({
    name: 'cancel_order',
    title: 'Cancel an order',
    description:
      'Cancels an order for good and puts the pieces back in stock. The customer gets a message. Money already paid is not given back by this; a person does it in the panel.',
    writes: true,
    destructive: true,
    input: { properties: { id: number('Number id of the order'), reason: string('Why, for the history of the order') }, required: ['id'] },
    allowed: (user) => can(user, 'shop_orders'),
    run: async (args, access) =>
      move(
        await order(args.id),
        'cancelled',
        access.user!,
        String(args.reason ?? '')
          .trim()
          .slice(0, 500),
      ),
  });
}
