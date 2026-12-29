import { all, get, now, run } from '@/core/db';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { isActive } from '@/core/plugins';
import { findPost } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { digest, findUser, type User } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { today } from '../shop/catalog';
import type { Every } from '../shop/custom';
import { gatewayOf } from '../shop/gateways';
import { money, toCents } from '../shop/money';
import { dueOf, findOrder, fits, linesOf, orderUrl, paymentsFor, placeOrder, type Order, type Payment } from '../shop/orders';
import { pageOf } from '../shop/pages';
import { chargeAgain, startPayment, tellOwner } from '../shop/payments';
import { nextDay } from '../shop/subscriptions';
import { about, courseOf, DAY, findAccess, GRACE, grant, PLAN, planOf, trimSeats, type Access, type Kind } from './model';

const shop = (): Record<string, any> => option('plugin_shop', {});
export const waysFor = async (amount: number): Promise<Payment[]> =>
  isActive('shop') && amount > 0
    ? (await paymentsFor(shop(), null, toCents)).filter((way) => !['cod', 'credit'].includes(way.id) && fits(way, amount))
    : [];
let pathOf: (code: string) => Promise<string> = async () => '/';
export const usePath = (path: typeof pathOf): void => {
  pathOf = path;
};
export const accountUrl = async (code = language()): Promise<string> => siteUrl(await pathOf(code));
/** The moment a period ends when it begins at the given one. */
export const after = (from: number, every: string): string => {
  const day = today(new Date(from));
  return new Date(from + (Date.parse(`${nextDay(day, every as Every)}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`))).toISOString();
};

export async function tell(
  user: Pick<User, 'email'>,
  subject: string,
  text: string,
  values: Record<string, string> = {},
  more: { label: string; url: string } | null = null,
): Promise<void> {
  // A person has no language of its own, so messages come in the one of the site.
  await withLanguage(mainLanguage(), true, async () =>
    sendMail({
      to: user.email,
      subject: t(subject, values),
      html: `<p>${escapeHtml(t(text, values))}</p><p><a href="${escapeHtml(more?.url ?? (await accountUrl(mainLanguage())))}">${escapeHtml(t(more?.label ?? 'Moje konto'))}</a></p>`,
    }),
  ).catch((error) => console.error('[members]', error.message));
}
export interface Person {
  user: User;
  name: string;
  address?: { street: string; postcode: string; city: string; company: string; nip: string };
}
async function orderFor(
  access: Access,
  key: string,
  title: string,
  amount: number,
  way: Payment,
  person: Person,
  plan?: number,
): Promise<{ order: Order; token: string }> {
  const { address } = person;
  return placeOrder({
    key,
    email: person.user.email,
    userId: person.user.id,
    visitor: '',
    lines: [],
    loose: [
      { name: title, sku: '', quantity: 1, total: amount, rate: String(option<Record<string, any>>('plugin_members', {}).rate || '23') },
    ],
    shipping: null,
    payment: way,
    currency: 'PLN',
    data: {
      address: {
        name: person.name || person.user.name,
        street: address?.street ?? '',
        postcode: address?.postcode ?? '',
        city: address?.city ?? '',
        country: 'PL',
      },
      phone: '',
      company: address?.company ?? '',
      nip: address?.nip ?? '',
      note: '',
      language: language(),
      shippingName: '',
      paymentName: way.name,
      paymentText: way.text,
      extra: [],
      consents: [],
      access: access.id,
      ...(plan ? { plan } : {}),
      ...(access.renew ? { keep: true } : {}),
    },
  });
}
const payUrl = async (order: Order, token: string): Promise<string> => {
  const back = orderUrl((await pageOf(shop(), 'checkout_page', order.data.language))?.path ?? '/', token);
  return gatewayOf(order.payment)
    ? startPayment(order, await accountUrl(order.data.language)).catch((error) => {
        console.error('[members]', error);
        return back;
      })
    : back;
};
/** Buys a plan or a course, or starts a trial, which costs nothing. Gives the address to go to. */
export async function buy(kind: Kind, id: number, person: Person, wayId: string, key: string): Promise<string> {
  const post = await findPost(id);
  if (post?.status !== 'publish' || post.type !== kind) throw new Error('Tego nie da się teraz kupić.');
  const { post: main, fields } = await about(post);
  const plan = kind === PLAN ? planOf(fields) : null;
  const course = kind === PLAN ? null : courseOf(fields);
  const price = plan?.price ?? course!.price;
  if (course?.closed) throw new Error('Zapisy na ten kurs są zamknięte.');
  const account = await accountUrl();
  const running = await get<Access>(
    "SELECT * FROM {mb_access} WHERE user_id = ? AND kind = ? AND ref = ? AND status IN ('trial', 'active') AND (until IS NULL OR until > ?)",
    person.user.id,
    kind,
    main.id,
    now(),
  );
  if (running) return account;
  const base = { price, every: plan?.every ?? '', seats: plan?.seats ?? 1, renew: Number(!!plan?.every && price > 0), source: main.title };
  // One trial of a plan for one person, whenever it was.
  const tried = plan?.trial
    ? await get('SELECT 1 AS found FROM {mb_access} WHERE user_id = ? AND kind = ? AND ref = ?', person.user.id, PLAN, main.id)
    : null;
  const trial = !!plan?.trial && !tried;
  const ways = price && !trial ? await waysFor(price) : [];
  if (price && !trial && !ways.length) throw new Error('Ta witryna nie przyjmuje teraz płatności.');
  if (!price || trial) {
    await grant(`${key}:${person.user.id}`, person.user.id, kind, main.id, {
      ...base,
      status: trial ? 'trial' : 'active',
      until: trial
        ? new Date(Date.now() + plan!.trial * DAY).toISOString()
        : course?.days
          ? new Date(Date.now() + course.days * DAY).toISOString()
          : null,
      payment: wayId,
    });
    return account;
  }
  const way = ways.find((one) => one.id === wayId);
  if (!way) throw new Error('Wybierz sposób płatności.');
  const { access } = await grant(`${key}:${person.user.id}`, person.user.id, kind, main.id, {
    ...base,
    status: 'waiting',
    payment: way.id,
  });
  const { order, token } = await orderFor(access, `access:${access.make_key}`, main.title, price, way, person);
  await run('UPDATE {mb_access} SET order_id = ?, last_order_id = ? WHERE id = ? AND order_id IS NULL', order.id, order.id, access.id);
  if (order.status !== 'new') {
    await followOrder(order);
    return account;
  }
  return payUrl(order, token);
}
/** A smaller plan has fewer places. Both the people who lose theirs and the payer hear about it. */
async function dropExtraSeats(id: number, payer: User): Promise<void> {
  const access = await findAccess(id);
  const gone = await trimSeats(id);
  if (!access || !gone.length) return;
  for (const email of gone)
    await tell(
      { email },
      'Koniec dostępu: {title}',
      'Plan, z którego korzystasz, ma teraz mniej miejsc. Zapytaj o to osobę, która go opłaca: {name}.',
      {
        title: access.source,
        name: payer.name,
      },
    );
  await tell(
    payer,
    'Mniej miejsc w planie: {title}',
    'Nowy plan ma mniej miejsc, więc dostęp straciły osoby dodane na końcu: {list}. Na swoim koncie wybierzesz, kto ma zostać.',
    {
      title: access.source,
      list: gone.join(', '),
    },
  );
}
const renewalKey = (access: Access): string => `renew:${access.id}:${access.until}`;
/** Whether an order asks for the next period of the plan somebody has. */
const isRenewal = async (order: Order, access: Access): Promise<boolean> =>
  order.place_key === digest(renewalKey(access)) && (await linesOf(order.id))[0]?.name === access.source;
/**
 * The plan an order pays for. One that does not say it itself is known by its name: a renewal carries
 * the name of the plan somebody has, anything else is for the plan chosen last.
 */
async function planIn(order: Order, access: Access): Promise<number | null> {
  if (order.data.plan) return order.data.plan;
  return (await isRenewal(order, access)) ? access.ref : access.next_ref;
}
/**
 * Takes a payment for an order that no longer waits, because the person has chosen another plan since.
 * It prolongs or changes the plan like any other, unless a newer order has been paid already.
 */
async function overtaken(order: Order, access: Access): Promise<boolean> {
  // Both are written down at one moment only when the money comes, and not when the order goes back to this state.
  if (order.status !== 'paid' || order.paid_at !== order.updated_at || access.order_id === order.id) return false;
  if (order.id > (access.order_id ?? 0) && access.kind === PLAN && (order.data.plan || (await isRenewal(order, access)))) return true;
  await tellOwner(
    order,
    t('Klient zapłacił za plan, który zastąpił już innym. Zwróć pieniądze albo umów się z klientem.', {}, mainLanguage()),
  );
  return false;
}
/** Goes with what happens to an order: opens, prolongs or closes. An order counts once, however often it is announced. */
export async function followOrder(order: Order): Promise<void> {
  const access = order.data.access ? await findAccess(order.data.access) : undefined;
  if (!access) return;
  const waited = access.last_order_id === order.id;
  if (!waited && !(await overtaken(order, access))) return;
  const plan = await planIn(order, access);
  // A plan chosen after this order was made stays chosen, and an order for it goes on waiting.
  const kept = access.next_ref && plan !== access.next_ref ? access.next_ref : null;
  if (['paid', 'packing', 'sent', 'done'].includes(order.status)) {
    const change = plan && plan !== access.ref ? await findPost(plan) : undefined;
    const next = change ? planOf((await about(change)).fields) : null;
    const every = next?.every ?? access.every;
    const course = access.kind === PLAN ? null : courseOf((await about((await findPost(access.ref))!)).fields);
    // A renewal goes on from the end, so paying early takes nothing away; a change and a late payment start now.
    const from =
      !change && access.status !== 'waiting' && access.until && Date.parse(access.until) > Date.now() - GRACE * DAY
        ? Date.parse(access.until)
        : Date.now();
    const until = every ? after(from, every) : course?.days ? new Date(Date.now() + course.days * DAY).toISOString() : null;
    const { changes } = await run(
      "UPDATE {mb_access} SET status = 'active', until = ?, ref = ?, price = ?, every = ?, seats = ?, source = ?, next_ref = ?, last_order_id = ?, order_id = ?, updated_at = ? WHERE id = ? AND COALESCE(last_order_id, 0) = ?",
      until,
      change?.id ?? access.ref,
      next?.price ?? access.price,
      every,
      next?.seats ?? access.seats,
      change?.title ?? access.source,
      kept,
      kept && !waited ? access.last_order_id : null,
      order.id,
      now(),
      access.id,
      access.last_order_id ?? 0,
    );
    const user = changes ? await findUser(access.user_id) : null;
    if (user && change) await dropExtraSeats(access.id, user);
    if (user && access.status === 'waiting')
      await tell(user, 'Dostęp otwarty: {title}', 'Płatność dotarła. Wszystko czeka na Twoim koncie.', { title: access.source });
  } else if (order.status === 'cancelled') {
    // An unpaid change leaves the plan as it was, and an unpaid beginning leaves nothing.
    await run(
      "UPDATE {mb_access} SET status = CASE WHEN status = 'waiting' THEN 'ended' ELSE status END, last_order_id = NULL, next_ref = ?, updated_at = ? WHERE id = ? AND last_order_id = ?",
      kept,
      now(),
      access.id,
      order.id,
    );
  } else if (order.status === 'refunded')
    await run("UPDATE {mb_access} SET status = 'ended', renew = 0, updated_at = ? WHERE id = ?", now(), access.id);
}
/** Money given back closes what it had opened, also when a later order is already on its way. */
export const followRefund = async (order: Order): Promise<void> => {
  if (order.status === 'refunded' && order.data.access)
    await run(
      "UPDATE {mb_access} SET status = 'ended', renew = 0, updated_at = ? WHERE id = ? AND order_id = ?",
      now(),
      order.data.access,
      order.id,
    );
};

/** What is left of a paid period, in money. */
export function leftOf(access: Access, at = Date.now()): number {
  if (access.status !== 'active' || !access.until || !access.every || !access.price) return 0;
  const end = Date.parse(access.until);
  const day = today(new Date(end));
  // The length of the period that is running now, counted back from its end.
  let begin = end - 40 * DAY;
  for (let days = 1; days < 400; days++)
    if (today(new Date(Date.parse(after(end - days * DAY, access.every)))) === day) {
      begin = end - days * DAY;
      break;
    }
  return Math.max(0, Math.min(access.price, Math.round((access.price * (end - at)) / (end - begin))));
}
/** Moves to another plan. A dearer one starts at once and takes off what is left of the old one; a cheaper one waits for the end of the period. */
export async function changePlan(access: Access, id: number, person: Person, wayId: string, key: string): Promise<string> {
  const post = await findPost(id);
  if (
    access.kind !== PLAN ||
    !['trial', 'active'].includes(access.status) ||
    post?.status !== 'publish' ||
    post.type !== PLAN ||
    post.id === access.ref
  )
    throw new Error('Tego planu nie da się teraz wybrać.');
  const { fields } = await about(post);
  const next = planOf(fields);
  const account = await accountUrl();
  if (access.status === 'trial') {
    await run(
      'UPDATE {mb_access} SET ref = ?, price = ?, every = ?, seats = ?, renew = ?, source = ?, updated_at = ? WHERE id = ?',
      post.id,
      next.price,
      next.every,
      next.seats,
      Number(!!next.every && next.price > 0),
      post.title,
      now(),
      access.id,
    );
    await dropExtraSeats(access.id, person.user);
    return account;
  }
  const perDay = (price: number, every: string): number => price / ((Date.parse(after(0, every || 'y1')) || DAY) / DAY);
  if (perDay(next.price, next.every) <= perDay(access.price, access.every)) {
    await run('UPDATE {mb_access} SET next_ref = ?, renew = 1, updated_at = ? WHERE id = ?', post.id, now(), access.id);
    return account;
  }
  const amount = Math.max(0, next.price - leftOf(access));
  const way = (await waysFor(Math.max(1, amount))).find((one) => one.id === wayId);
  if (!way) throw new Error('Wybierz sposób płatności.');
  const { order, token } = await orderFor(access, `change:${access.id}:${key}`, post.title, amount, way, person, post.id);
  await run(
    'UPDATE {mb_access} SET next_ref = ?, last_order_id = ?, payment = ?, updated_at = ? WHERE id = ?',
    post.id,
    order.id,
    way.id,
    now(),
    access.id,
  );
  if (order.status !== 'new') {
    await followOrder(order);
    return account;
  }
  return payUrl(order, token);
}

const NOTICE = 3;
/** Tells about coming payments and takes them a day before the end. The key of the order holds the end, so a period is never paid twice. */
export async function renewAccess(at = Date.now()): Promise<number> {
  let made = 0;
  for (const access of await all<Access>(
    "SELECT * FROM {mb_access} WHERE status IN ('trial', 'active') AND renew = 1 AND until IS NOT NULL AND until > ? AND until <= ? ORDER BY id LIMIT 500",
    new Date(at - GRACE * DAY).toISOString(),
    new Date(at + NOTICE * DAY).toISOString(),
  )) {
    const user = await findUser(access.user_id);
    if (!user) continue;
    const change = access.next_ref && !access.last_order_id ? await findPost(access.next_ref) : undefined;
    const next = change ? planOf((await about(change)).fields) : null;
    const [price, title] = [next?.price ?? access.price, change?.title ?? access.source];
    if (change && next && !price) {
      // Nothing to pay for means nothing to ask about: the plan simply changes when the paid period is over.
      if (Date.parse(access.until!) > at + DAY) continue;
      const { changes } = await run(
        "UPDATE {mb_access} SET status = 'active', until = NULL, ref = ?, price = 0, every = '', seats = ?, source = ?, renew = 0, next_ref = NULL, updated_at = ? WHERE id = ? AND next_ref = ?",
        change.id,
        next.seats,
        change.title,
        now(),
        access.id,
        change.id,
      );
      if (changes) await dropExtraSeats(access.id, user);
      continue;
    }
    const amount = money(price, 'PLN', mainLanguage());
    const day = new Date(access.until!).toLocaleDateString(mainLanguage(), { dateStyle: 'long', timeZone: option('timezone') });
    if (access.told_on < access.until!) {
      if ((await run('UPDATE {mb_access} SET told_on = until WHERE id = ? AND told_on < until', access.id)).changes)
        await tell(
          user,
          'Wkrótce odnowienie: {title}',
          'Dnia {day} odnowimy dostęp za {amount}. Jeśli nie chcesz, wyłącz odnawianie na swoim koncie.',
          { title, day, amount },
        );
    }
    if (Date.parse(access.until!) > at + DAY || access.last_order_id) continue;
    try {
      const ways = await waysFor(price);
      const way = ways.find((one) => one.id === access.payment) ?? ways.find((one) => one.start) ?? ways[0];
      if (!way) continue;
      const before = access.order_id ? await findOrder(access.order_id) : null;
      const { address, company, nip } = before?.data ?? {};
      const { order, token } = await withLanguage(before?.data.language ?? mainLanguage(), true, () =>
        orderFor(
          access,
          renewalKey(access),
          title,
          price,
          { ...way, hold: Math.max(way.hold, (GRACE + 1) * 1440) },
          {
            user,
            name: address?.name ?? user.name,
            address: {
              street: address?.street ?? '',
              postcode: address?.postcode ?? '',
              city: address?.city ?? '',
              company: company ?? '',
              nip: nip ?? '',
            },
          },
          access.kind === PLAN ? (change?.id ?? access.ref) : undefined,
        ),
      );
      if (
        !(
          await run(
            'UPDATE {mb_access} SET last_order_id = ?, updated_at = ? WHERE id = ? AND last_order_id IS NULL AND until = ?',
            order.id,
            now(),
            access.id,
            access.until,
          )
        ).changes
      )
        continue;
      made++;
      if (order.status !== 'new') {
        await followOrder(order);
        continue;
      }
      if (before && (await chargeAgain(order, before.id))) continue;
      await tell(
        user,
        'Opłać kolejny okres: {title}',
        'Dostęp kończy się {day}. Zapłać {amount}, aby trwał dalej.',
        { title, day, amount: money(dueOf(order), 'PLN', mainLanguage()) },
        { label: 'Zapłać', url: orderUrl((await pageOf(shop(), 'checkout_page', order.data.language))?.path ?? '/', token) },
      );
    } catch (error) {
      console.error('[members]', (error as Error).message);
    }
  }
  return made;
}
