import { all, now, run } from '@/core/db';
import { mainLanguage, t } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { escapeHtml } from '@/core/util';
import { putInto, type CartData } from './cart';
import { offerOf } from './catalog';
import { answersOf, isComing, questionsOf, readCustomFile, type Answer } from './custom';
import { money } from './money';
import { dueOf, linesOf, type Order } from './orders';

/**
 * Puts the things of an earlier order into a basket. Prices are those of today, and so are the
 * questions about a product: an answer stays only when the same question is still asked. A delivery
 * that repeats is not started again, because this is one more purchase and not a new agreement.
 */
export async function orderAgain(data: CartData, order: Order, known: boolean): Promise<{ data: CartData; lost: number }> {
  let [next, lost] = [data, 0];
  for (const line of await linesOf(order.id)) {
    const offer = line.item_id ? await offerOf(Number(line.item_id)) : null;
    if (!offer || ((offer.fields.shop_members || offer.fields.shop_secret) && !known)) {
      lost++;
      continue;
    }
    const before = answersOf(line.custom);
    const custom = questionsOf(offer.fields).flatMap((one): Answer[] | null[] => {
      const said = before.find((answer) => (answer.key ?? answer.label) === (one.key.startsWith('c') ? one.label : one.key));
      const good =
        said &&
        (one.type !== 'select' || one.options.includes(said.value)) &&
        (one.type !== 'date' || isComing(said.value)) &&
        (!said.file || !!readCustomFile(said.file));
      return good ? [{ ...said, price: one.price }] : one.required ? [null] : [];
    });
    if (custom.includes(null as never)) {
      lost++;
      continue;
    }
    const size = next.lines.reduce((sum, one) => sum + one.quantity, 0);
    next = putInto(next, offer.item.id, Number(line.quantity), custom as Answer[]);
    if (next.lines.reduce((sum, one) => sum + one.quantity, 0) === size) lost++;
  }
  return { data: next, lost };
}
/** Orders that can be repeated: those with things from the shop. */
export async function repeatable(ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  return new Set(
    (
      await all<{ order_id: number }>(
        `SELECT DISTINCT order_id FROM {shop_lines} WHERE item_id IS NOT NULL AND order_id IN (${ids.map(() => '?').join(', ')})`,
        ...ids,
      )
    ).map((row) => Number(row.order_id)),
  );
}
export const againButton = (field: 'order' | 'id', value: string | number): string =>
  `<form method="post" action="/pressa/shop/again"><input type="hidden" name="${field}" value="${escapeHtml(String(value))}"><button class="ghost">${escapeHtml(t('Kup ponownie'))}</button></form>`;

/**
 * Reminds once of a transfer that has not come, before the order is cancelled. Nobody hears of it
 * in the first half of the time to pay, because the money may be on its way.
 */
export async function remindTransfers(): Promise<number> {
  const settings = option<Record<string, any>>('plugin_shop', {});
  const days = Number(settings.transfer_remind ?? 2);
  if (!(days > 0)) return 0;
  let sent = 0;
  for (const row of await all<any>(
    `SELECT * FROM {shop_orders} o WHERE status = 'new' AND payment = 'transfer' AND expires_at IS NOT NULL AND expires_at > ? AND expires_at <= ? AND data NOT LIKE '%"reminded":%' AND NOT EXISTS (SELECT 1 FROM {shop_payments} p WHERE p.order_id = o.id AND p.status IN ('started', 'paid')) ORDER BY id LIMIT 200`,
    now(),
    new Date(Date.now() + days * 864e5).toISOString(),
  )) {
    const [from, until] = [Date.parse(row.created_at), Date.parse(row.expires_at)];
    const data = JSON.parse(row.data);
    if (Date.now() < from + (until - from) / 2 || data.market || data.giving || !row.email) continue;
    // Written down first, so a fault never turns into a second letter.
    const kept = await run(
      "UPDATE {shop_orders} SET data = ?, updated_at = ? WHERE id = ? AND status = 'new' AND updated_at = ?",
      JSON.stringify({ ...data, reminded: now() }),
      now(),
      row.id,
      row.updated_at,
    );
    if (!kept.changes) continue;
    const code = data.language || mainLanguage();
    const say = (text: string, values?: Record<string, string>): string => escapeHtml(t(text, values, code));
    await sendMail({
      to: row.email,
      subject: t('Zamówienie {number} czeka na wpłatę', { number: row.number }, code),
      html: `<p>${say('Nie mamy jeszcze Twojego przelewu za zamówienie {number}. Czekamy na niego do {date}, potem zamówienie się anuluje.', { number: row.number, date: new Date(row.expires_at).toLocaleDateString(code, { dateStyle: 'long' }) })}</p><p><strong>${say('Dane do płatności')}</strong><br>${escapeHtml(String(data.paymentText ?? '')).replace(/\n/g, '<br>')}<br>${say('Tytuł: {number}', { number: row.number })}<br>${say('Kwota: {total}', { total: money(dueOf(row), row.currency, code) })}</p><p>${say('Jeśli przelew jest już w drodze, nic nie rób.')}</p>`,
    })
      .then(() => sent++)
      .catch((error) => console.error('[shop]', error.message));
  }
  return sent;
}
