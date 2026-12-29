import { all, get, insert, now, run } from '@/core/db';
import { doAction } from '@/core/hooks';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { isActive } from '@/core/plugins';
import { findPost, meta, permalink } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { today } from '../shop/catalog';
import { EVERY, type Every } from '../shop/custom';
import { gatewayOf } from '../shop/gateways';
import { money, toCents } from '../shop/money';
import { findOrder, fits, paymentsFor, placeOrder, type Order, type Payment } from '../shop/orders';
import { chargeAgain, startPayment } from '../shop/payments';
import { nextDay } from '../shop/subscriptions';
import {
  findGift,
  findMember,
  findPlan,
  giftOf,
  markOf,
  numberGift,
  settingsOf,
  sumsOf,
  type Gift,
  type GiftData,
  type Plan,
} from './model';

const DAY = 864e5;
const shop = (): Record<string, any> => option('plugin_shop', {});
/** The shop takes the money, and all of it goes to the account of the organisation: nothing here adds a fee. */
export const waysFor = async (amount: number): Promise<Payment[]> =>
  isActive('shop') && amount > 0
    ? (await paymentsFor(shop(), null, toCents)).filter((way) => !['cod', 'credit'].includes(way.id) && !way.fee && fits(way, amount))
    : [];
export const MOST = 100_000_000;
export const leastOf = (fields: Record<string, any>): number => Math.max(100, toCents(fields.gv_least || settingsOf().least || '5') ?? 500);

export async function pageOfGift(gift: Pick<Gift, 'post_id' | 'data'>): Promise<string> {
  const post = (await findPost(gift.data.page || gift.post_id)) ?? (await findPost(gift.post_id));
  return siteUrl(post?.status === 'publish' ? await permalink(post) : '/');
}
export const giftUrl = async (gift: Gift): Promise<string> => `${await pageOfGift(gift)}?gift=${markOf('gift', gift.id)}#giving`;
export const planUrl = async (plan: Plan): Promise<string> => {
  const gift = await findGift(plan.first_gift);
  return `${gift ? await pageOfGift(gift) : siteUrl('/')}?plan=${markOf('plan', plan.id)}#giving`;
};
export const titleOf = async (gift: Pick<Gift, 'post_id' | 'kind'>): Promise<string> =>
  gift.kind === 'fee' ? t('Składka członkowska') : ((await findPost(gift.post_id))?.title ?? t('Cele statutowe'));

export interface Wish {
  key: string;
  post: number | null;
  amount: number;
  way: string;
  every?: Every | '';
  name: string;
  email: string;
  shown: string;
  message: string;
  data: GiftData;
  member?: number | null;
}
async function orderFor(gift: Gift, way: Payment, keep: boolean): Promise<{ order: Order; token: string }> {
  const { data } = gift;
  return placeOrder({
    key: `gift:${gift.make_key}`.slice(0, 120),
    email: gift.email,
    userId: null,
    visitor: '',
    lines: [],
    loose: [
      {
        name: `${gift.kind === 'fee' ? '' : `${t('Darowizna')}: `}${await titleOf(gift)}`.slice(0, 180),
        sku: '',
        quantity: 1,
        total: gift.amount,
        rate: 'np',
      },
    ],
    shipping: null,
    payment: way,
    currency: 'PLN',
    data: {
      address: { name: gift.name, street: data.street, postcode: data.postcode, city: data.city, country: 'PL' },
      phone: '',
      company: '',
      nip: '',
      note: '',
      language: data.language,
      shippingName: '',
      paymentName: way.name,
      paymentText: way.text,
      extra: [],
      consents: [],
      giving: gift.id,
      ...(keep ? { keep: true } : {}),
    },
  });
}
/** Writes a gift down and gives the address where to pay. The same wish sent twice makes one gift. */
export async function give(wish: Wish): Promise<string> {
  const way = (await waysFor(wish.amount)).find((one) => one.id === wish.way);
  if (!way) throw new Error('Wybierz sposób płatności.');
  await insert('gv_gifts', {
    make_key: wish.key,
    post_id: wish.post,
    plan_id: null,
    member_id: wish.member ?? null,
    order_id: null,
    kind: wish.member ? 'fee' : 'gift',
    status: 'waiting',
    amount: wish.amount,
    name: wish.name,
    email: wish.email,
    shown: wish.shown,
    message: wish.message,
    way: way.name,
    paid_on: null,
    year: null,
    number: null,
    receipt: null,
    told: 0,
    data: JSON.stringify(wish.data),
    created_at: now(),
  }).catch(async (error) => {
    if (!(await get('SELECT 1 AS found FROM {gv_gifts} WHERE make_key = ?', wish.key))) throw error;
  });
  const gift = giftOf(await get('SELECT * FROM {gv_gifts} WHERE make_key = ?', wish.key));
  if (wish.every && !(await get('SELECT 1 AS found FROM {gv_plans} WHERE first_gift = ?', gift.id))) {
    const plan = await insert('gv_plans', {
      first_gift: gift.id,
      last_gift: gift.id,
      post_id: wish.post,
      member_id: wish.member ?? null,
      status: 'waiting',
      every: wish.every,
      amount: wish.amount,
      email: wish.email,
      way: way.id,
      next_on: nextDay(today(), wish.every),
      told_on: '',
      tries: 0,
      created_at: now(),
      updated_at: now(),
    }).catch(() => 0);
    if (plan) await run('UPDATE {gv_gifts} SET plan_id = ? WHERE id = ?', plan, gift.id);
  }
  const { order } = await orderFor(gift, way, !!wish.every);
  await run('UPDATE {gv_gifts} SET order_id = ? WHERE id = ? AND order_id IS NULL', order.id, gift.id);
  await follow(order);
  const back = await giftUrl(gift);
  if (order.status !== 'new') return back;
  if (!gatewayOf(way.id)) {
    await tellTransfer((await findGift(gift.id))!, order);
    return back;
  }
  return startPayment(order, back);
}
/** Goes with what happens to the order of a gift. */
export async function follow(order: Order): Promise<void> {
  const gift = order.data.giving ? await findGift(order.data.giving) : null;
  if (!gift) return;
  if (['paid', 'packing', 'sent', 'done'].includes(order.status)) await receive(gift, today(new Date(order.paid_at ?? Date.now())));
  else if (order.status === 'cancelled') {
    if (!(await run("UPDATE {gv_gifts} SET status = 'cancelled' WHERE id = ? AND status = 'waiting'", gift.id)).changes || !gift.plan_id)
      return;
    const plan = await findPlan(gift.plan_id);
    if (plan?.first_gift === gift.id) await run("UPDATE {gv_plans} SET status = 'ended', updated_at = ? WHERE id = ?", now(), plan.id);
    // Two gifts in a row that did not come say enough; nobody should be asked for money without an end.
    else if (plan) {
      await run(
        "UPDATE {gv_plans} SET status = CASE WHEN tries + 1 >= 2 THEN 'paused' ELSE status END, tries = tries + 1, updated_at = ? WHERE id = ?",
        now(),
        plan.id,
      );
      if ((await findPlan(plan.id))!.status === 'paused')
        await tell(
          plan,
          'Wstrzymaliśmy cykliczne wpłaty',
          'Dwie kolejne wpłaty nie dotarły, więc następnych nie będzie. Możesz je wznowić w każdej chwili.',
        );
    }
  } else if (order.status === 'refunded') {
    if ((await run("UPDATE {gv_gifts} SET status = 'refunded' WHERE id = ? AND status = 'paid'", gift.id)).changes)
      await takeBack((await findGift(gift.id))!);
  }
}
/** The money is here: a number, thanks, and what follows from it. Runs once for a gift. */
export async function receive(gift: Gift, day: string): Promise<boolean> {
  if (!(await numberGift(gift, day))) return false;
  if (gift.plan_id)
    await run(
      "UPDATE {gv_plans} SET status = CASE WHEN status = 'waiting' THEN 'active' ELSE status END, tries = 0, updated_at = ? WHERE id = ?",
      now(),
      gift.plan_id,
    );
  if (gift.member_id) await prolong(gift.member_id, gift.id);
  const fresh = (await findGift(gift.id))!;
  await thank(fresh);
  await sendCard(fresh);
  await (doAction as (name: string, ...args: unknown[]) => Promise<void>)('giving:paid', {
    ...fresh,
    title: await titleOf(fresh),
    url: await pageOfGift(fresh),
  });
  return true;
}
/** A fee moves the end of the paid period on by one. The gift remembers it, so that money given back takes the period back as well. */
export async function prolong(id: number, giftId: number): Promise<void> {
  const member = await findMember(id);
  if (!member) return;
  const until = nextDay(member.paid_until ?? member.since, member.every, Number(member.since.slice(8)));
  const { changes } = await run(
    `UPDATE {gv_members} SET paid_until = ?, updated_at = ? WHERE id = ? AND ${member.paid_until ? 'paid_until = ?' : 'paid_until IS NULL'}`,
    until,
    now(),
    id,
    ...(member.paid_until ? [member.paid_until] : []),
  );
  const gift = changes ? await findGift(giftId) : null;
  if (gift)
    await run(
      'UPDATE {gv_gifts} SET data = ? WHERE id = ?',
      JSON.stringify({ ...gift.data, fee: { member: id, from: member.paid_until, to: until } }),
      giftId,
    );
}
/** Moves the end of the paid period back by one after a fee was given back or removed. Later fees keep what they paid for. */
export async function takeBack(gift: Gift): Promise<void> {
  const member = await findMember(gift.data.fee?.member ?? gift.member_id ?? 0);
  if (gift.kind !== 'fee' || !member?.paid_until) return;
  const step = (from: string | null): string => nextDay(from ?? member.since, member.every, Number(member.since.slice(8)));
  let before = gift.data.fee ? gift.data.fee.from : null;
  for (let turn = 0, at = before; turn < 240; turn++) {
    const next = step(at);
    if (next >= member.paid_until) {
      if (next === member.paid_until) before = at;
      else if (!gift.data.fee) return;
      break;
    }
    at = next;
  }
  await run(
    'UPDATE {gv_members} SET paid_until = ?, updated_at = ? WHERE id = ? AND paid_until = ?',
    before,
    now(),
    member.id,
    member.paid_until,
  );
}

/* Letters */
const letter = (to: string, subject: string, html: string): Promise<boolean> =>
  to
    ? sendMail({ to, subject, html }).then(
        () => true,
        (error) => {
          console.error('[giving]', error.message);
          return false;
        },
      )
    : Promise.resolve(false);
/** `told` holds two marks at once: 1 for the card, 2 for the letter about the whole year. */
const CARD = 1;
const YEAR = 2;
const link = (url: string, text: string): string => `<p><a href="${escapeHtml(url)}">${escapeHtml(text)}</a></p>`;
export const paperUrl = (gift: Gift): string => siteUrl(`/pressa/giving/paper?gift=${markOf('gift', gift.id)}`);
export const yearUrl = (email: string, year: string): string =>
  siteUrl(`/pressa/giving/year?of=${encodeURIComponent(markOf('year', `${year}|${email}`))}`);
async function thank(gift: Gift): Promise<void> {
  if (!gift.email) return;
  const code = gift.data.language || mainLanguage();
  await withLanguage(code, true, async () => {
    const fields = gift.post_id ? await meta(gift.post_id) : {};
    const words = String(
      (gift.kind === 'gift' && (fields.gv_thanks || settingsOf().thanks)) ||
        t(
          gift.kind === 'fee'
            ? 'Dziękujemy za składkę. Dzięki niej możemy działać dalej.'
            : 'Dziękujemy za Twoje wsparcie. Każda wpłata przybliża nas do celu.',
        ),
    );
    const plan = gift.plan_id ? await findPlan(gift.plan_id) : null;
    await letter(
      gift.email,
      t('Dziękujemy: {amount}', { amount: money(gift.amount, 'PLN', code) }),
      `<p>${escapeHtml(t(words)).replace(/\n/g, '<br>')}</p><p>${escapeHtml(t('{amount} na: {title}. Numer: {number}.', { amount: money(gift.amount, 'PLN', code), title: await titleOf(gift), number: gift.receipt ?? '' }))}</p>${settingsOf().name ? link(paperUrl(gift), t('Pobierz potwierdzenie (PDF)')) : ''}${plan ? link(await planUrl(plan), t('Zmień albo zakończ cykliczne wpłaty')) : ''}`,
    );
  });
}
async function tellTransfer(gift: Gift, order: Order): Promise<void> {
  const code = gift.data.language || mainLanguage();
  await withLanguage(code, true, async () =>
    letter(
      gift.email,
      t('Dane do przelewu: {amount}', { amount: money(gift.amount, 'PLN', code) }),
      `<p>${escapeHtml(t('Dziękujemy za chęć pomocy. Zostało tylko zrobić przelew.'))}</p><p>${escapeHtml(order.data.paymentText).replace(/\n/g, '<br>')}<br>${escapeHtml(t('Kwota: {amount}', { amount: money(gift.amount, 'PLN', code) }))}<br>${escapeHtml(t('Tytuł: {number}', { number: order.number }))}</p>`,
    ),
  );
}
/** The card for somebody in whose name a gift was made. It goes out once, on the chosen day or at once. */
export async function sendCard(gift: Gift): Promise<boolean> {
  const honour = gift.data.honour;
  if (!honour?.to || gift.status !== 'paid' || gift.told & CARD || (honour.day && honour.day > today())) return false;
  if (!(await run(`UPDATE {gv_gifts} SET told = told + ${CARD} WHERE id = ? AND told IN (0, ${YEAR})`, gift.id)).changes) return false;
  const code = gift.data.language || mainLanguage();
  const sent = await withLanguage(code, true, async () =>
    letter(
      honour.to,
      honour.kind === 'memory'
        ? t('Darowizna ku pamięci: {who}', { who: honour.who })
        : t('Darowizna w Twoim imieniu od: {name}', { name: gift.name }),
      `<p>${escapeHtml(honour.kind === 'memory' ? t('{name} przekazuje darowiznę ku pamięci: {who}.', { name: gift.name, who: honour.who }) : t('{name} przekazuje darowiznę w Twoim imieniu.', { name: gift.name }))}</p>${honour.text ? `<blockquote>${escapeHtml(honour.text).replace(/\n/g, '<br>')}</blockquote>` : ''}<p>${escapeHtml(t('Na: {title}', { title: await titleOf(gift) }))}</p>${link(await pageOfGift(gift), t('Zobacz, w czym pomaga'))}`,
    ),
  );
  // A card that did not leave tries again with the cards of the next day.
  if (!sent) await run(`UPDATE {gv_gifts} SET told = told - ${CARD} WHERE id = ? AND told IN (${CARD}, ${CARD + YEAR})`, gift.id);
  return sent;
}
export async function sendCards(): Promise<number> {
  let sent = 0;
  for (const row of await all(
    "SELECT * FROM {gv_gifts} WHERE status = 'paid' AND told IN (0, 2) AND data LIKE '%\"honour\":%' ORDER BY id DESC LIMIT 2000",
  ))
    if (await sendCard(giftOf(row))) sent++;
  return sent;
}
async function tell(plan: Plan, subject: string, text: string, values: Record<string, string> = {}, more = ''): Promise<void> {
  const gift = await findGift(plan.first_gift);
  const code = gift?.data.language || mainLanguage();
  const url = await planUrl(plan);
  await withLanguage(code, true, async () =>
    letter(
      plan.email,
      t(subject, values),
      `<p>${escapeHtml(t(text, values))}</p>${more}${link(url, t('Zmień albo zakończ cykliczne wpłaty'))}`,
    ),
  );
}

const NOTICE = 3;
/** Makes the gifts of the day for people who help regularly. `next_on` moves on with the gift, whose key holds the day, so a day never gives two. */
export async function renewPlans(day = today()): Promise<number> {
  let made = 0;
  const text = (date: string, code: string): string =>
    new Date(`${date}T12:00:00Z`).toLocaleDateString(code, { dateStyle: 'long', timeZone: 'UTC' });
  for (const plan of await all<Plan>(
    "SELECT * FROM {gv_plans} WHERE status = 'active' AND next_on <= ? AND told_on < next_on ORDER BY id LIMIT 500",
    new Date(Date.parse(`${day}T12:00:00Z`) + NOTICE * DAY).toISOString().slice(0, 10),
  )) {
    if (!(await run('UPDATE {gv_plans} SET told_on = next_on WHERE id = ? AND told_on < next_on', plan.id)).changes || plan.next_on <= day)
      continue;
    const code = (await findGift(plan.first_gift))?.data.language || mainLanguage();
    await tell(
      plan,
      'Wkrótce kolejna wpłata',
      'Dnia {date} poprosimy o kolejną wpłatę: {amount}. Kwotę możesz zmienić, a wpłaty zakończyć w każdej chwili.',
      { date: text(plan.next_on, code), amount: money(plan.amount, 'PLN', code) },
    );
  }
  for (const plan of await all<Plan>("SELECT * FROM {gv_plans} WHERE status = 'active' AND next_on <= ? ORDER BY id LIMIT 1000", day))
    try {
      if (await renewOne(plan, day)) made++;
    } catch (error) {
      console.error('[giving]', (error as Error).message);
    }
  return made;
}
async function renewOne(plan: Plan, day: string): Promise<boolean> {
  const first = await findGift(plan.first_gift);
  if (!first) return false;
  const following = nextDay(plan.next_on, plan.every, Number(today(new Date(plan.created_at)).slice(8)));
  // A collection that is over takes no more money, also from those who had promised it.
  if (plan.post_id && !plan.member_id) {
    const post = await findPost(plan.post_id);
    if (post?.status !== 'publish' || (await sumsOf(post.id, await meta(post.id))).ended) {
      await run("UPDATE {gv_plans} SET status = 'ended', updated_at = ? WHERE id = ?", now(), plan.id);
      await tell(plan, 'Zbiórka zakończona', 'Zbiórka, którą wspierasz, już się skończyła, więc kolejnych wpłat nie będzie. Dziękujemy!');
      return false;
    }
  }
  const ways = await waysFor(plan.amount);
  const way = ways.find((one) => one.id === plan.way) ?? ways.find((one) => one.start) ?? ways[0];
  if (!way) throw new Error('Ta witryna nie przyjmuje teraz płatności.');
  const key = `plan:${plan.id}:${plan.next_on}`;
  await insert('gv_gifts', {
    make_key: key,
    post_id: plan.post_id,
    plan_id: plan.id,
    member_id: plan.member_id,
    order_id: null,
    kind: first.kind,
    status: 'waiting',
    amount: plan.amount,
    name: first.name,
    email: plan.email,
    shown: first.shown,
    message: '',
    way: way.name,
    paid_on: null,
    year: null,
    number: null,
    receipt: null,
    told: 1,
    data: JSON.stringify({ ...first.data, honour: undefined }),
    created_at: now(),
  }).catch(() => undefined);
  const gift = giftOf(await get('SELECT * FROM {gv_gifts} WHERE make_key = ?', key));
  const { order } = await withLanguage(first.data.language || mainLanguage(), true, () =>
    orderFor(gift, { ...way, hold: way.hold ? Math.max(way.hold, 7 * 1440) : 0 }, true),
  );
  await run('UPDATE {gv_gifts} SET order_id = ? WHERE id = ? AND order_id IS NULL', order.id, gift.id);
  if (
    !(
      await run(
        'UPDATE {gv_plans} SET next_on = ?, last_gift = ?, updated_at = ? WHERE id = ? AND next_on = ?',
        following > day ? following : nextDay(day, plan.every),
        gift.id,
        now(),
        plan.id,
        plan.next_on,
      )
    ).changes
  )
    return false;
  await follow((await findOrder(order.id))!);
  if (order.status !== 'new' || (first.order_id && (await chargeAgain(order, first.order_id)))) return true;
  const code = first.data.language || mainLanguage();
  await tell(
    plan,
    'Czas na kolejną wpłatę: {amount}',
    'Kolejna wpłata czeka: {amount}. Zapłacisz ją jednym kliknięciem.',
    { amount: money(plan.amount, 'PLN', code) },
    link(await giftUrl(gift), t('Wpłać', {}, code)),
  );
  return true;
}
export type PlanWish = 'pause' | 'resume' | 'end' | 'amount';
export async function changePlan(plan: Plan, wish: PlanWish, amount = 0): Promise<void> {
  if (plan.status === 'ended') throw new Error('Te wpłaty są już zakończone.');
  const set = (changes: string, ...values: (string | number)[]): Promise<unknown> =>
    run(`UPDATE {gv_plans} SET ${changes}, updated_at = ? WHERE id = ?`, ...values, now(), plan.id);
  if (wish === 'end') return void (await set("status = 'ended'"));
  if (plan.status === 'waiting') throw new Error('Najpierw zrób pierwszą wpłatę.');
  if (wish === 'pause') await set("status = 'paused'");
  else if (wish === 'resume')
    await set("status = 'active', tries = 0, next_on = ?", plan.next_on > today() ? plan.next_on : today(new Date(Date.now() + DAY)));
  else {
    if (plan.member_id || !Number.isInteger(amount) || amount < leastOf(plan.post_id ? await meta(plan.post_id) : {}) || amount > MOST)
      throw new Error('Ta kwota jest za mała albo za duża.');
    await set('amount = ?', amount);
  }
}
/** Pays a gift that still waits, for example one from a letter about the next month. */
export async function payAgain(gift: Gift): Promise<string> {
  const order = gift.order_id ? await findOrder(gift.order_id) : null;
  if (gift.status !== 'waiting' || order?.status !== 'new' || !gatewayOf(order.payment))
    throw new Error('Tej wpłaty nie można już zrobić.');
  return startPayment(order, await giftUrl(gift));
}
/** In January everybody hears what they gave in the past year, on one paper for the tax return. */
export async function sendYears(year: string): Promise<number> {
  let sent = 0;
  if (!settingsOf().yearly || !settingsOf().name) return 0;
  for (const row of await all(
    "SELECT email, SUM(amount) AS total, MAX(id) AS last FROM {gv_gifts} WHERE status = 'paid' AND kind = 'gift' AND email <> '' AND year = ? GROUP BY email",
    Number(year),
  )) {
    // Remembered with the last gift of the year, so a task that ran twice does not write twice.
    if (!(await run(`UPDATE {gv_gifts} SET told = told + ${YEAR} WHERE id = ? AND told < ${YEAR}`, row.last)).changes) continue;
    const code = (await findGift(row.last))!.data.language || mainLanguage();
    const done = await withLanguage(code, true, async () =>
      letter(
        row.email,
        t('Twoje darowizny w roku {year}: {amount}', { year, amount: money(Number(row.total), 'PLN', code) }),
        `<p>${escapeHtml(t('Dziękujemy za cały rok pomocy. W zestawieniu są wszystkie Twoje wpłaty. Przyda się do rozliczenia podatku.'))}</p>${link(yearUrl(row.email, year), t('Pobierz zestawienie (PDF)'))}`,
      ),
    );
    if (done) sent++;
    else await run(`UPDATE {gv_gifts} SET told = told - ${YEAR} WHERE id = ? AND told >= ${YEAR}`, row.last);
  }
  return sent;
}
export const everyText = (every: string): string => t(EVERY[every as Every] ?? '');
export const amountText = (cents: number): string => money(cents, 'PLN', language());
