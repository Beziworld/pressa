import { all, insert, now, run } from '@/core/db';
import { language, t } from '@/core/i18n';
import { panelScript } from '@/core/panel-scripts';
import type { PluginApi } from '@/core/plugins';
import { formatDate, type Post } from '@/core/posts';
import type { User } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { askedFor, bringSearch, canJoin, isJoined, joinUrl, leave } from './google';
import { importHistory } from './history';
import { daysIn, funnel, nextDay, pastTests, pathsAround, report, testResult, type Report, type TestResult } from './report';
import { closeDays, dayOf, settingsOf, testsOf, type Filter, type Sum } from './store';

const e = escapeHtml;
const DAY = /^\d{4}-\d\d-\d\d$/;
const number = (value: number): string => value.toLocaleString(language());
const dayText = (day: string): string => formatDate(`${day}T12:00:00Z`, { dateStyle: 'medium' });
const change = (a: number, b: number): string =>
  b ? `<small class="muted">${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%</small>` : '';
const tile = (name: string, value: string, more = ''): string =>
  `<div class="panel" style="margin:0"><p class="muted">${name}</p><p style="font-size:1.6em;font-weight:700;margin:0">${value}</p>${more}</div>`;
interface Span {
  from: string;
  to: string;
  length: number;
  before: { from: string; to: string };
}
export function spanOf(params: URLSearchParams): Span {
  const today = dayOf();
  let [from, to] = [
    DAY.test(params.get('from') ?? '') ? params.get('from')! : nextDay(today, -29),
    DAY.test(params.get('to') ?? '') ? params.get('to')! : today,
  ];
  if (from > to) [from, to] = [to, from];
  if (daysIn(from, to) > 1100) from = nextDay(to, -1099);
  const length = daysIn(from, to);
  return { from, to, length, before: { from: nextDay(from, -length), to: nextDay(from, -1) } };
}
/**
 * People in the days of a stretch, with the stretch before it as a thin line behind. Longer times
 * are drawn by weeks. Every day has its numbers under the pointer and in the table below.
 */
export function chart(now_: Report['days'], then: Report['days'], notes: { day: string; text: string }[]): string {
  const step = now_.length > 120 ? 7 : 1;
  const group = (days: Report['days']): { day: string; people: number; views: number }[] =>
    Array.from({ length: Math.ceil(days.length / step) }, (_, index) => {
      const part = days.slice(index * step, (index + 1) * step);
      return {
        day: part[0].day,
        people: part.reduce((sum, one) => sum + one.people, 0),
        views: part.reduce((sum, one) => sum + one.views, 0),
      };
    });
  const [line, old] = [group(now_), group(then)];
  const top = Math.max(4, ...line.map((one) => one.people), ...old.map((one) => one.people));
  const round = 10 ** Math.max(0, Math.floor(Math.log10(top)));
  const ceiling = Math.ceil(top / (round / 2)) * (round / 2);
  const [left, right, bottom, height] = [46, 990, 210, 190];
  const wide = (right - left) / Math.max(1, line.length);
  const x = (index: number): number => left + wide * (index + 0.5);
  const y = (value: number): number => bottom - (value / ceiling) * height;
  const draw = (points: { people: number }[]): string =>
    points.map((one, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(one.people).toFixed(1)}`).join('');
  const grid = [0, 0.5, 1]
    .map(
      (part) =>
        `<line x1="${left}" x2="${right}" y1="${y(ceiling * part)}" y2="${y(ceiling * part)}" stroke="currentColor" stroke-opacity="${part ? 0.1 : 0.3}"/><text x="${left - 8}" y="${y(ceiling * part) + 4}" text-anchor="end" font-size="12" fill="currentColor" fill-opacity="0.65">${number(Math.round(ceiling * part))}</text>`,
    )
    .join('');
  const labels = [0, Math.floor(line.length / 2), line.length - 1]
    .filter((one, index, list) => one >= 0 && list.indexOf(one) === index)
    .map(
      (index) =>
        `<text x="${index === 0 ? left : index === line.length - 1 ? right : x(index)}" y="${bottom + 22}" text-anchor="${index === 0 ? 'start' : index === line.length - 1 ? 'end' : 'middle'}" font-size="12" fill="currentColor" fill-opacity="0.65">${e(dayText(line[index].day))}</text>`,
    )
    .join('');
  const marks = notes
    .map((note) => {
      const index = line.findIndex((one, at) => note.day >= one.day && (at === line.length - 1 || note.day < line[at + 1].day));
      return index < 0
        ? ''
        : `<g><title>${e(dayText(note.day))}: ${e(note.text)}</title><line x1="${x(index)}" x2="${x(index)}" y1="14" y2="${bottom}" stroke="currentColor" stroke-opacity="0.45" stroke-dasharray="2 4"/><circle cx="${x(index)}" cy="12" r="5" fill="var(--surface, #fff)" stroke="currentColor" stroke-width="2"/></g>`;
    })
    .join('');
  const hover = line
    .map(
      (one, index) =>
        `<g class="st-day"><title>${e(dayText(one.day))}${step > 1 ? ` (${t('tydzień')})` : ''}: ${t('osoby: {people}, odsłony: {views}', { people: number(one.people), views: number(one.views) })}${old[index] ? `. ${t('Poprzednio: {people}', { people: number(old[index].people) })}` : ''}</title><rect x="${(x(index) - wide / 2).toFixed(1)}" y="10" width="${wide.toFixed(1)}" height="${bottom - 10}" fill="transparent"/><line x1="${x(index)}" x2="${x(index)}" y1="16" y2="${bottom}" stroke="currentColor" stroke-opacity="0.35"/><circle cx="${x(index)}" cy="${y(one.people)}" r="5" fill="var(--accent)" stroke="var(--surface, #fff)" stroke-width="2"/></g>`,
    )
    .join('');
  return `<section class="panel"><h2>${step > 1 ? t('Osoby, tygodniami') : t('Osoby, dniami')}</h2><p class="muted" style="display:flex;flex-wrap:wrap;gap:6px 20px"><span style="display:inline-flex;align-items:center;gap:8px"><svg width="26" height="8" aria-hidden="true"><line x1="0" x2="26" y1="4" y2="4" stroke="var(--accent)" stroke-width="2.5"/></svg> ${t('Ten okres')}</span><span style="display:inline-flex;align-items:center;gap:8px"><svg width="26" height="8" aria-hidden="true"><line x1="0" x2="26" y1="4" y2="4" stroke="currentColor" stroke-opacity="0.55" stroke-width="2" stroke-dasharray="4 4"/></svg> ${t('Poprzedni okres')}</span></p><style>.st-day line,.st-day circle{opacity:0}.st-day:hover line,.st-day:hover circle{opacity:1}</style><svg viewBox="0 0 1000 240" role="img" aria-label="${t('Najwięcej osób: {count}', { count: number(Math.max(0, ...line.map((one) => one.people))) })}" style="width:100%;height:auto">${grid}<path d="${draw(old.slice(0, line.length))}" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="4 5"/><path d="${draw(line)}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>${line.length === 1 ? `<circle cx="${x(0)}" cy="${y(line[0].people)}" r="5" fill="var(--accent)"/>` : ''}${marks}${labels}${hover}</svg><details><summary>${t('Pokaż jako tabelę')}</summary><div class="table-wrap"><table class="list"><thead><tr><th>${t('Dzień')}</th><th>${t('Osoby')}</th><th>${t('Odsłony')}</th></tr></thead><tbody>${line.map((one) => `<tr><td>${e(dayText(one.day))}</td><td class="num">${number(one.people)}</td><td class="num">${number(one.views)}</td></tr>`).join('')}</tbody></table></div></details></section>`;
}
const DEVICES = (): Record<string, string> => ({ phone: t('Telefon'), tablet: t('Tablet'), computer: t('Komputer') });
const BOTS = (): Record<string, string> => ({ Skrypty: t('Skrypty'), Inne: t('Inne'), 'Bez nazwy': t('Bez nazwy') });
/** A list with a bar behind each name, so the sizes can be seen at a glance. */
function table(
  title: string,
  rows: Sum[],
  head: string,
  options: { quiet?: boolean; most?: number; name?: (row: Sum) => string; views?: boolean; value?: boolean } = {},
): string {
  const top = Math.max(1, ...rows.map((row) => row.people || row.views));
  const list = rows.slice(0, options.most ?? 12);
  if (options.quiet && !list.length) return '';
  return `<section><h2>${title}</h2>${list.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${head}</th><th>${t('Osoby')}</th>${options.views === false ? '' : `<th>${t('Razy')}</th>`}${options.value ? `<th>${t('Wartość')}</th>` : ''}</tr></thead><tbody>${list.map((row) => `<tr><td style="background:linear-gradient(90deg,color-mix(in srgb,var(--accent) 13%,transparent) ${Math.round(((row.people || row.views) / top) * 100)}%,transparent 0)">${options.name ? options.name(row) : e(row.name || '-')}</td><td class="num">${number(row.people)}</td>${options.views === false ? '' : `<td class="num">${number(row.views)}</td>`}${options.value ? `<td class="num">${row.value ? number(row.value / 100) : '-'}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nic tu nie ma.')}</div>`}</section>`;
}
const LIVE = `(()=>{const b=document.querySelector('[data-st-live]');if(!b)return;const go=async()=>{if(document.hidden)return;try{const r=await fetch((document.documentElement.dataset.base||'')+'/pressa/stats/live');if(!r.ok)return;const d=await r.json();b.querySelector('b').textContent=d.people;const l=b.querySelector('ul');l.replaceChildren(...d.pages.slice(0,6).map((p)=>{const i=document.createElement('li');i.textContent=p.path+' ('+p.people+')';return i}))}catch{}};go();setInterval(go,10000)})()`;
/** `more` holds other parts of the address, already escaped, which stay when the time changes. */
const filters = (span: Span, more = ''): string => {
  const today = dayOf();
  const kept = [...new URLSearchParams(more.replaceAll('&amp;', '&'))];
  return `<div class="filters"><nav class="tabs" aria-label="${t('Okres')}">${(
    [
      [7, t('7 dni')],
      [30, t('30 dni')],
      [90, t('90 dni')],
      [365, t('Rok')],
    ] as [number, string][]
  )
    .map(
      ([days, label]) =>
        `<a href="?from=${nextDay(today, 1 - days)}&amp;to=${today}${more}"${span.length === days && span.to === today ? ' aria-current="page"' : ''}>${label}</a>`,
    )
    .join(
      '',
    )}</nav><form class="inline"><input type="date" name="from" value="${span.from}" aria-label="${t('Od')}"><input type="date" name="to" value="${span.to}" aria-label="${t('Do')}">${kept.map(([name, value]) => `<input type="hidden" name="${e(name)}" value="${e(value)}">`).join('')}<button>${t('Pokaż')}</button></form></div>`;
};
const FILTERS = (): Record<Filter['by'], string> => ({
  source: t('Źródło'),
  campaign: t('Kampania'),
  device: t('Urządzenie'),
  country: t('Kraj'),
  page: t('Strona'),
  file: t('Plik'),
  goal: t('Cel'),
});
/** The filter of a screen, as in `by=source&is=Google`. */
export function filterOf(params: URLSearchParams): Filter | undefined {
  const by = params.get('by') ?? '';
  return Object.hasOwn(FILTERS(), by) && params.has('is') ? { by: by as Filter['by'], value: params.get('is')!.slice(0, 480) } : undefined;
}
const countryName = (code: string): string => {
  try {
    return new Intl.DisplayNames([language()], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};
const nameOf = (by: Filter['by'], value: string): string =>
  by === 'device'
    ? (DEVICES()[value] ?? value)
    : by === 'country'
      ? countryName(value)
      : value || (by === 'source' ? t('Bezpośrednio lub nieznane') : '-');
async function mainScreen(params: URLSearchParams): Promise<string> {
  const span = spanOf(params);
  if (params.get('page')) return pageScreen(params.get('page')!, span);
  const filter = filterOf(params);
  const [now_, then, notes] = [
    await report(span.from, span.to, filter),
    await report(span.before.from, span.before.to, filter),
    await all<{ id: number; day: string; text: string }>(
      'SELECT * FROM {st_notes} WHERE day >= ? AND day <= ? ORDER BY day',
      span.from,
      span.to,
    ),
  ];
  const query = `from=${span.from}&amp;to=${span.to}`;
  const chosen = filter ? `&amp;by=${filter.by}&amp;is=${encodeURIComponent(filter.value)}` : '';
  /** A name that narrows the whole screen down to its people. */
  const pick =
    (by: Filter['by']) =>
    (row: Sum): string =>
      `<a href="?${query}&amp;by=${by}&amp;is=${encodeURIComponent(row.name)}">${e(nameOf(by, row.name))}</a>`;
  const [first] = filter ? await all<{ day: string | null }>('SELECT MIN(day) AS day FROM {st_events}') : [];
  const filterHtml = filter
    ? `<p class="notice" role="status">${e(t('Tylko osoby: {what}.', { what: `${FILTERS()[filter.by]}: ${nameOf(filter.by, filter.value)}` }))} ${first?.day && first.day > span.from ? `${e(t('Szczegóły mamy od {day}, więc wcześniejszych dni tu nie ma.', { day: dayText(first.day) }))} ` : ''}<a href="?${query}">${t('Pokaż wszystkich')}</a></p>`
    : `<p class="muted">${t('Kliknij źródło, kampanię, urządzenie, kraj, cel albo plik, aby cały ekran pokazał tylko te osoby.')}</p>`;
  const page = (row: Sum): string => `<a href="?page=${encodeURIComponent(row.name)}&amp;${query}">${e(row.name)}</a>`;
  const bots = now_.parts.bot.reduce((sum, row) => sum + row.views, 0);
  const funnels = (Array.isArray(settingsOf().funnels) ? settingsOf().funnels : [])
    .filter((row: any) => row?.name && row?.steps)
    .slice(0, 6);
  const ways = (
    await Promise.all(
      (filter ? [] : funnels).map(async (row: any) => {
        const steps = await funnel(
          String(row.steps)
            .split('\n')
            .map((one) => one.trim())
            .filter(Boolean)
            .slice(0, 10),
          span.from,
          span.to,
        );
        const first = Math.max(1, steps[0]?.people ?? 0);
        return `<section class="panel"><h2>${e(row.name)}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Krok')}</th><th>${t('Osoby')}</th><th>${t('Zostało')}</th><th>${t('Odeszło przed krokiem')}</th></tr></thead><tbody>${steps.map((step, index) => `<tr><td style="background:linear-gradient(90deg,color-mix(in srgb,var(--accent) 13%,transparent) ${Math.round((step.people / first) * 100)}%,transparent 0)">${index + 1}. ${e(step.step)}</td><td class="num">${number(step.people)}</td><td class="num">${Math.round((step.people / first) * 100)}%</td><td class="num">${index ? number(steps[index - 1].people - step.people) : '-'}</td></tr>`).join('')}</tbody></table></div></section>`;
      }),
    )
  ).join('');
  const running = testsOf();
  const tests = filter ? [] : await Promise.all(running.map((test) => testResult(test.name, test.aim)));
  const past = filter ? [] : await pastTests(running.map((test) => test.name));
  const testsHtml = (title: string, rows: TestResult[]): string =>
    rows.length
      ? `<section class="panel"><h2>${title}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Test')}</th><th>A</th><th>B</th><th>${t('Wynik')}</th></tr></thead><tbody>${rows
          .map((test) => {
            const show = (one: (typeof test.versions)[number]): string =>
              `${(one.rate * 100).toLocaleString(language(), { maximumFractionDigits: 1 })}%<br><small class="muted">${t('{done} z {people}', { done: number(one.done), people: number(one.people) })}</small>`;
            const better = test.versions[1].rate > test.versions[0].rate ? 'B' : 'A';
            return `<tr><td>${e(test.name)}${test.from ? `<br><small class="muted">${e(dayText(test.from))} – ${e(dayText(test.to))}</small>` : ''}</td><td>${show(test.versions[0])}</td><td>${show(test.versions[1])}</td><td>${test.sure >= 0.95 ? `<strong>${t('Lepsza wersja: {version}', { version: better })}</strong>` : t('Za wcześnie na wynik')}<br><small class="muted">${t('pewność {percent}%', { percent: Math.floor(test.sure * 100) })}</small></td></tr>`;
          })
          .join('')}</tbody></table></div></section>`
      : '';
  const asked = isJoined() && !filter ? await askedFor(span.from, span.to) : [];
  return `${filters(span, chosen)}${filterHtml}<section class="panel" data-st-live><p style="margin:0"><b style="font-size:1.6em">0</b> ${t('osób w ostatnich 5 minutach')}</p><ul class="plain-list"></ul></section>${panelScript(LIVE)}
    <div class="cards">${tile(t('Osoby'), number(now_.people), change(now_.people, then.people))}${tile(t('Odsłony'), number(now_.views), change(now_.views, then.views))}${tile(t('Odsłony na osobę'), now_.people ? (now_.views / now_.people).toLocaleString(language(), { maximumFractionDigits: 1 }) : '-')}${tile(t('Tylko jedna strona'), now_.people ? `${Math.round((now_.single / now_.people) * 100)}%` : '-')}${tile(t('Boty'), number(bots), `<small class="muted">${t('liczone osobno')}</small>`)}</div>
    ${chart(now_.days, then.days, notes)}
    <details class="panel"><summary>${t('Notatki na wykresie')}</summary>${notes.length ? `<ul class="plain-list">${notes.map((note) => `<li>${e(dayText(note.day))}: ${e(note.text)} <form method="post" class="inline"><input type="hidden" name="_action" value="note-off"><input type="hidden" name="id" value="${note.id}"><button>${t('Usuń')}</button></form></li>`).join('')}</ul>` : ''}<form method="post" class="inline"><input type="hidden" name="_action" value="note"><input type="date" name="day" value="${span.to}" required aria-label="${t('Dzień')}"><input name="text" required maxlength="200" placeholder="${t('Na przykład: start kampanii')}" aria-label="${t('Notatka')}"><button>${t('Dodaj')}</button></form></details>
    <div class="two">${table(t('Strony'), now_.parts.page, t('Adres'), { name: page, most: 15 })}${table(t('Źródła'), now_.parts.source, t('Skąd'), { views: false, most: 15, name: pick('source') })}${table(t('Cele'), now_.parts.goal, t('Cel'), { name: pick('goal'), value: now_.parts.goal.some((row) => row.value) })}${table(t('Pobrane pliki'), now_.parts.file, t('Plik'), { quiet: true, name: pick('file') })}${table(t('Kampanie'), now_.parts.campaign, t('Źródło / rodzaj / nazwa'), { quiet: true, name: pick('campaign') })}${
      asked.length
        ? `<section><h2>${t('Pytania w Google')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Pytanie')}</th><th>${t('Kliknięcia')}</th><th>${t('Wyświetlenia')}</th><th>${t('Miejsce')}</th></tr></thead><tbody>${asked
            .slice(0, 15)
            .map(
              (row) =>
                `<tr><td>${e(row.query)}</td><td class="num">${number(row.clicks)}</td><td class="num">${number(row.shown)}</td><td class="num">${row.place.toLocaleString(language())}</td></tr>`,
            )
            .join('')}</tbody></table></div></section>`
        : ''
    }${table(t('Strony wejścia'), now_.parts.entry, t('Adres'), { name: page, views: false })}${table(t('Strony wyjścia'), now_.parts.exit, t('Adres'), { name: page, views: false })}${table(t('Urządzenia'), now_.parts.device, t('Rodzaj'), { name: pick('device') })}${now_.parts.country.length ? table(t('Kraje'), now_.parts.country, t('Kraj'), { name: pick('country') }) : ''}${table(
      t('Boty'),
      now_.parts.bot.map((row) => ({ ...row, people: 0 })).sort((a, b) => b.views - a.views),
      t('Nazwa'),
      { quiet: true, name: (row) => e(BOTS()[row.name] ?? row.name) },
    )}</div>
    ${ways}${testsHtml(t('Testy A/B'), tests)}${testsHtml(t('Zakończone testy A/B'), past)}
    <section class="panel"><h2>${t('Dane')}</h2><p><a class="button" href="/pressa/stats/data?${query}${chosen}&amp;as=csv">${t('Pobierz CSV')}</a></p><p class="muted">${t('Przez API: GET /pressa/stats/data?from=…&to=… z kluczem API osoby, która może oglądać statystyki.')}</p>${canJoin() ? (isJoined() ? `<form method="post" class="inline"><button name="_action" value="search">${t('Pobierz dane z Search Console')}</button><button name="_action" value="google-off">${t('Odłącz Google')}</button></form>` : `<p><a class="button" href="${e(joinUrl())}">${t('Połącz z Google Search Console')}</a></p>`) : ''}<form method="post" enctype="multipart/form-data"><div class="fields"><div><label class="label" for="h_file">${t('Historia z innego programu (CSV)')}</label><input type="file" id="h_file" name="file" accept=".csv,text/csv" required></div><div><label class="label" for="h_from">${t('Skąd')}</label><select id="h_from" name="origin"><option value="google">Google Analytics</option><option value="matomo">Matomo</option></select></div></div><div class="form-foot"><button name="_action" value="history">${t('Wczytaj')}</button></div></form></section>`;
}
async function pageScreen(path: string, span: Span): Promise<string> {
  const rows = await Promise.all(
    [span, span.before].map(async ({ from, to }) => {
      const { days } = await report(from, to);
      const mine = new Map<string, { people: number; views: number }>();
      for (const row of await all<{ day: string; views: number; people: number }>(
        "SELECT day, SUM(views) AS views, SUM(people) AS people FROM {st_sums} WHERE part = 'page' AND name = ? AND day >= ? AND day <= ? GROUP BY day",
        path,
        from,
        to,
      ))
        mine.set(row.day, { views: Number(row.views), people: Number(row.people) });
      for (const row of await all<{ day: string; views: number; people: number }>(
        "SELECT day, COUNT(*) AS views, COUNT(DISTINCT who) AS people FROM {st_events} WHERE kind = 'view' AND path = ? AND day >= ? AND day <= ? GROUP BY day",
        path,
        from,
        to,
      ))
        if (!mine.has(row.day)) mine.set(row.day, { views: Number(row.views), people: Number(row.people) });
      return days.map((one) => ({ day: one.day, ...(mine.get(one.day) ?? { views: 0, people: 0 }) }));
    }),
  );
  const [around, asked] = [await pathsAround(path, span.from, span.to), isJoined() ? await askedFor(span.from, span.to, path) : []];
  const link = (row: Sum): string =>
    `<a href="?page=${encodeURIComponent(row.name)}&amp;from=${span.from}&amp;to=${span.to}">${e(row.name)}</a>`;
  return `<p><a href="?from=${span.from}&amp;to=${span.to}">${t('Cała witryna')}</a></p><h2><a href="${e(path)}" target="_blank" rel="noopener">${e(path)}</a></h2>${filters(span, `&page=${encodeURIComponent(path)}`)}${chart(rows[0], rows[1], [])}<div class="two">${table(t('Skąd tu przychodzą'), around.before, t('Poprzednia strona'), { name: link, views: false })}${table(t('Dokąd idą dalej'), around.after, t('Następna strona'), { name: link, views: false })}</div><p>${t('Na tej stronie skończyło {left} z {people} osób.', { left: number(around.left), people: number(around.people) })}</p>${asked.length ? `<section><h2>${t('Pytania w Google')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Pytanie')}</th><th>${t('Kliknięcia')}</th><th>${t('Wyświetlenia')}</th><th>${t('Miejsce')}</th></tr></thead><tbody>${asked.map((row) => `<tr><td>${e(row.query)}</td><td class="num">${number(row.clicks)}</td><td class="num">${number(row.shown)}</td><td class="num">${row.place.toLocaleString(language())}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
}
/** Numbers of the entries of one author, for that author alone. */
async function ownScreen(params: URLSearchParams, user: User): Promise<string> {
  const span = spanOf(params);
  const [now_, posts] = [
    await report(span.from, span.to),
    await all<Pick<Post, 'id' | 'title' | 'published_at' | 'type'>>(
      "SELECT id, title, published_at, type FROM {posts} WHERE author_id = ? AND status = 'publish' ORDER BY published_at DESC LIMIT 2000",
      user.id,
    ),
  ];
  const sums = new Map(now_.parts.post.map((row) => [Number(row.name), row]));
  const rows = posts
    .map((post) => ({ post, people: sums.get(Number(post.id))?.people ?? 0, views: sums.get(Number(post.id))?.views ?? 0 }))
    .sort((a, b) => b.people - a.people);
  return `${filters(span)}<div class="cards">${tile(t('Osoby na Twoich stronach'), number(rows.reduce((sum, row) => sum + row.people, 0)))}${tile(t('Odsłony'), number(rows.reduce((sum, row) => sum + row.views, 0)))}${tile(t('Opublikowane treści'), number(rows.length))}</div>${
    rows.length
      ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Tytuł')}</th><th>${t('Publikacja')}</th><th>${t('Osoby')}</th><th>${t('Odsłony')}</th></tr></thead><tbody>${rows
          .slice(0, 200)
          .map(
            (row) =>
              `<tr><td><a href="/admin/content/${row.post.type}/${row.post.id}">${e(row.post.title)}</a></td><td>${formatDate(row.post.published_at, { dateStyle: 'medium' })}</td><td class="num">${number(row.people)}</td><td class="num">${number(row.views)}</td></tr>`,
          )
          .join('')}</tbody></table></div>`
      : `<div class="panel empty">${t('Nie masz jeszcze opublikowanych treści.')}</div>`
  }`;
}
export function addScreens(api: PluginApi): void {
  const read = (form: FormData, name: string): string => String(form.get(name) ?? '').trim();
  api.addScreen({
    slug: 'stats',
    label: 'Statystyki',
    icon: 'gauge',
    capability: 'stats',
    group: 'reach',
    render: ({ params }) => mainScreen(params),
    actions: {
      note: async (form) => {
        if (!DAY.test(read(form, 'day')) || !read(form, 'text')) throw new Error('Podaj dzień i treść notatki.');
        await insert('st_notes', { day: read(form, 'day'), text: read(form, 'text').slice(0, 200), created_at: now() });
        return 'Notatka dodana.';
      },
      'note-off': async (form) => {
        await run('DELETE FROM {st_notes} WHERE id = ?', Number(form.get('id')));
        return 'Notatka usunięta.';
      },
      history: async (form) => {
        const file = form.get('file');
        if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik CSV.');
        await closeDays();
        const [first] = await all<{ day: string }>(
          "SELECT MIN(day) AS day FROM (SELECT day FROM {st_events} WHERE kind = 'view' UNION SELECT day FROM {st_sums} WHERE origin = '') x",
        );
        const result = await importHistory(
          await file.text(),
          read(form, 'origin') === 'matomo' ? 'matomo' : 'google',
          first?.day || nextDay(dayOf()),
        );
        return t('Wczytane dni: {days}. Odsłony: {views}.', { ...result });
      },
      search: async () => {
        const month = dayOf().slice(0, 7);
        const before = nextDay(`${month}-01`, -1).slice(0, 7);
        return t('Pobrane pytania: {count}.', { count: (await bringSearch(before)) + (await bringSearch(month)) });
      },
      'google-off': async () => {
        await leave();
        return 'Google odłączony.';
      },
    },
  });
  api.addScreen({
    slug: 'mine',
    label: 'Moje statystyki',
    icon: 'user',
    capability: 'edit.post',
    group: 'content',
    render: ({ params, user }) => ownScreen(params, user),
  });
}
