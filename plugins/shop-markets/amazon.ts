import { run } from '@/core/db';
import { secret } from '@/core/fields';
import { t } from '@/core/i18n';
import { carrierOf } from '../shop/carriers';
import { askService, pushStock, queue, Refused, workLinks } from '../shop/links';
import { toCents } from '../shop/money';
import { findOrder } from '../shop/orders';
import { dropOrder, numbersOf, queueSent, readKeys, saveKeys, takeOrder, tieOffers, type Sold } from './market';

type Settings = Record<string, any>;
interface Keys {
  access: string;
  until: number;
  /** Which key it was made of. */ of: string;
  since: string;
}
/** Marketplaces of the European endpoint. */
export const PLACES: Record<string, string> = {
  A1C3SOZRARQ6R3: 'amazon.pl',
  A1PA6795UKMFR9: 'amazon.de',
  A13V1IB3VIYZZH: 'amazon.fr',
  APJ6JRA9NG5V4: 'amazon.it',
  A1RKKUPIHCS9HS: 'amazon.es',
  A1805IZSGTT6HS: 'amazon.nl',
  A2NODRKZP88ZB9: 'amazon.se',
  AMEN7PMS3EDWL: 'amazon.com.be',
  A28R8C7NBKEWEA: 'amazon.ie',
};
const keysOf = (): Partial<Keys> => readKeys<Keys>('amazon');
const placesOf = (settings: Settings): string[] =>
  (Array.isArray(settings.amazon_places) ? settings.amazon_places : [settings.amazon_places]).filter((one: string) => one in PLACES);
export const isJoined = (settings: Settings): boolean =>
  !!(settings.amazon_id && settings.amazon_secret && settings.amazon_refresh && settings.amazon_seller && placesOf(settings).length);

async function token(settings: Settings): Promise<string> {
  if (!isJoined(settings)) throw new Error('Uzupełnij klucze do Amazon i wybierz rynki.');
  const refresh = secret(settings.amazon_refresh).trim();
  const { access, until = 0, of } = keysOf();
  if (access && Date.now() < until && of === refresh.slice(-12)) return access;
  const { data } = await askService('Amazon', 'https://api.amazon.com/auth/o2/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refresh,
      client_id: String(settings.amazon_id).trim(),
      client_secret: secret(settings.amazon_secret).trim(),
    }),
  });
  await saveKeys('amazon', {
    ...keysOf(),
    access: data.access_token,
    of: refresh.slice(-12),
    until: Date.now() + (Number(data.expires_in) - 120) * 1000,
  });
  return data.access_token;
}
async function ask(settings: Settings, method: string, path: string, body?: unknown): Promise<any> {
  return (
    await askService('Amazon', `https://${settings.amazon_test ? 'sandbox.' : ''}sellingpartnerapi-eu.amazon.com${path}`, {
      method,
      headers: {
        'x-amz-access-token': await token(settings),
        accept: 'application/json',
        'user-agent': 'Pressa-Shop/1.0 (Language=JavaScript)',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  ).data;
}
export const check = async (settings: Settings): Promise<void> => {
  await ask(
    settings,
    'GET',
    `/listings/2021-08-01/items/${encodeURIComponent(String(settings.amazon_seller).trim())}?marketplaceIds=${placesOf(settings)[0]}&pageSize=1`,
  );
};

const cents = (value: any): number => toCents(value?.amount) ?? 0;
/** The part of an item that pays for its delivery, with tax. Together with the thing itself it always gives the whole amount. */
function deliveryIn(item: any): number {
  const parts: any[] = item.proceeds?.breakdowns ?? [];
  const inside = (type: string): number =>
    parts
      .filter((one) => one.type === type)
      .flatMap((one) => one.detailedBreakdowns ?? [])
      .filter((one: any) => one.subtype === 'SHIPPING')
      .reduce((sum: number, one: any) => sum + Math.abs(cents(one.value)), 0);
  const plain = parts.filter((one) => one.type === 'SHIPPING').reduce((sum, one) => sum + cents(one.subtotal), 0);
  return Math.min(cents(item.proceeds?.proceedsTotal), Math.max(0, plain ? plain + inside('TAX') - inside('DISCOUNT') : 0));
}
export function soldOf(order: any): Sold {
  const to = order.recipient?.deliveryAddress ?? {};
  const name = to.name || order.buyer?.buyerName || 'Amazon';
  const registration = (order.tax?.taxRegistrations ?? []).find((one: any) => one.taxRegistrationNumber);
  const items: any[] = order.orderItems ?? [];
  const shipping = items.reduce((sum, item) => sum + deliveryIn(item), 0);
  return {
    id: String(order.orderId),
    email: String(order.buyer?.buyerEmail ?? ''),
    phone: String(to.phone ?? ''),
    address: {
      name,
      street: [to.addressLine1, to.addressLine2, to.addressLine3].filter(Boolean).join(', '),
      postcode: to.postalCode ?? '',
      city: to.city ?? '',
      country: to.countryCode ?? 'PL',
    },
    company: registration?.legalName ?? order.buyer?.buyerCompanyName ?? to.companyName ?? '',
    nip: String(registration?.taxRegistrationNumber ?? ''),
    note: String(order.recipient?.deliveryPreference?.addressInstruction ?? ''),
    currency: order.proceeds?.grandTotal?.currencyCode ?? 'EUR',
    shipping,
    shippingName: String(order.fulfillment?.fulfillmentServiceLevel ?? 'Amazon'),
    paymentName: 'Amazon',
    cod: false,
    lines: items
      .filter((item) => Number(item.quantityOrdered) > 0)
      .map((item) => ({
        offer: String(item.product?.sellerSku ?? ''),
        sku: String(item.product?.sellerSku ?? ''),
        name: String(item.product?.title ?? item.product?.asin ?? ''),
        quantity: Number(item.quantityOrdered),
        total: cents(item.proceeds?.proceedsTotal) - deliveryIn(item),
      })),
  };
}
const DATA = 'includedData=BUYER,RECIPIENT,PROCEEDS,TAX,FULFILLMENT';
/** The service allows few questions about orders, so one list brings everything and nothing is asked twice. */
export async function bringOrders(settings: Settings): Promise<number> {
  const { since = new Date().toISOString() } = keysOf();
  // What Amazon has changed in the last minutes may not be on the list yet.
  const next = new Date(Date.now() - 3 * 6e4).toISOString();
  const found = new Map<string, any>();
  let more = '';
  do {
    const page = await ask(
      settings,
      'GET',
      `/orders/2026-01-01/orders?lastUpdatedAfter=${encodeURIComponent(since)}&marketplaceIds=${placesOf(settings).join(',')}&fulfilledBy=MERCHANT&fulfillmentStatuses=UNSHIPPED,PARTIALLY_SHIPPED,CANCELLED&maxResultsPerPage=100&${DATA}${more ? `&paginationToken=${encodeURIComponent(more)}` : ''}`,
    );
    for (const order of page.orders ?? []) {
      found.set(String(order.orderId), order);
      const kind = order.fulfillment?.fulfillmentStatus === 'CANCELLED' ? 'off' : 'in';
      await queue('amazon', kind, 0, { outside_id: String(order.orderId), make_key: `amazon:${kind}:${order.orderId}` });
    }
    more = page.pagination?.nextToken ?? '';
  } while (more);
  const taken = await workLinks('amazon', 'in', async (link) => {
    const order =
      found.get(link.outside_id) ??
      (await ask(settings, 'GET', `/orders/2026-01-01/orders/${encodeURIComponent(link.outside_id)}?${DATA}`)).order;
    if (order.fulfillment?.fulfillmentStatus !== 'CANCELLED') {
      const made = await takeOrder('amazon', soldOf(order));
      await run('UPDATE {shop_links} SET ref = ? WHERE id = ?', made.id, link.id);
    }
    return link.outside_id;
  });
  await workLinks('amazon', 'off', async (link) => {
    await dropOrder('amazon', link.outside_id);
    return link.outside_id;
  });
  // Only now, so a broken run starts from the same moment.
  await saveKeys('amazon', { ...keysOf(), since: next > since ? next : since });
  return taken;
}
export async function bringOffers(settings: Settings): Promise<number> {
  const seller = encodeURIComponent(String(settings.amazon_seller).trim());
  const offers = new Map<string, { id: string; code: string; stock: number | null }>();
  // One search gives a thousand things at most, so the next one starts at the last of them.
  for (let from = '', size = -1; offers.size > size;) {
    size = offers.size;
    let page = '';
    do {
      const { items = [], pagination } = await ask(
        settings,
        'GET',
        `/listings/2021-08-01/items/${seller}?marketplaceIds=${placesOf(settings)[0]}&includedData=summaries,fulfillmentAvailability&pageSize=20&sortBy=createdDate&sortOrder=ASC${from ? `&createdAfter=${encodeURIComponent(from)}` : ''}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`,
      );
      for (const one of items) {
        from = one.summaries?.[0]?.createdDate ?? from;
        // Goods in warehouses of Amazon are counted by Amazon.
        const own = (one.fulfillmentAvailability ?? []).find((place: any) => place.fulfillmentChannelCode === 'DEFAULT');
        if (own) offers.set(one.sku, { id: one.sku, code: one.sku, stock: own.quantity ?? null });
      }
      page = pagination?.nextToken ?? '';
      if (page)
        await new Promise((resolve) => {
          setTimeout(resolve, 220);
        });
    } while (page);
  }
  return tieOffers('amazon', [...offers.values()]);
}
export const sendStock = (settings: Settings): Promise<number> =>
  pushStock(
    'amazon',
    'offer',
    Math.max(0, Number(settings.reserve) || 0),
    async ([link]) => {
      const { status, issues } = await ask(
        settings,
        'PATCH',
        `/listings/2021-08-01/items/${encodeURIComponent(String(settings.amazon_seller).trim())}/${encodeURIComponent(link.outside_id)}?marketplaceIds=${placesOf(settings).join(',')}`,
        {
          productType: 'PRODUCT',
          patches: [
            {
              op: 'replace',
              path: '/attributes/fulfillment_availability',
              value: [{ fulfillment_channel_code: 'DEFAULT', quantity: link.stock }],
            },
          ],
        },
      );
      if (status === 'INVALID')
        throw new Refused(
          t('{name} odpowiada: {reason}', { name: 'Amazon', reason: String(issues?.[0]?.message ?? status).slice(0, 300) }),
        );
      await new Promise((resolve) => {
        setTimeout(resolve, 220);
      });
      return [link.id];
    },
    1,
    200,
  );
const CODES: Record<string, string> = { dpd: 'DPD', dhl: 'DHL', inpost: 'InPost' };
export async function sendParcels(settings: Settings): Promise<number> {
  await queueSent('amazon');
  return workLinks('amazon', 'sent', async (link) => {
    const order = await findOrder(link.ref);
    if (!order) throw new Refused('Nie ma takiego zamówienia.');
    const numbers = await numbersOf(order);
    // Amazon takes no confirmation without a number, so it waits until somebody writes one down.
    if (!numbers.length) throw new Error('Amazon wymaga numeru przesyłki. Wpisz go w zamówieniu.');
    const { order: there } = await ask(
      settings,
      'GET',
      `/orders/2026-01-01/orders/${encodeURIComponent(link.outside_id)}?includedData=FULFILLMENT`,
    );
    if (there.fulfillment?.fulfillmentStatus === 'SHIPPED') return link.outside_id;
    const code = CODES[numbers[0].carrier];
    await ask(settings, 'POST', `/orders/v0/orders/${encodeURIComponent(link.outside_id)}/shipmentConfirmation`, {
      marketplaceId: there.salesChannel?.marketplaceId ?? placesOf(settings)[0],
      packageDetail: {
        packageReferenceId: '1',
        carrierCode: code ?? 'Other',
        ...(code ? {} : { carrierName: carrierOf(numbers[0].carrier)?.name ?? 'Other' }),
        trackingNumber: numbers[0].number,
        shipDate: new Date(order.updated_at).toISOString(),
        orderItems: (there.orderItems ?? []).map((item: any) => ({
          orderItemId: item.orderItemId,
          quantity: Number(item.quantityOrdered),
        })),
      },
    });
    return link.outside_id;
  });
}
