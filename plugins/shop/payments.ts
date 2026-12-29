import { randomBytes } from 'node:crypto';
import { all, count, get, insert, now, run, transaction } from '@/core/db';
import { isFrozen } from '@/core/freeze';
import { labels, mainLanguage, t } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option, setOption } from '@/core/options';
import { doAction } from '@/core/hooks';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { returnable } from './cases';
import { gatewayOf, GATEWAYS, Refused, type Card, type Said, type Way } from './gateways';
import { settleDifference } from './hand';
import { money } from './money';
import { addNote, dueOf, expireOrders, findOrder, moveOrder, NEXT, type Order, type Payment } from './orders';

type Settings = Record<string, any>;
export interface PaymentRow {
  id: number;
  order_id: number;
  operator: string;
  reference: string;
  outside_id: string;
  status: 'started' | 'paid' | 'failed';
  amount: number;
  currency: string;
  refunded: number;
  checked_at: string | null;
  /** The payout this money came with. */ payout_id: number | null;
  created_at: string;
}
export interface RefundRow {
  id: number;
  payment_id: number;
  amount: number;
  reference: string;
  status: 'waiting' | 'done' | 'failed';
  note: string;
  created_at: string;
}
export const REFUND_STATUS: Record<RefundRow['status'], string> = labels({ waiting: 'Zlecony', done: 'Zwrócony', failed: 'Odrzucony' });
/** Time for paying at the operator, and a little more for its report to arrive before the pieces are let go. */
const MINUTES = 45;
const HOLD = 60;
/** Attempts for one order; whoever needs more is trying out cards that are not theirs. */
const ATTEMPTS = 8;
const settingsOf = (): Settings => option<Settings>('plugin_shop', {});
export const notifyUrl = (id: string): string => siteUrl(`/pressa/shop/notify?by=${id}`);

export function onlinePayments(settings: Settings, page: () => Promise<string>): Payment[] {
  const start: Payment['start'] = async (order, token) => startPayment(order, `${siteUrl(await page())}?order=${token}`);
  const known = settings.pay_later ? option<Record<string, Way[]>>('shop_ways', {}) : {};
  return GATEWAYS.filter((gateway) => gateway.ready(settings)).flatMap((gateway) => [
    { id: gateway.id, name: gateway.name(), about: gateway.about(), text: '', fee: 0, later: false, hold: HOLD, start },
    ...(known[gateway.id] ?? []).map((way): Payment => ({
      id: `${gateway.id}.${way.id}`,
      name: way.name,
      about:
        way.kind === 'parts'
          ? t('Zapłacisz w ratach. O kredycie decyduje firma, która go udziela.')
          : t('Kupujesz teraz, płacisz później firmie, która udziela odroczenia.'),
      text: '',
      fee: 0,
      later: false,
      hold: HOLD,
      range: way.range,
      start,
    })),
  ]);
}
/** Asks operators which ways of paying later this shop has. A silent operator keeps its last answer. */
export async function refreshWays(): Promise<number> {
  const settings = settingsOf();
  const known = { ...option<Record<string, Way[]>>('shop_ways', {}) };
  for (const gateway of GATEWAYS) {
    if (!gateway.ways || !gateway.ready(settings)) {
      delete known[gateway.id];
      continue;
    }
    try {
      known[gateway.id] = await gateway.ways(settings);
    } catch (error) {
      console.error('[shop]', (error as Error).message);
    }
  }
  if (JSON.stringify(known) !== JSON.stringify(option('shop_ways', {}))) await setOption('shop_ways', known);
  return Object.values(known).flat().length;
}
/** Begins an attempt to pay and gives the address of the operator. Earlier attempts stay, in case one of them succeeds after all. */
export async function startPayment(order: Order, back: string): Promise<string> {
  const settings = settingsOf();
  const gateway = gatewayOf(order.payment);
  if (!gateway?.ready(settings)) throw new Error('Ta płatność jest teraz wyłączona. Napisz do nas.');
  if ((await count('SELECT COUNT(*) FROM {shop_payments} WHERE order_id = ?', order.id)) >= ATTEMPTS)
    throw new Error('Za dużo prób płatności tego zamówienia. Napisz do nas.');
  const until = new Date(Date.now() + HOLD * 6e4).toISOString();
  // The pieces wait as long as the new attempt may take; an order that is no longer waiting cannot be paid.
  if (
    !(
      await run(
        "UPDATE {shop_orders} SET expires_at = CASE WHEN expires_at > ? THEN expires_at ELSE ? END WHERE id = ? AND status = 'new'",
        until,
        until,
        order.id,
      )
    ).changes
  )
    throw new Error('Tego zamówienia nie można już opłacić.');
  const attempt = {
    reference: `${order.id}-${randomBytes(12).toString('hex')}`,
    outside_id: '',
    amount: dueOf(order),
    currency: order.currency,
  };
  const id = await insert('shop_payments', {
    ...attempt,
    order_id: order.id,
    operator: gateway.id,
    status: 'started',
    refunded: 0,
    checked_at: null,
    created_at: now(),
  });
  try {
    const { url, outside } = await gateway.start(settings, {
      ...attempt,
      number: order.number,
      email: order.email,
      name: order.data.address.name,
      language: order.data.language,
      back,
      notify: notifyUrl(gateway.id),
      address: currentVisit()?.address ?? '',
      minutes: MINUTES,
      way: order.payment.split('.')[1],
      keep: !!order.data.keep || (await count('SELECT COUNT(*) FROM {shop_subscriptions} WHERE order_id = ?', order.id)) > 0,
    });
    // The report may be quicker than this answer, and what it said must stay.
    if (outside) await run("UPDATE {shop_payments} SET outside_id = ? WHERE id = ? AND outside_id = ''", outside, id);
    return url;
  } catch (error) {
    if (error instanceof Refused) await run("UPDATE {shop_payments} SET status = 'failed' WHERE id = ? AND status = 'started'", id);
    throw error;
  }
}

/** Pays an order with the card used for an earlier one. False when the customer has to do it. */
export async function chargeAgain(order: Order, earlier: number, card?: Card): Promise<boolean> {
  const settings = settingsOf();
  const gateway = gatewayOf(order.payment);
  const before = await get<PaymentRow>(
    "SELECT * FROM {shop_payments} WHERE order_id = ? AND operator = ? AND status = 'paid' ORDER BY id DESC LIMIT 1",
    earlier,
    gateway?.id ?? '',
  );
  if (!gateway?.again || !gateway.ready(settings) || (!before && !card)) return false;
  const attempt = {
    reference: `${order.id}-${randomBytes(12).toString('hex')}`,
    outside_id: '',
    amount: dueOf(order),
    currency: order.currency,
  };
  const id = await insert('shop_payments', {
    ...attempt,
    order_id: order.id,
    operator: gateway.id,
    status: 'started',
    refunded: 0,
    checked_at: null,
    created_at: now(),
  });
  try {
    const ask = (): Promise<Said> => gateway.again!(settings, before ?? null, { ...attempt, number: order.number }, card);
    // After a lost answer the same question is safe, because the operator knows it by its reference.
    const said = await ask().catch((error) => {
      if (error instanceof Refused) throw error;
      return ask();
    });
    if (said.outside) await run("UPDATE {shop_payments} SET outside_id = ? WHERE id = ? AND outside_id = ''", said.outside, id);
    await settle(gateway.id, { ...said, reference: attempt.reference });
    // Money on its way needs nothing from the customer either.
    return said.state !== 'failed';
  } catch (error) {
    if (error instanceof Refused) await run("UPDATE {shop_payments} SET status = 'failed' WHERE id = ? AND status = 'started'", id);
    console.error('[shop]', (error as Error).message);
    return false;
  }
}

export async function tellOwner(order: Order, text: string): Promise<void> {
  await addNote(order.id, text, null);
  const to = settingsOf().notify || option('admin_email');
  if (to)
    await sendMail({
      to,
      subject: t('Sprawdź płatność zamówienia {number}', { number: order.number }, mainLanguage()),
      html: `<p>${escapeHtml(text)}</p><p><a href="${siteUrl(`/admin/x/shop/orders?id=${order.id}`)}">${escapeHtml(order.number)}</a></p>`,
    }).catch((error) => console.error('[shop]', error.message));
}
/**
 * Takes what the operator said. The same report may come many times and at one moment with a
 * question of ours, so only the first one that says "paid" does anything.
 */
export async function settle(operator: string, said: Said): Promise<void> {
  if (said.refund) {
    await settleRefund(operator, said);
    return;
  }
  const row = await get<PaymentRow>('SELECT * FROM {shop_payments} WHERE reference = ? AND operator = ?', said.reference ?? '', operator);
  if (!row || row.status === 'paid') return;
  if (said.state === 'waiting') return;
  if (said.state === 'failed') {
    await run("UPDATE {shop_payments} SET status = 'failed' WHERE id = ? AND status = 'started'", row.id);
    return;
  }
  const order = (await findOrder(row.order_id))!;
  const say = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());
  if (said.amount !== row.amount || said.currency !== row.currency) {
    await tellOwner(
      order,
      say('Operator zgłosił inną kwotę niż zamówienie: {amount}. Zamówienie nie zostało oznaczone jako opłacone.', {
        amount: money(said.amount || 0, said.currency || row.currency),
      }),
    );
    return;
  }
  if (
    !(
      await run(
        "UPDATE {shop_payments} SET status = 'paid', outside_id = ?, checked_at = ? WHERE id = ? AND status != 'paid'",
        said.outside || row.outside_id,
        now(),
        row.id,
      )
    ).changes
  )
    return;
  if (order.status === 'new' && (await moveOrder(order, 'paid', null))) {
    // The order was corrected while the customer was paying, so the panel has to show the difference.
    const fresh = (await findOrder(order.id))!;
    if (row.amount !== dueOf(fresh))
      await run('UPDATE {shop_orders} SET data = ? WHERE id = ?', JSON.stringify({ ...fresh.data, settled: row.amount }), order.id);
    return;
  }
  // The money has come for an order that no longer waits for it: it was let go, cancelled or paid already.
  await tellOwner(
    order,
    (await findOrder(order.id))!.status === 'cancelled'
      ? say('Płatność przyszła po anulowaniu zamówienia. Towar wrócił już na stan. Zwróć pieniądze albo umów się z klientem.')
      : say('Zamówienie zostało opłacone drugi raz. Zwróć jedną z płatności.'),
  );
}
/**
 * Finishes orders whose money has come although nobody wrote it down in the order, because the
 * server stopped at that very moment. The two minutes leave time to whoever is doing it now.
 */
export async function finishPaid(at = Date.now()): Promise<number> {
  let done = 0;
  for (const { id } of await all<{ id: number }>(
    "SELECT o.id FROM {shop_orders} o WHERE o.status = 'new' AND EXISTS (SELECT 1 FROM {shop_payments} p WHERE p.order_id = o.id AND p.status = 'paid' AND (p.checked_at IS NULL OR p.checked_at < ?)) ORDER BY o.id LIMIT 200",
    new Date(at - 2 * 6e4).toISOString(),
  )) {
    try {
      const order = await findOrder(id);
      if (order?.status === 'new' && (await moveOrder(order, 'paid', null))) done++;
    } catch (error) {
      console.error('[shop]', (error as Error).message);
    }
  }
  return done;
}
/** Asks the operator about attempts that have not ended, because a report can get lost. */
export async function refreshPayments(orderId?: number): Promise<void> {
  // Nothing can be written down now, and the operator keeps the answer until it can.
  if (isFrozen()) return;
  const settings = settingsOf();
  const rows = await all<PaymentRow>(
    `SELECT * FROM {shop_payments} WHERE status = 'started' AND created_at >= ? AND (checked_at IS NULL OR checked_at < ?) ${orderId ? 'AND order_id = ?' : ''} ORDER BY id DESC LIMIT 40`,
    new Date(Date.now() - 2 * 864e5).toISOString(),
    new Date(Date.now() - (orderId ? 5000 : 6e5)).toISOString(),
    ...(orderId ? [orderId] : []),
  );
  for (const row of rows) {
    const gateway = gatewayOf(row.operator);
    if (!gateway?.ready(settings)) continue;
    await run('UPDATE {shop_payments} SET checked_at = ? WHERE id = ?', now(), row.id);
    try {
      await settle(row.operator, { ...(await gateway.check(settings, row)), reference: row.reference });
    } catch (error) {
      console.error('[shop]', (error as Error).message);
    }
  }
}
/** Asks how refunds have ended at operators that send no report about them. */
export async function refreshRefunds(): Promise<void> {
  const settings = settingsOf();
  const rows = await all<RefundRow & { outside: string }>(
    "SELECT r.*, r.outside_id AS outside FROM {shop_refunds} r WHERE r.status = 'waiting' AND r.outside_id != '' AND r.created_at >= ? ORDER BY r.id DESC LIMIT 40",
    new Date(Date.now() - 45 * 864e5).toISOString(),
  );
  for (const refund of rows) {
    const row = (await get<PaymentRow>('SELECT * FROM {shop_payments} WHERE id = ?', refund.payment_id))!;
    const gateway = gatewayOf(row.operator);
    if (!gateway?.refunded || !gateway.ready(settings)) continue;
    try {
      const state = await gateway.refunded(settings, row, refund.outside);
      if (state !== 'waiting') await endRefund(refund, row, state === 'paid');
    } catch (error) {
      console.error('[shop]', (error as Error).message);
    }
  }
}
/** Before the pieces of an unpaid order are let go, the operator is asked once more. */
export async function expireUnpaid(): Promise<number> {
  await finishPaid();
  for (const { id } of await all<{ id: number }>(
    "SELECT o.id FROM {shop_orders} o WHERE o.status = 'new' AND o.expires_at IS NOT NULL AND o.expires_at <= ? AND EXISTS (SELECT 1 FROM {shop_payments} p WHERE p.order_id = o.id AND p.status = 'started') LIMIT 50",
    now(),
  ))
    await refreshPayments(Number(id));
  return expireOrders();
}

export const paymentsOf = (orderId: number): Promise<PaymentRow[]> =>
  all<PaymentRow>('SELECT * FROM {shop_payments} WHERE order_id = ? ORDER BY id', orderId);
export const refundsOf = (orderId: number): Promise<RefundRow[]> =>
  all<RefundRow>(
    'SELECT r.* FROM {shop_refunds} r JOIN {shop_payments} p ON p.id = r.payment_id WHERE p.order_id = ? ORDER BY r.id',
    orderId,
  );
/** Gives back the whole payment or a part. The amount is set aside first, so two people at once never return more than was paid. */
export async function refundPayment(paymentId: number, amount: number, userId: number | null): Promise<RefundRow['status']> {
  const row = await get<PaymentRow>('SELECT * FROM {shop_payments} WHERE id = ?', paymentId);
  if (row?.status !== 'paid' || !Number.isInteger(amount) || amount < 1) throw new Error('Podaj kwotę zwrotu.');
  const reference = `r${row.id}-${randomBytes(12).toString('hex')}`;
  const id = await transaction(async () => {
    if (
      !(await run('UPDATE {shop_payments} SET refunded = refunded + ? WHERE id = ? AND refunded + ? <= amount', amount, row.id, amount))
        .changes
    )
      throw new Error('Tyle nie da się już zwrócić.');
    return insert('shop_refunds', {
      payment_id: row.id,
      amount,
      reference,
      outside_id: '',
      status: 'waiting',
      note: '',
      user_id: userId,
      created_at: now(),
    });
  });
  await addNote(row.order_id, t('Zlecono zwrot: {amount}.', { amount: money(amount, row.currency) }, mainLanguage()), userId);
  return sendRefund(id, true);
}
/** Sends a refund to the operator. It can be sent again after a lost answer, because the same name never makes two refunds. */
export async function sendRefund(id: number, first = false): Promise<RefundRow['status']> {
  const refund = await get<RefundRow>('SELECT * FROM {shop_refunds} WHERE id = ?', id);
  const row = refund && (await get<PaymentRow>('SELECT * FROM {shop_payments} WHERE id = ?', refund.payment_id));
  if (!refund || !row || refund.status !== 'waiting') throw new Error('Tego zwrotu nie da się ponowić.');
  const gateway = gatewayOf(row.operator)!;
  try {
    const { state, outside } = await gateway.refund(settingsOf(), row, refund.amount, refund.reference, notifyUrl(gateway.id));
    await run("UPDATE {shop_refunds} SET outside_id = ?, note = '' WHERE id = ?", outside, id);
    // The money counts from the first good answer, so a refund whose answer got lost is counted here.
    if (state !== 'waiting') await endRefund({ ...refund, note: '' }, row, state === 'paid');
    // Przelewy24 gives no answer here that the money has gone back, so an accepted order for it has to be enough.
    else if (row.operator === 'p24') {
      await tellReturned(refund, row);
      await markReturned(row);
    }
    if (state !== 'failed' && (first || refund.note)) await countRefund(refund, row);
    return state === 'paid' ? 'done' : state === 'failed' ? 'failed' : 'waiting';
  } catch (error) {
    if (error instanceof Refused) {
      await endRefund(refund, row, false, error.message);
      throw error;
    }
    // Nobody knows whether the operator has done it, so the amount stays set aside.
    await run('UPDATE {shop_refunds} SET note = ? WHERE id = ?', (error as Error).message.slice(0, 500), id);
    throw new Error(
      'Operator nie odpowiedział, więc nie wiadomo, czy zwrot ruszył. Ponów go przyciskiem przy zwrocie: nie wykona się dwa razy.',
    );
  }
}
/**
 * Gives back a part of what was paid for an order, and says how much in the language of the customer.
 * Where no operator can do it, a note tells the owner to send the money; `{amount}` stands for the sum.
 */
export async function refundOrder(order: Order, amount: number, note: string): Promise<string> {
  if (!order.paid_at || order.status === 'refunded' || amount < 1) return '';
  const text = money(amount, order.currency, order.data.language);
  const online = (await paymentsOf(order.id)).find((payment) => payment.status === 'paid' && payment.amount - payment.refunded >= amount);
  if (online)
    try {
      await refundPayment(online.id, amount, null);
      return text;
    } catch (error) {
      console.error('[shop]', (error as Error).message);
    }
  await addNote(order.id, t(note, { amount: text }, mainLanguage()), null);
  return text;
}
async function endRefund(refund: RefundRow, row: PaymentRow, good: boolean, note = ''): Promise<void> {
  const ended = await transaction(async () => {
    if (
      !(
        await run(
          "UPDATE {shop_refunds} SET status = ?, note = ? WHERE id = ? AND status = 'waiting'",
          good ? 'done' : 'failed',
          note.slice(0, 500),
          refund.id,
        )
      ).changes
    )
      return false;
    if (!good) await run('UPDATE {shop_payments} SET refunded = refunded - ? WHERE id = ?', refund.amount, row.id);
    return true;
  });
  if (!ended) return;
  if (good) {
    // Money ordered at Przelewy24 was told about at once, because no answer from there is certain to come.
    if (row.operator !== 'p24') await tellReturned(refund, row);
    await markReturned(row);
    // A report may bring the answer that got lost.
    if (refund.note) await countRefund(refund, row);
  } else
    await tellOwner(
      (await findOrder(row.order_id))!,
      t('Operator odrzucił zwrot {amount}.', { amount: money(refund.amount, row.currency) }, mainLanguage()),
    );
}
/** Takes a refund off what is left to settle after a correction. */
async function countRefund(refund: RefundRow, row: PaymentRow): Promise<void> {
  const order = await findOrder(row.order_id);
  if (order) await settleDifference(order, refund.amount);
}
/**
 * Whether money that went back means that the order did as well. A gift card pays a part no operator
 * knows about, so with one it takes a return of every piece.
 */
const comesBack = async (order: Order): Promise<boolean> =>
  !order.voucher_total || order.status === 'refunded' || (await returnable(order)).every((line) => !line.left);
/** Tells other plugins that money has gone back, also when it was only a part of it. */
async function tellReturned(refund: RefundRow, row: PaymentRow): Promise<void> {
  const [order, fresh] = [await findOrder(row.order_id), await get<PaymentRow>('SELECT * FROM {shop_payments} WHERE id = ?', row.id)];
  if (order && fresh)
    await doAction('shop:refund', order, {
      amount: refund.amount,
      currency: row.currency,
      operator: row.operator,
      reference: refund.reference,
      whole: fresh.refunded >= fresh.amount && (await comesBack(order)),
    });
}
/** An order whose whole payment went back is refunded. */
async function markReturned(row: PaymentRow): Promise<void> {
  const [order, fresh] = [await findOrder(row.order_id), await get<PaymentRow>('SELECT * FROM {shop_payments} WHERE id = ?', row.id)];
  const others = await count(
    "SELECT COUNT(*) FROM {shop_payments} WHERE order_id = ? AND status = 'paid' AND refunded < amount",
    row.order_id,
  );
  if (!order || !fresh || fresh.refunded < fresh.amount || others || !NEXT[order.status].includes('refunded')) return;
  if (await comesBack(order)) {
    await moveOrder(order, 'refunded', null);
    return;
  }
  const text = t(
    'Zwrócono całą wpłatę, a kwota z karty podarunkowej została w zamówieniu. Jeśli wraca całe zamówienie, zmień jego stan na „Zwrócone”.',
    {},
    mainLanguage(),
  );
  // Przelewy24 comes here twice: when it takes the refund and when it has sent the money.
  if (!(await get("SELECT 1 AS found FROM {shop_events} WHERE order_id = ? AND kind = 'note' AND text = ?", order.id, text)))
    await addNote(order.id, text, null);
}
async function settleRefund(operator: string, said: Said): Promise<void> {
  const refund = await get<RefundRow & { operator: string }>(
    'SELECT r.*, p.operator FROM {shop_refunds} r JOIN {shop_payments} p ON p.id = r.payment_id WHERE r.reference = ?',
    said.refund!,
  );
  if (refund?.operator !== operator || said.state === 'waiting') return;
  await endRefund(refund, (await get<PaymentRow>('SELECT * FROM {shop_payments} WHERE id = ?', refund.payment_id))!, said.state === 'paid');
}
