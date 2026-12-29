import { run } from '@/core/db';
import { secret } from '@/core/fields';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { money } from '../shop/money';
import { findPost } from '@/core/posts';
import { about, bookingsWhere, eventOf, findBooking, freeUntil, markOf, sources, type Booking, type Status } from './model';
import { iso, local } from './time';

type Settings = Record<string, any>;
const settingsOf = (): Settings => option('plugin_booking', {});
let pathOf: (code: string) => Promise<string> = async () => '/';
export const usePath = (path: typeof pathOf): void => {
  pathOf = path;
};
export const linkOf = async (one: Booking): Promise<string> =>
  siteUrl(`${await pathOf(one.data.language || mainLanguage())}?booking=${markOf(one.id)}`);
/** The zone in which an event takes place; visits and nights are in the one of the site. */
export async function zoneFor(one: Pick<Booking, 'kind' | 'post_id'>): Promise<string> {
  const post = one.kind === 'event' ? await findPost(one.post_id) : null;
  return (post && eventOf((await about(post)).fields)?.rule.zone) || option('timezone');
}
/** The same as `whenText`, in the zone of the event and with its name when it is not the one of the site. */
export async function whenFor(one: Booking): Promise<string> {
  const zone = await zoneFor(one);
  return `${whenText(one, zone)}${zone === option('timezone') ? '' : ` (${zone})`}`;
}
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
type Answer = Record<string, any> | null;
/** Services that send short messages. Each gets a number with the country in front and says what went wrong, or nothing. */
const SENDERS: Record<
  string,
  { name: string; url: string; body: (to: string, text: string, from: string) => URLSearchParams; fault: (data: Answer) => string }
> = {
  smsapi: {
    name: 'SMSAPI',
    url: 'https://api.smsapi.pl/sms.do',
    body: (to, message, from) =>
      new URLSearchParams({ to, message, format: 'json', encoding: 'utf-8', normalize: '1', ...(from ? { from } : {}) }),
    fault: (data) => (data?.error ? `${data.error} ${data.message ?? ''}` : ''),
  },
  serwersms: {
    name: 'SerwerSMS',
    url: 'https://api2.serwersms.pl/messages/send_sms.json',
    body: (phone, text, sender) => new URLSearchParams({ phone: `+${phone}`, text, details: 'true', ...(sender ? { sender } : {}) }),
    // A number it could not take comes back as unsent in an answer that is otherwise good.
    fault: (data) =>
      data?.error
        ? `${data.error.code ?? ''} ${data.error.message ?? ''}`
        : data?.success && !Number(data.unsent)
          ? ''
          : String(data?.items?.[0]?.error_message ?? 'unsent'),
  },
};
/** Sends a short message to a phone through the chosen service. A fault is written down and stops nothing. */
export async function sendSms(phone: string, text: string): Promise<boolean> {
  const settings = settingsOf();
  const key = secret(settings.sms_token).trim();
  const number = phone.replace(/[^\d+]/g, '').replace(/^\+|^00/, '');
  if (!settings.sms || !key || number.length < 9) return false;
  try {
    const sender = SENDERS[settings.sms_by] ?? SENDERS.smsapi;
    const response = await fetch(sender.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${key}` },
      body: sender.body(number.length === 9 ? `48${number}` : number, text.slice(0, 450), String(settings.sms_from ?? '')),
    });
    const data = (await response.json().catch(() => null)) as Answer;
    const fault = sender.fault(data) || (response.ok ? '' : String(response.status));
    if (fault) throw new Error(`${sender.name}: ${fault}`);
    return true;
  } catch (error) {
    console.error('[booking]', (error as Error).message);
    return false;
  }
}
async function tell(one: Booking, subject: string, text: string, values: Record<string, string> = {}): Promise<void> {
  if (!one.email) return;
  const link = await linkOf(one);
  const live = one.status === 'confirmed';
  const paper = one.kind === 'event' && live ? ticketUrl(one) : '';
  await withLanguage(one.data.language || mainLanguage(), true, async () => {
    const when = await whenFor(one);
    const all = { title: one.data.title, when, ...values };
    await sendMail({
      to: one.email,
      subject: t(subject, all),
      html: `<p>${escapeHtml(t(text, all))}</p><p><strong>${escapeHtml(one.data.title)}</strong><br>${escapeHtml(when)}${one.people > 1 ? `<br>${escapeHtml(t('Osoby: {count}', { count: one.people }))}` : ''}${one.ticket ? `<br>${escapeHtml(one.ticket)}` : ''}${live && one.data.meet ? `<br>${escapeHtml(t('Link do spotkania'))}: <a href="${escapeHtml(one.data.meet)}">${escapeHtml(one.data.meet)}</a>` : ''}</p>${one.status === 'cancelled' && one.data.word ? `<p>${escapeHtml(one.data.word).replace(/\n/g, '<br>')}</p>` : ''}${paper ? `<p><a href="${escapeHtml(paper)}">${escapeHtml(t('Pobierz bilet (PDF)'))}</a></p>` : ''}<p><a href="${escapeHtml(link)}">${escapeHtml(t('Zobacz rezerwację'))}</a></p>`,
    });
  }).catch((error) => console.error('[booking]', error.message));
}
export const ticketUrl = (one: Booking): string => siteUrl(`/pressa/booking/ticket.pdf?booking=${encodeURIComponent(markOf(one.id))}`);
/** Tells the person who does the visit, at the address given with the hours of work. */
async function tellPerson(one: Booking, subject: string): Promise<void> {
  const to = one.source_id ? (await sources(false)).find((source) => source.id === one.source_id)?.data.email : '';
  if (!to || to === (settingsOf().notify || option('admin_email'))) return;
  await withLanguage(mainLanguage(), true, async () =>
    sendMail({
      to,
      subject: `${t(subject)}: ${one.data.title}`,
      html: `<p><strong>${escapeHtml(one.data.title)}</strong><br>${escapeHtml(await whenFor(one))}<br>${escapeHtml([one.name, one.phone].filter(Boolean).join(', '))}${answersHtml(one)}</p>`,
    }),
  ).catch((error) => console.error('[booking]', error.message));
}
const answersHtml = (one: Booking): string =>
  `${(one.data.answers ?? []).map(({ label, value }) => `<br>${escapeHtml(t(label))}: ${escapeHtml(value).replace(/\n/g, '<br>')}`).join('')}${one.data.note ? `<br>${escapeHtml(one.data.note)}` : ''}`;
async function tellShop(one: Booking, subject: string): Promise<void> {
  await tellPerson(one, subject);
  const to = settingsOf().notify || option('admin_email');
  if (to)
    await withLanguage(mainLanguage(), true, async () =>
      sendMail({
        to,
        replyTo: one.email || undefined,
        subject: `${t(subject)}: ${one.data.title}`,
        html: `<p><strong>${escapeHtml(one.data.title)}</strong><br>${escapeHtml(await whenFor(one))}<br>${escapeHtml([one.name, one.email, one.phone].filter(Boolean).join(', '))}${answersHtml(one)}</p><p><a href="${siteUrl(`/admin/x/booking/bookings?id=${one.id}`)}">${escapeHtml(t('Otwórz rezerwację'))}</a></p>`,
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
  else if (before === 'confirmed') await tellPerson(one, 'Odwołana wizyta');
}
/** The address of an online meeting may come from a calendar some time after the booking. */
export const tellMeeting = (one: Booking): Promise<void> =>
  tell(one, 'Link do spotkania: {title}', 'Spotkanie odbędzie się online. O tej porze otwórz link.');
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
      sendSms(one.phone, t('Przypominamy: {title}, {when}.', { title: one.data.title, when: await whenFor(one) })),
    );
    sent++;
  }
  return sent;
}
export const priceText = (one: Booking): string => (one.price ? money(one.price, 'PLN', language()) : t('bezpłatnie'));
export const freeText = (one: Booking, zone = option('timezone')): string =>
  Date.now() < freeUntil(one)
    ? t('Bez kosztów odwołasz do: {date}.', {
        date: new Date(freeUntil(one)).toLocaleString(language(), { dateStyle: 'long', timeStyle: 'short', timeZone: zone }),
      })
    : t('Termin odwołania bez kosztów minął, więc wpłaty nie zwrócimy.');
