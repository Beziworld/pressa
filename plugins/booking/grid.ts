import { all } from '@/core/db';
import { language, t } from '@/core/i18n';
import { escapeHtml } from '@/core/util';
import { blocksIn, comingBlocks, nightOf } from './blocks';
import { about, bookingsWhere, sources, STAY, stayOf, things, zoneOf, type Booking } from './model';
import { addDays, iso, local, MINUTE, moment, weekday } from './time';

const e = escapeHtml;
const css = `.bg-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: var(--round); background: var(--panel); }
.bg-grid { display: grid; min-width: max(100%, calc(56px + var(--columns) * 130px)); grid-template-columns: 56px repeat(var(--columns), minmax(130px, 1fr)); }
.bg-head { position: sticky; top: 0; z-index: 2; padding: 9px 8px; border-bottom: 1px solid var(--line); background: var(--panel); font-size: var(--small); font-weight: 600; text-align: center; }
.bg-head a { color: inherit; }
.bg-hours, .bg-day { position: relative; height: calc(var(--hours) * 56px); }
.bg-hours span { position: absolute; right: 8px; font-size: 12px; color: var(--muted); transform: translateY(-50%); }
.bg-hours span:first-child { transform: none; }
.bg-day { border-left: 1px solid var(--line); background: repeating-linear-gradient(to bottom, var(--line) 0 1px, transparent 1px 56px); }
.bg-day > * { position: absolute; box-sizing: border-box; overflow: hidden; padding: 3px 7px; border: 1px solid var(--panel); border-radius: 6px; font-size: 12px; line-height: 1.35; text-decoration: none; }
.bg-visit { background: var(--accent-soft); color: var(--text); border-left: 3px solid var(--accent) !important; }
.bg-visit.is-held { background: var(--warn-soft); border-left-color: var(--warn-mark) !important; }
.bg-event { background: var(--good-soft); color: var(--text); border-left: 3px solid var(--good-mark) !important; }
.bg-block { background: repeating-linear-gradient(135deg, var(--hover) 0 7px, var(--sunken) 7px 14px); color: var(--muted); }
.bg-nights td { min-width: 34px; padding: 4px; text-align: center; border-left: 1px solid var(--line); }
.bg-nights .is-sold { background: var(--accent-soft); }
.bg-nights .is-shut { background: var(--sunken); color: var(--muted); }
.bg-nav { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 0 0 14px; }`;
interface Item {
  start: number;
  end: number;
  kind: 'visit' | 'event' | 'block';
  text: string;
  more: string;
  href?: string;
  held?: boolean;
}
const clock = (at: number): string => local(at, zoneOf()).slice(11);
const dayText = (day: string, style: Intl.DateTimeFormatOptions): string =>
  e(new Date(`${day}T12:00:00Z`).toLocaleDateString(language(), { ...style, timeZone: 'UTC' }));
/** Things at the same time stand side by side, each in a lane of its own. */
export function lanes<T extends { start: number; end: number }>(items: T[]): { item: T; lane: number; of: number }[] {
  const out: { item: T; lane: number; of: number }[] = [];
  let group: { item: T; lane: number; of: number }[] = [];
  let ends: number[] = [];
  const close = (): void => {
    for (const one of group) one.of = ends.length;
    out.push(...group);
    [group, ends] = [[], []];
  };
  for (const item of [...items].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (group.length && item.start >= Math.max(...ends)) close();
    const free = ends.findIndex((end) => end <= item.start);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = item.end;
    group.push({ item, lane, of: 1 });
  }
  close();
  return out;
}
function columnHtml(items: Item[], day: string, first: number, last: number): string {
  const top = moment(`${day}T00:00`, zoneOf());
  // Hours on the wall are what people read, also on the day when clocks change.
  const minutes = (at: number): number =>
    at <= top ? 0 : local(at, zoneOf()).slice(0, 10) > day ? 1440 : Number(clock(at).slice(0, 2)) * 60 + Number(clock(at).slice(3));
  const whole = (last - first) * 60;
  return lanes(items)
    .map(({ item, lane, of }) => {
      const [from, to] = [Math.max(first * 60, minutes(item.start)), Math.min(last * 60, minutes(item.end))];
      const tag = item.href ? 'a' : 'div';
      return `<${tag} class="bg-${item.kind}${item.held ? ' is-held' : ''}"${item.href ? ` href="${e(item.href)}"` : ''} title="${e(`${clock(item.start)}-${clock(item.end)} ${item.text} ${item.more}`)}" style="top:${(((from - first * 60) / whole) * 100).toFixed(3)}%;height:${Math.max(1.6, ((to - from) / whole) * 100).toFixed(3)}%;left:${((lane / of) * 100).toFixed(2)}%;width:${(100 / of).toFixed(2)}%"><strong>${clock(item.start)}</strong> ${e(item.text)}${item.more ? `<br>${e(item.more)}` : ''}</${tag}>`;
    })
    .join('');
}
/** People who come at the same hour to the same person make one block. */
const together = (rows: Booking[]): Item[] => {
  const groups = new Map<string, Booking[]>();
  for (const row of rows) {
    const key = row.data.count ?? `one:${row.id}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((list) => ({
    start: Date.parse(list[0].start_at),
    end: Date.parse(list[0].end_at),
    kind: 'visit',
    text: list[0].data.title,
    more:
      list.length > 1
        ? t('{count} os.', { count: list.reduce((sum, row) => sum + row.people, 0) })
        : [list[0].name, list[0].phone].join(' '),
    href:
      list.length > 1
        ? `/admin/x/booking/bookings?day=${local(list[0].start_at, zoneOf()).slice(0, 10)}`
        : `/admin/x/booking/bookings?id=${list[0].id}`,
    held: list.every((row) => row.status === 'held'),
  }));
};
const formOf = (action: string, title: string, inside: string, button: string, danger = false): string =>
  `<details class="panel"><summary><strong>${title}</strong></summary><form method="post"><input type="hidden" name="_action" value="${action}">${inside}<div class="form-foot"><button${danger ? ' class="danger"' : ' class="primary"'}>${button}</button></div></form></details>`;
const field = (id: string, label: string, name: string, more: string): string =>
  `<div><label class="label" for="${id}">${label}</label><input id="${id}" name="${name}" ${more}></div>`;

async function hoursGrid(day: string, view: string, chosen: number): Promise<string> {
  const people = (await sources()).filter((one) => one.kind !== 'thing');
  const days = view === 'week' ? Array.from({ length: 7 }, (_, index) => addDays(day, 1 - weekday(day) + index)) : [day];
  const zone = zoneOf();
  const [first, last] = [moment(`${days[0]}T00:00`, zone), moment(`${addDays(days.at(-1)!, 1)}T00:00`, zone)];
  const rows = await bookingsWhere(
    "kind = 'visit' AND status IN ('held', 'confirmed') AND start_at < ? AND end_at > ? ORDER BY start_at LIMIT 3000",
    iso(last),
    iso(first),
  );
  const events = await all<{ post_id: number; start_at: string; end_at: string; title: string }>(
    'SELECT d.post_id, d.start_at, d.end_at, p.title FROM {bk_dates} d JOIN {posts} p ON p.id = d.post_id WHERE d.start_at < ? AND d.end_at > ? ORDER BY d.start_at LIMIT 500',
    iso(last),
    iso(first),
  );
  const blocks = await blocksIn(first, last);
  const busy = new Map<number, Item[]>();
  // Busy pieces read from other calendars lie one after another, so they are joined into stretches.
  for (const source of people) {
    const list: Item[] = [];
    for (const { slot } of await all<{ slot: string }>(
      'SELECT slot FROM {bk_holds} WHERE outside > 0 AND slot >= ? AND slot < ? ORDER BY slot',
      `s${source.id}|${iso(first).slice(0, 16)}`,
      `s${source.id}|${iso(last).slice(0, 16)}`,
    )) {
      const at = Date.parse(`${slot.split('|')[1]}:00Z`);
      const before = list.at(-1);
      if (before?.end === at) before.end += 5 * MINUTE;
      else list.push({ start: at, end: at + 5 * MINUTE, kind: 'block', text: t('Zajęte w innym kalendarzu'), more: '' });
    }
    busy.set(source.id, list);
  }
  const blockItems = (source: number): Item[] =>
    blocks
      .filter((one) => !one.source_id || !source || one.source_id === source)
      .map((one) => ({
        start: Date.parse(one.start_at),
        end: Date.parse(one.end_at),
        kind: 'block',
        text: one.note || t('Zablokowane'),
        more: !source && one.source_id ? (people.find((item) => item.id === one.source_id)?.name ?? '') : '',
      }));
  const of = (source: number, items: Item[], on: string): Item[] => {
    const [from, to] = [moment(`${on}T00:00`, zone), moment(`${addDays(on, 1)}T00:00`, zone)];
    return [...items, ...blockItems(source), ...(busy.get(source) ?? [])].filter((one) => one.start < to && one.end > from);
  };
  const eventItems: Item[] = events.map((one) => ({
    start: Date.parse(one.start_at),
    end: Date.parse(one.end_at),
    kind: 'event',
    text: one.title,
    more: '',
    href: `/admin/x/booking/bookings?event=${one.post_id}&start=${encodeURIComponent(one.start_at)}`,
  }));
  const loose = rows.filter((row) => !row.source_id || !people.some((one) => one.id === row.source_id));
  const columns: { head: string; items: Item[]; on: string }[] =
    view === 'week'
      ? days.map((on) => ({
          head: `<a href="?day=${on}">${dayText(on, { weekday: 'short', day: 'numeric', month: 'short' })}</a>`,
          items: of(
            chosen,
            [...together(chosen ? rows.filter((row) => row.source_id === chosen) : rows), ...(chosen ? [] : eventItems)],
            on,
          ),
          on,
        }))
      : [
          ...people.map((one) => ({
            head: `<a href="?view=week&amp;day=${day}&amp;source=${one.id}">${e(one.name)}</a>`,
            items: of(one.id, together(rows.filter((row) => row.source_id === one.id)), day),
            on: day,
          })),
          ...(loose.length || !people.length
            ? [
                {
                  head: t('Bez osoby'),
                  items: of(0, together(loose), day).filter((one) => people.length === 0 || one.kind !== 'block'),
                  on: day,
                },
              ]
            : []),
          ...(eventItems.length ? [{ head: t('Wydarzenia'), items: eventItems, on: day }] : []),
        ];
  let [low, high] = [8, 18];
  for (const { items, on } of columns)
    for (const one of items.filter((item) => item.kind !== 'block')) {
      const start = local(one.start, zone).slice(0, 10) < on ? 0 : Number(clock(one.start).slice(0, 2));
      const end =
        local(one.end, zone).slice(0, 10) > on ? 24 : Math.ceil(Number(clock(one.end).slice(0, 2)) + Number(clock(one.end).slice(3)) / 60);
      [low, high] = [Math.min(low, start), Math.max(high, end)];
    }
  const hours = Array.from(
    { length: high - low },
    (_, index) => `<span style="top:${((index / (high - low)) * 100).toFixed(3)}%">${low + index}:00</span>`,
  ).join('');
  return `<div class="bg-wrap" tabindex="0" role="region" aria-label="${t('Grafik')}"><div class="bg-grid" style="--columns:${columns.length};--hours:${high - low}"><div class="bg-head"></div>${columns.map((one) => `<div class="bg-head">${one.head}</div>`).join('')}<div class="bg-hours">${hours}</div>${columns.map((one) => `<div class="bg-day">${columnHtml(one.items, one.on, low, high)}</div>`).join('')}</div></div>`;
}
async function nightsGrid(day: string): Promise<string> {
  const stays = await things(STAY);
  if (!stays.length) return `<div class="panel empty">${t('Nie ma jeszcze żadnego noclegu.')}</div>`;
  const days = Array.from({ length: 21 }, (_, index) => addDays(day, index));
  const lines: string[] = [];
  for (const shown of stays) {
    const { post, fields } = await about(shown);
    if (post.id !== shown.id) continue;
    for (let unit = 1; unit <= stayOf(fields).units; unit++) {
      const taken = new Map(
        (
          await all<{ slot: string; booking_id: number | null }>(
            'SELECT slot, booking_id FROM {bk_holds} WHERE slot >= ? AND slot < ?',
            nightOf(post.id, unit, days[0]),
            nightOf(post.id, unit, addDays(days.at(-1)!, 1)),
          )
        ).map((row) => [row.slot.split('|')[1], row.booking_id]),
      );
      lines.push(
        `<tr><th scope="row">${e(post.title)}${stayOf(fields).units > 1 ? ` ${unit}` : ''}</th>${days
          .map((on) =>
            !taken.has(on)
              ? '<td></td>'
              : taken.get(on)
                ? `<td class="is-sold"><a href="/admin/x/booking/bookings?id=${taken.get(on)}" aria-label="${t('Rezerwacja')} ${on}">R</a></td>`
                : `<td class="is-shut" title="${t('Zablokowane')}">x</td>`,
          )
          .join('')}</tr>`,
      );
    }
  }
  return `<div class="table-wrap"><table class="list bg-nights"><thead><tr><th>${t('Nocleg')}</th>${days.map((on) => `<th class="num">${dayText(on, { day: 'numeric', month: 'numeric' })}</th>`).join('')}</tr></thead><tbody>${lines.join('')}</tbody></table></div><p class="muted">${t('R: noc sprzedana na tej stronie. x: noc zablokowana albo zajęta w innym serwisie.')}</p>`;
}
/** Calendar of the staff: a day with a column for each person, a week, or nights of every room. */
export async function gridScreen(params: URLSearchParams): Promise<string> {
  const view = ['week', 'nights'].includes(params.get('view') ?? '') ? params.get('view')! : 'day';
  const asked = params.get('day') ?? '';
  const today = local(Date.now(), zoneOf()).slice(0, 10);
  const day = /^\d{4}-\d\d-\d\d$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : today;
  const people = (await sources()).filter((one) => one.kind !== 'thing');
  const chosen = people.some((one) => one.id === Number(params.get('source'))) ? Number(params.get('source')) : 0;
  const step = view === 'day' ? 1 : view === 'week' ? 7 : 21;
  const link = (values: Record<string, string>): string =>
    `?${e(String(new URLSearchParams({ view, day, ...(chosen ? { source: String(chosen) } : {}), ...values })))}`;
  const title =
    view === 'day'
      ? dayText(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : `${dayText(view === 'week' ? addDays(day, 1 - weekday(day)) : day, { day: 'numeric', month: 'long' })} - ${dayText(view === 'week' ? addDays(day, 7 - weekday(day)) : addDays(day, 20), { day: 'numeric', month: 'long', year: 'numeric' })}`;
  const who = `<div><label class="label" for="g_who">${t('Kogo dotyczy')}</label><select id="g_who" name="source"><option value="0">${t('Wszystkich')}</option>${people.map((one) => `<option value="${one.id}"${one.id === chosen ? ' selected' : ''}>${e(one.name)}</option>`).join('')}</select></div>`;
  const stays = view === 'nights' ? await things(STAY) : [];
  const forms =
    view === 'nights'
      ? stays.length
        ? formOf(
            'block-nights',
            t('Zablokuj noce'),
            `<div class="fields"><div><label class="label" for="g_post">${t('Nocleg')}</label><select id="g_post" name="post">${stays.map((one) => `<option value="${one.id}">${e(one.title)}</option>`).join('')}</select></div>${field('g_unit', t('Który pokój'), 'unit', 'type="number" min="1" value="1" required')}${field('g_from', t('Przyjazd'), 'from', `type="date" value="${day}" required`)}${field('g_to', t('Wyjazd'), 'to', `type="date" value="${addDays(day, 1)}" required`)}${field('g_note', t('Powód'), 'note', 'maxlength="200"')}</div>`,
            t('Zablokuj'),
          )
        : ''
      : `${formOf('block', t('Zablokuj godziny'), `<div class="fields">${who}${field('g_start', t('Od'), 'start', `type="datetime-local" step="300" value="${day}T12:00" required`)}${field('g_end', t('Do'), 'end', `type="datetime-local" step="300" value="${day}T13:00" required`)}${field('g_note', t('Powód'), 'note', 'maxlength="200"')}</div><p class="muted">${t('W tym czasie nikt nie zarezerwuje wizyty. Rezerwacje, które już są, zostają.')}</p>`, t('Zablokuj'))}${formOf('cancel-day', t('Odwołaj wizyty z całego dnia'), `<div class="fields">${who.replaceAll('g_who', 'g_whom')}${field('g_day', t('Dzień'), 'day', `type="date" value="${day}" required`)}</div><div><label class="label" for="g_word">${t('Wiadomość do klientów')}</label><textarea id="g_word" name="word" rows="3" maxlength="2000"></textarea></div><label class="check"><input type="checkbox" name="refund" value="1" checked> ${t('Zwróć wpłaty')}</label><label class="check"><input type="checkbox" name="shut" value="1" checked> ${t('Zablokuj ten dzień, żeby nikt nie zapisał się ponownie')}</label>`, t('Odwołaj wizyty'), true)}`;
  const blocks = (await comingBlocks()).filter((one) => (view === 'nights' ? one.post_id : !one.post_id));
  const names = new Map([...people.map((one) => [one.id, one.name] as const)]);
  const titles = new Map(stays.map((one) => [Number(one.id), one.title]));
  const list = blocks.length
    ? `<section class="panel"><h2>${t('Blokady')}</h2><ul class="plain-list">${blocks.map((one) => `<li>${one.post_id ? `${e(titles.get(one.post_id) ?? '')} ${one.unit}: ${one.start_at.slice(0, 10)} - ${one.end_at.slice(0, 10)}` : `${local(one.start_at, zoneOf()).replace('T', ' ')} - ${local(one.end_at, zoneOf()).replace('T', ' ')}, ${one.source_id ? e(names.get(one.source_id) ?? '') : t('wszyscy')}`}${one.note ? `, ${e(one.note)}` : ''} <form method="post" class="inline"><input type="hidden" name="_action" value="unblock"><input type="hidden" name="id" value="${one.id}"><button>${t('Odblokuj')}</button></form></li>`).join('')}</ul></section>`
    : '';
  return `<style>${css}</style><nav class="tabs">${(
    [
      ['day', t('Dzień')],
      ['week', t('Tydzień')],
      ['nights', t('Noclegi')],
    ] as const
  )
    .map(([key, label]) => `<a href="${link({ view: key })}"${view === key ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('')}</nav>
  <div class="bg-nav"><a class="button" href="${link({ day: addDays(day, -step) })}">${t('Wcześniej')}</a><a class="button" href="${link({ day: today })}">${t('Dziś')}</a><a class="button" href="${link({ day: addDays(day, step) })}">${t('Później')}</a><strong>${title}</strong>${
    view === 'week' && people.length
      ? `<form method="get" class="inline"><input type="hidden" name="view" value="week"><input type="hidden" name="day" value="${day}"><select name="source" aria-label="${t('Pracownik')}"><option value="0">${t('Wszyscy')}</option>${people.map((one) => `<option value="${one.id}"${one.id === chosen ? ' selected' : ''}>${e(one.name)}</option>`).join('')}</select><button>${t('Pokaż')}</button></form>`
      : ''
  }<a class="button primary" href="/admin/x/booking/bookings?new=1&amp;day=${day}">${t('Dodaj rezerwację')}</a></div>
  ${view === 'nights' ? await nightsGrid(day) : await hoursGrid(day, view, chosen)}${forms}${list}`;
}
