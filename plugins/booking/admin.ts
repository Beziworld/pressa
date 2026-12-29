import { count, all, insert, now, run } from '@/core/db';
import { mainLanguage, t } from '@/core/i18n';
import type { PluginApi } from '@/core/plugins';
import { findPost } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { blockHours, blockNights, dropBlock, dropRoom, joinRoom, readRoom, roomMark, rooms } from './blocks';
import { addCode, CODE, codes, type CodeKind } from './codes';
import { gridScreen } from './grid';
import { cancelDate, cancelDay } from './many';
import { occupancy, rangeOf } from './occupancy';
import { escapeHtml } from '@/core/util';
import { money, toCents } from '../shop/money';
import { Taken } from './holds';
import {
  about,
  answersOf,
  book,
  bookingOf,
  bookingsWhere,
  callOff,
  checkIn,
  EVENT,
  eventOf,
  findBooking,
  freeTimes,
  markOf,
  moveVisit,
  newKey,
  openHours,
  questionsOf,
  SERVICE,
  setStatus,
  SOURCE,
  sources,
  STATUS,
  STAY,
  stayOf,
  things,
  zoneOf,
  type Booking,
  type Source,
  type SourceData,
  type SourceKind,
} from './model';
import { calendars, canJoin, dropCalendar, feedMark, joinAddress, joinUrl, NAMES, readCalendar } from './outside';
import { comingDates } from './pages';
import { linkOf, whenText } from './tell';
import { addDays, hoursText, iso, local, moment, readDays, readHours } from './time';

const e = escapeHtml;
const cash = (cents: number): string => e(money(cents));
const input = (id: string, label: string, name: string, value: string, more = ''): string =>
  `<div><label class="label" for="${id}">${label}</label><input id="${id}" name="${name}" value="${e(value)}" ${more}></div>`;
const select = (id: string, label: string, name: string, items: [string | number, string][], value: string | number): string =>
  `<div><label class="label" for="${id}">${label}</label><select id="${id}" name="${name}">${items.map(([key, text]) => `<option value="${e(String(key))}"${String(key) === String(value) ? ' selected' : ''}>${e(text)}</option>`).join('')}</select></div>`;
const today = (): string => local(Date.now(), zoneOf()).slice(0, 10);

async function listScreen(params: URLSearchParams, names: Map<number, string>): Promise<string> {
  const view = params.get('view') ?? 'coming';
  const search = (params.get('q') ?? '').trim();
  const day = /^\d{4}-\d\d-\d\d$/.test(params.get('day') ?? '') ? params.get('day')! : '';
  const event = Number(params.get('event')) || 0;
  const start = params.get('start') ?? '';
  const where: string[] = [];
  const values: (string | number)[] = [];
  if (search) {
    where.push('(LOWER(name) LIKE ? OR LOWER(email) LIKE ? OR phone LIKE ?)');
    values.push(...Array.from({ length: 3 }, () => `%${search.toLowerCase()}%`));
  } else if (event && start) {
    where.push("post_id = ? AND start_at = ? AND status <> 'cancelled'");
    values.push(event, start);
  } else if (day) {
    where.push('start_at < ? AND end_at > ?');
    values.push(iso(moment(`${addDays(day, 1)}T00:00`, zoneOf())), iso(moment(`${day}T00:00`, zoneOf())));
  } else if (view === 'coming') {
    where.push("end_at > ? AND status IN ('held', 'confirmed')");
    values.push(now());
  } else if (view === 'queued') where.push("status = 'queued'");
  else if (view === 'past') {
    where.push("end_at <= ? AND status = 'confirmed'");
    values.push(now());
  } else where.push("status = 'cancelled'");
  const rows = await bookingsWhere(
    `${where.join(' AND ')} ORDER BY start_at ${view === 'coming' || view === 'queued' || day ? '' : 'DESC'}, id LIMIT 300`,
    ...values,
  );
  const tabs = `<nav class="tabs">${[
    ['coming', t('Nadchodzące')],
    ['queued', t('Lista rezerwowa')],
    ['past', t('Minione')],
    ['cancelled', t('Odwołane')],
  ]
    .map(([key, label]) => `<a href="?view=${key}"${view === key && !search && !day && !event ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('')}</nav>`;
  const find = `<form method="get" class="inline"><input type="search" name="q" value="${e(search)}" placeholder="${t('Nazwisko, e-mail lub telefon')}" aria-label="${t('Szukaj')}"><input type="date" name="day" value="${day}" aria-label="${t('Dzień')}"><button>${t('Pokaż')}</button> <a class="button primary" href="?new=1">${t('Dodaj rezerwację')}</a></form>`;
  const whole =
    event && Date.parse(start) > Date.now()
      ? `<details class="panel"><summary><strong>${t('Odwołaj cały termin')}</strong></summary><form method="post"><input type="hidden" name="_action" value="cancel-date"><input type="hidden" name="event" value="${event}"><input type="hidden" name="start" value="${e(start)}"><p class="muted">${t('Termin zniknie z kalendarza, a każdy zapisany dostanie wiadomość.')}</p><div><label class="label" for="b_word">${t('Wiadomość do klientów')}</label><textarea id="b_word" name="word" rows="3" maxlength="2000"></textarea></div><label class="check"><input type="checkbox" name="refund" value="1" checked> ${t('Zwróć wpłaty')}</label><div class="form-foot"><button class="danger">${t('Odwołaj cały termin')}</button></div></form></details>`
      : '';
  return `${tabs}${find}${whole}${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kiedy')}</th><th>${t('Co')}</th><th>${t('Kto')}</th><th>${t('Osoby')}</th><th>${t('Cena')}</th><th>${t('Stan')}</th></tr></thead><tbody>${rows.map((one) => `<tr><td><a href="?id=${one.id}">${e(whenText(one))}</a></td><td>${e(one.data.title)}${one.ticket ? `<br><small class="muted">${e(one.ticket)}</small>` : ''}${one.source_id ? `<br><small class="muted">${e(names.get(one.source_id) ?? '')}</small>` : ''}</td><td>${e(one.name)}<br><small class="muted">${e([one.email, one.phone].filter(Boolean).join(', '))}</small></td><td class="num">${one.kind === 'event' && one.came ? `${one.came} / ` : ''}${one.people}</td><td class="num">${one.price ? cash(one.price) : '-'}</td><td>${e(STATUS[one.status])}</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma tu rezerwacji.')}</div>`}`;
}
async function oneScreen(one: Booking, names: Map<number, string>): Promise<string> {
  const live = ['held', 'confirmed'].includes(one.status);
  const zone = zoneOf();
  const row = (label: string, value: string): string => (value ? `<tr><th scope="row">${label}</th><td>${value}</td></tr>` : '');
  const crew =
    one.kind === 'visit'
      ? (await sources()).filter((source) => source.kind === 'person' && source.data.services.includes(one.post_id))
      : [];
  const form = (action: string, inside: string, label: string, more = ''): string =>
    `<form method="post" class="inline"><input type="hidden" name="_action" value="${action}"><input type="hidden" name="id" value="${one.id}">${inside}<button${more}>${label}</button></form>`;
  const series = one.series ? await bookingsWhere('series = ? AND id <> ? ORDER BY start_at', one.series, one.id) : [];
  return `<p><a href="?">${t('Wszystkie rezerwacje')}</a></p><h2>${e(one.data.title)}</h2><div class="table-wrap"><table class="list"><tbody>${row(t('Kiedy'), e(whenText(one)))}${row(t('Stan'), e(STATUS[one.status]))}${row(t('Kto'), e([one.name, one.email, one.phone].filter(Boolean).join(', ')))}${row(t('Osoby'), String(one.people))}${row(t('Bilet'), e(one.ticket))}${row(t('Pracownik'), e(names.get(one.source_id ?? 0) ?? ''))}${row(t('Cena'), one.price ? cash(one.price) : '')}${row(t('Zamówienie'), one.order_id ? `<a href="/admin/x/shop/orders?id=${one.order_id}">${t('Otwórz')}</a>` : '')}${row(t('Karnet lub kod'), one.data.used ? `<a href="/admin/x/booking/codes">${e(one.data.used.code)}</a>` : '')}${row(t('Link do spotkania'), one.data.meet ? `<a href="${e(one.data.meet)}" target="_blank" rel="noopener">${e(one.data.meet)}</a>` : '')}${(one.data.answers ?? []).map(({ label, value }) => row(e(label), e(value).replace(/\n/g, '<br>'))).join('')}${row(t('Uwagi'), e(one.data.note).replace(/\n/g, '<br>'))}${row(t('Zwrot'), e(one.data.refund ?? ''))}${row(t('Strona klienta'), `<a href="${e(await linkOf(one))}" target="_blank">${t('Otwórz')}</a>`)}${row(t('W tej serii'), series.map((other) => `<a href="?id=${other.id}">${e(whenText(other))}</a> (${e(STATUS[other.status])})`).join('<br>'))}</tbody></table></div>
    ${one.kind === 'visit' && live ? `<section class="panel"><h2>${t('Nowy termin')}</h2>${form('move', `<input type="datetime-local" name="start" value="${local(one.start_at, zone)}" step="300" required aria-label="${t('Nowy termin')}">${crew.length ? `<select name="source" aria-label="${t('Pracownik')}">${crew.map((source) => `<option value="${source.id}"${source.id === one.source_id ? ' selected' : ''}>${e(source.name)}</option>`).join('')}</select>` : ''}`, t('Przenieś'))}</section>` : ''}
    <div class="inline">${one.status === 'held' ? form('confirm', '', t('Potwierdź'), ' class="primary"') : ''}${one.kind !== 'event' && one.status === 'confirmed' && Date.parse(one.start_at) < Date.now() ? (one.came ? form('missed', '', t('Klient nie przyszedł')) : form('came', '', t('Klient był'))) : ''}${one.status !== 'cancelled' ? form('cancel', `<label class="check"><input type="checkbox" name="refund" value="1"${one.order_id ? ' checked' : ' disabled'}> ${t('Zwróć wpłatę')}</label> <input name="word" maxlength="500" placeholder="${t('Wiadomość do klienta')}" aria-label="${t('Wiadomość do klienta')}">`, t('Odwołaj rezerwację'), ' class="danger"') : ''}</div>`;
}
async function newScreen(params: URLSearchParams): Promise<string> {
  const groups = await Promise.all(
    [
      [SERVICE, t('Usługi')],
      [EVENT, t('Wydarzenia')],
      [STAY, t('Noclegi')],
    ].map(async ([type, label]) => ({ label, posts: await things(type) })),
  );
  const post = await findPost(Number(params.get('post')));
  const choose = `<form method="get" class="panel"><input type="hidden" name="new" value="1"><div class="fields"><div><label class="label" for="n_post">${t('Co')}</label><select id="n_post" name="post">${groups
    .filter((group) => group.posts.length)
    .map(
      (group) =>
        `<optgroup label="${group.label}">${group.posts.map((item) => `<option value="${item.id}"${item.id === post?.id ? ' selected' : ''}>${e(item.title)}</option>`).join('')}</optgroup>`,
    )
    .join(
      '',
    )}</select></div>${input('n_day', t('Dzień'), 'day', params.get('day') || today(), 'type="date"')}</div><div class="form-foot"><button>${t('Pokaż terminy')}</button></div></form>`;
  if (!post)
    return `<p><a href="?">${t('Wszystkie rezerwacje')}</a></p>${groups.some((group) => group.posts.length) ? choose : `<div class="panel empty">${t('Najpierw dodaj usługę, wydarzenie albo nocleg.')}</div>`}`;
  const { fields } = await about(post);
  const day = /^\d{4}-\d\d-\d\d$/.test(params.get('day') ?? '') ? params.get('day')! : today();
  let when = '';
  if (post.type === STAY)
    when = `${input('n_from', t('Przyjazd'), 'start', day, 'type="date" required')}${input('n_to', t('Wyjazd'), 'until', addDays(day, 1), 'type="date" required')}`;
  else {
    const names = new Map((await sources()).map((one) => [one.id, one.name]));
    const items: [string, string][] =
      post.type === EVENT
        ? (await comingDates(post.id, 100)).map((one) => [one.start_at, whenText({ ...one, kind: 'event' })])
        : (await freeTimes(post, { ...fields, bk_hours_read: await openHours() }, day, day, { by: 'shop' })).map((one) => [
            `${iso(one.start)}|${one.source}`,
            `${local(one.start, zoneOf()).slice(11)}${names.get(one.source) ? `, ${names.get(one.source)}` : ''}`,
          ]);
    if (!items.length)
      return `<p><a href="?">${t('Wszystkie rezerwacje')}</a></p>${choose}<div class="panel empty">${t('Tego dnia nie ma wolnych terminów.')}</div>`;
    when = select('n_start', t('Termin'), 'start', items, items[0][0]);
  }
  const tickets = post.type === EVENT ? (eventOf(fields)?.tickets ?? []) : [];
  return `<p><a href="?">${t('Wszystkie rezerwacje')}</a></p>${choose}<form method="post" class="panel"><input type="hidden" name="_action" value="add"><input type="hidden" name="post" value="${post.id}"><input type="hidden" name="key" value="${newKey()}"><div class="fields">${when}${
    tickets.length
      ? select(
          'n_ticket',
          t('Bilet'),
          'ticket',
          tickets.map((one) => [one.name, one.name]),
          '',
        )
      : ''
  }${input('n_people', t('Osoby'), 'people', '1', 'type="number" min="1" required')}${post.type === SERVICE ? input('n_weeks', t('Ile kolejnych tygodni'), 'weeks', '1', 'type="number" min="1" max="52"') : ''}${input('n_name', t('Imię i nazwisko'), 'name', '', 'required')}${input('n_email', t('E-mail'), 'email', '', 'type="email"')}${input('n_phone', t('Telefon'), 'phone', '', 'type="tel"')}<div><label class="label" for="n_note">${t('Uwagi')}</label><textarea id="n_note" name="note" rows="2"></textarea></div>${input('n_code', t('Karnet lub kod'), 'code', '', 'autocomplete="off"')}${questionsOf(
    fields,
  )
    .map((one, index) =>
      one.type === 'select'
        ? select(`n_q${index}`, e(one.label), `q${index}`, [['', '-'], ...one.options.map((item): [string, string] => [item, item])], '')
        : one.type === 'checkbox'
          ? `<label class="check"><input type="checkbox" name="q${index}" value="1"> ${e(one.label)}</label>`
          : input(`n_q${index}`, e(one.label), `q${index}`, '', 'maxlength="300"'),
    )
    .join('')}</div><div class="form-foot"><button class="primary">${t('Zarezerwuj')}</button></div></form>`;
}

/** Calendars of other sites that sell the same rooms, and addresses of ours to paste there. */
async function roomScreen(): Promise<string> {
  const stays = await things(STAY);
  const joined = await rooms();
  const units = (
    await Promise.all(
      stays.map(async (post) => {
        const { units: many } = stayOf((await about(post)).fields);
        return Array.from({ length: many }, (_, index) => ({
          post,
          unit: index + 1,
          name: many > 1 ? `${post.title} ${index + 1}` : post.title,
        }));
      }),
    )
  ).flat();
  if (!units.length) return `<div class="panel empty">${t('Nie ma jeszcze żadnego noclegu.')}</div>`;
  return `<p class="muted">${t('Sprzedajesz te same pokoje w Booking, Airbnb albo innym serwisie? Wklej tu adres kalendarza iCal z tamtego serwisu, a w tamtym serwisie adres stąd. Zajęte noce odczytujemy co 15 minut.')}</p>${units
    .map(({ post, unit, name }, index) => {
      const mine = joined.filter((one) => one.post_id === post.id && one.unit === unit);
      return `<section class="panel"><h2>${e(name)}</h2><label class="label" for="r_out${index}">${t('Adres do wklejenia w innym serwisie')}</label><input id="r_out${index}" readonly value="${e(siteUrl(`/pressa/booking/calendar.ics?room=${roomMark(post.id, unit)}`))}">${mine.length ? `<ul class="plain-list">${mine.map((one) => `<li><strong>${t('Kalendarz')} ${one.id}</strong>${one.note ? ` <span class="danger">${e(one.note)}</span>` : ''}${one.read_at ? ` <small class="muted">${t('sprawdzony {when}', { when: new Date(one.read_at).toLocaleString(undefined, { timeZone: zoneOf(), dateStyle: 'short', timeStyle: 'short' }) })}</small>` : ''} <form method="post" class="inline"><input type="hidden" name="_action" value="room-off"><input type="hidden" name="id" value="${one.id}"><button>${t('Odłącz')}</button></form></li>`).join('')}</ul>` : ''}<form method="post" class="inline"><input type="hidden" name="_action" value="room"><input type="hidden" name="post" value="${post.id}"><input type="hidden" name="unit" value="${unit}"><input type="url" name="address" placeholder="https://" required aria-label="${t('Adres kalendarza z innego serwisu')}"><button>${t('Dodaj')}</button></form></section>`;
    })
    .join('')}`;
}
const placeTabs = (rooms_: boolean): string =>
  `<nav class="tabs"><a href="?"${rooms_ ? '' : ' aria-current="page"'}>${t('Ludzie i miejsca')}</a><a href="?tab=rooms"${rooms_ ? ' aria-current="page"' : ''}>${t('Kalendarze noclegów')}</a></nav>`;
async function sourceScreen(params: URLSearchParams): Promise<string> {
  const list = await sources(false);
  const one = list.find((item) => item.id === Number(params.get('id')));
  if (!one && !params.has('new'))
    return `${placeTabs(false)}<p><a class="button primary" href="?new=1">${t('Dodaj')}</a></p>${list.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Nazwa')}</th><th>${t('Rodzaj')}</th><th>${t('Godziny')}</th><th>${t('Stan')}</th></tr></thead><tbody>${list.map((item) => `<tr><td><a href="?id=${item.id}">${e(item.name)}</a></td><td>${e(SOURCE[item.kind])}</td><td>${e(hoursText(item.data.hours)).replace(/\n/g, '<br>')}</td><td>${Number(item.active) ? t('Aktywny') : t('Wyłączony')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Dodaj ludzi, pomieszczenia i sprzęt, bez których usługa się nie odbędzie. Bez nich usługi korzystają z godzin otwarcia z ustawień.')}</div>`}`;
  const services = await things(SERVICE);
  const data = one?.data ?? { hours: {}, off: [], services: [], email: '', amount: 1, share: 0 };
  const mine = one?.kind === 'person' ? (await calendars()).filter((item) => item.source_id === one.id) : [];
  const feed = one ? siteUrl(`/pressa/booking/calendar.ics?feed=${feedMark(one.id)}`) : '';
  const button = (action: string, label: string, inside = ''): string =>
    `<form method="post" class="inline"><input type="hidden" name="_action" value="${action}"><input type="hidden" name="id" value="${one!.id}">${inside}<button>${label}</button></form>`;
  return `<p><a href="?">${t('Wszyscy i wszystko')}</a></p><form method="post" class="panel"><input type="hidden" name="_action" value="save">${one ? `<input type="hidden" name="id" value="${one.id}">` : ''}<div class="fields">${input('s_name', t('Nazwa'), 'name', one?.name ?? '', 'required maxlength="200"')}${select('s_kind', t('Rodzaj'), 'kind', Object.entries(SOURCE), one?.kind ?? 'person')}<div><label class="label" for="s_hours">${t('Godziny pracy')}</label><textarea id="s_hours" name="hours" rows="4" placeholder="pn-pt 9:00-13:00, 14:00-17:00">${e(hoursText(data.hours))}</textarea><small class="muted">${t('Puste: godziny otwarcia z ustawień. Przerwę robisz, dzieląc dzień na dwie części.')}</small></div><div><label class="label" for="s_off">${t('Dni wolne')}</label><textarea id="s_off" name="off" rows="3" placeholder="2027-07-01 do 2027-07-14">${e(data.off.join('\n'))}</textarea></div><div><label class="label" for="s_email">${t('E-mail')}</label><input id="s_email" name="email" type="email" value="${e(data.email)}"><small class="muted">${t('Tu wyślemy wiadomość o nowej, zmienionej i odwołanej wizycie tej osoby.')}</small></div>${input('s_amount', t('Ile sztuk (sprzęt)'), 'amount', String(data.amount), 'type="number" min="1" max="50"')}${input('s_share', t('Część ceny dla pracownika (%)'), 'share', String(data.share), 'type="number" min="0" max="100"')}</div>
    <div><span class="label">${t('Usługi')}</span>${services.length ? services.map((post) => `<label class="check"><input type="checkbox" name="services" value="${post.id}"${data.services.includes(post.id) ? ' checked' : ''}> ${e(post.title)}</label>`).join('') : `<p class="muted">${t('Nie ma jeszcze żadnej usługi.')}</p>`}</div><label class="check"><input type="checkbox" name="active" value="1"${!one || Number(one.active) ? ' checked' : ''}> ${t('Aktywny')}</label><div class="form-foot"><button class="primary">${t('Zapisz')}</button></div></form>
    ${one ? `<section class="panel"><h2>${t('Kalendarz w telefonie')}</h2><p class="muted">${t('Dodaj ten adres w telefonie jako kalendarz do subskrypcji. Nie pokazuj go nikomu, bo są w nim dane klientów.')}</p><input readonly value="${e(feed)}" aria-label="${t('Adres kalendarza')}"></section>` : ''}
    ${one?.kind === 'person' ? `<section class="panel"><h2>${t('Zajęte terminy z innych kalendarzy')}</h2>${mine.length ? `<ul class="plain-list">${mine.map((item) => `<li><strong>${NAMES[item.kind]}</strong>${item.note ? ` <span class="danger">${e(item.note)}</span>` : item.read_at ? ` <small class="muted">${t('sprawdzony {when}', { when: new Date(item.read_at).toLocaleString(undefined, { timeZone: zoneOf(), dateStyle: 'short', timeStyle: 'short' }) })}</small>` : ''} ${button('calendar-off', t('Odłącz'), `<input type="hidden" name="calendar" value="${item.id}">`)}</li>`).join('')}</ul>` : ''}<div class="inline">${(['google', 'outlook'] as const).map((kind) => (mine.some((item) => item.kind === kind) ? '' : canJoin(kind) ? `<a class="button" href="${e(joinUrl(kind, one.id))}">${kind === 'google' ? t('Połącz z Kalendarzem Google') : t('Połącz z Outlookiem')}</a>` : '')).join(' ')}</div>${canJoin('google') || canJoin('outlook') ? '' : `<p class="muted">${t('Połączenie w obie strony z Google i Outlookiem włączysz po wpisaniu kluczy w ustawieniach wtyczki.')}</p>`}${button('calendar', t('Dodaj'), `<input type="url" name="address" placeholder="https://" required aria-label="${t('Adres kalendarza ICS')}">`)}</section>` : ''}`;
}

async function doorScreen(params: URLSearchParams): Promise<string> {
  const code = params.get('code') ?? '';
  const one = code ? await bookingOf(readCode(code)) : null;
  const scan = `<form method="get" class="panel" data-scan><div class="fields"><div><label class="label" for="d_code">${t('Zeskanuj kod z biletu')}</label><input id="d_code" name="code" autofocus autocomplete="off" required></div></div><div class="inline"><button class="primary">${t('Sprawdź')}</button></div></form>`;
  const events = await all<{ post_id: number; start_at: string; end_at: string; title: string }>(
    'SELECT d.post_id, d.start_at, d.end_at, p.title FROM {bk_dates} d JOIN {posts} p ON p.id = d.post_id WHERE d.end_at > ? AND d.start_at < ? ORDER BY d.start_at LIMIT 30',
    iso(Date.now() - 6 * 36e5),
    iso(Date.now() + 7 * 864e5),
  );
  const chosen = events.find((row) => `${row.post_id}|${row.start_at}` === params.get('list'));
  let result = '';
  if (code) {
    const event = one?.kind === 'event' ? one : null;
    const soon = event && Math.abs(Date.parse(event.start_at) - Date.now()) < 18 * 36e5;
    result = !event
      ? `<div class="notice error" role="alert">${t('Nie ma takiego biletu.')}</div>`
      : event.status !== 'confirmed'
        ? `<div class="notice error" role="alert">${t('Bilet nieważny: {status}.', { status: e(STATUS[event.status]) })}</div>`
        : `<section class="panel"><h2>${e(event.name)}</h2><p>${e(event.data.title)}${event.ticket ? `, ${e(event.ticket)}` : ''}<br>${e(whenText(event))}</p>${soon ? '' : `<p class="notice warning">${t('To bilet na inny termin.')}</p>`}<p>${t('Weszło: {came} z {people}', { came: event.came, people: event.people })}</p><form method="post" class="inline"><input type="hidden" name="code" value="${e(markOf(event.id))}">${event.came < event.people ? `<button name="_action" value="in" class="primary">${t('Wpuść')}</button>${event.people - event.came > 1 ? ` <button name="_action" value="all">${t('Wpuść wszystkich: {count}', { count: event.people - event.came })}</button>` : ''}` : `<strong class="danger">${t('Wszyscy już weszli.')}</strong>`}${event.came ? ` <button name="_action" value="out">${t('Cofnij jedno wejście')}</button>` : ''}</form></section>`;
  }
  const people = chosen
    ? await bookingsWhere(
        "post_id = ? AND start_at = ? AND kind = 'event' AND status = 'confirmed' ORDER BY name, id LIMIT 2000",
        chosen.post_id,
        chosen.start_at,
      )
    : [];
  const list = `<form method="get" class="panel"><div class="fields">${select(
    'd_list',
    t('Lista obecności'),
    'list',
    events.map((row) => [`${row.post_id}|${row.start_at}`, `${row.title}, ${whenText({ ...row, kind: 'event' })}`]),
    params.get('list') ?? '',
  )}</div><div class="form-foot"><button>${t('Pokaż')}</button></div></form>${chosen ? `<p>${t('Zapisani: {people}. Obecni: {came}.', { people: people.reduce((all_, row) => all_ + row.people, 0), came: people.reduce((all_, row) => all_ + row.came, 0) })}</p><div class="table-wrap"><table class="list"><thead><tr><th>${t('Kto')}</th><th>${t('Bilet')}</th><th>${t('Obecni')}</th></tr></thead><tbody>${people.map((row) => `<tr><td><a href="?code=${encodeURIComponent(markOf(row.id))}">${e(row.name)}</a></td><td>${e(row.ticket)}</td><td class="num">${row.came} / ${row.people}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
  return `${result}${scan}${events.length ? list : ''}`;
}
/** A scanner gives the whole address from the code; somebody typing gives only its end. */
export const readCode = (text: string): string => {
  const found = /[?&]code=([^&\s]+)/.exec(text);
  try {
    return decodeURIComponent(found?.[1] ?? text.trim());
  } catch {
    return text.trim();
  }
};

/** What each person has done in a stretch of days, and what of it is theirs. */
export async function shares(
  from: string,
  to: string,
): Promise<{ source: Source; visits: number; missed: number; value: number; share: number }[]> {
  const rows = await bookingsWhere(
    "kind = 'visit' AND status = 'confirmed' AND start_at >= ? AND start_at < ? AND end_at <= ?",
    iso(moment(`${from}T00:00`, zoneOf())),
    iso(moment(`${addDays(to, 1)}T00:00`, zoneOf())),
    now(),
  );
  return (await sources(false))
    .filter((one) => one.kind === 'person')
    .map((source) => {
      const mine = rows.filter((row) => row.source_id === source.id);
      // A visit counts until somebody says that the client did not come.
      const done = mine.filter((row) => row.came >= 0);
      const value = done.reduce((all_, row) => all_ + row.price, 0);
      return {
        source,
        visits: done.length,
        missed: mine.length - done.length,
        value,
        share: Math.round((value * Number(source.data.share || 0)) / 100),
      };
    })
    .filter((row) => row.visits || row.missed);
}
async function shareScreen(params: URLSearchParams): Promise<string> {
  const [from, to] = rangeOf(params);
  const rows = await shares(from, to);
  const full = await occupancy(from, to);
  const units = { person: t('godz.'), event: t('os.'), stay: t('nocy') };
  const many = (value: number): string => value.toLocaleString(mainLanguage());
  const table = full.length
    ? `<h2>${t('Obłożenie')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Kto lub co')}</th><th>${t('Rezerwacje')}</th><th>${t('Zajęte')}</th><th>${t('Obłożenie')}</th></tr></thead><tbody>${full.map((row) => `<tr><td>${e(row.name)}</td><td class="num">${row.bookings}</td><td class="num">${many(row.taken)}${row.all === null ? '' : ` / ${many(row.all)}`} ${units[row.kind]}</td><td class="num">${row.all ? `${Math.round((row.taken / row.all) * 100)}%` : '-'}</td></tr>`).join('')}</tbody></table></div>`
    : '';
  return `<form method="get" class="inline">${input('r_from', t('Od'), 'from', from, 'type="date"')}${input('r_to', t('Do'), 'to', to, 'type="date"')}<button>${t('Pokaż')}</button> <a class="button" href="/pressa/booking/export.csv?from=${from}&amp;to=${to}">${t('Pobierz rezerwacje (CSV)')}</a></form>${table}<h2>${t('Rozliczenie pracowników')}</h2>${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Pracownik')}</th><th>${t('Wizyty')}</th><th>${t('Klient nie przyszedł')}</th><th>${t('Wartość')}</th><th>${t('Część pracownika')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${e(row.source.name)}</td><td class="num">${row.visits}</td><td class="num">${row.missed}</td><td class="num">${cash(row.value)}</td><td class="num">${cash(row.share)} (${Number(row.source.data.share || 0)}%)</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('W tym czasie nie było wizyt.')}</div>`}`;
}

async function codeScreen(): Promise<string> {
  const list = await codes();
  const groups = (await Promise.all([SERVICE, EVENT, STAY].map(things))).flat();
  const worth = (one: (typeof list)[number]): string =>
    one.kind === 'percent' ? `${one.value}%` : one.kind === 'amount' ? cash(one.value) : '';
  return `${list.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kod')}</th><th>${t('Nazwa')}</th><th>${t('Rodzaj')}</th><th>${t('Wykorzystane')}</th><th>${t('Ważny do')}</th><th>${t('Klient')}</th><th></th></tr></thead><tbody>${list.map((one) => `<tr><td><strong>${e(one.code)}</strong></td><td>${e(one.name)}</td><td>${CODE[one.kind]} ${worth(one)}</td><td class="num">${one.used} / ${one.total || t('bez limitu')}</td><td>${e(one.until) || '-'}</td><td>${e(one.email) || '-'}</td><td><form method="post" class="inline"><input type="hidden" name="id" value="${one.id}"><button name="_action" value="${one.active ? 'off' : 'on'}">${one.active ? t('Wyłącz') : t('Włącz')}</button></form></td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma jeszcze żadnego karnetu ani kodu.')}</div>`}
  <form method="post" class="panel"><h2>${t('Nowy karnet lub kod')}</h2><input type="hidden" name="_action" value="add"><div class="fields">${select('k_kind', t('Rodzaj'), 'kind', Object.entries(CODE), 'pass')}${input('k_name', t('Nazwa'), 'name', '', 'maxlength="200"')}${input('k_code', t('Kod'), 'code', '', `maxlength="60" placeholder="${t('Pusty: wymyślimy go sami')}"`)}${input('k_total', t('Ile razy'), 'total', '10', 'type="number" min="0" max="100000" required')}${input('k_value', t('Zniżka (% albo zł)'), 'value', '', 'inputmode="decimal"')}${input('k_until', t('Ważny do'), 'until', '', 'type="date"')}${input('k_email', t('E-mail klienta'), 'email', '', 'type="email"')}</div><div><span class="label">${t('Co można nim zarezerwować')}</span>${groups.map((post) => `<label class="check"><input type="checkbox" name="posts" value="${post.id}"> ${e(post.title)}</label>`).join('')}<small class="muted">${t('Nic nie zaznaczone: wszystko.')}</small></div><p class="muted">${t('Karnet płaci za wizyty, po jednym wejściu za osobę. Karnety sprzedasz też w sklepie: w produkcie wpisz liczbę wejść.')}</p><div class="form-foot"><button class="primary">${t('Dodaj')}</button></div></form>`;
}

export function addScreens(api: PluginApi): void {
  const read = (form: FormData, name: string, most = 200): string =>
    String(form.get(name) ?? '')
      .trim()
      .slice(0, most);
  const chosen = async (form: FormData): Promise<Booking> => {
    const one = await findBooking(Number(form.get('id')));
    if (!one) throw new Error('Nie ma takiej rezerwacji.');
    return one;
  };
  const came = async (form: FormData, value: number): Promise<string> => {
    const one = await chosen(form);
    await run("UPDATE {bk_bookings} SET came = ?, updated_at = ? WHERE id = ? AND kind <> 'event'", value, now(), one.id);
    return 'Zapisane.';
  };
  api.addScreen({
    slug: 'bookings',
    label: 'Rezerwacje',
    icon: 'calendar',
    capability: 'bookings',
    group: 'content',
    actions: {
      add: async (form) => {
        const post = await findPost(Number(form.get('post')));
        if (!post || !read(form, 'name')) throw new Error('Uzupełnij imię i nazwisko.');
        const [start, source] = read(form, 'start').split('|');
        const { bookings } = await book({
          key: read(form, 'key', 40) || newKey(),
          post,
          start,
          until: read(form, 'until'),
          source: Number(source) || undefined,
          people: Number(form.get('people')) || 1,
          ticket: read(form, 'ticket'),
          weeks: Number(form.get('weeks')) || 1,
          name: read(form, 'name'),
          email: read(form, 'email').toLowerCase(),
          phone: read(form, 'phone', 40),
          by: 'shop',
          code: read(form, 'code', 60),
          data: {
            note: read(form, 'note', 1000),
            language: mainLanguage(),
            // The staff may leave a question unanswered.
            answers:
              answersOf(
                questionsOf((await about(post)).fields).map((one) => ({ ...one, required: false })),
                (name, most) => read(form, name, most),
              ) ?? [],
          },
        });
        return t('Zarezerwowane: {count}.', { count: bookings.length });
      },
      confirm: async (form) => {
        if (!(await setStatus(await chosen(form), 'confirmed'))) throw new Error('Tej rezerwacji nie da się potwierdzić.');
        return 'Rezerwacja potwierdzona.';
      },
      came: (form) => came(form, 1),
      missed: (form) => came(form, -1),
      cancel: async (form) => {
        if (!(await callOff(await chosen(form), read(form, 'word', 500), form.has('refund'))))
          throw new Error('Tej rezerwacji nie da się odwołać.');
        return 'Rezerwacja odwołana.';
      },
      'cancel-date': async (form, { user }) =>
        t('Termin odwołany. Rezerwacje do odwołania: {count}. Postęp zobaczysz na ekranie Zadania.', {
          count: await cancelDate(
            api,
            Number(form.get('event')),
            read(form, 'start', 40),
            read(form, 'word', 2000),
            form.has('refund'),
            user.id,
          ),
        }),
      move: async (form) => {
        const start = read(form, 'start');
        if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start)) throw new Error('Podaj nowy termin.');
        await moveVisit(await chosen(form), iso(moment(start, zoneOf())), 'shop', Number(form.get('source')) || undefined);
        return 'Termin zmieniony.';
      },
    },
    render: async ({ params }) => {
      const names = new Map((await sources(false)).map((one) => [one.id, one.name]));
      if (params.has('new')) return newScreen(params);
      const one = params.get('id') ? await findBooking(Number(params.get('id'))) : null;
      return one ? oneScreen(one, names) : listScreen(params, names);
    },
  });
  api.addScreen({
    slug: 'door',
    label: 'Wejście na wydarzenie',
    icon: 'check',
    capability: 'bookings',
    group: 'content',
    actions: Object.fromEntries(
      (['in', 'all', 'out'] as const).map((name) => [
        name,
        async (form: FormData) => {
          const one = await bookingOf(read(form, 'code'));
          if (one?.kind !== 'event') throw new Error('Nie ma takiego biletu.');
          const now_ = await checkIn(one, name === 'out' ? -1 : name === 'all' ? one.people - one.came : 1);
          return t('{name}: weszło {came} z {people}.', { name: one.name, came: now_.came, people: now_.people });
        },
      ]),
    ),
    render: ({ params }) => doorScreen(params),
  });
  api.addScreen({
    slug: 'sources',
    label: 'Ludzie i miejsca',
    icon: 'users',
    capability: 'manage_plugins',
    group: 'content',
    actions: {
      save: async (form) => {
        const id = Number(form.get('id')) || 0;
        const kind = read(form, 'kind') as SourceKind;
        if (!read(form, 'name') || !(kind in SOURCE)) throw new Error('Podaj nazwę i rodzaj.');
        const amount = kind === 'thing' ? Math.min(50, Math.max(1, Math.trunc(Number(form.get('amount'))) || 1)) : 1;
        const data: SourceData = {
          hours: readHours(read(form, 'hours', 3000)),
          off: readDays(read(form, 'off', 20_000)),
          services: form
            .getAll('services')
            .map(Number)
            .filter((one) => one > 0),
          email: read(form, 'email').toLowerCase(),
          amount,
          share: Math.min(100, Math.max(0, Number(form.get('share')) || 0)),
        };
        const values = { kind, name: read(form, 'name'), active: Number(form.has('active')), data: JSON.stringify(data) };
        if (id)
          await run(
            'UPDATE {bk_sources} SET kind = ?, name = ?, active = ?, data = ? WHERE id = ?',
            values.kind,
            values.name,
            values.active,
            values.data,
            id,
          );
        else await insert('bk_sources', { ...values, created_at: now() });
        return 'Zapisane.';
      },
      calendar: async (form) => {
        const id = await joinAddress(Number(form.get('id')), read(form, 'address', 2000));
        const one = (await calendars()).find((item) => item.id === id)!;
        return t('Kalendarz połączony. Zajęte terminy: {count}.', { count: await readCalendar(one) });
      },
      'calendar-off': async (form) => {
        await dropCalendar(Number(form.get('calendar')));
        return 'Kalendarz odłączony.';
      },
      room: async (form) => {
        const post = await findPost(Number(form.get('post')));
        const unit = Math.trunc(Number(form.get('unit')));
        if (post?.type !== STAY || unit < 1 || unit > stayOf((await about(post)).fields).units) throw new Error('Nie ma takiego noclegu.');
        const id = await joinRoom(post.id, unit, read(form, 'address', 2000));
        const { taken, clash } = await readRoom((await rooms()).find((one) => one.id === id)!);
        return clash.length
          ? t('Kalendarz połączony, ale te noce sprzedano dwa razy: {list}.', { list: clash.join(', ') })
          : t('Kalendarz połączony. Zajęte noce: {count}.', { count: taken });
      },
      'room-off': async (form) => {
        await dropRoom(Number(form.get('id')));
        return 'Kalendarz odłączony.';
      },
    },
    render: async ({ params }) => (params.get('tab') === 'rooms' ? `${placeTabs(true)}${await roomScreen()}` : sourceScreen(params)),
  });
  const moment_ = (form: FormData, name: string): number => {
    const text = read(form, name);
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(text)) throw new Error('Podaj początek i koniec.');
    return moment(text, zoneOf());
  };
  const dayOf = (form: FormData, name: string): string => {
    const text = read(form, name);
    if (!/^\d{4}-\d\d-\d\d$/.test(text) || Number.isNaN(Date.parse(text))) throw new Error('Wybierz dzień.');
    return text;
  };
  const whose = async (form: FormData): Promise<number> => {
    const id = Number(form.get('source')) || 0;
    if (id && !(await sources(false)).some((one) => one.id === id)) throw new Error('Nie ma takiej osoby.');
    return id;
  };
  api.addScreen({
    slug: 'grid',
    label: 'Grafik',
    icon: 'table',
    capability: 'bookings',
    group: 'content',
    actions: {
      block: async (form) => {
        const [source, start, end] = [await whose(form), moment_(form, 'start'), moment_(form, 'end')];
        await blockHours(source, start, end, read(form, 'note'));
        const there = await count(
          `SELECT COUNT(*) FROM {bk_bookings} WHERE kind = 'visit' AND status IN ('held', 'confirmed') AND start_at < ? AND end_at > ? ${source ? 'AND source_id = ?' : ''}`,
          iso(end),
          iso(start),
          ...(source ? [source] : []),
        );
        return there ? t('Zablokowane. W tym czasie są już rezerwacje: {count}. One zostają.', { count: there }) : 'Zablokowane.';
      },
      'block-nights': async (form) => {
        const post = await findPost(Number(form.get('post')));
        const unit = Math.trunc(Number(form.get('unit')));
        if (post?.type !== STAY || unit < 1 || unit > stayOf((await about(post)).fields).units) throw new Error('Nie ma takiego pokoju.');
        await blockNights(post.id, unit, dayOf(form, 'from'), dayOf(form, 'to'), read(form, 'note')).catch((error) => {
          throw error instanceof Taken
            ? new Error('Część tych nocy jest już zajęta. Najpierw odwołaj rezerwację albo wybierz inne.')
            : error;
        });
        return 'Zablokowane.';
      },
      unblock: async (form) => {
        await dropBlock(Number(form.get('id')));
        return 'Odblokowane.';
      },
      'cancel-day': async (form, { user }) => {
        const [source, day] = [await whose(form), dayOf(form, 'day')];
        // The day closes first, so nobody takes a time that has just been freed.
        if (form.has('shut'))
          await blockHours(source, moment(`${day}T00:00`, zoneOf()), moment(`${addDays(day, 1)}T00:00`, zoneOf()), t('Dzień odwołany'));
        return t('Rezerwacje do odwołania: {count}. Postęp zobaczysz na ekranie Zadania.', {
          count: await cancelDay(api, day, source, read(form, 'word', 2000), form.has('refund'), user.id),
        });
      },
    },
    render: ({ params }) => gridScreen(params),
  });
  api.addScreen({
    slug: 'codes',
    label: 'Karnety i kody',
    icon: 'percent',
    capability: 'bookings',
    group: 'content',
    actions: {
      add: async (form) => {
        const kind = read(form, 'kind') as CodeKind;
        if (!(kind in CODE)) throw new Error('Wybierz rodzaj.');
        const until = read(form, 'until');
        const one = await addCode({
          code: read(form, 'code', 60),
          kind,
          name: read(form, 'name'),
          value: kind === 'percent' ? Math.round(Number(read(form, 'value').replace(',', '.'))) || 0 : (toCents(read(form, 'value')) ?? 0),
          total: Math.max(0, Math.trunc(Number(form.get('total'))) || 0),
          posts: form
            .getAll('posts')
            .map(Number)
            .filter((id) => id > 0),
          until: until ? dayOf(form, 'until') : '',
          email: read(form, 'email'),
        });
        return t('Gotowe. Kod: {code}', { code: one.code });
      },
      off: async (form) => {
        await run('UPDATE {x_booking_codes} SET active = 0 WHERE id = ?', Number(form.get('id')));
        return 'Zapisane.';
      },
      on: async (form) => {
        await run('UPDATE {x_booking_codes} SET active = 1 WHERE id = ?', Number(form.get('id')));
        return 'Zapisane.';
      },
    },
    render: () => codeScreen(),
  });
  api.addScreen({
    slug: 'shares',
    label: 'Obłożenie i rozliczenie',
    icon: 'gauge',
    capability: 'manage_plugins',
    group: 'content',
    render: ({ params }) => shareScreen(params),
  });
}
