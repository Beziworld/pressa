import { all, insert, now, run } from '@/core/db';
import { mainLanguage, t } from '@/core/i18n';
import type { PluginApi } from '@/core/plugins';
import { findPost, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { money } from '../shop/money';
import {
  about,
  book,
  bookingOf,
  bookingsWhere,
  checkIn,
  EVENT,
  eventOf,
  findBooking,
  freeTimes,
  markOf,
  moveVisit,
  newKey,
  openHours,
  SERVICE,
  setStatus,
  SOURCE,
  sources,
  STATUS,
  STAY,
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
const things = (type: string): Promise<Post[]> =>
  all<Post>(
    "SELECT * FROM {posts} WHERE type = ? AND status IN ('publish', 'draft') AND (language = '' OR language = ?) ORDER BY title",
    type,
    mainLanguage(),
  );

async function listScreen(params: URLSearchParams, names: Map<number, string>): Promise<string> {
  const view = params.get('view') ?? 'coming';
  const search = (params.get('q') ?? '').trim();
  const day = /^\d{4}-\d\d-\d\d$/.test(params.get('day') ?? '') ? params.get('day')! : '';
  const where: string[] = [];
  const values: (string | number)[] = [];
  if (search) {
    where.push('(LOWER(name) LIKE ? OR LOWER(email) LIKE ? OR phone LIKE ?)');
    values.push(...Array.from({ length: 3 }, () => `%${search.toLowerCase()}%`));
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
    .map(([key, label]) => `<a href="?view=${key}"${view === key && !search && !day ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('')}</nav>`;
  const find = `<form method="get" class="inline"><input type="search" name="q" value="${e(search)}" placeholder="${t('Nazwisko, e-mail lub telefon')}" aria-label="${t('Szukaj')}"><input type="date" name="day" value="${day}" aria-label="${t('Dzień')}"><button>${t('Pokaż')}</button> <a class="button primary" href="?new=1">${t('Dodaj rezerwację')}</a></form>`;
  return `${tabs}${find}${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kiedy')}</th><th>${t('Co')}</th><th>${t('Kto')}</th><th>${t('Osoby')}</th><th>${t('Cena')}</th><th>${t('Stan')}</th></tr></thead><tbody>${rows.map((one) => `<tr><td><a href="?id=${one.id}">${e(whenText(one))}</a></td><td>${e(one.data.title)}${one.ticket ? `<br><small class="muted">${e(one.ticket)}</small>` : ''}${one.source_id ? `<br><small class="muted">${e(names.get(one.source_id) ?? '')}</small>` : ''}</td><td>${e(one.name)}<br><small class="muted">${e([one.email, one.phone].filter(Boolean).join(', '))}</small></td><td class="num">${one.kind === 'event' && one.came ? `${one.came} / ` : ''}${one.people}</td><td class="num">${one.price ? cash(one.price) : '-'}</td><td>${e(STATUS[one.status])}</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma tu rezerwacji.')}</div>`}`;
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
  return `<p><a href="?">${t('Wszystkie rezerwacje')}</a></p><h2>${e(one.data.title)}</h2><div class="table-wrap"><table class="list"><tbody>${row(t('Kiedy'), e(whenText(one)))}${row(t('Stan'), e(STATUS[one.status]))}${row(t('Kto'), e([one.name, one.email, one.phone].filter(Boolean).join(', ')))}${row(t('Osoby'), String(one.people))}${row(t('Bilet'), e(one.ticket))}${row(t('Pracownik'), e(names.get(one.source_id ?? 0) ?? ''))}${row(t('Cena'), one.price ? cash(one.price) : '')}${row(t('Zamówienie'), one.order_id ? `<a href="/admin/x/shop/orders?id=${one.order_id}">${t('Otwórz')}</a>` : '')}${row(t('Uwagi'), e(one.data.note).replace(/\n/g, '<br>'))}${row(t('Zwrot'), e(one.data.refund ?? ''))}${row(t('Strona klienta'), `<a href="${e(await linkOf(one))}" target="_blank">${t('Otwórz')}</a>`)}${row(t('W tej serii'), series.map((other) => `<a href="?id=${other.id}">${e(whenText(other))}</a> (${e(STATUS[other.status])})`).join('<br>'))}</tbody></table></div>
    ${one.kind === 'visit' && live ? `<section class="panel"><h2>${t('Nowy termin')}</h2>${form('move', `<input type="datetime-local" name="start" value="${local(one.start_at, zone)}" step="300" required aria-label="${t('Nowy termin')}">${crew.length ? `<select name="source" aria-label="${t('Pracownik')}">${crew.map((source) => `<option value="${source.id}"${source.id === one.source_id ? ' selected' : ''}>${e(source.name)}</option>`).join('')}</select>` : ''}`, t('Przenieś'))}</section>` : ''}
    <div class="inline">${one.status === 'held' ? form('confirm', '', t('Potwierdź'), ' class="primary"') : ''}${one.kind !== 'event' && one.status === 'confirmed' && Date.parse(one.start_at) < Date.now() ? (one.came ? form('missed', '', t('Klient nie przyszedł')) : form('came', '', t('Klient był'))) : ''}${one.status !== 'cancelled' ? form('cancel', `<label class="check"><input type="checkbox" name="refund" value="1"${one.order_id ? ' checked' : ' disabled'}> ${t('Zwróć wpłatę')}</label>`, t('Odwołaj rezerwację'), ' class="danger"') : ''}</div>`;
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
  }${input('n_people', t('Osoby'), 'people', '1', 'type="number" min="1" required')}${post.type === SERVICE ? input('n_weeks', t('Ile kolejnych tygodni'), 'weeks', '1', 'type="number" min="1" max="52"') : ''}${input('n_name', t('Imię i nazwisko'), 'name', '', 'required')}${input('n_email', t('E-mail'), 'email', '', 'type="email"')}${input('n_phone', t('Telefon'), 'phone', '', 'type="tel"')}<div><label class="label" for="n_note">${t('Uwagi')}</label><textarea id="n_note" name="note" rows="2"></textarea></div></div><div class="form-foot"><button class="primary">${t('Zarezerwuj')}</button></div></form>`;
}

async function sourceScreen(params: URLSearchParams): Promise<string> {
  const list = await sources(false);
  const one = list.find((item) => item.id === Number(params.get('id')));
  if (!one && !params.has('new'))
    return `<p><a class="button primary" href="?new=1">${t('Dodaj')}</a></p>${list.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Nazwa')}</th><th>${t('Rodzaj')}</th><th>${t('Godziny')}</th><th>${t('Stan')}</th></tr></thead><tbody>${list.map((item) => `<tr><td><a href="?id=${item.id}">${e(item.name)}</a></td><td>${e(SOURCE[item.kind])}</td><td>${e(hoursText(item.data.hours)).replace(/\n/g, '<br>')}</td><td>${Number(item.active) ? t('Aktywny') : t('Wyłączony')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Dodaj ludzi, pomieszczenia i sprzęt, bez których usługa się nie odbędzie. Bez nich usługi korzystają z godzin otwarcia z ustawień.')}</div>`}`;
  const services = await things(SERVICE);
  const data = one?.data ?? { hours: {}, off: [], services: [], email: '', amount: 1, share: 0 };
  const mine = one?.kind === 'person' ? (await calendars()).filter((item) => item.source_id === one.id) : [];
  const feed = one ? siteUrl(`/pressa/booking/calendar.ics?feed=${feedMark(one.id)}`) : '';
  const button = (action: string, label: string, inside = ''): string =>
    `<form method="post" class="inline"><input type="hidden" name="_action" value="${action}"><input type="hidden" name="id" value="${one!.id}">${inside}<button>${label}</button></form>`;
  return `<p><a href="?">${t('Wszyscy i wszystko')}</a></p><form method="post" class="panel"><input type="hidden" name="_action" value="save">${one ? `<input type="hidden" name="id" value="${one.id}">` : ''}<div class="fields">${input('s_name', t('Nazwa'), 'name', one?.name ?? '', 'required maxlength="200"')}${select('s_kind', t('Rodzaj'), 'kind', Object.entries(SOURCE), one?.kind ?? 'person')}<div><label class="label" for="s_hours">${t('Godziny pracy')}</label><textarea id="s_hours" name="hours" rows="4" placeholder="pn-pt 9:00-13:00, 14:00-17:00">${e(hoursText(data.hours))}</textarea><small class="muted">${t('Puste: godziny otwarcia z ustawień. Przerwę robisz, dzieląc dzień na dwie części.')}</small></div><div><label class="label" for="s_off">${t('Dni wolne')}</label><textarea id="s_off" name="off" rows="3" placeholder="2027-07-01 do 2027-07-14">${e(data.off.join('\n'))}</textarea></div>${input('s_email', t('E-mail'), 'email', data.email, 'type="email"')}${input('s_amount', t('Ile sztuk (sprzęt)'), 'amount', String(data.amount), 'type="number" min="1" max="50"')}${input('s_share', t('Część ceny dla pracownika (%)'), 'share', String(data.share), 'type="number" min="0" max="100"')}</div>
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
  const read = (name: string, fallback: string): string =>
    /^\d{4}-\d\d-\d\d$/.test(params.get(name) ?? '') ? params.get(name)! : fallback;
  const [from, to] = [read('from', `${today().slice(0, 8)}01`), read('to', today())];
  const rows = await shares(from, to);
  return `<form method="get" class="inline">${input('r_from', t('Od'), 'from', from, 'type="date"')}${input('r_to', t('Do'), 'to', to, 'type="date"')}<button>${t('Pokaż')}</button></form>${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Pracownik')}</th><th>${t('Wizyty')}</th><th>${t('Klient nie przyszedł')}</th><th>${t('Wartość')}</th><th>${t('Część pracownika')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${e(row.source.name)}</td><td class="num">${row.visits}</td><td class="num">${row.missed}</td><td class="num">${cash(row.value)}</td><td class="num">${cash(row.share)} (${Number(row.source.data.share || 0)}%)</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('W tym czasie nie było wizyt.')}</div>`}`;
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
          data: { note: read(form, 'note', 1000), language: mainLanguage() },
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
        const one = await chosen(form);
        const back = form.has('refund') ? 'refund' : 'keep';
        // Noted before the state changes, so the message to the customer can say it.
        await run('UPDATE {bk_bookings} SET data = ? WHERE id = ?', JSON.stringify({ ...one.data, refund: back }), one.id);
        if (!(await setStatus(one, 'cancelled', 'shop'))) throw new Error('Tej rezerwacji nie da się odwołać.');
        return 'Rezerwacja odwołana.';
      },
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
          email: read(form, 'email'),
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
    },
    render: ({ params }) => sourceScreen(params),
  });
  api.addScreen({
    slug: 'shares',
    label: 'Rozliczenie pracowników',
    icon: 'gauge',
    capability: 'manage_plugins',
    group: 'content',
    render: ({ params }) => shareScreen(params),
  });
}
