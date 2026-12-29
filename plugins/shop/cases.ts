import { answersOf } from './custom';
import { all, get, insert, json, now, run, transaction } from '@/core/db';
import { doAction } from '@/core/hooks';
import { labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { meta } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { returnPieces } from './lots';
import { photoStore } from './photos';
import { findOrder, linesOf, type Order, type OrderLine } from './orders';

export type CaseKind = 'withdrawal' | 'return' | 'complaint';
export const CASE_KIND: Record<CaseKind, string> = labels({ withdrawal: 'Odstąpienie od umowy', return: 'Zwrot', complaint: 'Reklamacja' });
export type CaseStatus = 'draft' | 'open' | 'accepted' | 'rejected' | 'closed';
export const CASE_STATUS: Record<CaseStatus, string> = labels({
  draft: 'Niepotwierdzone',
  open: 'Do rozpatrzenia',
  accepted: 'Uznane',
  rejected: 'Odrzucone',
  closed: 'Zakończone',
});
export const WANTS: Record<string, string> = labels({
  repair: 'Naprawa',
  replace: 'Wymiana',
  price: 'Obniżenie ceny',
  refund: 'Zwrot pieniędzy',
});
export interface CaseLine {
  line: number;
  name: string;
  quantity: number;
  amount: number;
}
export interface CaseData {
  name: string;
  email: string;
  lines: CaseLine[];
  reason: string;
  wants: string;
  language: string;
  answer?: string;
  /** Pictures of a complaint. */ photos?: string[];
  /** A return reported on a marketplace, which talks to the customer itself. */
  market?: {
    name: string;
    id: string;
    number: string;
    items: { offer: string; quantity: number }[];
    parcels: string[];
    /** Account for returning money that did not go through the marketplace. */ account?: string;
    refunded?: boolean;
    /** The refusal was made there, so it is not sent back. */ refused?: boolean;
    tries?: number;
  };
  /** Set when the period for withdrawing may have passed; a person decides. */ late?: boolean;
}
export interface Case {
  id: number;
  order_id: number;
  kind: CaseKind;
  status: CaseStatus;
  data: CaseData;
  stocked: number;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}
const pictures = photoStore('shop-cases');
export const { store: storeCasePhotos, drop: dropCasePhotos } = pictures;
/** A picture of one case. Nobody gets one that belongs elsewhere, even under its right name. */
export const casePhoto = (item: Case | null, name: string): Buffer | null =>
  item?.data.photos?.includes(name) ? pictures.read(name) : null;
const hydrate = (row: any): Case => ({ ...row, data: json(row.data, {}) });
export const findCase = async (id: number): Promise<Case | null> => {
  const row = await get('SELECT * FROM {shop_cases} WHERE id = ?', id);
  return row ? hydrate(row) : null;
};
export const casesOf = async (orderId: number): Promise<Case[]> =>
  (await all("SELECT * FROM {shop_cases} WHERE order_id = ? AND status != 'draft' ORDER BY id", orderId)).map(hydrate);
/** Both the money after a withdrawal and the answer to a complaint are due within 14 days. */
export const DAYS = 14;
export const dueOf = (item: Case): string => new Date(Date.parse(item.sent_at ?? item.created_at) + DAYS * 864e5).toISOString();

export interface Returnable extends OrderLine {
  left: number;
  /** The law gives no right to withdraw from this one. */ final: boolean;
}
/** Lines of an order with the number of pieces that are not in another case yet. */
export async function returnable(order: Order): Promise<Returnable[]> {
  const taken = new Map<number, number>();
  for (const item of await casesOf(order.id))
    if (item.kind !== 'complaint' && item.status !== 'rejected')
      for (const line of item.data.lines) taken.set(line.line, (taken.get(line.line) ?? 0) + line.quantity);
  return Promise.all(
    (await linesOf(order.id)).map(async (line) => {
      const fields = line.post_id ? await meta(line.post_id) : {};
      return {
        ...line,
        left: Math.max(0, line.quantity - (taken.get(Number(line.id)) ?? 0)),
        final: fields.shop_kind === 'digital' || !!fields.shop_final || answersOf(line.custom).some((one) => one.key !== 'every'),
      };
    }),
  );
}
/** Part of what was paid for a line that falls to some of its pieces; the last ones get what is left, so nothing is lost by rounding. */
export const partOf = (line: Pick<OrderLine, 'total' | 'quantity'>, from: number, pieces: number): number =>
  Math.round((line.total * (from + pieces)) / line.quantity) - Math.round((line.total * from) / line.quantity);
/** Whether the period for withdrawing is surely over. The day of delivery is not known, so a few days are added for the way. */
export async function isLate(order: Order, days: number): Promise<boolean> {
  const row = await get<{ created_at: string }>(
    "SELECT created_at FROM {shop_events} WHERE order_id = ? AND kind = 'status' AND (text = 'done' OR text = 'sent') ORDER BY id DESC LIMIT 1",
    order.id,
  );
  return !!row && Date.now() > Date.parse(row.created_at) + (days + 7) * 864e5;
}

/** Writes a case down before the customer confirms it, so that the summary shows exactly what will be sent. */
export async function draftCase(
  order: Order,
  kind: CaseKind,
  input: Omit<CaseData, 'lines' | 'late'> & { pieces: Map<number, number> },
  days: number,
): Promise<number> {
  const { pieces, ...rest } = input;
  const lines = (await returnable(order)).flatMap((line): CaseLine[] => {
    const most = kind === 'complaint' ? line.quantity : kind === 'withdrawal' && line.final ? 0 : line.left;
    const quantity = Math.min(most, Math.max(0, Math.trunc(pieces.get(Number(line.id)) ?? 0)));
    return quantity
      ? [{ line: Number(line.id), name: line.name, quantity, amount: partOf(line, line.quantity - line.left, quantity) }]
      : [];
  });
  if (!lines.length) throw new Error('Wybierz co najmniej jeden produkt.');
  return insert('shop_cases', {
    order_id: order.id,
    kind,
    status: 'draft',
    stocked: 0,
    data: JSON.stringify({
      ...rest,
      lines,
      ...(kind === 'withdrawal' && (await isLate(order, days)) ? { late: true } : {}),
    } satisfies CaseData),
    sent_at: null,
    created_at: now(),
    updated_at: now(),
  });
}
const list = (item: Case): string =>
  `<ul>${item.data.lines.map((line) => `<li>${escapeHtml(line.name)}, ${line.quantity}</li>`).join('')}</ul>`;
/** Sends a case for good. The customer gets a message with its content and the moment it came, which the law requires at once. */
export async function sendCase(id: number, link: string): Promise<Case | null> {
  const at = now();
  if (
    !(await run("UPDATE {shop_cases} SET status = 'open', sent_at = ?, updated_at = ? WHERE id = ? AND status = 'draft'", at, at, id))
      .changes
  )
    return null;
  const item = (await findCase(id))!;
  const order = (await findOrder(item.order_id))!;
  await insert('shop_events', { order_id: order.id, kind: 'case', text: `${item.kind}:${id}`, user_id: null, created_at: at });
  const code = item.data.language || mainLanguage();
  if (!item.data.market)
    await withLanguage(code, true, async () => {
      const when = new Date(at).toLocaleString(code, { dateStyle: 'long', timeStyle: 'medium', timeZone: option('timezone') });
      const row = (name: string, value: string): string =>
        value ? `<p><strong>${escapeHtml(name)}</strong><br>${escapeHtml(value).replace(/\n/g, '<br>')}</p>` : '';
      const next =
        item.kind === 'withdrawal'
          ? t(
              'Odeślij towar w ciągu 14 dni od dziś. Pieniądze zwrócimy najpóźniej 14 dni od otrzymania tego oświadczenia, ale możemy poczekać z tym na towar albo dowód jego nadania.',
            )
          : item.kind === 'complaint'
            ? t('Odpowiemy w ciągu 14 dni.')
            : t('Napiszemy, gdy rozpatrzymy zwrot.');
      await sendMail({
        to: item.data.email,
        subject: t('{kind}, zamówienie {number}', { kind: CASE_KIND[item.kind], number: order.number }),
        html: `<p>${escapeHtml(t('Potwierdzamy, że otrzymaliśmy Twoje zgłoszenie.'))}</p>${row(t('Rodzaj'), CASE_KIND[item.kind])}${row(t('Zamówienie'), order.number)}${row(t('Imię i nazwisko'), item.data.name)}${row(t('Otrzymano'), when)}<p><strong>${escapeHtml(t('Produkty'))}</strong></p>${list(item)}${row(t('Oczekiwanie'), item.data.wants ? WANTS[item.data.wants] : '')}${row(t('Treść'), item.data.reason)}${row(t('Zdjęcia'), item.data.photos?.length ? String(item.data.photos.length) : '')}<p>${escapeHtml(next)}</p>${link ? `<p><a href="${escapeHtml(link)}">${escapeHtml(t('Zobacz zamówienie'))}</a></p>` : ''}`,
      }).catch((error) => console.error('[shop]', error.message));
    });
  const to = option<Record<string, any>>('plugin_shop', {}).notify || option('admin_email');
  if (to)
    await withLanguage(mainLanguage(), true, () =>
      sendMail({
        to,
        replyTo: item.data.email,
        subject: t('{kind}, zamówienie {number}', { kind: CASE_KIND[item.kind], number: order.number }),
        html: `${list(item)}<p>${escapeHtml(item.data.reason)}</p>${item.data.photos?.length ? `<p>${escapeHtml(t('Zdjęcia'))}: ${item.data.photos.length}</p>` : ''}<p><a href="${siteUrl(`/admin/x/shop/cases?id=${id}`)}">${escapeHtml(t('Otwórz w panelu'))}</a></p>`,
      }),
    ).catch((error) => console.error('[shop]', error.message));
  return item;
}
export const NEXT_CASE: Record<CaseStatus, CaseStatus[]> = {
  draft: [],
  open: ['accepted', 'rejected'],
  accepted: ['closed'],
  rejected: ['accepted'],
  closed: [],
};
/** Decides about a case and tells the customer. */
export async function answerCase(item: Case, status: CaseStatus, answer: string, userId: number | null): Promise<void> {
  if (!NEXT_CASE[item.status].includes(status)) throw new Error('Tego stanu nie można teraz ustawić.');
  // A refusal without a reason would leave the customer with nothing to answer to.
  if (status === 'rejected' && !answer.trim()) throw new Error('Napisz klientowi, dlaczego odmawiasz.');
  const data = { ...item.data, ...(answer.trim() ? { answer: answer.trim().slice(0, 5000) } : {}) };
  if (
    !(
      await run(
        'UPDATE {shop_cases} SET status = ?, data = ?, updated_at = ? WHERE id = ? AND status = ?',
        status,
        JSON.stringify(data),
        now(),
        item.id,
        item.status,
      )
    ).changes
  )
    throw new Error('Ktoś zmienił to zgłoszenie przed chwilą. Otwórz je ponownie.');
  await insert('shop_events', {
    order_id: item.order_id,
    kind: 'case',
    text: `${item.kind}:${item.id}:${status}`,
    user_id: userId,
    created_at: now(),
  });
  await doAction('shop:case' as `${string}:${string}`, { ...item, status, data }, item.status);
  if (status === 'closed' || item.data.market) return;
  const order = (await findOrder(item.order_id))!;
  await withLanguage(item.data.language || mainLanguage(), true, () =>
    sendMail({
      to: item.data.email,
      subject: t('{kind}, zamówienie {number}: {status}', {
        kind: CASE_KIND[item.kind],
        number: order.number,
        status: CASE_STATUS[status],
      }),
      html: `<p>${escapeHtml(status === 'accepted' ? t('Uznaliśmy Twoje zgłoszenie.') : t('Nie uznaliśmy Twojego zgłoszenia.'))}</p>${answer.trim() ? `<p>${escapeHtml(answer.trim()).replace(/\n/g, '<br>')}</p>` : ''}${list(item)}`,
    }),
  ).catch((error) => console.error('[shop]', error.message));
}
/** Puts goods that came back on the shelf again, once. */
export async function restock(item: Case, userId: number | null): Promise<void> {
  await transaction(async () => {
    if (!(await run('UPDATE {shop_cases} SET stocked = 1, updated_at = ? WHERE id = ? AND stocked = 0', now(), item.id)).changes)
      throw new Error('Ten towar jest już na stanie.');
    const lines = new Map((await linesOf(item.order_id)).map((line) => [Number(line.id), line]));
    const pieces = new Map<number, number>();
    for (const { line, quantity } of item.data.lines) {
      const row = lines.get(line);
      for (const part of json<{ item: number; quantity: number }[]>(row?.parts ?? null, []))
        pieces.set(part.item, (pieces.get(part.item) ?? 0) + part.quantity * quantity);
      if (row?.item_id && row.counted) pieces.set(Number(row.item_id), (pieces.get(Number(row.item_id)) ?? 0) + quantity);
    }
    await returnPieces(item.order_id, 'returned', userId, now(), pieces);
  });
}
/** How much is to be given back. A withdrawal from the whole order returns the delivery as well. */
export async function owed(item: Case, order: Order): Promise<{ goods: number; shipping: number }> {
  const goods = item.data.lines.reduce((sum, line) => sum + line.amount, 0);
  if (item.kind !== 'withdrawal') return { goods, shipping: 0 };
  const others = (await casesOf(order.id)).filter(
    (other) => other.id !== item.id && other.kind === 'withdrawal' && other.status !== 'rejected' && other.id < item.id,
  );
  const gone = [item, ...others].flatMap((one) => one.data.lines).reduce((sum, line) => sum + line.quantity, 0);
  const all_ = (await linesOf(order.id)).reduce((sum, line) => sum + line.quantity, 0);
  return { goods, shipping: gone >= all_ ? order.shipping_total : 0 };
}
/** Removes what nobody confirmed, and reminds about cases that are due within three days. */
export async function watchCases(): Promise<number> {
  const old = new Date(Date.now() - 864e5).toISOString();
  for (const row of await all("SELECT * FROM {shop_cases} WHERE status = 'draft' AND created_at < ?", old))
    if ((await run("DELETE FROM {shop_cases} WHERE id = ? AND status = 'draft'", row.id)).changes)
      dropCasePhotos(hydrate(row).data.photos ?? []);
  const near = (
    await all("SELECT * FROM {shop_cases} WHERE status = 'open' AND sent_at < ?", new Date(Date.now() - (DAYS - 3) * 864e5).toISOString())
  ).map(hydrate);
  const to = option<Record<string, any>>('plugin_shop', {}).notify || option('admin_email');
  if (near.length && to)
    await withLanguage(mainLanguage(), true, async () =>
      sendMail({
        to,
        subject: t('Zgłoszenia klientów czekają na odpowiedź: {count}', { count: near.length }),
        html: `<ul>${(await Promise.all(near.map(async (item) => `<li><a href="${siteUrl(`/admin/x/shop/cases?id=${item.id}`)}">${escapeHtml(`${CASE_KIND[item.kind]}, ${(await findOrder(item.order_id))?.number}`)}</a>: ${escapeHtml(t('termin {date}', { date: new Date(dueOf(item)).toLocaleDateString(mainLanguage()) }))}</li>`))).join('')}</ul>`,
      }),
    ).catch((error) => console.error('[shop]', error.message));
  return near.length;
}
