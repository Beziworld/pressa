import { get, run } from '@/core/db';
import { secret } from '@/core/fields';
import { t } from '@/core/i18n';
import { carrierOf } from '../shop/carriers';
import { askService, pushStock, queue, Refused, workLinks } from '../shop/links';
import { toCents } from '../shop/money';
import { findOrder } from '../shop/orders';
import { dropOrder, numbersOf, queueSent, readKeys, saveKeys, takeOrder, tellLost, tieOffers, type Offer, type Sold } from './market';

type Settings = Record<string, any>;
interface Keys {
  access: string;
  refresh: string;
  until: number;
  /** Sign-in that waits for the owner. */ device?: string;
  link?: string;
  code?: string;
  ends?: number;
  /** When Allegro ended the connection. */ lost?: string;
  /** The last event read. */ event?: string;
  /** When returns were read last. */ returns?: string;
  /** Invoices issued since then are sent. */ bills?: string;
}
const MEDIA = 'application/vnd.allegro.public.v1+json';
const AGENT = 'Pressa-Shop/1.0 (+https://github.com/Beziworld/pressa)';
const host = (settings: Settings, part: '' | 'api.'): string =>
  `https://${part}allegro.pl${settings.allegro_test ? '.allegrosandbox.pl' : ''}`;
const basic = (settings: Settings): string =>
  `Basic ${Buffer.from(`${String(settings.allegro_id ?? '').trim()}:${secret(settings.allegro_secret).trim()}`).toString('base64')}`;
export const keysOf = (): Partial<Keys> => readKeys<Keys>('allegro');
export const isJoined = (): boolean => !!keysOf().refresh;

async function auth(
  settings: Settings,
  path: 'device' | 'token',
  body: Record<string, string>,
): Promise<{ ok: boolean; status: number; data: any }> {
  let response: Response;
  try {
    response = await fetch(`${host(settings, '')}/auth/oauth/${path}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: { authorization: basic(settings), accept: 'application/json', 'user-agent': AGENT },
      body: new URLSearchParams(body),
    });
  } catch (error) {
    throw new Error(t('{name} nie odpowiada.', { name: 'Allegro' }), { cause: error });
  }
  return { ok: response.ok, status: response.status, data: await response.json().catch(() => null) };
}
/** Starts joining: the owner confirms it on a page of Allegro. */
export async function join(settings: Settings): Promise<string> {
  if (!settings.allegro_id || !secret(settings.allegro_secret)) throw new Error('Wpisz identyfikator i sekret aplikacji z Allegro.');
  const { ok, status, data } = await auth(settings, 'device', { client_id: String(settings.allegro_id).trim() });
  if (!ok || !data?.device_code)
    throw new Error(
      t('{name} odpowiada: {reason}', { name: 'Allegro', reason: `${status} ${data?.error_description ?? data?.error ?? ''}`.trim() }),
    );
  const link = String(data.verification_uri_complete ?? data.verification_uri);
  if (!link.startsWith(`${host(settings, '')}/`)) throw new Error('Allegro podało nieznany adres.');
  await saveKeys('allegro', {
    ...keysOf(),
    device: data.device_code,
    code: data.user_code,
    link,
    ends: Date.now() + Number(data.expires_in ?? 600) * 1000,
  });
  return link;
}
const keep = (data: any): Promise<void> => {
  const { device: _device, link: _link, code: _code, ends: _ends, lost: _lost, ...rest } = keysOf();
  return saveKeys('allegro', {
    ...rest,
    access: data.access_token,
    refresh: data.refresh_token,
    until: Date.now() + (Number(data.expires_in) - 300) * 1000,
  });
};
/** Asks whether the owner has agreed. */
export async function finishJoin(settings: Settings): Promise<boolean> {
  const { device, ends = 0 } = keysOf();
  if (!device || Date.now() > ends) return false;
  const { ok, data } = await auth(settings, 'token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device });
  if (ok) {
    await keep(data);
    return true;
  }
  if (!['authorization_pending', 'slow_down'].includes(data?.error)) {
    const { device: _gone, ...rest } = keysOf();
    await saveKeys('allegro', rest);
    throw new Error(
      data?.error === 'access_denied'
        ? 'Allegro: odmówiono dostępu.'
        : t('{name} odpowiada: {reason}', { name: 'Allegro', reason: String(data?.error_description ?? data?.error ?? '?') }),
    );
  }
  return false;
}
let renewing: Promise<string> | null = null;
/** A key for refreshing works once, so only one renewal goes at a time. */
async function token(settings: Settings): Promise<string> {
  const { access, refresh, until = 0 } = keysOf();
  if (!refresh) throw new Error('Połącz sklep z kontem Allegro.');
  if (access && Date.now() < until) return access;
  renewing ??= (async () => {
    const { ok, status, data } = await auth(settings, 'token', { grant_type: 'refresh_token', refresh_token: refresh });
    if (ok) {
      await keep(data);
      return data.access_token as string;
    }
    if (status === 400 || status === 401) {
      const { access: _access, refresh: _refresh, until: _until, ...rest } = keysOf();
      await saveKeys('allegro', { ...rest, lost: new Date().toISOString() });
      await tellLost('allegro');
    }
    throw new Error(
      status === 400 || status === 401
        ? 'Allegro zakończyło połączenie. Połącz konto jeszcze raz.'
        : t('{name} odpowiada: {reason}', { name: 'Allegro', reason: String(status) }),
    );
  })().finally(() => {
    renewing = null;
  });
  return renewing;
}
export async function ask(settings: Settings, method: string, path: string, body?: unknown, media = MEDIA): Promise<any> {
  return (
    await askService('Allegro', `${host(settings, 'api.')}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await token(settings)}`,
        accept: media,
        'user-agent': AGENT,
        'accept-language': 'pl-PL',
        // The browser part of a form names its own border, so its type is left to the sender.
        ...(body && !(body instanceof FormData) ? { 'content-type': media } : {}),
      },
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    })
  ).data;
}

const cents = (price: any): number => toCents(price?.amount) ?? 0;
const RATE = /^(23|8|5|0)(\.0+)?$/;
export function soldOf(form: any): Sold {
  const { buyer = {}, delivery = {}, invoice = {}, payment = {} } = form;
  const to = delivery.address ?? {};
  const place = (from: any, name: string): Sold['address'] => ({
    name,
    street: from.street ?? '',
    postcode: from.zipCode ?? from.postCode ?? '',
    city: from.city ?? '',
    country: from.countryCode ?? 'PL',
  });
  const receiver =
    [to.firstName, to.lastName].filter(Boolean).join(' ') ||
    [buyer.firstName, buyer.lastName].filter(Boolean).join(' ') ||
    buyer.login ||
    'Allegro';
  const bill = invoice.required ? invoice.address : null;
  const firm = bill?.company;
  const person = [bill?.naturalPerson?.firstName, bill?.naturalPerson?.lastName].filter(Boolean).join(' ');
  const delivered = place(to, receiver);
  const point = delivery.pickupPoint;
  const extra = (line: any): number =>
    (line.selectedAdditionalServices ?? []).reduce((sum: number, one: any) => sum + cents(one.price) * (Number(one.quantity) || 1), 0);
  const method = String(delivery.method?.name ?? '');
  return {
    id: String(form.id),
    login: buyer.login,
    email: String(buyer.email ?? ''),
    phone: String(to.phoneNumber ?? buyer.phoneNumber ?? ''),
    address: bill ? place(bill, person || firm?.name || receiver) : delivered,
    ...(bill ? { delivery: delivered } : {}),
    company: firm?.name ?? '',
    nip: String(firm?.taxId ?? firm?.ids?.[0]?.value ?? ''),
    note: String(form.messageToSeller ?? ''),
    currency: form.summary?.totalToPay?.currency ?? 'PLN',
    shipping: cents(delivery.cost),
    shippingName: method || 'Allegro',
    paymentName: payment.type === 'CASH_ON_DELIVERY' ? t('Płatność przy odbiorze') : 'Allegro',
    cod: payment.type === 'CASH_ON_DELIVERY',
    ...(point?.id
      ? {
          point: {
            carrier: /inpost|paczkomat/i.test(method) ? 'inpost' : /orlen/i.test(method) ? 'orlen' : '',
            code: String(point.id),
            name: String(point.name ?? point.id),
            address: [point.address?.street, point.address?.zipCode, point.address?.city].filter(Boolean).join(', '),
          },
        }
      : {}),
    lines: (form.lineItems ?? []).map((line: any) => ({
      offer: String(line.offer?.id ?? ''),
      sku: String(line.offer?.external?.id ?? ''),
      name: String(line.offer?.name ?? ''),
      quantity: Number(line.quantity) || 1,
      total: cents(line.price) * (Number(line.quantity) || 1) + extra(line),
      ...(RATE.test(String(line.tax?.rate ?? '')) ? { rate: String(Number(line.tax.rate)) } : {}),
    })),
  };
}
/** Reads what has happened since the last time and takes new orders over. */
export async function bringOrders(settings: Settings): Promise<number> {
  let { event } = keysOf();
  if (!event) {
    const { latestEvent } = await ask(settings, 'GET', '/order/event-stats');
    event = String(latestEvent?.id ?? '0');
    await saveKeys('allegro', { ...keysOf(), event });
  }
  for (let turn = 0; turn < 20; turn++) {
    const { events = [] } = await ask(
      settings,
      'GET',
      `/order/events?limit=1000&type=READY_FOR_PROCESSING&type=BUYER_CANCELLED&type=AUTO_CANCELLED${event !== '0' ? `&from=${encodeURIComponent(event!)}` : ''}`,
    );
    for (const one of events) {
      const id = String(one.order?.checkoutForm?.id ?? '');
      if (id)
        await queue('allegro', one.type === 'READY_FOR_PROCESSING' ? 'in' : 'off', 0, {
          outside_id: id,
          make_key: `allegro:${one.type === 'READY_FOR_PROCESSING' ? 'in' : 'off'}:${id}`,
        });
    }
    if (events.length) {
      event = String(events.at(-1).id);
      await saveKeys('allegro', { ...keysOf(), event });
    }
    if (events.length < 1000) break;
  }
  const taken = await workLinks('allegro', 'in', async (link) => {
    const form = await ask(settings, 'GET', `/order/checkout-forms/${encodeURIComponent(link.outside_id)}`);
    if (form.status === 'READY_FOR_PROCESSING') {
      const order = await takeOrder('allegro', soldOf(form));
      await run('UPDATE {shop_links} SET ref = ? WHERE id = ?', order.id, link.id);
    }
    return link.outside_id;
  });
  await workLinks('allegro', 'off', async (link) => {
    if (
      (await get<{ status: string }>('SELECT status FROM {shop_links} WHERE make_key = ?', `allegro:in:${link.outside_id}`))?.status ===
      'waiting'
    )
      throw new Error('Zamówienie jeszcze nie przyszło.');
    await dropOrder('allegro', link.outside_id);
    return link.outside_id;
  });
  return taken;
}
export async function bringOffers(settings: Settings): Promise<number> {
  const offers: Offer[] = [];
  for (let offset = 0; offset < 200_000; offset += 1000) {
    const { offers: part = [] } = await ask(
      settings,
      'GET',
      `/sale/offers?limit=1000&offset=${offset}&publication.status=ACTIVE&publication.status=ENDED&sellingMode.format=BUY_NOW`,
    );
    offers.push(
      ...part.map((one: any) => ({
        id: String(one.id),
        code: String(one.external?.id ?? ''),
        name: String(one.name ?? ''),
        stock: one.publication?.status === 'ENDED' ? 0 : Number(one.stock?.available ?? 0),
      })),
    );
    if (part.length < 1000) break;
  }
  return tieOffers('allegro', offers);
}
export const sendStock = (settings: Settings): Promise<number> =>
  pushStock(
    'allegro',
    'offer',
    Math.max(0, Number(settings.reserve) || 0),
    async ([link]) => {
      const path = `/sale/product-offers/${encodeURIComponent(link.outside_id)}`;
      let back = false;
      if (link.known === 0 && link.stock > 0) {
        if (!settings.allegro_renew) return [link.id];
        // Allegro ends an offer without pieces by itself and says so. One ended for any other reason, also an unknown one, stays ended.
        const { publication } = await ask(settings, 'GET', path);
        back = publication?.status === 'ENDED' && publication.endedBy === 'EMPTY_STOCK';
        if (publication?.status === 'ENDED' && !back) return [link.id];
      }
      await ask(settings, 'PATCH', path, {
        stock: { available: link.stock },
        ...(back ? { publication: { status: 'ACTIVE' } } : {}),
      });
      return [link.id];
    },
    1,
    300,
  );
let carriers: { id: string; name: string }[] | null = null;
const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');
export async function sendParcels(settings: Settings): Promise<number> {
  await queueSent('allegro');
  return workLinks('allegro', 'sent', async (link) => {
    const order = await findOrder(link.ref);
    if (!order) throw new Refused('Nie ma takiego zamówienia.');
    const path = `/order/checkout-forms/${encodeURIComponent(link.outside_id)}`;
    const numbers = await numbersOf(order);
    if (numbers.length) {
      carriers ??= ((await ask(settings, 'GET', '/order/carriers')).carriers ?? []).map((one: any) => ({
        id: String(one.id),
        name: String(one.name ?? one.id),
      }));
      const told = new Set(((await ask(settings, 'GET', `${path}/shipments`)).shipments ?? []).map((one: any) => one.waybill));
      for (const { carrier, number } of numbers) {
        if (told.has(number)) continue;
        const name = carrierOf(carrier)?.name ?? '';
        const known = name
          ? carriers!.find(
              (one) =>
                plain(one.name) === plain(name) || plain(one.id) === plain(name) || (carrier === 'post' && one.id === 'POCZTA_POLSKA'),
            )
          : undefined;
        await ask(settings, 'POST', `${path}/shipments`, {
          carrierId: known?.id ?? 'OTHER',
          waybill: number,
          ...(known ? {} : { carrierName: name || t('Przewoźnik') }),
        });
      }
    }
    await ask(settings, 'PUT', `${path}/fulfillment`, { status: 'SENT' });
    return link.outside_id;
  });
}
