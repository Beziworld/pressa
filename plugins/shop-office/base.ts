import { all, count, get, now, run } from '@/core/db';
import { secret } from '@/core/fields';
import { t } from '@/core/i18n';
import { setStock } from '../shop/catalog';
import { askService, itemsByCode, linkOf, pushStock, queue, Refused, workLinks, type Link } from '../shop/links';
import { hasLots } from '../shop/lots';
import { dueOf, findOrder, linesOf, moveOrder, setTracking } from '../shop/orders';

type Settings = Record<string, any>;
const NAME = 'BaseLinker';
export const TARGET = 'baselinker';
/** Asks for one method. The service says no with a good status and `ERROR` inside. */
export async function ask(settings: Settings, method: string, parameters: object = {}): Promise<any> {
  const token = secret(settings.base_token).trim();
  if (!token) throw new Refused('Wpisz klucz do BaseLinkera.');
  const { data } = await askService(NAME, 'https://api.baselinker.com/connector.php', {
    method: 'POST',
    headers: { 'X-BLToken': token },
    body: new URLSearchParams({ method, parameters: JSON.stringify(parameters) }),
  });
  if (data?.status === 'SUCCESS') return data;
  const code = String(data?.error_code ?? '');
  const reason = t('{name} odpowiada: {reason}', { name: NAME, reason: `${code} ${data?.error_message ?? ''}`.trim().slice(0, 300) });
  // Too many questions and faults of the service pass with time.
  throw !code || /LIMIT|BLOCKED|TOKEN|INTERNAL|TIMEOUT/i.test(code) ? new Error(reason) : new Refused(reason);
}
export interface Lists {
  statuses: { id: string; name: string }[];
  inventories: { id: string; name: string }[];
  warehouses: { id: string; name: string }[];
  /** Sources of orders made by hand there; the only ones an order from outside may name. */ sources?: { id: string; name: string }[];
}
/** What the owner chooses from in the settings. */
export async function lists(settings: Settings): Promise<Lists> {
  const [statuses, inventories, warehouses, sources] = await Promise.all([
    ask(settings, 'getOrderStatusList'),
    ask(settings, 'getInventories'),
    ask(settings, 'getInventoryWarehouses'),
    ask(settings, 'getOrderSources'),
  ]);
  return {
    statuses: (statuses.statuses ?? []).map((one: any) => ({ id: String(one.id), name: String(one.name) })),
    inventories: (inventories.inventories ?? []).map((one: any) => ({ id: String(one.inventory_id), name: String(one.name) })),
    warehouses: (warehouses.warehouses ?? [])
      .filter((one: any) => one.warehouse_type === 'bl')
      .map((one: any) => ({ id: `bl_${one.warehouse_id}`, name: String(one.name) })),
    sources: Object.entries<string>(sources.sources?.personal ?? {})
      .filter(([id]) => Number(id))
      .map(([id, name]) => ({ id, name: String(name) })),
  };
}
const taxOf = (rate: string): number =>
  rate === 'zw' ? -1 : rate === 'np' ? -0.02 : rate === 'wdt' ? 0 : Number(rate.includes(':') ? rate.split(':')[1] : rate) || 0;
const cut = (value: string, most: number): string => value.slice(0, most);

async function sendOrder(settings: Settings, link: Link, again: boolean): Promise<string> {
  const order = await findOrder(link.ref);
  if (!order) throw new Refused('Nie ma takiego zamówienia.');
  // An order cancelled before it has left has nothing to do there.
  if (order.status === 'cancelled') return '-';
  const { data } = order;
  if (again) {
    // Orders carry the number of the shop in the first extra field, so an interrupted sending can be recognised.
    const since = Math.floor(Date.parse(order.created_at) / 1000) - 60;
    const found = await ask(settings, 'getOrders', { date_from: since, get_unconfirmed_orders: true, filter_email: order.email });
    const same = (found.orders ?? []).find((one: any) => one.extra_field_1 === order.number);
    if (same) return String(same.order_id);
  }
  const rows = await linesOf(order.id);
  const known = new Map(
    (
      await all<{ id: number; ean: string; weight: number; outside_id: string | null }>(
        `SELECT i.id, i.ean, i.weight, l.outside_id FROM {shop_items} i LEFT JOIN {shop_links} l ON l.target = ? AND l.kind = 'item' AND l.ref = i.id WHERE i.id IN (${rows.map((line) => Number(line.item_id ?? 0)).join(', ') || '0'})`,
        TARGET,
      )
    ).map((row) => [Number(row.id), { ean: row.ean ?? '', weight: Number(row.weight) || 0, outside: row.outside_id ?? '' }]),
  );
  const lines = rows.map((line) => ({
    storage: 'db',
    storage_id: 0,
    product_id: '',
    variant_id: 0,
    name: line.name,
    sku: line.sku,
    ean: known.get(Number(line.item_id))?.ean ?? '',
    attributes: (JSON.parse(line.custom ?? '[]') as { label: string; value: string }[])
      .map((one) => `${one.label}: ${one.value}`)
      .join(', '),
    tax_rate: taxOf(line.rate),
    quantity: Number(line.quantity),
    // The shop counts in grams, BaseLinker in kilograms.
    weight: (known.get(Number(line.item_id))?.weight ?? 0) / 1000,
    item: line.item_id,
    total: Number(line.total),
  }));
  const cod = order.payment === 'cod' && !order.paid_at;
  // The amount to collect is the sum of the prices there, so what a gift card has paid lowers each of them alike.
  const whole = lines.reduce((sum, line) => sum + line.total, Number(order.shipping_total));
  const collect = cod ? whole - Number(order.voucher_total) : whole;
  const priceOf = (line: { total: number; quantity: number }): number =>
    Math.floor((whole ? Math.floor((line.total * collect) / whole) : 0) / line.quantity);
  const products = lines.map(({ item, total, ...line }) => ({
    ...line,
    product_id: known.get(Number(item))?.outside ?? '',
    price_brutto: priceOf({ total, quantity: line.quantity }) / 100,
  }));
  // A price that does not divide evenly leaves some grosze, which go with the delivery so the sum stays true.
  const delivery = lines.reduce((left, line) => left - priceOf(line) * line.quantity, collect);
  const to = data.delivery ?? data.address;
  const made = await ask(settings, 'addOrder', {
    order_status_id: Number(settings.base_status) || 0,
    ...(Number(settings.base_source) ? { custom_source_id: Number(settings.base_source) } : {}),
    date_add: Math.floor(Date.parse(order.created_at) / 1000),
    currency: order.currency,
    payment_method: cut(data.paymentName, 30),
    payment_method_cod: cod,
    paid: !!order.paid_at || !dueOf(order),
    user_comments: cut(data.note, 510),
    admin_comments: cut(
      order.voucher_total
        ? [
            t('Zapłacono kartą podarunkową: {amount} zł.', { amount: (order.voucher_total / 100).toFixed(2) }),
            cod ? t('Ceny są już o tę kwotę niższe.') : '',
          ]
            .filter(Boolean)
            .join(' ')
        : '',
      200,
    ),
    email: order.email,
    phone: data.phone,
    user_login: cut(data.market?.login ?? '', 30),
    delivery_method: cut(data.shippingName, 30),
    delivery_price: delivery / 100,
    delivery_fullname: cut(to.name, 156),
    delivery_company: data.delivery ? '' : cut(data.company, 156),
    delivery_address: cut(to.street, 156),
    delivery_postcode: to.postcode,
    delivery_city: cut(to.city, 100),
    delivery_state: '',
    delivery_country_code: to.country,
    delivery_point_id: cut(data.point?.code ?? '', 40),
    delivery_point_name: cut(data.point?.name ?? '', 100),
    delivery_point_address: cut(data.point?.address ?? '', 100),
    delivery_point_postcode: '',
    delivery_point_city: '',
    invoice_fullname: data.address.name,
    invoice_company: data.company,
    invoice_nip: data.nip,
    invoice_address: data.address.street,
    invoice_postcode: cut(data.address.postcode, 20),
    invoice_city: cut(data.address.city, 100),
    invoice_state: '',
    invoice_country_code: data.address.country,
    want_invoice: !!data.company,
    extra_field_1: cut(order.number, 50),
    extra_field_2: data.market ? cut(`${data.market.name} ${data.market.id}`, 50) : '',
    products,
  });
  return String(made.order_id);
}
/** Orders to be packed go there once; those from before the connection stay. */
export async function sendOrders(settings: Settings, since: string): Promise<number> {
  for (const { id } of await all<{ id: number }>(
    "SELECT o.id FROM {shop_orders} o WHERE o.status IN ('paid', 'packing') AND o.created_at >= ? AND NOT EXISTS (SELECT 1 FROM {shop_links} l WHERE l.target = ? AND l.kind = 'order' AND l.ref = o.id) ORDER BY o.id LIMIT 200",
    since,
    TARGET,
  ))
    await queue(TARGET, 'order', Number(id));
  return workLinks(TARGET, 'order', (link, again) => sendOrder(settings, link, again));
}
/** Tells about orders cancelled here after they had gone there. One that had left before its money went back stays as it is. */
export async function sendCancels(settings: Settings): Promise<number> {
  const status = Number(settings.base_cancel);
  if (!status) return 0;
  for (const row of await all<Link>(
    "SELECT l.ref, l.outside_id FROM {shop_links} l JOIN {shop_orders} o ON o.id = l.ref WHERE l.target = ? AND l.kind = 'order' AND l.status = 'done' AND l.outside_id <> '-' AND (o.status = 'cancelled' OR (o.status = 'refunded' AND NOT EXISTS (SELECT 1 FROM {shop_events} e WHERE e.order_id = o.id AND e.kind = 'status' AND (e.text = 'sent' OR e.text = 'done')))) AND NOT EXISTS (SELECT 1 FROM {shop_links} c WHERE c.target = l.target AND c.kind = 'cancel' AND c.ref = l.ref) ORDER BY l.id LIMIT 100",
    TARGET,
  ))
    await queue(TARGET, 'cancel', Number(row.ref), { outside_id: row.outside_id });
  return workLinks(TARGET, 'cancel', async (link) => {
    await ask(settings, 'setOrderStatus', { order_id: Number(link.outside_id), status_id: status });
    return link.outside_id;
  });
}
/** Takes over numbers of parcels made there, which also marks orders as sent. */
export async function bringParcels(settings: Settings): Promise<number> {
  let moved = 0;
  for (const link of await all<Link>(
    "SELECT l.* FROM {shop_links} l JOIN {shop_orders} o ON o.id = l.ref WHERE l.target = ? AND l.kind = 'order' AND l.status = 'done' AND l.outside_id <> '-' AND o.status IN ('paid', 'packing') AND l.next_at <= ? ORDER BY l.next_at LIMIT 40",
    TARGET,
    now(),
  )) {
    const found = await ask(settings, 'getOrderPackages', { order_id: Number(link.outside_id) });
    await run('UPDATE {shop_links} SET next_at = ? WHERE id = ?', new Date(Date.now() + 20 * 6e4).toISOString(), link.id);
    const parcels = (found.packages ?? []).filter(
      (one: any) => one.courier_package_nr && !one.is_return && ![10].includes(Number(one.tracking_status)),
    );
    const order = parcels.length ? await findOrder(link.ref) : null;
    if (!order) continue;
    await setTracking(
      order,
      parcels
        .map((one: any) => (/^https:\/\/[^\s"'<>]+$/.test(one.tracking_url ?? '') ? one.tracking_url : one.courier_package_nr))
        .join(' '),
    );
    if (await moveOrder((await findOrder(order.id))!, 'sent', null)) moved++;
  }
  return moved;
}

/** Finds products there with the same codes as here. */
export async function matchItems(settings: Settings): Promise<number> {
  const inventory = Number(settings.base_inventory);
  if (!inventory) throw new Refused('Wybierz katalog w BaseLinkerze.');
  const found: { id: string; sku: string }[] = [];
  for (let page = 1; page < 200; page++) {
    const { products = {} } = await ask(settings, 'getInventoryProductsList', { inventory_id: inventory, page, include_variants: true });
    const part = Object.values<any>(products);
    found.push(...part.filter((one) => one.sku).map((one) => ({ id: String(one.id), sku: String(one.sku) })));
    if (part.length < 1000) break;
  }
  const items = await itemsByCode(found.map((one) => one.sku));
  let fresh = 0;
  for (const { id, sku } of found) {
    const item = items.get(sku.trim().toLowerCase());
    if (item && !(await linkOf(TARGET, 'item', item.id))) {
      await queue(TARGET, 'item', item.id, { outside_id: id, status: 'done' });
      fresh++;
    }
  }
  return fresh;
}
export const sendStock = (settings: Settings): Promise<number> =>
  pushStock(
    TARGET,
    'item',
    0,
    async (links) => {
      const { warnings } = await ask(settings, 'updateInventoryProductsStock', {
        inventory_id: Number(settings.base_inventory),
        products: Object.fromEntries(links.map((link) => [link.outside_id, { [String(settings.base_warehouse)]: link.stock }])),
      });
      const wrong = new Set(Object.keys(warnings ?? {}));
      for (const link of links)
        if (wrong.has(link.outside_id))
          await run(
            'UPDATE {shop_links} SET note = ?, next_at = ? WHERE id = ?',
            String(warnings[link.outside_id]).slice(0, 480),
            new Date(Date.now() + 36e5).toISOString(),
            link.id,
          );
      return links.filter((link) => !wrong.has(link.outside_id)).map((link) => link.id);
    },
    500,
    5000,
  );
/** Takes stock over from there. It waits while an order of the shop has not got there yet, because the number would be too high. */
export async function bringStock(settings: Settings): Promise<number> {
  const busy = async (): Promise<boolean> =>
    (await count("SELECT COUNT(*) FROM {shop_links} WHERE target = ? AND kind = 'order' AND status <> 'done'", TARGET)) > 0;
  if (await busy()) return 0;
  const newest = async (): Promise<number> => Number((await get('SELECT COALESCE(MAX(id), 0) AS id FROM {shop_moves}'))!.id);
  const before = await newest();
  const stock = new Map<string, number>();
  const add = (id: string, places: Record<string, number> = {}, kept: Record<string, number> = {}): void => {
    const place = String(settings.base_warehouse);
    if (place in places) stock.set(id, Math.max(0, Math.trunc(Number(places[place]) || 0) - Math.trunc(Number(kept?.[place]) || 0)));
  };
  for (let page = 1; page < 200; page++) {
    const { products = {} } = await ask(settings, 'getInventoryProductsStock', { inventory_id: Number(settings.base_inventory), page });
    const part = Object.values<any>(products);
    for (const one of part) {
      add(String(one.product_id), one.stock, one.reservations);
      for (const [id, places] of Object.entries<any>(one.variants ?? {})) add(id, places, one.variant_reservations?.[id]);
    }
    if (part.length < 1000) break;
  }
  // Something sold in the meantime makes the numbers old; the next turn brings them.
  if ((await newest()) !== before) return 0;
  let changed = 0;
  for (const row of await all<{ ref: number; outside_id: string; stock: number | null }>(
    "SELECT l.ref, l.outside_id, i.stock FROM {shop_links} l JOIN {shop_items} i ON i.id = l.ref WHERE l.target = ? AND l.kind = 'item'",
    TARGET,
  )) {
    const next = stock.get(row.outside_id);
    if (next === undefined || next === (row.stock === null ? null : Number(row.stock)) || (await hasLots(Number(row.ref)))) continue;
    await setStock(Number(row.ref), next, 'outside', null).then(
      () => {
        changed++;
      },
      () => undefined,
    );
  }
  return changed;
}
