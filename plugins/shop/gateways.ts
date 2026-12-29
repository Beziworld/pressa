import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { all, get } from '@/core/db';
import { bare } from '@/core/door';
import { secret } from '@/core/fields';
import { t } from '@/core/i18n';
import { isTest } from '@/core/options';
import { today } from './catalog';

type Settings = Record<string, any>;
/** One attempt to pay, as the operator should see it. `reference` is ours and unique. */
export interface Attempt {
  reference: string;
  outside_id: string;
  amount: number;
  currency: string;
}
export interface Start extends Attempt {
  number: string;
  email: string;
  name: string;
  language: string;
  /** Where the person comes back, whatever happened. */ back: string;
  /** Where the operator reports. */ notify: string;
  address: string;
  /** Minutes the person has. */ minutes: number;
  /** A way chosen in the shop already, such as instalments. */ way?: string;
  /** Later payments will be taken without the customer, who has agreed to it. */ keep?: boolean;
}
/** Paying later or in parts, as the operator offers it to this shop. */
export interface Way {
  id: string;
  name: string;
  kind: 'parts' | 'later';
  range?: [number, number];
}
export interface PayoutRow {
  kind: 'payment' | 'refund';
  reference: string;
  outside: string;
  amount: number;
}
/** Money sent to the account of the shop, with everything it consists of. */
export interface Payout {
  id: string;
  day: string;
  amount: number;
  fee: number;
  currency: string;
  rows: PayoutRow[];
}
export type PayState = 'paid' | 'failed' | 'waiting';
/** What an operator says about an attempt or a refund. Nothing gets here before its signature is checked. */
export interface Said {
  reference?: string;
  refund?: string;
  outside: string;
  state: PayState;
  amount?: number;
  currency?: string;
}
/** A card kept by the operator. The shop only holds names that mean nothing elsewhere. */
export interface Card {
  customer: string;
  method: string;
}
export interface Gateway {
  id: string;
  name: () => string;
  about: () => string;
  /** What the operator wants to read after a report was taken in. */ thanks?: string;
  ready: (settings: Settings) => boolean;
  start: (settings: Settings, input: Start) => Promise<{ url: string; outside: string }>;
  /** Reads a report. Null means that it is forged or not about a payment. */
  read: (settings: Settings, body: string, headers: Headers) => Promise<Said | null>;
  /** Asks about an attempt, for the case when a report got lost. */
  check: (settings: Settings, attempt: Attempt) => Promise<Said>;
  refund: (
    settings: Settings,
    attempt: Attempt,
    amount: number,
    reference: string,
    notify: string,
  ) => Promise<{ state: PayState; outside: string }>;
  /** Asks how a refund ended, where no report about it comes. */
  refunded?: (settings: Settings, attempt: Attempt, outside: string) => Promise<PayState>;
  /** Takes money again with the card of an earlier attempt, when the customer has let the operator keep it. */
  again?: (
    settings: Settings,
    earlier: Attempt | null,
    input: Pick<Start, 'reference' | 'amount' | 'currency' | 'number'>,
    card?: Card,
  ) => Promise<Said>;
  /** Opens a page where the customer gives a card for later, without paying, and tells what came of it. */
  card?: {
    start: (
      settings: Settings,
      input: Pick<Start, 'reference' | 'email' | 'language' | 'back'>,
    ) => Promise<{ url: string; outside: string }>;
    check: (settings: Settings, outside: string) => Promise<Card | 'waiting' | 'failed'>;
  };
  ways?: (settings: Settings) => Promise<Way[]>;
  /** Payouts since a day, except for those known already. */
  payouts?: (settings: Settings, since: Date, known: (id: string) => boolean) => Promise<Payout[]>;
}
/** The operator has clearly said no, so nothing has happened there. Any other error leaves the question open. */
export class Refused extends Error {}
const TIME = 20_000;
const same = (a: string, b: string): boolean => {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
};
const parse = (text: string): any => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
async function ask(url: string, init: RequestInit, name: string): Promise<{ status: number; data: any }> {
  let response: Response;
  // The redirect of an operator is meant for the customer, so it is read and not followed.
  try {
    response = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIME) });
  } catch (error) {
    throw new Error(t('{name} nie odpowiada.', { name }), { cause: error });
  }
  const text = await response.text();
  const data = parse(text);
  if (response.status >= 400) {
    const reason = String(
      data?.error?.message ??
        data?.errors?.[0]?.errorMessage ??
        data?.status?.statusDesc ??
        data?.status?.codeLiteral ??
        data?.error ??
        response.status,
    ).slice(0, 300);
    const message = t('{name} odmawia: {reason}', { name, reason });
    // A conflict or too many questions may still end well, and an error of the server says nothing about what it has done.
    throw response.status < 500 && ![408, 409, 429].includes(response.status) ? new Refused(message) : new Error(message);
  }
  return { status: response.status, data };
}
/** A test copy must never take real money. */
const allowed = (settings: Settings, sandbox: boolean): boolean => sandbox || !isTest();

const STRIPE = 'https://api.stripe.com/v1';
const stripeCall = (settings: Settings, path: string, body?: URLSearchParams, key = ''): Promise<{ data: any }> =>
  ask(
    `${STRIPE}${path}`,
    {
      method: body ? 'POST' : 'GET',
      body,
      headers: {
        Authorization: `Bearer ${secret(settings.stripe_key)}`,
        'Stripe-Version': '2026-12-16.endive',
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
    },
    'Stripe',
  );
/** The money is there only when `payment_status` says so; a finished session alone may still wait for a bank. */
const stripeSaid = (session: any): Said => ({
  reference: String(session?.client_reference_id ?? ''),
  outside: String(session?.payment_intent?.id ?? session?.payment_intent ?? session?.id ?? ''),
  state: session?.payment_status === 'paid' ? 'paid' : session?.status === 'expired' ? 'failed' : 'waiting',
  amount: Number(session?.amount_total),
  currency: String(session?.currency ?? '').toUpperCase(),
});
/** A payment made without a page of the operator. One that needs the customer has not succeeded. */
const intentSaid = (intent: any, reference: string): Said => ({
  reference,
  outside: String(intent?.id ?? ''),
  state: intent?.status === 'succeeded' ? 'paid' : intent?.status === 'processing' ? 'waiting' : 'failed',
  amount: Number(intent?.amount_received || intent?.amount),
  currency: String(intent?.currency ?? '').toUpperCase(),
});
const refundState = (status: string): PayState =>
  status === 'succeeded' ? 'paid' : ['failed', 'canceled'].includes(status) ? 'failed' : 'waiting';
const LEEWAY = 300;
export function stripeSigned(body: string, header: string, key: string, now = Date.now()): boolean {
  const parts = header.split(',').map((part) => part.trim().split('='));
  const time = Number(parts.find(([name]) => name === 't')?.[1]);
  if (!key || !Number.isFinite(time) || Math.abs(now / 1000 - time) > LEEWAY) return false;
  const expected = createHmac('sha256', key).update(`${time}.${body}`).digest('hex');
  return parts.some(([name, value = '']) => name === 'v1' && same(value, expected));
}
const stripe: Gateway = {
  id: 'stripe',
  name: () => t('Karta, BLIK lub portfel w telefonie'),
  about: () => t('Bezpieczna strona Stripe.'),
  ready: (settings) =>
    !!settings.stripe &&
    !!secret(settings.stripe_key) &&
    allowed(settings, secret(settings.stripe_key).startsWith('sk_test_') || secret(settings.stripe_key).startsWith('rk_test_')),
  start: async (settings, input) => {
    const body = new URLSearchParams({
      mode: 'payment',
      success_url: input.back,
      cancel_url: input.back,
      client_reference_id: input.reference,
      customer_email: input.email,
      locale: input.language === 'pl' || input.language === 'de' || input.language === 'en' ? input.language : 'auto',
      expires_at: String(Math.floor(Date.now() / 1000) + Math.max(31, input.minutes) * 60),
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': input.currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(input.amount),
      'line_items[0][price_data][product_data][name]': t('Zamówienie {number}', { number: input.number }),
      'metadata[order]': input.number,
      ...(input.keep ? { customer_creation: 'always', 'payment_intent_data[setup_future_usage]': 'off_session' } : {}),
    });
    const { data } = await stripeCall(settings, '/checkout/sessions', body, input.reference);
    if (!/^https:\/\//.test(data?.url ?? '')) throw new Error(t('{name} nie odpowiada.', { name: 'Stripe' }));
    return { url: data.url, outside: String(data.id) };
  },
  read: async (settings, body, headers) => {
    if (!stripeSigned(body, headers.get('stripe-signature') ?? '', secret(settings.stripe_hook))) return null;
    const event = parse(body);
    const item = event?.data?.object;
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event?.type)) return stripeSaid(item);
    if (['checkout.session.async_payment_failed', 'checkout.session.expired'].includes(event?.type))
      return { ...stripeSaid(item), state: 'failed' };
    if (['refund.updated', 'refund.failed'].includes(event?.type))
      return { refund: String(item?.metadata?.reference ?? ''), outside: String(item?.id ?? ''), state: refundState(String(item?.status)) };
    return null;
  },
  again: async (settings, earlier, input, card) => {
    const before = card
      ? { customer: card.customer, payment_method: card.method }
      : earlier && (await stripeCall(settings, `/payment_intents/${encodeURIComponent(earlier.outside_id)}`)).data;
    if (!before?.customer || !before.payment_method) return { reference: input.reference, outside: '', state: 'failed' };
    const { data } = await stripeCall(
      settings,
      '/payment_intents',
      new URLSearchParams({
        amount: String(input.amount),
        currency: input.currency.toLowerCase(),
        customer: String(before.customer),
        payment_method: String(before.payment_method),
        off_session: 'true',
        confirm: 'true',
        description: t('Zamówienie {number}', { number: input.number }),
        'metadata[reference]': input.reference,
        'metadata[order]': input.number,
      }),
      input.reference,
    );
    return intentSaid(data, input.reference);
  },
  card: {
    start: async (settings, input) => {
      const { data } = await stripeCall(
        settings,
        '/checkout/sessions',
        new URLSearchParams({
          mode: 'setup',
          // Only a card can be charged later without the customer.
          'allowed_payment_method_types[0]': 'card',
          customer_creation: 'always',
          customer_email: input.email,
          success_url: input.back,
          cancel_url: input.back,
          client_reference_id: input.reference,
          locale: ['pl', 'en', 'de'].includes(input.language) ? input.language : 'auto',
        }),
        input.reference,
      );
      if (!/^https:\/\//.test(data?.url ?? '')) throw new Error(t('{name} nie odpowiada.', { name: 'Stripe' }));
      return { url: data.url, outside: String(data.id) };
    },
    check: async (settings, outside) => {
      const { data: session } = await stripeCall(settings, `/checkout/sessions/${encodeURIComponent(outside)}`);
      if (session?.status === 'expired') return 'failed';
      if (session?.status !== 'complete' || !session.setup_intent) return 'waiting';
      const { data: intent } = await stripeCall(settings, `/setup_intents/${encodeURIComponent(String(session.setup_intent))}`);
      const customer = String(session.customer ?? intent?.customer ?? '');
      if (intent?.status !== 'succeeded') return intent?.status === 'canceled' ? 'failed' : 'waiting';
      return customer && intent.payment_method ? { customer, method: String(intent.payment_method) } : 'failed';
    },
  },
  check: async (settings, attempt) =>
    attempt.outside_id.startsWith('pi_')
      ? intentSaid((await stripeCall(settings, `/payment_intents/${encodeURIComponent(attempt.outside_id)}`)).data, attempt.reference)
      : attempt.outside_id.startsWith('cs_')
        ? stripeSaid((await stripeCall(settings, `/checkout/sessions/${encodeURIComponent(attempt.outside_id)}`)).data)
        : { reference: attempt.reference, outside: attempt.outside_id, state: 'waiting' },
  payouts: async (settings, since, known) => {
    const { data } = await stripeCall(settings, `/payouts?limit=100&status=paid&arrival_date[gte]=${Math.floor(since.getTime() / 1000)}`);
    const made: Payout[] = [];
    // Only payouts made by Stripe itself say what they consist of.
    for (const payout of (data?.data ?? []).filter((one: any) => one.automatic && !known(one.id))) {
      const rows: PayoutRow[] = [];
      let fee = 0;
      for (let after = '', more = true; more;) {
        const { data: page } = await stripeCall(
          settings,
          `/balance_transactions?payout=${encodeURIComponent(payout.id)}&limit=100&expand[]=data.source${after ? `&starting_after=${after}` : ''}`,
        );
        for (const one of page?.data ?? []) {
          if (['charge', 'payment'].includes(one.type)) {
            rows.push({ kind: 'payment', reference: '', outside: String(one.source?.payment_intent ?? ''), amount: one.amount });
            fee += one.fee;
          } else if (['refund', 'payment_refund'].includes(one.type)) {
            rows.push({
              kind: 'refund',
              reference: String(one.source?.metadata?.reference ?? ''),
              outside: String(one.source?.id ?? ''),
              amount: -one.amount,
            });
            fee += one.fee;
          } else if (one.type !== 'payout') fee -= one.net;
          after = one.id;
        }
        more = !!page?.has_more;
      }
      made.push({
        id: payout.id,
        day: new Date(payout.arrival_date * 1000).toISOString().slice(0, 10),
        amount: payout.amount,
        fee,
        currency: String(payout.currency).toUpperCase(),
        rows,
      });
    }
    return made;
  },
  refund: async (settings, attempt, amount, reference) => {
    const { data } = await stripeCall(
      settings,
      '/refunds',
      new URLSearchParams({ payment_intent: attempt.outside_id, amount: String(amount), 'metadata[reference]': reference }),
      reference,
    );
    return { state: refundState(String(data?.status)), outside: String(data?.id ?? '') };
  },
};

const payuHost = (settings: Settings): string => (settings.payu_sandbox ? 'https://secure.snd.payu.com' : 'https://secure.payu.com');
const tokens = new Map<string, { value: string; /** By a clock nobody can set. */ until: number }>();
async function payuToken(settings: Settings): Promise<string> {
  const [id, key] = [String(settings.payu_client ?? ''), secret(settings.payu_secret)];
  const name = createHash('sha256')
    .update(`${payuHost(settings)}:${id}:${key}`)
    .digest('hex');
  const known = tokens.get(name);
  if (known && known.until > performance.now()) return known.value;
  const { data } = await ask(
    `${payuHost(settings)}/pl/standard/user/oauth/authorize`,
    { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: key }) },
    'PayU',
  );
  if (!data?.access_token) throw new Error(t('{name} nie odpowiada.', { name: 'PayU' }));
  tokens.set(name, { value: data.access_token, until: performance.now() + (Number(data.expires_in) - 300) * 1000 });
  return data.access_token;
}
const payuCall = async (settings: Settings, path: string, body?: unknown): Promise<{ data: any }> =>
  ask(
    `${payuHost(settings)}/api/v2_1${path}`,
    {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${await payuToken(settings)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    'PayU',
  );
const payuSaid = (order: any): Said => ({
  reference: String(order?.extOrderId ?? ''),
  outside: String(order?.orderId ?? ''),
  state: order?.status === 'COMPLETED' ? 'paid' : order?.status === 'CANCELED' ? 'failed' : 'waiting',
  amount: Number(order?.totalAmount),
  currency: String(order?.currencyCode ?? ''),
});
const payuRefund = (status: string): PayState => (status === 'FINALIZED' ? 'paid' : status === 'CANCELED' ? 'failed' : 'waiting');
export function payuSigned(body: string, header: string, key: string): boolean {
  const parts = Object.fromEntries(
    header.split(';').map((part) => {
      const at = part.indexOf('=');
      return [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()];
    }),
  );
  return (
    !!key &&
    parts.algorithm?.toUpperCase() === 'MD5' &&
    same(
      String(parts.signature ?? '').toLowerCase(),
      createHash('md5')
        .update(body + key)
        .digest('hex'),
    )
  );
}
/** Instalments, Klarna, PayPo, Twisto, PragmaPay and BLIK with a later date. */
const PAYU_LATER = ['ai', 'dpkl', 'dpp', 'dpt', 'dp', 'ppf', 'blikbnpl'];
const payu: Gateway = {
  id: 'payu',
  name: () => t('BLIK, szybki przelew lub karta'),
  about: () => t('Bezpieczna strona PayU.'),
  ready: (settings) =>
    !!settings.payu &&
    !!settings.payu_pos &&
    !!settings.payu_client &&
    !!secret(settings.payu_secret) &&
    !!secret(settings.payu_second) &&
    allowed(settings, !!settings.payu_sandbox),
  start: async (settings, input) => {
    const [first, ...rest] = input.name.split(' ');
    const { data } = await payuCall(settings, '/orders', {
      notifyUrl: input.notify,
      continueUrl: input.back,
      customerIp: bare(input.address) || '127.0.0.1',
      merchantPosId: String(settings.payu_pos),
      description: t('Zamówienie {number}', { number: input.number }),
      currencyCode: input.currency,
      totalAmount: String(input.amount),
      extOrderId: input.reference,
      validityTime: String(input.minutes * 60),
      buyer: { email: input.email, firstName: first, lastName: rest.join(' ') || first, language: input.language },
      products: [{ name: t('Zamówienie {number}', { number: input.number }), unitPrice: String(input.amount), quantity: '1' }],
      ...(input.way ? { payMethods: { payMethod: { type: 'PBL', value: input.way } } } : {}),
    });
    if (!/^https:\/\//.test(data?.redirectUri ?? '')) throw new Error(t('{name} nie odpowiada.', { name: 'PayU' }));
    return { url: data.redirectUri, outside: String(data.orderId ?? '') };
  },
  ways: async (settings) =>
    ((await payuCall(settings, '/paymethods?lang=pl')).data?.payByLinks ?? [])
      .filter((one: any) => one.status === 'ENABLED' && PAYU_LATER.includes(one.value))
      .map((one: any): Way => ({
        id: one.value,
        name: String(one.name),
        kind: one.value === 'ai' ? 'parts' : 'later',
        ...(one.maxAmount ? { range: [Number(one.minAmount) || 0, Number(one.maxAmount)] } : {}),
      })),
  read: async (settings, body, headers) => {
    if (!payuSigned(body, headers.get('openpayu-signature') ?? '', secret(settings.payu_second))) return null;
    const data = parse(body);
    if (data?.refund)
      return {
        refund: String(data.refund.extRefundId ?? ''),
        outside: String(data.refund.refundId ?? ''),
        state: payuRefund(data.refund.status),
      };
    if (!data?.order) return null;
    const said = payuSaid(data.order);
    // The signature is an old kind, so a payment is confirmed by asking PayU itself.
    return said.state === 'paid'
      ? payu.check(settings, { reference: said.reference!, outside_id: said.outside, amount: 0, currency: '' })
      : said;
  },
  check: async (settings, attempt) => {
    const order = (await payuCall(settings, `/orders/${encodeURIComponent(attempt.outside_id)}`)).data?.orders?.[0];
    return { ...payuSaid(order), reference: String(order?.extOrderId || attempt.reference) };
  },
  refund: async (settings, attempt, amount, reference) => {
    const { data } = await payuCall(settings, `/orders/${encodeURIComponent(attempt.outside_id)}/refunds`, {
      refund: { description: t('Zwrot'), amount: String(amount), extRefundId: reference },
    });
    return { state: payuRefund(data?.refund?.status), outside: String(data?.refund?.refundId ?? '') };
  },
};

const p24Host = (settings: Settings): string => (settings.p24_sandbox ? 'https://sandbox.przelewy24.pl' : 'https://secure.przelewy24.pl');
/** Signature of Przelewy24: the hash of the fields in this very order, with the key of the shop at the end. */
export const p24Sign = (fields: Record<string, string | number>, crc: string): string =>
  createHash('sha384')
    .update(JSON.stringify({ ...fields, crc }))
    .digest('hex');
const p24Ids = (settings: Settings): { merchantId: number; posId: number } => ({
  merchantId: Number(settings.p24_merchant),
  posId: Number(settings.p24_pos) || Number(settings.p24_merchant),
});
const p24Call = (settings: Settings, method: string, path: string, body?: unknown): Promise<{ data: any }> =>
  ask(
    `${p24Host(settings)}/api/v1${path}`,
    {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${p24Ids(settings).posId}:${secret(settings.p24_reports)}`).toString('base64')}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    'Przelewy24',
  );
/** Without this step the operator gives the money back, so a payment counts only after it. */
async function p24Verify(settings: Settings, attempt: Attempt, orderId: number): Promise<Said> {
  const crc = secret(settings.p24_crc);
  const fields = { sessionId: attempt.reference, orderId, amount: attempt.amount, currency: attempt.currency };
  const { data } = await p24Call(settings, 'PUT', '/transaction/verify', { ...p24Ids(settings), ...fields, sign: p24Sign(fields, crc) });
  return {
    reference: attempt.reference,
    outside: String(orderId),
    state: data?.data?.status === 'success' ? 'paid' : 'waiting',
    amount: attempt.amount,
    currency: attempt.currency,
  };
}
const P24_LATER = /paypo|klarna|twisto|spingo|później/i;
const p24: Gateway = {
  id: 'p24',
  name: () => t('BLIK, szybki przelew lub karta'),
  about: () => t('Bezpieczna strona Przelewy24.'),
  ready: (settings) =>
    !!settings.p24 &&
    !!settings.p24_merchant &&
    !!secret(settings.p24_reports) &&
    !!secret(settings.p24_crc) &&
    allowed(settings, !!settings.p24_sandbox),
  start: async (settings, input) => {
    const ids = p24Ids(settings);
    const sign = p24Sign(
      { sessionId: input.reference, merchantId: ids.merchantId, amount: input.amount, currency: input.currency },
      secret(settings.p24_crc),
    );
    const { data } = await p24Call(settings, 'POST', '/transaction/register', {
      ...ids,
      sessionId: input.reference,
      amount: input.amount,
      currency: input.currency,
      description: t('Zamówienie {number}', { number: input.number }),
      email: input.email,
      client: input.name.slice(0, 40),
      country: 'PL',
      language: input.language === 'pl' ? 'pl' : 'en',
      urlReturn: input.back,
      urlStatus: input.notify,
      ...(input.way ? { method: Number(input.way) } : {}),
      timeLimit: Math.min(99, input.minutes),
      encoding: 'UTF-8',
      sign,
    });
    const token = String(data?.data?.token ?? '');
    if (!/^[\w-]+$/.test(token)) throw new Error(t('{name} nie odpowiada.', { name: 'Przelewy24' }));
    return { url: `${p24Host(settings)}/trnRequest/${token}`, outside: '' };
  },
  ways: async (settings) =>
    ((await p24Call(settings, 'GET', '/payment/methods/pl')).data?.data ?? [])
      .filter(
        (one: any) => one.status && (one.group === 'Installments' || one.subgroup === 'Installments' || P24_LATER.test(one.name ?? '')),
      )
      .map((one: any): Way => ({
        id: String(one.id),
        name: String(one.name),
        kind: /rat/i.test(one.name) || !P24_LATER.test(one.name) ? 'parts' : 'later',
      })),
  payouts: async (settings, since, known) => {
    const day = (date: Date): string => today(date).replaceAll('-', '');
    const pages = async (path: string, query: string): Promise<any[]> => {
      const found: any[] = [];
      for (let next = query, turn = 0; turn < 100; turn++) {
        const { data } = await p24Call(settings, 'GET', `${path}${next}`);
        found.push(...[data?.data ?? []].flat());
        if (!data?.token || turn + 1 >= Number([data.pageInformation].flat()[0]?.pageCount ?? 1)) break;
        next = `/${encodeURIComponent(data.token)}`;
      }
      return found;
    };
    // One question may cover 31 days.
    const from = new Date(Math.max(since.getTime(), Date.now() - 30 * 864e5));
    const made: Payout[] = [];
    for (const batch of await pages('/report/history', `?dateFrom=${day(from)}&dateTo=${day(new Date())}&type=batch`)) {
      const about = [batch.details].flat()[0] ?? {};
      if (!about.batchId || !about.dateOut || known(String(about.batchId))) continue;
      const parts = await pages('/report/batch/details', `?batch=${Number(about.batchId)}`);
      const rows = (name: 'transactions' | 'refunds', make: (row: any, one: any) => PayoutRow): PayoutRow[] =>
        parts.flatMap((part) => [part[name] ?? []].flat()).map((row) => make(row, [row.details].flat()[0] ?? {}));
      made.push({
        id: String(about.batchId),
        day: String(about.dateOut).slice(0, 10),
        amount: Number(batch.amount),
        fee: Number(about.commision ?? 0) + Number(about.charge ?? 0),
        currency: String(batch.currency ?? 'PLN'),
        rows: [
          ...rows('transactions', (row, one) => ({
            kind: 'payment',
            reference: String(one.sessionId ?? ''),
            outside: String(one.orderId ?? one.ordrId ?? ''),
            amount: Number(row.amount),
          })),
          ...rows('refunds', (row, one) => ({
            kind: 'refund',
            reference: String(one.requestId ?? ''),
            outside: String(one.refundId ?? ''),
            amount: Math.abs(Number(row.amount)),
          })),
        ],
      });
    }
    return made;
  },
  read: async (settings, body) => {
    const data = parse(body);
    if (typeof data?.sessionId !== 'string' || !data.sign) return null;
    const ids = p24Ids(settings);
    const { sessionId, amount, originAmount, currency, orderId, methodId, statement } = data;
    if (
      data.merchantId !== ids.merchantId ||
      !same(
        String(data.sign),
        p24Sign({ ...ids, sessionId, amount, originAmount, currency, orderId, methodId, statement }, secret(settings.p24_crc)),
      )
    )
      return null;
    return p24Verify(
      settings,
      { reference: sessionId, outside_id: '', amount: Number(amount), currency: String(currency) },
      Number(orderId),
    );
  },
  check: async (settings, attempt) => {
    const waiting: Said = { reference: attempt.reference, outside: attempt.outside_id, state: 'waiting' };
    const { data } = await p24Call(settings, 'GET', `/transaction/by/sessionId/${encodeURIComponent(attempt.reference)}`).catch((error) => {
      if (error instanceof Refused) return { data: null };
      throw error;
    });
    const found = data?.data;
    if (!found?.orderId || Number(found.amount) !== attempt.amount) return waiting;
    // The operator confirms only money that has really come, so an answer other than yes changes nothing.
    return p24Verify(settings, attempt, Number(found.orderId)).catch((error) => {
      if (error instanceof Refused) return waiting;
      throw error;
    });
  },
  refund: async (settings, attempt, amount, reference, notify) => {
    await p24Call(settings, 'POST', '/transaction/refund', {
      requestId: reference,
      refundsUuid: reference,
      urlStatus: notify,
      refunds: [{ orderId: Number(attempt.outside_id), sessionId: attempt.reference, amount, description: t('Zwrot') }],
    });
    return { state: 'waiting', outside: '' };
  },
};

const tpayHost = (settings: Settings): string => (settings.tpay_sandbox ? 'https://openapi.sandbox.tpay.com' : 'https://api.tpay.com');
async function tpayToken(settings: Settings): Promise<string> {
  const [id, key] = [String(settings.tpay_client ?? ''), secret(settings.tpay_secret)];
  const name = createHash('sha256')
    .update(`${tpayHost(settings)}:${id}:${key}`)
    .digest('hex');
  const known = tokens.get(name);
  if (known && known.until > performance.now()) return known.value;
  const body = new FormData();
  body.append('client_id', id);
  body.append('client_secret', key);
  const { data } = await ask(`${tpayHost(settings)}/oauth/auth`, { method: 'POST', body }, 'Tpay');
  if (!data?.access_token) throw new Error(t('{name} nie odpowiada.', { name: 'Tpay' }));
  tokens.set(name, { value: data.access_token, until: performance.now() + (Number(data.expires_in ?? 7200) - 300) * 1000 });
  return data.access_token;
}
/** Tpay may answer 200 and still say in `result` that it has refused. */
async function tpayCall(settings: Settings, path: string, body?: unknown): Promise<any> {
  const { data } = await ask(
    `${tpayHost(settings)}${path}`,
    {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${await tpayToken(settings)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    'Tpay',
  );
  if (data?.result === 'failed')
    throw new Refused(
      t('{name} odmawia: {reason}', { name: 'Tpay', reason: String(data.errors?.[0]?.errorMessage ?? 'failed').slice(0, 300) }),
    );
  return data;
}
const cents = (value: unknown): number => Math.round(Number(value) * 100);
const tpaySaid = (data: any, reference: string): Said => ({
  reference,
  outside: String(data?.transactionId ?? ''),
  state: ['paid', 'correct'].includes(data?.status) ? 'paid' : data?.status === 'canceled' ? 'failed' : 'waiting',
  amount: cents(data?.amount),
  currency: String(data?.currency ?? ''),
});
const tpayRefund = (status: unknown): PayState =>
  ['done', 'authorized'].includes(String(status)) ? 'paid' : ['cancel', 'declined'].includes(String(status)) ? 'failed' : 'waiting';
const tpayRefunds = (data: any): { id: string; state: PayState; amount: number }[] =>
  [...(data?.refundsList ?? []), ...(data?.refundsCardsList ?? []), ...(data?.refundsNoAccountList ?? [])].map((one: any) => ({
    id: String(one.refundId ?? ''),
    state: tpayRefund(one.status),
    amount: cents(one.amount),
  }));
/** Sum of a report: the fields in this order, with the security code of the seller at the end. */
export function tpaySigned(fields: URLSearchParams, code: string): boolean {
  const text = ['id', 'tr_id', 'tr_amount', 'tr_crc'].map((name) => fields.get(name) ?? '').join('');
  return (
    !!code &&
    same(
      fields.get('md5sum') ?? '',
      createHash('md5')
        .update(text + code)
        .digest('hex'),
    )
  );
}
const tpay: Gateway = {
  id: 'tpay',
  name: () => t('BLIK, szybki przelew lub karta'),
  about: () => t('Bezpieczna strona Tpay.'),
  thanks: 'TRUE',
  ready: (settings) =>
    !!settings.tpay &&
    !!settings.tpay_client &&
    !!secret(settings.tpay_secret) &&
    !!secret(settings.tpay_code) &&
    allowed(settings, !!settings.tpay_sandbox),
  start: async (settings, input) => {
    const data = await tpayCall(settings, '/transactions', {
      amount: input.amount / 100,
      currency: input.currency,
      description: t('Zamówienie {number}', { number: input.number }).slice(0, 128),
      hiddenDescription: input.reference,
      lang: ['pl', 'en', 'de', 'fr', 'ru', 'it', 'es', 'uk'].includes(input.language) ? input.language : 'en',
      payer: {
        email: input.email,
        name: input.name.padEnd(3, '.').slice(0, 255),
        ...(bare(input.address) ? { ip: bare(input.address) } : {}),
      },
      callbacks: { payerUrls: { success: input.back, error: input.back }, notification: { url: input.notify } },
    });
    if (!/^https:\/\//.test(data?.transactionPaymentUrl ?? '')) throw new Error(t('{name} nie odpowiada.', { name: 'Tpay' }));
    return { url: data.transactionPaymentUrl, outside: String(data.transactionId ?? '') };
  },
  read: async (settings, body) => {
    const fields = new URLSearchParams(body);
    if (!tpaySigned(fields, secret(settings.tpay_code))) return null;
    const reference = fields.get('tr_crc') ?? '';
    const known = await get<Attempt>("SELECT * FROM {shop_payments} WHERE reference = ? AND operator = 'tpay'", reference);
    if (!known) return null;
    if (fields.get('tr_status') === 'CHARGEBACK') return { reference, outside: known.outside_id, state: 'waiting' };
    // The report may come before the answer that brought the number of the payment, and then it is sent again.
    if (!known.outside_id) throw new Error(t('{name} nie odpowiada.', { name: 'Tpay' }));
    // The sum is an old kind, so a payment is confirmed by asking Tpay itself.
    return tpay.check(settings, known);
  },
  check: async (settings, attempt) =>
    attempt.outside_id
      ? tpaySaid(await tpayCall(settings, `/transactions/${encodeURIComponent(attempt.outside_id)}`), attempt.reference)
      : { reference: attempt.reference, outside: '', state: 'waiting' },
  refund: async (settings, attempt, amount) => {
    const path = `/transactions/${encodeURIComponent(attempt.outside_id)}/refunds`;
    // Tpay takes no name of a refund, so one whose answer got lost is looked for before asking again.
    const ours = new Set(
      (
        await all<{ outside_id: string }>(
          'SELECT r.outside_id FROM {shop_refunds} r JOIN {shop_payments} p ON p.id = r.payment_id WHERE p.reference = ?',
          attempt.reference,
        )
      ).map((one) => one.outside_id),
    );
    const fresh = (data: any): { id: string; state: PayState } | undefined =>
      tpayRefunds(data).find((one) => one.id && !ours.has(one.id) && one.amount === amount && one.state !== 'failed');
    const lost = fresh(await tpayCall(settings, path));
    const made = lost ?? fresh(await tpayCall(settings, path, { amount: amount / 100 }));
    return { state: made?.state ?? 'waiting', outside: made?.id ?? '' };
  },
  refunded: async (settings, attempt, outside) =>
    tpayRefunds(await tpayCall(settings, `/transactions/${encodeURIComponent(attempt.outside_id)}/refunds`)).find(
      (one) => one.id === outside,
    )?.state ?? 'waiting',
};
export const GATEWAYS: Gateway[] = [p24, payu, tpay, stripe];
export const gatewayOf = (id: string): Gateway | undefined => GATEWAYS.find((gateway) => gateway.id === id.split('.')[0]);
