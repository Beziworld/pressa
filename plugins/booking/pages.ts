import { renderSVG } from 'uqr';
import { hasCodes } from './codes';
import { all } from '@/core/db';
import { trapHtml } from '@/core/antispam';
import { language, mainLanguage, t } from '@/core/i18n';
import { findMedia, imageTag, mediaUrl } from '@/core/media';
import { option } from '@/core/options';
import { findPost, permalink, translationOf, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { money } from '../shop/money';
import {
  about,
  bookingOf,
  crewOf,
  dueNow,
  EVENT,
  eventOf,
  freeTimes,
  freeUntil,
  fullNights,
  newKey,
  openHours,
  placesLeft,
  questionsOf,
  serviceOf,
  SERVICE,
  STATUS,
  STAY,
  stayOf,
  stayPrice,
  zoneOf,
  type Booking,
  type EventAbout,
} from './model';
import { waysFor } from './money';
import { freeText, priceText, ticketUrl, whenText } from './tell';
import { doorUrl } from './ticket';
import { addDays, DAY, iso, local, weekday } from './time';

const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
const sum = (cents: number): string => (cents ? escapeHtml(money(cents, 'PLN', language())) : say('bezpłatnie'));
const dayText = (day: string, style: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }): string =>
  escapeHtml(new Date(`${day}T12:00:00Z`).toLocaleDateString(language(), { ...style, timeZone: 'UTC' }));
const today = (): string => local(Date.now(), zoneOf()).slice(0, 10);
const asked = (name: string): string => currentVisit()?.url.searchParams.get(name) ?? '';
const askedDay = (name: string): string =>
  /^\d{4}-\d\d-\d\d$/.test(asked(name)) && !Number.isNaN(Date.parse(asked(name))) ? asked(name) : '';
/** What went wrong, said by the server after a form. The words come from a list, so an address cannot put its own on the page. */
export const PROBLEMS = (): Record<string, string> => ({
  taken: t('Ten termin właśnie ktoś zajął. Wybierz inny.'),
  full: t('Nie ma już tylu wolnych miejsc.'),
  data: t('Uzupełnij imię i nazwisko oraz poprawny e-mail.'),
  late: t('Na to jest już za późno. Napisz do nas.'),
  slow: t('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.'),
  many: t('Za dużo rezerwacji naraz. Spróbuj ponownie za kilka minut.'),
  pay: t('Wybierz sposób płatności.'),
  code: t('Ten kod nie działa albo jest już wykorzystany.'),
  answers: t('Odpowiedz na wszystkie pytania oznaczone gwiazdką.'),
  time: t('Wybierz termin.'),
  other: t('Nie udało się zarezerwować. Sprawdź dane i spróbuj ponownie.'),
});
const problemHtml = (): string => {
  const text = PROBLEMS()[asked('problem')];
  return text ? `<p class="bk-message" role="alert" id="problem" tabindex="-1">${escapeHtml(text)}</p>` : '';
};

/** The part of a form about the person and the money, the same for everything that can be booked. */
async function personHtml(
  post: Post,
  fields: Record<string, any>,
  due: number,
  button: string,
  deposit = 0,
  exact = true,
): Promise<string> {
  const user = currentVisit()?.user;
  const ways = await waysFor(due);
  const invoices = ways.length && !!option<Record<string, any>>('plugin_shop', {}).seller_name;
  const input = (name: string, label: string, rest: string, value = ''): string =>
    `<label>${say(label)}<input name="${name}" maxlength="200" value="${escapeHtml(value)}" ${rest}></label>`;
  const codes = await hasCodes();
  // The sum depends on what is chosen in the form, so without a script the page says how it is counted.
  const pay =
    exact && !codes
      ? say('Teraz płacisz: {amount}.', { amount: money(due, 'PLN', language()) })
      : deposit < 100
        ? say('Teraz płacisz {percent}% ceny wybranych miejsc.', { percent: deposit })
        : say('Teraz płacisz całą cenę wybranych miejsc.');
  const asks = questionsOf(fields)
    .map((one, index) => {
      const name = `name="q${index}"${one.required ? ' required' : ''}`;
      const label = `${say(one.label)}${one.required ? ' *' : ''}`;
      return one.type === 'checkbox'
        ? `<label class="bk-choice"><input type="checkbox" ${name} value="1"><span>${label}</span></label>`
        : `<label>${label}${
            one.type === 'textarea'
              ? `<textarea ${name} rows="3" maxlength="2000"></textarea>`
              : one.type === 'select'
                ? `<select ${name}><option value="">${say('Wybierz')}</option>${one.options.map((item) => `<option value="${escapeHtml(item)}">${say(item)}</option>`).join('')}</select>`
                : `<input ${name} maxlength="300">`
          }</label>`;
    })
    .join('');
  return `${asks ? `<fieldset><legend>${say('Pytania')}</legend>${asks}</fieldset>` : ''}<fieldset><legend>${say('Twoje dane')}</legend><div class="bk-two">${input('name', 'Imię i nazwisko', 'required autocomplete="name"', user?.name)}${input('email', 'E-mail', 'type="email" required autocomplete="email"', user?.email)}${input('phone', 'Telefon', 'type="tel" autocomplete="tel"')}</div>${invoices ? `<details class="block-details"><summary>${say('Dane do faktury')}</summary><div class="block-details-body bk-two">${input('street', 'Ulica i numer', 'autocomplete="street-address"')}${input('postcode', 'Kod pocztowy', 'autocomplete="postal-code"')}${input('city', 'Miejscowość', 'autocomplete="address-level2"')}${input('company', 'Nazwa firmy', 'autocomplete="organization"')}${input('nip', 'NIP', 'inputmode="numeric"')}</div></details>` : ''}<label>${say('Uwagi')}<textarea name="note" rows="2" maxlength="1000"></textarea></label>${codes ? input('code', 'Karnet lub kod zniżkowy', 'autocomplete="off"') : ''}</fieldset>
    ${ways.length ? `<fieldset><legend>${say('Płatność')}</legend><p class="bk-note" data-due role="status">${pay}</p>${ways.map((way, index) => `<label class="bk-choice"><input type="radio" name="payment" value="${escapeHtml(way.id)}" required${index ? '' : ' checked'}><span>${escapeHtml(way.name)}${way.about ? `<br><small>${escapeHtml(way.about)}</small>` : ''}</span></label>`).join('')}</fieldset>` : codes ? '<p class="bk-note" data-due role="status"></p>' : ''}
    ${trapHtml('booking')}<input type="hidden" name="key" value="${newKey()}"><input type="hidden" name="post" value="${post.id}"><input type="hidden" name="language" value="${language()}"><button>${button}</button>`;
}
const formHtml = (inside: string): string =>
  `<form class="bk-form" method="post" action="/pressa/booking/book" data-plugin="booking">${inside}</form>`;
/** Money for a booking of this price: now and on the spot. */
const payText = (price: number, deposit: number): string => {
  const now = Math.round((price * deposit) / 100);
  return !price
    ? ''
    : !deposit
      ? say('Płatność na miejscu.')
      : now < price
        ? say('Zaliczka {now}, reszta na miejscu.', { now: money(now, 'PLN', language()) })
        : '';
};

async function serviceHtml(post: Post, fields: Record<string, any>): Promise<string> {
  const service = serviceOf(fields);
  const crew = await crewOf(post.id);
  const from = [askedDay('day'), today()].sort().at(-1)!;
  const source = crew.people.some((one) => one.id === Number(asked('with'))) ? Number(asked('with')) : 0;
  const free = await freeTimes(post, { ...fields, bk_hours_read: await openHours() }, from, addDays(from, 6), {
    source: source || undefined,
  });
  const times = new Map<string, Map<number, number>>();
  for (const one of free) {
    const day = local(one.start, zoneOf()).slice(0, 10);
    const list = times.get(day) ?? new Map<number, number>();
    list.set(one.start, Math.max(list.get(one.start) ?? 0, one.places));
    times.set(day, list);
  }
  const link = (values: Record<string, string | number>): string =>
    `?${new URLSearchParams(
      Object.entries({ day: from, ...(source ? { with: source } : {}), ...values })
        .filter(([, value]) => value)
        .map(([name, value]) => [name, String(value)]),
    )}#booking`;
  const people =
    crew.people.length > 1
      ? `<nav class="bk-tabs" aria-label="${say('Do kogo')}"><a href="${link({ with: '' })}"${source ? '' : ' aria-current="true"'}>${say('Ktokolwiek')}</a>${crew.people.map((one) => `<a href="${link({ with: one.id })}"${source === one.id ? ' aria-current="true"' : ''}>${escapeHtml(one.name)}</a>`).join('')}</nav>`
      : '';
  const last = addDays(today(), service.ahead);
  const nav = `<nav class="bk-days" aria-label="${say('Tydzień')}">${from > today() ? `<a href="${link({ day: [addDays(from, -7), today()].sort().at(-1)! })}">${say('Wcześniej')}</a>` : '<span></span>'}<strong>${dayText(from, { day: 'numeric', month: 'long' })} - ${dayText(addDays(from, 6), { day: 'numeric', month: 'long' })}</strong>${addDays(from, 7) <= last ? `<a href="${link({ day: addDays(from, 7) })}">${say('Później')}</a>` : '<span></span>'}</nav>`;
  let first = true;
  const days = Array.from({ length: 7 }, (_, index) => addDays(from, index))
    .map((day) => {
      const list = [...(times.get(day) ?? [])];
      return `<div class="bk-day"><h3>${dayText(day)}</h3>${
        list.length
          ? `<div class="bk-times">${list
              .map(([start, places]) => {
                const mark = first ? ' required' : '';
                first = false;
                return `<label><input type="radio" name="start" value="${iso(start)}"${mark}><span>${local(start, zoneOf()).slice(11)}${service.seats > 1 ? `<small>${say('wolne: {count}', { count: places })}</small>` : ''}</span></label>`;
              })
              .join('')}</div>`
          : `<p class="bk-note">${say('brak')}</p>`
      }</div>`;
    })
    .join('');
  const due = Math.round((service.price * service.deposit) / 100);
  const facts = `<p class="bk-facts"><strong>${sum(service.price)}</strong>${service.seats > 1 && service.price ? ` ${say('za osobę')}` : ''}, ${say('{count} min', { count: service.minutes })}. ${service.meet ? `${say('Spotkanie online, link dostaniesz po rezerwacji.')} ` : ''}${payText(service.price, service.deposit)} ${service.price && service.deposit ? say('Bez kosztów odwołasz do {count} godz. przed wizytą.', { count: service.free }) : ''}</p>`;
  const extra = `${service.seats > 1 ? `<label>${say('Liczba osób')}<input type="number" name="people" min="1" max="${service.seats}" value="1" required></label>` : ''}${service.repeats > 1 ? `<label>${say('Powtarzaj co tydzień')}<select name="weeks">${Array.from({ length: service.repeats }, (_, index) => `<option value="${index + 1}">${index ? say('{count} wizyt', { count: index + 1 }) : say('tylko raz')}</option>`).join('')}</select></label>` : ''}`;
  return `<section class="bk" id="booking" aria-label="${say('Rezerwacja')}">${problemHtml()}${facts}${people}${nav}${free.length ? formHtml(`<div class="bk-week">${days}</div>${source ? `<input type="hidden" name="source" value="${source}">` : ''}${extra ? `<div class="bk-two">${extra}</div>` : ''}${await personHtml(post, fields, due, say('Rezerwuję'), service.deposit, service.seats === 1 && service.repeats === 1)}`) : `<p>${say('W tym tygodniu nie ma wolnych terminów.')}</p>`}</section>`;
}

const placeHtml = (found: EventAbout): string => [found.place, found.address].filter(Boolean).map(escapeHtml).join('<br>');
/** Coming dates of an event. */
export const comingDates = (post: number, most: number): Promise<{ start_at: string; end_at: string }[]> =>
  all('SELECT start_at, end_at FROM {bk_dates} WHERE post_id = ? AND end_at > ? ORDER BY start_at LIMIT ?', post, iso(Date.now()), most);
async function eventHtml(post: Post, fields: Record<string, any>, shown: Post): Promise<string> {
  const found = eventOf(fields);
  if (!found) return '';
  const dates = await comingDates(post.id, 60);
  const zone = found.rule.zone;
  const when = (one: { start_at: string; end_at: string }): string => escapeHtml(whenText({ ...one, kind: 'event' }, zone));
  const left = await Promise.all(dates.map((one) => placesLeft(post.id, found, one.start_at)));
  const other = zone !== zoneOf() ? `<p class="bk-note">${say('Godziny w strefie: {zone}.', { zone })}</p>` : '';
  const cheapest = found.tickets.map((one) => one.price);
  const facts = `<dl class="bk-list"><div><dt>${say('Kiedy')}</dt><dd>${dates.length ? when(dates[0]) : say('To wydarzenie już się odbyło.')}${dates.length > 1 ? `<br><small>${say('i jeszcze {count} terminów', { count: dates.length - 1 })}</small>` : ''}</dd></div>${placeHtml(found) ? `<div><dt>${say('Gdzie')}</dt><dd>${placeHtml(found)}${found.address ? `<br><a href="https://www.openstreetmap.org/search?query=${encodeURIComponent(found.address)}" rel="noopener">${say('Pokaż na mapie')}</a>` : ''}</dd></div>` : found.online ? `<div><dt>${say('Gdzie')}</dt><dd>${say('Online. Link dostaniesz po zapisie.')}</dd></div>` : ''}${cheapest.length ? `<div><dt>${say('Bilety')}</dt><dd>${found.tickets.map((one) => `${escapeHtml(t(one.name))}: ${sum(one.price)}`).join('<br>')}</dd></div>` : ''}<div><dt>${say('Kalendarz')}</dt><dd><a href="/pressa/booking/calendar.ics?event=${post.id}">${say('Dodaj do kalendarza')}</a></dd></div></dl>`;
  const program = found.program
    .filter((row) => row?.title)
    .map(
      (row) =>
        `<li><strong>${escapeHtml(String(row.time ?? '').slice(0, 5))}</strong><div><b>${escapeHtml(t(String(row.title)))}</b>${row.who ? `<br><small>${escapeHtml(String(row.who))}</small>` : ''}${row.about ? `<br>${escapeHtml(t(String(row.about))).replace(/\n/g, '<br>')}` : ''}</div></li>`,
    )
    .join('');
  const speakers = (
    await Promise.all(
      found.speakers
        .filter((row) => row?.name)
        .map(
          async (row) =>
            `<li>${row.photo ? await imageTag(Number(row.photo), { size: 'medium', sizes: '160px', alt: '' }) : ''}<b>${escapeHtml(String(row.name))}</b>${row.role ? `<small>${escapeHtml(t(String(row.role)))}</small>` : ''}${row.about ? `<p>${escapeHtml(t(String(row.about))).replace(/\n/g, '<br>')}</p>` : ''}</li>`,
        ),
    )
  ).join('');
  const open = !found.closed && dates.some((_, index) => found.queue || left[index].all !== 0);
  const count = (value: number | null): string =>
    value === null
      ? ''
      : value
        ? say('wolne: {count}', { count: value })
        : found.queue
          ? say('brak miejsc, lista rezerwowa')
          : say('brak miejsc');
  const price = Math.max(0, ...cheapest);
  const form = open
    ? formHtml(
        `<fieldset><legend>${say('Zapisz się')}</legend>${dates.length > 1 ? `<label>${say('Termin')}<select name="start" required>${dates.map((one, index) => `<option value="${one.start_at}"${left[index].all === 0 && !found.queue ? ' disabled' : ''}>${when(one)}${left[index].all === null ? '' : ` (${count(left[index].all)})`}</option>`).join('')}</select></label>` : `<input type="hidden" name="start" value="${dates[0].start_at}">${left[0].all === null ? '' : `<p class="bk-note">${count(left[0].all)}</p>`}`}${found.tickets.length ? found.tickets.map((one, index) => `<label class="bk-choice"><input type="radio" name="ticket" value="${escapeHtml(one.name)}" required${index ? '' : ' checked'}><span>${escapeHtml(t(one.name))}: ${sum(one.price)}${dates.length === 1 && left[0].tickets[index] !== null ? `<br><small>${count(left[0].tickets[index])}</small>` : ''}</span></label>`).join('') : ''}<label>${say('Liczba osób')}<input type="number" name="people" min="1" max="50" value="1" required></label>${found.queue ? `<label class="bk-choice"><input type="checkbox" name="queue" value="1" checked><span>${say('Gdy zabraknie miejsc, zapisz mnie na listę rezerwową')}</span></label>` : ''}</fieldset>${await personHtml(post, fields, Math.round((price * found.deposit) / 100), say('Zapisuję się'), found.deposit, false)}`,
      )
    : dates.length && !found.closed
      ? `<p class="bk-message">${say('Nie ma już wolnych miejsc.')}</p>`
      : '';
  const image = await findMedia(shown.featured_id);
  const url = siteUrl(await permalink(shown));
  // Search engines get every date on its own, because they know nothing of repetition.
  const data = dates.slice(0, 20).map((one, index) => ({
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: shown.title,
    url,
    startDate: `${local(one.start_at, zone)}${offset(one.start_at, zone)}`,
    endDate: `${local(one.end_at, zone)}${offset(one.end_at, zone)}`,
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: `https://schema.org/${found.online ? (found.address ? 'MixedEventAttendanceMode' : 'OnlineEventAttendanceMode') : 'OfflineEventAttendanceMode'}`,
    location: [
      ...(found.address || found.place
        ? [{ '@type': 'Place', name: found.place || found.address, address: found.address || found.place }]
        : []),
      ...(found.online ? [{ '@type': 'VirtualLocation', url }] : []),
    ],
    ...(shown.excerpt ? { description: shown.excerpt } : {}),
    ...(image ? { image: [siteUrl(mediaUrl(image))] } : {}),
    organizer: { '@type': 'Organization', name: option('site_title'), url: siteUrl('/') },
    ...(found.speakers.length
      ? { performer: found.speakers.filter((row) => row?.name).map((row) => ({ '@type': 'Person', name: String(row.name) })) }
      : {}),
    ...(found.tickets.length
      ? {
          offers: found.tickets.map((ticket, at) => ({
            '@type': 'Offer',
            name: ticket.name,
            price: (ticket.price / 100).toFixed(2),
            priceCurrency: 'PLN',
            url,
            availability: `https://schema.org/${left[index].tickets[at] === 0 ? 'SoldOut' : 'InStock'}`,
          })),
        }
      : {}),
  }));
  return `<section class="bk" id="booking" aria-label="${say('Wydarzenie')}">${problemHtml()}${facts}${other}${form}</section>${program ? `<section class="bk"><h2>${say('Program')}</h2><ul class="bk-program">${program}</ul></section>` : ''}${speakers ? `<section class="bk"><h2>${say('Prelegenci')}</h2><ul class="bk-people">${speakers}</ul></section>` : ''}${data.length ? `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>` : ''}`;
}
/** Distance of a zone from UTC at a moment, such as `+02:00`. */
function offset(at: string, zone: string): string {
  const minutes = Math.round((Date.parse(`${local(at, zone)}:00Z`) - Math.floor(Date.parse(at) / 6e4) * 6e4) / 6e4);
  const size = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${String(Math.floor(size / 60)).padStart(2, '0')}:${String(size % 60).padStart(2, '0')}`;
}

async function stayHtml(post: Post, fields: Record<string, any>): Promise<string> {
  const found = stayOf(fields);
  const [from, to] = [askedDay('from'), askedDay('to')];
  const month = /^\d{4}-\d\d$/.test(asked('month')) ? asked('month') : (from || today()).slice(0, 7);
  const first = `${month}-01`;
  const next = addDays(first, 32).slice(0, 7);
  const full = await fullNights(post.id, found.units, first, `${next}-01`);
  const cells = Array.from({ length: weekday(first) - 1 }, () => '<td></td>');
  for (let day = first; day.slice(0, 7) === month; day = addDays(day, 1)) {
    const gone = day < today() || full.has(day);
    cells.push(
      `<td class="${gone ? 'is-full' : ''}${from && day >= from && day < to ? ' is-mine' : ''}">${Number(day.slice(8))}<small>${gone ? say('zajęte') : sum(stayPrice(found, day, addDays(day, 1)).price)}</small></td>`,
    );
  }
  const weeks: string[] = [];
  for (let at = 0; at < cells.length; at += 7)
    weeks.push(
      `<tr>${[...cells.slice(at, at + 7), ...Array.from({ length: Math.max(0, at + 7 - cells.length) }, () => '<td></td>')].join('')}</tr>`,
    );
  const names = Array.from({ length: 7 }, (_, index) => dayText(addDays('2026-01-05', index), { weekday: 'short' }));
  const calendar = `<table class="bk-month"><caption>${month > today().slice(0, 7) ? `<a href="?month=${addDays(first, -1).slice(0, 7)}#booking" rel="nofollow">${say('Poprzedni')}</a>` : '<span></span>'} ${dayText(first, { month: 'long', year: 'numeric' })} ${`${next}-01` <= addDays(today(), found.ahead) ? `<a href="?month=${next}#booking" rel="nofollow">${say('Następny')}</a>` : '<span></span>'}</caption><thead><tr>${names.map((name) => `<th scope="col">${name}</th>`).join('')}</tr></thead><tbody>${weeks.join('')}</tbody></table>`;
  const search = `<form method="get" action="#booking" class="bk-form"><div class="bk-two"><label>${say('Przyjazd')}<input type="date" name="from" min="${today()}" max="${addDays(today(), found.ahead)}" value="${from}" required></label><label>${say('Wyjazd')}<input type="date" name="to" min="${addDays(today(), 1)}" value="${to}" required></label></div><button class="ghost">${say('Sprawdź cenę')}</button></form>`;
  let offer = '';
  if (from && to) {
    const stay = stayPrice(found, from, to);
    const taken = to > from ? [...(await fullNights(post.id, found.units, from, to))] : [];
    const problem =
      to <= from
        ? t('Wybierz dzień przyjazdu i wyjazdu.')
        : from < today()
          ? t('Na ten dzień nie przyjmujemy rezerwacji.')
          : stay.nights.length < stay.least
            ? t('W tym czasie najkrótszy pobyt to {count} nocy.', { count: stay.least })
            : taken.length
              ? t('Te noce są już zajęte. Wybierz inne.')
              : '';
    offer = problem
      ? `<p class="bk-message" role="alert">${escapeHtml(problem)}</p>`
      : formHtml(
          `<p class="bk-facts"><strong>${sum(stay.price)}</strong> ${say('za {count} nocy', { count: stay.nights.length })}. ${payText(stay.price, found.deposit)}</p><input type="hidden" name="start" value="${from}"><input type="hidden" name="until" value="${to}"><label>${say('Liczba osób')}<input type="number" name="people" min="1" max="${found.guests}" value="${Math.min(2, found.guests)}" required></label>${await personHtml(post, fields, dueNow([{ price: stay.price, deposit: found.deposit }]), say('Rezerwuję'), found.deposit)}`,
        );
  }
  return `<section class="bk" id="booking" aria-label="${say('Rezerwacja')}">${problemHtml()}<p class="bk-facts"><strong>${sum(found.price)}</strong> ${say('za noc')}, ${say('do {count} osób', { count: found.guests })}. ${say('Przyjazd od {arrive}, wyjazd do {leave}.', { arrive: found.arrive, leave: found.leave })}</p>${calendar}${search}${offer}</section>`;
}
/** What stands on the page of an event, a service or a room, next to its text. */
export async function boxHtml(shown: Post): Promise<string> {
  const { post, fields } = await about(shown);
  return post.type === EVENT
    ? eventHtml(post, fields, shown)
    : post.type === SERVICE
      ? serviceHtml(post, fields)
      : post.type === STAY
        ? stayHtml(post, fields)
        : '';
}

const nameOf = async (post: Post): Promise<Post> =>
  language() === mainLanguage() ? post : ((await translationOf(post, language())) ?? post);
/** Coming events as a list or a month. */
export async function eventsHtml(attributes: Record<string, any>): Promise<string> {
  const count = Math.min(60, Math.max(1, Number(attributes.count) || 10));
  const months = attributes.look === 'month';
  const month = /^\d{4}-\d\d$/.test(asked('month')) ? asked('month') : today().slice(0, 7);
  const first = `${month}-01`;
  const next = addDays(first, 32).slice(0, 7);
  const [from, to] = months ? [`${addDays(first, -1)}T00:00`, `${next}-02T00:00`] : [iso(Date.now()), iso(Date.now() + 730 * DAY)];
  const rows = await all<{ post_id: number; start_at: string; end_at: string }>(
    "SELECT d.* FROM {bk_dates} d JOIN {posts} p ON p.id = d.post_id WHERE p.status = 'publish' AND d.end_at > ? AND d.start_at < ? ORDER BY d.start_at, d.id LIMIT ?",
    from,
    to,
    months ? 500 : count,
  );
  const posts = new Map<number, { post: Post; path: string; found: EventAbout | null }>();
  for (const id of new Set(rows.map((row) => Number(row.post_id)))) {
    const post = await findPost(id);
    if (post) {
      const own = await nameOf(post);
      posts.set(id, { post: own, path: await permalink(own), found: eventOf((await about(post)).fields) });
    }
  }
  const feed = `<p class="bk-note"><a href="/pressa/booking/calendar.ics">${say('Subskrybuj kalendarz')}</a></p>`;
  if (!months)
    return rows.length
      ? `<div class="bk"><ul class="bk-events">${rows
          .map((row) => {
            const one = posts.get(Number(row.post_id));
            return one
              ? `<li><time datetime="${row.start_at}">${escapeHtml(whenText({ ...row, kind: 'event' }, one.found?.rule.zone))}</time><h3><a href="${escapeHtml(one.path)}">${escapeHtml(one.post.title)}</a></h3>${one.found?.place ? `<small>${escapeHtml(one.found.place)}</small>` : ''}</li>`
              : '';
          })
          .join('')}</ul>${feed}</div>`
      : `<div class="bk"><p>${say('Nie ma nadchodzących wydarzeń.')}</p></div>`;
  const days = new Map<string, string[]>();
  for (const row of rows) {
    const one = posts.get(Number(row.post_id));
    if (!one) continue;
    const zone = one.found?.rule.zone ?? zoneOf();
    for (
      let day = local(row.start_at, zone).slice(0, 10),
        last = local(Math.max(Date.parse(row.start_at), Date.parse(row.end_at) - 1), zone).slice(0, 10);
      day <= last;
      day = addDays(day, 1)
    )
      days.set(day, [
        ...(days.get(day) ?? []),
        `<a href="${escapeHtml(one.path)}">${local(row.start_at, zone).endsWith('00:00') ? '' : `${local(row.start_at, zone).slice(11)} `}${escapeHtml(one.post.title)}</a>`,
      ]);
  }
  const cells = Array.from({ length: weekday(first) - 1 }, () => '<td></td>');
  for (let day = first; day.slice(0, 7) === month; day = addDays(day, 1))
    cells.push(`<td${day === today() ? ' aria-current="date"' : ''}><b>${Number(day.slice(8))}</b>${(days.get(day) ?? []).join('')}</td>`);
  while (cells.length % 7) cells.push('<td></td>');
  const names = Array.from({ length: 7 }, (_, index) => dayText(addDays('2026-01-05', index), { weekday: 'short' }));
  return `<div class="bk"><div class="bk-wide"><table class="bk-month is-events"><caption><a href="?month=${addDays(first, -1).slice(0, 7)}" rel="nofollow">${say('Poprzedni')}</a> ${dayText(first, { month: 'long', year: 'numeric' })} <a href="?month=${next}" rel="nofollow">${say('Następny')}</a></caption><thead><tr>${names.map((name) => `<th scope="col">${name}</th>`).join('')}</tr></thead><tbody>${Array.from({ length: cells.length / 7 }, (_, index) => `<tr>${cells.slice(index * 7, index * 7 + 7).join('')}</tr>`).join('')}</tbody></table></div>${feed}</div>`;
}

/** Page of a booking for the one who has made it. */
export async function bookingHtml(): Promise<string> {
  const mark = asked('booking');
  if (!mark) return `<div class="bk"><p>${say('Tu otworzysz swoją rezerwację z linku, który przyszedł e-mailem.')}</p></div>`;
  const one = await bookingOf(mark);
  if (!one) return `<div class="bk"><p class="bk-message">${say('Nie ma takiej rezerwacji. Sprawdź, czy link jest cały.')}</p></div>`;
  const post = await findPost(one.post_id);
  const { fields } = post ? await about(post) : { fields: {} };
  const event = one.kind === 'event' ? eventOf(fields) : null;
  const act = (action: string, label: string, inside = '', ghost = true): string =>
    `<form method="post" action="/pressa/booking/change" class="bk-form"><input type="hidden" name="booking" value="${escapeHtml(mark)}"><input type="hidden" name="do" value="${action}">${inside}<button${ghost ? ' class="ghost"' : ''}>${label}</button></form>`;
  const coming = Date.parse(one.start_at) > Date.now();
  const live = ['held', 'confirmed', 'queued'].includes(one.status) && coming;
  const due = one.data.offered && one.status === 'held' && !one.order_id ? Math.round((one.price * (event?.deposit ?? 0)) / 100) : 0;
  const ways = due ? await waysFor(due) : [];
  const offer =
    one.data.offered && one.status === 'held' && !one.order_id && coming
      ? act(
          'accept',
          ways.length ? say('Płacę {amount}', { amount: money(due, 'PLN', language()) }) : say('Potwierdzam'),
          ways
            .map(
              (way, index) =>
                `<label class="bk-choice"><input type="radio" name="payment" value="${escapeHtml(way.id)}" required${index ? '' : ' checked'}><span>${escapeHtml(way.name)}</span></label>`,
            )
            .join(''),
          false,
        )
      : '';
  let move = '';
  if (one.kind === 'visit' && post && live && one.status === 'confirmed' && serviceOf(fields).move && Date.now() < freeUntil(one)) {
    const from = [askedDay('day'), today()].sort().at(-1)!;
    const free = await freeTimes(post, { ...fields, bk_hours_read: await openHours() }, from, addDays(from, 6), {
      people: one.people,
      without: one.id,
    });
    const times = [...new Set(free.map((slot) => slot.start))].filter((start) => start !== Date.parse(one.start_at));
    move = `<details class="block-details"${asked('day') ? ' open' : ''}><summary>${say('Zmień termin')}</summary><div class="block-details-body">${times.length ? act('move', say('Przenieś'), `<label>${say('Nowy termin')}<select name="start" required>${times.map((start) => `<option value="${iso(start)}">${escapeHtml(whenText({ start_at: iso(start), end_at: iso(start + (Date.parse(one.end_at) - Date.parse(one.start_at))), kind: 'visit' }))}</option>`).join('')}</select></label>`) : `<p>${say('W tym tygodniu nie ma wolnych terminów.')}</p>`}<p><a href="?booking=${encodeURIComponent(mark)}&amp;day=${addDays(from, 7)}">${say('Pokaż następny tydzień')}</a></p></div></details>`;
  }
  const said = asked('said') ? `<p class="bk-message is-ok" role="status">${say('Zapisane.')}</p>` : '';
  return `<div class="bk" data-plugin="booking">${problemHtml()}${said}<h2>${escapeHtml(one.data.title)}</h2><dl class="bk-list"><div><dt>${say('Stan')}</dt><dd><strong>${escapeHtml(STATUS[one.status])}</strong></dd></div><div><dt>${say('Kiedy')}</dt><dd>${escapeHtml(whenText(one, event?.rule.zone))}</dd></div>${one.people > 1 ? `<div><dt>${say('Liczba osób')}</dt><dd>${one.people}</dd></div>` : ''}${one.ticket ? `<div><dt>${say('Bilet')}</dt><dd>${escapeHtml(t(one.ticket))}</dd></div>` : ''}<div><dt>${say('Cena')}</dt><dd>${escapeHtml(priceText(one))}</dd></div>${event && placeHtml(event) ? `<div><dt>${say('Gdzie')}</dt><dd>${placeHtml(event)}</dd></div>` : ''}${event?.online && one.status === 'confirmed' && /^https?:\/\//.test(event.online) ? `<div><dt>${say('Link do spotkania')}</dt><dd><a href="${escapeHtml(event.online)}" rel="noopener">${escapeHtml(event.online)}</a></dd></div>` : ''}${one.data.meet && one.status === 'confirmed' && /^https:\/\//.test(one.data.meet) ? `<div><dt>${say('Link do spotkania')}</dt><dd><a href="${escapeHtml(one.data.meet)}" rel="noopener">${escapeHtml(one.data.meet)}</a></dd></div>` : ''}${one.data.used ? `<div><dt>${say('Karnet lub kod')}</dt><dd>${escapeHtml(one.data.used.code)}</dd></div>` : ''}${(one.data.answers ?? []).map(({ label, value }) => `<div><dt>${say(label)}</dt><dd>${escapeHtml(value).replace(/\n/g, '<br>')}</dd></div>`).join('')}</dl>
    ${offer}${one.status === 'confirmed' && coming ? `<p><a href="/pressa/booking/calendar.ics?booking=${encodeURIComponent(mark)}">${say('Dodaj do kalendarza')}</a></p>` : ''}${one.kind === 'event' && one.status === 'confirmed' ? `<figure class="bk-code" role="img" aria-label="${say('Kod na wejście')}">${renderSVG(doorUrl(one), { border: 2 })}<figcaption>${say('Pokaż ten kod na wejściu.')}</figcaption></figure><p><a href="${escapeHtml(ticketUrl(one))}">${say('Pobierz bilet (PDF)')}</a></p>` : ''}
    ${move}${live ? `${one.order_id ? `<p class="bk-note">${escapeHtml(freeText(one, event?.rule.zone))}</p>` : ''}<details class="block-details"><summary>${say('Odwołaj')}</summary><div class="block-details-body"><p>${say('Miejsce od razu dostanie ktoś inny.')}</p>${act('cancel', say('Odwołuję rezerwację'))}</div></details>` : ''}</div>`;
}
export const itemOf = (one: Booking): string => `booking-${one.id}@${new URL(siteUrl('/')).hostname}`;
/** What a room is like, above its description. */
export async function roomHtml(post: Post, perks: Record<string, string>): Promise<string> {
  const { fields } = await about(post);
  const rows = [
    [t('Powierzchnia'), Number(fields.bk_size) ? `${Number(fields.bk_size)} m²` : ''],
    [t('Łóżka'), String(fields.bk_beds ?? '')],
    [t('Najwięcej osób'), String(fields.bk_guests ?? '')],
  ].filter(([, value]) => value);
  const list = [fields.bk_perks ?? []].flat().filter((name: string) => name in perks);
  const photos = (
    await Promise.all(
      String([fields.bk_photos ?? []].flat().join(','))
        .split(',')
        .map(Number)
        .filter(Boolean)
        .slice(0, 40)
        .map((id) => imageTag(id, { size: 'medium', sizes: '(min-width: 900px) 33vw, 50vw' })),
    )
  ).filter(Boolean);
  if (!list.length && !photos.length && !fields.bk_size && !fields.bk_beds) return '';
  return `<dl class="bk-room">${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>${list.length ? `<ul class="bk-perks">${list.map((name: string) => `<li>${say(perks[name])}</li>`).join('')}</ul>` : ''}${photos.length ? `<div class="block-gallery cols-3">${photos.join('')}</div>` : ''}`;
}
