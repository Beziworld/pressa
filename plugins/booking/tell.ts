import { run } from '@/core/db';
import { secret } from '@/core/fields';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { money } from '../shop/money';
import { bookingsWhere, findBooking, freeUntil, markOf, type Booking, type Status } from './model';
import { iso, local } from './time';

type Settings = Record<string, any>;
const settingsOf = (): Settings => option('plugin_booking', {});
let pathOf: (code: string) => Promise<string> = async () => '/';
export const usePath = (path: typeof pathOf): void => {
  pathOf = path;
};
export const linkOf = async (one: Booking): Promise<string> =>
  siteUrl(`${await pathOf(one.data.language || mainLanguage())}?booking=${markOf(one.id)}`);
export const whenText = (one: Pick<Booking, 'start_at' | 'end_at' | 'kind'>, zone = option('timezone')): string => {
  const say = (at: string, style: Intl.DateTimeFormatOptions): string =>
    new Date(at).toLocaleString(language(), { ...style, timeZone: zone });
  const [from, to] = [local(one.start_at, zone), local(one.end_at, zone)];
  const day: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
  const clock: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
  if (from.endsWith('T00:00') && to.endsWith('T23:59'))
    return from.slice(0, 10) === to.slice(0, 10) ? say(one.start_at, day) : `${say(one.start_at, day)} - ${say(one.end_at, day)}`;
  return from.slice(0, 10) === to.slice(0, 10)
    ? `${say(one.start_at, day)}, ${say(one.start_at, clock)}${from === to ? '' : `-${say(one.end_at, clock)}`}`
    : `${say(one.start_at, { ...day, ...clock })} - ${say(one.end_at, { ...day, ...clock })}`;
};
/** Sends a short message to a phone through SMSAPI. A fault is written down and stops nothing. */
export async function sendSms(phone: string, text: string): Promise<boolean> {
  const settings = settingsOf();
  const key = secret(settings.sms_token).trim();
  const number = phone.replace(/[^\d+]/g, '').replace(/^\+|^00/, '');
  if (!settings.sms || !key || number.length < 9) return false;
  try {
    const response = await fetch('https://api.smsapi.pl/sms.do', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${key}` },
      body: new URLSearchParams({
        to: number.length === 9 ? `48${number}` : number,
        message: text.slice(0, 450),
        format: 'json',
        encoding: 'utf-8',
        normalize: '1',
        ...(settings.sms_from ? { from: String(settings.sms_from) } : {}),
      }),
    });
    const data = (await response.json().catch(() => null)) as { error?: number; message?: string } | null;
    if (!response.ok || data?.error) throw new Error(`SMSAPI: ${data?.error ?? response.status} ${data?.message ?? ''}`);
    return true;
  } catch (error) {
    console.error('[booking]', (error as Error).message);
    return false;
  }
}
async function tell(one: Booking, subject: string, text: string, values: Record<string, string> = {}): Promise<void> {
  if (!one.email) return;
  const link = await linkOf(one);
  await withLanguage(one.data.language || mainLanguage(), true, async () => {
    const all = { title: one.data.title, when: whenText(one), ...values };
    await sendMail({
      to: one.email,
      subject: t(subject, all),
      html: `<p>${escapeHtml(t(text, all))}</p><p><strong>${escapeHtml(one.data.title)}</strong><br>${escapeHtml(whenText(one))}${one.people > 1 ? `<br>${escapeHtml(t('Osoby: {count}', { count: one.people }))}` : ''}${one.ticket ? `<br>${escapeHtml(one.ticket)}` : ''}</p><p><a href="${escapeHtml(link)}">${escapeHtml(t('Zobacz rezerwację'))}</a></p>`,
    });
  }).catch((error) => console.error('[booking]', error.message));
}
async function tellShop(one: Booking, subject: string): Promise<void> {
  const to = settingsOf().notify || option('admin_email');
  if (to)
    await withLanguage(mainLanguage(), true, () =>
      sendMail({
        to,
        replyTo: one.email || undefined,
        subject: `${t(subject)}: ${one.data.title}`,
        html: `<p><strong>${escapeHtml(one.data.title)}</strong><br>${escapeHtml(whenText(one))}<br>${escapeHtml([one.name, one.email, one.phone].filter(Boolean).join(', '))}${one.data.note ? `<br>${escapeHtml(one.data.note)}` : ''}</p><p><a href="${siteUrl(`/admin/x/booking/bookings?id=${one.id}`)}">${escapeHtml(t('Otwórz rezerwację'))}</a></p>`,
      }),
    ).catch((error) => console.error('[booking]', error.message));
}
export async function tellMade(one: Booking): Promise<void> {
  if (one.status === 'confirmed') {
    await tell(
      one,
      'Rezerwacja potwierdzona: {title}',
      'Czekamy na Ciebie. Na stronie rezerwacji dodasz ją do kalendarza, zmienisz albo odwołasz.',
    );
    await tellShop(one, 'Nowa rezerwacja');
  }
  if (one.status === 'queued')
    await tell(one, 'Jesteś na liście rezerwowej: {title}', 'Gdy zwolni się miejsce, napiszemy. Będziesz mieć dobę na odpowiedź.');
}
export async function tellStatus(one: Booking, before: Status, reason: string, back = ''): Promise<void> {
  if (one.status === 'confirmed') {
    await tell(
      one,
      'Rezerwacja potwierdzona: {title}',
      'Czekamy na Ciebie. Na stronie rezerwacji dodasz ją do kalendarza, zmienisz albo odwołasz.',
    );
    await tellShop(one, 'Nowa rezerwacja');
  }
  if (one.status === 'held' && reason === 'offer') {
    await tell(one, 'Zwolniło się miejsce: {title}', 'Miejsce czeka na Ciebie dobę. Potwierdź je na stronie rezerwacji.');
    await sendSms(
      one.phone,
      t('Zwolniło się miejsce: {title}. Potwierdź: {link}', { title: one.data.title, link: await linkOf(one) }, one.data.language),
    );
  }
  if (one.status !== 'cancelled') return;
  if (reason === 'unpaid') {
    if (before === 'held')
      await tell(
        one,
        'Rezerwacja wygasła: {title}',
        'Nie dostaliśmy potwierdzenia na czas, więc termin jest znów wolny. Możesz zarezerwować ponownie.',
      );
    return;
  }
  if (back) await tell(one, 'Rezerwacja odwołana: {title}', 'Rezerwacja jest odwołana. Zwracamy {amount}.', { amount: back });
  else await tell(one, 'Rezerwacja odwołana: {title}', 'Rezerwacja jest odwołana.');
  if (reason === 'customer') await tellShop(one, 'Klient odwołał rezerwację');
}
export async function tellMoved(one: Booking): Promise<void> {
  await tell(one, 'Nowy termin: {title}', 'Termin rezerwacji się zmienił.');
  await tellShop(one, 'Zmiana terminu');
}
/** Reminds of what is coming, once for each time. */
export async function remind(): Promise<number> {
  const hours = Math.max(0, Number(settingsOf().remind ?? 24));
  if (!hours) return 0;
  let sent = 0;
  for (const { id, created_at: made, start_at: start } of await bookingsWhere(
    "status = 'confirmed' AND reminded = 0 AND start_at > ? AND start_at <= ? ORDER BY start_at LIMIT 200",
    iso(Date.now()),
    iso(Date.now() + hours * 36e5),
  )) {
    if (!(await run('UPDATE {bk_bookings} SET reminded = 1 WHERE id = ? AND reminded = 0', id)).changes) continue;
    // Whoever has booked a moment ago remembers it.
    if (Date.parse(start) - Date.parse(made) < hours * 36e5) continue;
    const one = (await findBooking(id))!;
    await tell(one, 'Przypominamy: {title}', 'To już niedługo. Jeśli plany się zmieniły, daj znać na stronie rezerwacji.');
    await withLanguage(one.data.language || mainLanguage(), true, async () =>
      sendSms(one.phone, t('Przypominamy: {title}, {when}.', { title: one.data.title, when: whenText(one) })),
    );
    sent++;
  }
  return sent;
}
export const priceText = (one: Booking): string => (one.price ? money(one.price, 'PLN', language()) : t('bezpłatnie'));
export const freeText = (one: Booking): string =>
  Date.now() < freeUntil(one)
    ? t('Bez kosztów odwołasz do: {date}.', {
        date: new Date(freeUntil(one)).toLocaleString(language(), { dateStyle: 'long', timeStyle: 'short', timeZone: option('timezone') }),
      })
    : t('Termin odwołania bez kosztów minął, więc wpłaty nie zwrócimy.');
