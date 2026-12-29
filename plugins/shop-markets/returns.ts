import { createHash } from 'node:crypto';
import { all, get, insert, json, now, run, transaction } from '@/core/db';
import { doAction } from '@/core/hooks';
import { mainLanguage, t } from '@/core/i18n';
import { answerCase, draftCase, findCase, sendCase, type Case, type CaseData } from '../shop/cases';
import { queue, Refused, workLinks, type Link } from '../shop/links';
import { findInvoice } from '../shop/invoices';
import { invoicePdf } from '../shop/invoice-pdf';
import { toCents, money } from '../shop/money';
import { addNote, findOrder, linesOf, moveOrder } from '../shop/orders';
import { ask, keysOf } from './allegro';
import { saveKeys } from './market';

type Settings = Record<string, any>;
type Market = NonNullable<CaseData['market']>;
/** Returns are still a trial part of the interface, which has to be asked for by name. */
const TRIAL = 'application/vnd.allegro.beta.v1+json';
const REASONS: Record<string, string> = {
  MISTAKE: 'Zakup przez pomyłkę',
  TRANSPORT: 'Uszkodzone w transporcie',
  DAMAGED: 'Uszkodzone',
  NOT_AS_DESCRIBED: 'Niezgodne z opisem',
  DONT_LIKE_IT: 'Nie podoba się',
  OVERDUE_DELIVERY: 'Dostawa po czasie',
  INCOMPLETE: 'Niekompletne',
  HIDDEN_FLAW: 'Wada ukryta',
  OTHER_FLAW: 'Inna wada',
  DIFFERENT: 'Inny towar niż zamówiony',
  COUNTERFEIT: 'Podróbka',
  NOT_NEW: 'Nie jest nowe',
  TOO_LARGE: 'Za duże',
  TOO_SMALL: 'Za małe',
  NOT_AS_EXPECTED: 'Niezgodne z oczekiwaniem',
  ORDERED_FOR_COMPARISON: 'Zamówione do porównania',
};
const DAY = 864e5;
const keyOf = (id: string): string => `allegro:back:${id}`;
const ENDED = ['FINISHED', 'FINISHED_APT', 'COMMISSION_REFUND_CLAIMED', 'COMMISSION_REFUNDED'];

/** Writes a return down as a case of the shop. Nothing here is told to the customer, because Allegro does it. */
async function takeReturn(settings: Settings, one: any): Promise<boolean> {
  const id = String(one.id);
  const link = await get<Link>('SELECT * FROM {shop_links} WHERE make_key = ?', keyOf(id));
  if (link) {
    // A break between writing a case down and sending it leaves a draft, which is finished here.
    if (link.ref) {
      await sendCase(link.ref, '');
      await follow(await findCase(link.ref), String(one.status ?? ''));
    }
    return false;
  }
  const from = await get<Link>('SELECT * FROM {shop_links} WHERE make_key = ?', `allegro:in:${one.orderId}`);
  const order = from?.ref ? await findOrder(from.ref) : null;
  if (!order) return false;
  const lines = await linesOf(order.id);
  // An offer may have been sold before it was tied, so the code it had in the order says what it was.
  const form = await ask(settings, 'GET', `/order/checkout-forms/${encodeURIComponent(String(one.orderId))}`);
  const codeOf = (offer: unknown): string =>
    String((form.lineItems ?? []).find((line: any) => String(line.offer?.id) === String(offer))?.offer?.external?.id ?? '')
      .trim()
      .toLowerCase();
  const pieces = new Map<number, number>();
  const items = (one.items ?? []).map((item: any) => ({ offer: String(item.offerId ?? ''), quantity: Number(item.quantity) || 1 }));
  for (const item of one.items ?? []) {
    const tied = await get<Link>('SELECT * FROM {shop_links} WHERE make_key = ?', `allegro:offer:${item.offerId}`);
    const code = codeOf(item.offerId);
    const line =
      lines.find((row) => tied && Number(row.item_id) === Number(tied.ref)) ??
      lines.find((row) => code && row.sku.trim().toLowerCase() === code) ??
      lines.find((row) => row.name === String(item.name ?? ''));
    if (line) pieces.set(Number(line.id), (pieces.get(Number(line.id)) ?? 0) + (Number(item.quantity) || 1));
  }
  const reason = (one.items ?? [])
    .map((item: any) =>
      [REASONS[item.reason?.type] && t(REASONS[item.reason.type], {}, mainLanguage()), item.reason?.userComment].filter(Boolean).join(': '),
    )
    .filter(Boolean)
    .join('\n');
  const account = one.refund?.bankAccount;
  const market: Market = {
    name: 'Allegro',
    id,
    number: String(one.referenceNumber ?? ''),
    items,
    parcels: (one.parcels ?? []).map((parcel: any) => String(parcel.waybill ?? '')).filter(Boolean),
    ...(account ? { account: [account.owner, account.iban || account.accountNumber].filter(Boolean).join(', ') } : {}),
  };
  let made = 0;
  try {
    await transaction(async () => {
      made = await draftCase(
        order,
        'return',
        {
          name: order.data.address.name,
          email: order.email,
          reason: reason.slice(0, 5000),
          wants: '',
          language: mainLanguage(),
          pieces,
          market,
        },
        14,
      );
      await insert('shop_links', {
        make_key: keyOf(id),
        target: 'allegro',
        kind: 'back',
        ref: made,
        outside_id: id,
        status: 'done',
        known: null,
        note: '',
        next_at: now(),
        created_at: now(),
      });
    });
  } catch (error) {
    if (made) throw error;
    // The goods are not known here or are in another case already, so a person has to look.
    await queue('allegro', 'back', 0, { make_key: keyOf(id), outside_id: id, status: 'done' });
    await addNote(order.id, t('Allegro: kupujący zgłosił zwrot {number}.', { number: market.number || id }, mainLanguage()), null);
    return false;
  }
  await sendCase(made, '');
  await follow(await findCase(made), String(one.status ?? ''));
  return true;
}
/** Takes over what was decided on the pages of Allegro. */
async function follow(item: Case | null, status: string): Promise<void> {
  if (!item?.data.market) return;
  if (ENDED.includes(status) && !item.data.market.refunded) {
    await change(item, { refunded: true });
    await addNote(item.order_id, t('Allegro: pieniądze za zwrot są oddane.', {}, mainLanguage()), null);
    const fresh = await findCase(item.id);
    if (fresh?.status === 'open') await answerCase(fresh, 'accepted', '', null);
  } else if (status === 'REJECTED' && item.status === 'open') {
    await change(item, { refused: true });
    await answerCase((await findCase(item.id))!, 'rejected', t('Odmowa zapisana na Allegro.', {}, mainLanguage()), null);
  }
}
async function change(item: Case, more: Partial<Market>): Promise<void> {
  await transaction(async () => {
    const row = await get<{ data: string }>('SELECT data FROM {shop_cases} WHERE id = ?', item.id);
    const data = json<CaseData>(row?.data ?? null, item.data);
    await run(
      'UPDATE {shop_cases} SET data = ?, updated_at = ? WHERE id = ?',
      JSON.stringify({ ...data, market: { ...data.market!, ...more } }),
      now(),
      item.id,
    );
  });
}
/** Reads new returns and changes of the known ones. The time read last is kept with a day in reserve. */
export async function bringReturns(settings: Settings): Promise<number> {
  const since = keysOf().returns ?? new Date(Date.now() - DAY).toISOString();
  const begun = new Date().toISOString();
  const from = new Date(Date.parse(since) - DAY).toISOString();
  const seen = new Set<string>();
  let fresh = 0;
  for (const field of ['createdAt.gte', 'updatedAt.gte'])
    for (let offset = 0; offset <= 1000; offset += 1000) {
      const { customerReturns = [] } = await ask(
        settings,
        'GET',
        `/order/customer-returns?${new URLSearchParams({ [field]: from, limit: '1000', offset: String(offset) })}`,
        undefined,
        TRIAL,
      );
      for (const one of customerReturns)
        if (!seen.has(String(one.id))) {
          seen.add(String(one.id));
          if (await takeReturn(settings, one)) fresh++;
        }
      if (customerReturns.length < 1000) break;
    }
  await saveKeys('allegro', { ...keysOf(), returns: begun });
  return fresh;
}
/** Passes on refusals decided in the shop. */
export const sendRefusals = (settings: Settings): Promise<number> =>
  workLinks('allegro', 'no', async (link) => {
    const item = await findCase(link.ref);
    if (item?.status !== 'rejected') return '-';
    await ask(
      settings,
      'POST',
      `/order/customer-returns/${encodeURIComponent(link.outside_id)}/rejection`,
      { rejection: { code: 'REFUND_REJECTED', reason: (item.data.answer ?? '').slice(0, 250) } },
      TRIAL,
    );
    return link.outside_id;
  });

/** A name that is the same each time, so an order repeated after a lost answer never returns the money twice. */
const commandId = (item: Case, tries: number): string => {
  const hex = createHash('sha256').update(`${item.data.market!.id}:${tries}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};
/** Orders Allegro to give the money for a return back, and marks it in the shop. */
export async function refundReturn(settings: Settings, item: Case, delivery: boolean, userId: number | null): Promise<string> {
  const market = item.data.market;
  const order = await findOrder(item.order_id);
  if (!market || !order?.data.market) throw new Error('Nie ma takiego zgłoszenia.');
  if (market.refunded) throw new Error('Pieniądze za ten zwrot są już oddane.');
  if (item.status === 'rejected') throw new Error('To zgłoszenie jest odrzucone.');
  const form = await ask(settings, 'GET', `/order/checkout-forms/${encodeURIComponent(order.data.market.id)}`);
  if (!form.payment?.id || form.payment.type === 'CASH_ON_DELIVERY')
    throw new Error('Za to zamówienie zapłacono poza Allegro. Zrób przelew na konto kupującego.');
  const lineItems: object[] = [];
  for (const { offer, quantity } of market.items) {
    let left = quantity;
    for (const line of form.lineItems ?? []) {
      if (String(line.offer?.id) !== offer || left < 1) continue;
      const some = Math.min(left, Number(line.quantity) || 1);
      lineItems.push({ id: line.id, type: 'QUANTITY', quantity: some });
      left -= some;
    }
  }
  if (!lineItems.length) throw new Error('Nie ma czego zwrócić.');
  const tries = market.tries ?? 0;
  const command = commandId(item, tries);
  const answer = await ask(settings, 'POST', '/payments/refunds', {
    payment: { id: form.payment.id },
    order: { id: order.data.market.id },
    commandId: command,
    reason: 'REFUND',
    lineItems,
    ...(delivery && toCents(form.delivery?.cost?.amount)
      ? { delivery: { value: { amount: form.delivery.cost.amount, currency: form.delivery.cost.currency } } }
      : {}),
  });
  if (['VALIDATE_FAILED', 'CANCELED'].includes(answer?.status)) {
    await change(item, { tries: tries + 1 });
    throw new Error('Allegro odrzuciło ten zwrot pieniędzy. Sprawdź zamówienie na Allegro.');
  }
  const amount = toCents(answer?.totalValue?.amount) ?? 0;
  await change(item, { refunded: true });
  await addNote(order.id, t('Allegro oddaje kupującemu {amount}.', { amount: money(amount, order.currency) }, mainLanguage()), userId);
  const fresh = (await findCase(item.id))!;
  if (fresh.status === 'open') await answerCase(fresh, 'accepted', '', userId);
  const whole = amount >= order.total;
  await doAction(
    'shop:refund' as never,
    order as never,
    { amount, currency: order.currency, operator: 'allegro', reference: command, whole } as never,
  );
  if (whole) await moveOrder((await findOrder(order.id))!, 'refunded', userId);
  return money(amount, order.currency);
}

/** Sends invoices and corrections to orders on Allegro, once KSeF has given them numbers. */
export async function sendBills(settings: Settings): Promise<number> {
  let since = keysOf().bills;
  if (!since) {
    since = now();
    await saveKeys('allegro', { ...keysOf(), bills: since });
  }
  for (const row of await all<{ id: number; outside_id: string }>(
    "SELECT i.id, l.outside_id FROM {shop_invoices} i JOIN {shop_links} l ON l.ref = i.order_id AND l.target = 'allegro' AND l.kind = 'in' WHERE i.kind IN ('invoice', 'correction') AND i.created_at >= ? AND (i.ksef_env = '' OR i.ksef_number <> '') AND NOT EXISTS (SELECT 1 FROM {shop_links} b WHERE b.target = 'allegro' AND b.kind = 'bill' AND b.ref = i.id) ORDER BY i.id LIMIT 100",
    since,
  ))
    await queue('allegro', 'bill', Number(row.id), { outside_id: row.outside_id });
  return workLinks('allegro', 'bill', async (link, again) => {
    const invoice = await findInvoice(link.ref);
    if (!invoice) throw new Refused('Nie ma takiego dokumentu.');
    const path = `/order/checkout-forms/${encodeURIComponent(link.outside_id)}/invoices`;
    if (again && ((await ask(settings, 'GET', path)).invoices ?? []).some((one: any) => one.invoiceNumber === invoice.number))
      return link.outside_id;
    const parent = invoice.parent_id ? await findInvoice(invoice.parent_id) : null;
    const form = new FormData();
    form.set('invoiceNumber', invoice.number);
    form.set(
      'file',
      new File([new Uint8Array(await invoicePdf(invoice, parent))], `${invoice.number.replace(/[^\w-]+/g, '-')}.pdf`, {
        type: 'application/pdf',
      }),
    );
    await ask(settings, 'POST', `/order/${encodeURIComponent(link.outside_id)}/billing-documents/files`, form);
    return link.outside_id;
  });
}
