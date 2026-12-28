import { all, get, insert, now, run } from '@/core/db';
import { language, t } from '@/core/i18n';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { formatDate, type Post } from '@/core/posts';
import { escapeHtml as e } from '@/core/util';
import { iso, local, moment } from '../booking/time';
import { today } from '../shop/catalog';
import { EVERY, type Every } from '../shop/custom';
import { money, toCents } from '../shop/money';
import {
  accountOf,
  CAMPAIGN,
  findGift,
  findMember,
  GIFT_STATUS,
  giftOf,
  HELPER_STATUS,
  hoursText,
  MEMBER_STATUS,
  minutesOf,
  owes,
  SIGN_STATUS,
  shiftsFrom,
  type Cost,
  type Gift,
  type GiftStatus,
  type Helper,
  type HelperStatus,
  type Member,
  type MemberStatus,
  type Shift,
  type Signup,
} from './model';
import { everyText, paperUrl, prolong, receive, yearUrl } from './money';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const sum = (cents: number): string => e(money(cents, 'PLN', language()));
const day = (value: string | null): string => (value ? e(formatDate(`${value.slice(0, 10)}T12:00:00.000Z`, { dateStyle: 'medium' })) : '');
const read = (form: FormData, name: string, most = 200): string =>
  String(form.get(name) ?? '')
    .trim()
    .slice(0, most);
const dayOf = (form: FormData, name: string): string => {
  const value = read(form, name, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(value) || Number.isNaN(Date.parse(value))) throw new Error('Podaj datę.');
  return value;
};
const amountOf = (form: FormData, name = 'amount'): number => {
  const value = toCents(read(form, name, 14));
  if (!value || value < 1) throw new Error('Podaj kwotę.');
  return value;
};
const field = (id: string, label: string, control: string): string =>
  `<div><label class="label" for="${id}">${e(t(label))}</label>${control}</div>`;
const text = (id: string, label: string, name: string, more = '', value = ''): string =>
  field(id, label, `<input id="${id}" name="${name}" value="${e(value)}" ${more}>`);
const choice = (id: string, label: string, name: string, options: [string | number, string][], chosen: string | number = ''): string =>
  field(
    id,
    label,
    `<select id="${id}" name="${name}">${options.map(([value, title]) => `<option value="${e(String(value))}"${String(value) === String(chosen) ? ' selected' : ''}>${e(title)}</option>`).join('')}</select>`,
  );
const campaigns = (): Promise<Pick<Post, 'id' | 'title'>[]> =>
  all("SELECT id, title FROM {posts} WHERE type = ? AND status <> 'trash' ORDER BY id DESC LIMIT 300", CAMPAIGN);
const campaignChoice = async (id: string, chosen: number | string = '', none = t('Cele statutowe')): Promise<string> =>
  choice(id, 'Zbiórka', 'post', [['', none], ...(await campaigns()).map((post): [number, string] => [post.id, post.title])], chosen);
const table = (heads: string[], rows: string[]): string =>
  `<div class="table-wrap"><table class="list"><thead><tr>${heads.map((head) => `<th>${head ? e(t(head)) : ''}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const empty = (words: string): string => `<div class="panel empty">${e(t(words))}</div>`;
const tabs = (param: string, chosen: string, items: [string, string][]): string =>
  `<nav class="tabs">${items.map(([value, label]) => `<a href="?${value ? `${param}=${value}` : ''}"${chosen === value ? ' aria-current="page"' : ''}>${e(label)}</a>`).join('')}</nav>`;
const status = (kind: string, words: string): string => `<span class="status ${kind}">${e(words)}</span>`;

async function giftsScreen(params: URLSearchParams): Promise<string> {
  const chosen = Object.hasOwn(GIFT_STATUS, params.get('status') ?? '') ? (params.get('status') as GiftStatus) : '';
  const [search, post] = [(params.get('q') ?? '').trim().toLowerCase(), Number(params.get('post')) || 0];
  const page = Math.max(1, Number(params.get('page')) || 1);
  const where = [
    '1 = 1',
    ...(chosen ? ['status = ?'] : []),
    ...(post ? ['post_id = ?'] : []),
    ...(search ? ['(LOWER(name) LIKE ? OR LOWER(email) LIKE ? OR receipt = ?)'] : []),
  ].join(' AND ');
  const values = [...(chosen ? [chosen] : []), ...(post ? [post] : []), ...(search ? [`%${search}%`, `%${search}%`, search] : [])];
  const rows = (await all(`SELECT * FROM {gv_gifts} WHERE ${where} ORDER BY id DESC LIMIT 51 OFFSET ?`, ...values, (page - 1) * 50)).map(
    giftOf,
  );
  const names = new Map((await campaigns()).map((one) => [one.id, one.title]));
  const link = (to: number): string =>
    `?${new URLSearchParams(Object.entries({ status: chosen, q: search, post: post ? String(post) : '', page: String(to) }).filter(([, value]) => value))}`;
  const list = rows
    .slice(0, 50)
    .map(
      (gift) =>
        `<tr><td>${e(gift.name)}<br><small class="muted">${e(gift.email)}</small></td><td>${gift.kind === 'fee' ? e(t('Składka członkowska')) : e(names.get(gift.post_id ?? 0) ?? t('Cele statutowe'))}${gift.message ? `<br><small>${e(gift.message)}</small>` : ''}</td><td class="num">${sum(gift.amount)}</td><td>${status({ paid: 'ok', waiting: 'pending', cancelled: 'off', refunded: 'bad' }[gift.status], GIFT_STATUS[gift.status])}<br><small>${e(gift.way)}</small></td><td class="num">${day(gift.paid_on ?? gift.created_at)}${gift.receipt ? `<br><small>${e(gift.receipt)}</small>` : ''}</td><td class="actions">${gift.status === 'paid' ? `<a href="${e(paperUrl(gift))}">PDF</a>` : ''}${gift.order_id ? ` <a href="/admin/x/shop/orders?id=${gift.order_id}">${t('Płatność')}</a>` : ` <form method="post"><input type="hidden" name="id" value="${gift.id}"><button class="plain danger" name="_action" value="drop" data-confirm-text="${e(t('Usunąć tę wpłatę?'))}">${t('Usuń')}</button></form>`}${gift.message || gift.shown ? ` <form method="post"><input type="hidden" name="id" value="${gift.id}"><button class="plain" name="_action" value="hide">${t('Ukryj podpis')}</button></form>` : ''}</td></tr>`,
    );
  return `${tabs('status', chosen, [['', t('Wszystkie')], ...(Object.entries(GIFT_STATUS) as [string, string][])])}<form method="get" class="inline">${chosen ? `<input type="hidden" name="status" value="${chosen}">` : ''}<input type="search" name="q" value="${e(search)}" aria-label="${t('Szukaj')}" placeholder="${t('Imię, e-mail albo numer')}"><button>${t('Szukaj')}</button> <a class="button" href="/pressa/giving/csv?${new URLSearchParams({ year: String(new Date().getFullYear()) })}">${t('Pobierz CSV z tego roku')}</a></form>
    ${list.length ? table(['Kto', 'Na co', 'Kwota', 'Stan', 'Data', ''], list) : empty('Nie ma tu jeszcze wpłat.')}${page > 1 || rows.length > 50 ? `<nav class="pager">${page > 1 ? `<a class="button" href="${e(link(page - 1))}">${t('Nowsze')}</a>` : ''}${rows.length > 50 ? `<a class="button" href="${e(link(page + 1))}">${t('Starsze')}</a>` : ''}</nav>` : ''}
    <details class="panel"><summary>${t('Dopisz wpłatę spoza strony')}</summary><form method="post"><div class="fields rows">${text('g_name', 'Imię i nazwisko', 'name', 'required')}${text('g_email', 'E-mail', 'email', 'type="email"')}${text('g_amount', 'Kwota (zł)', 'amount', 'required inputmode="decimal"')}${text('g_day', 'Data wpłaty', 'day', `type="date" required max="${today()}"`, today())}${choice(
      'g_way',
      'Sposób wpłaty',
      'way',
      [t('Przelew'), t('Gotówka'), t('Zbiórka publiczna')].map((way): [string, string] => [way, way]),
    )}${await campaignChoice('g_post')}${text('g_street', 'Ulica i numer', 'street')}${text('g_postcode', 'Kod pocztowy', 'postcode')}${text('g_city', 'Miejscowość', 'city')}</div><div class="form-foot"><button class="primary" name="_action" value="add">${t('Dopisz')}</button></div></form></details>`;
}
interface Donor {
  email: string;
  name: string;
  total: number;
  gifts: number;
  first: string;
  last: string;
  contact: number;
  plans: number;
}
async function donorsScreen(params: URLSearchParams): Promise<string> {
  const search = (params.get('q') ?? '').trim().toLowerCase();
  const rows = await all<Donor>(
    `SELECT g.email, MAX(g.name) AS name, SUM(g.amount) AS total, COUNT(*) AS gifts, MIN(g.paid_on) AS first, MAX(g.paid_on) AS last, MAX(CASE WHEN g.data LIKE '%"contact":true%' THEN 1 ELSE 0 END) AS contact, (SELECT COUNT(*) FROM {gv_plans} p WHERE p.email = g.email AND p.status = 'active') AS plans FROM {gv_gifts} g WHERE g.status = 'paid' AND g.kind = 'gift' AND g.email <> '' ${search ? 'AND (LOWER(g.name) LIKE ? OR g.email LIKE ?)' : ''} GROUP BY g.email ORDER BY total DESC, g.email LIMIT 300`,
    ...(search ? [`%${search}%`, `%${search}%`] : []),
  );
  const year = String(Number(today().slice(0, 4)) - (today().slice(5, 7) < '05' ? 1 : 0));
  return `<p class="muted">${t('Dane usuniesz i wydasz w Narzędziach, w części o danych osobowych. Kwoty zostają bez nazwiska, a starsze wpłaty tracą nazwiska po czasie z ustawień.')}</p><form method="get" class="inline"><input type="search" name="q" value="${e(search)}" aria-label="${t('Szukaj')}" placeholder="${t('Imię albo e-mail')}"><button>${t('Szukaj')}</button></form>
    ${
      rows.length
        ? table(
            ['Kto', 'Razem', 'Wpłaty', 'Pierwsza', 'Ostatnia', 'Kontakt', ''],
            rows.map(
              (row) =>
                `<tr><td>${e(row.name)}<br><small class="muted">${e(row.email)}</small></td><td class="num">${sum(Number(row.total))}</td><td class="num">${row.gifts}${Number(row.plans) ? `<br><small>${t('wpłaca cyklicznie')}</small>` : ''}</td><td class="num">${day(row.first)}</td><td class="num">${day(row.last)}</td><td>${Number(row.contact) ? status('ok', t('Zgoda')) : status('off', t('Bez zgody'))}</td><td><a href="${e(yearUrl(row.email, year))}">${e(t('PDF za {year}', { year }))}</a></td></tr>`,
            ),
          )
        : empty('Darczyńcy pojawią się tu po pierwszej wpłacie.')
    }`;
}
async function costsScreen(params: URLSearchParams): Promise<string> {
  const [post, year] = [Number(params.get('post')) || null, /^\d{4}$/.test(params.get('year') ?? '') ? params.get('year')! : ''];
  const { raised, spent, costs, years } = await accountOf(post, year);
  const names = new Map((await campaigns()).map((one) => [one.id, one.title]));
  return `<form method="get" class="inline">${await campaignChoice('c_filter', post ?? '', t('Wszystko razem'))}${choice('c_year', 'Rok', 'year', [['', t('Od początku')], ...years.map((one): [string, string] => [one, one])], year)}<button>${t('Pokaż')}</button></form>
    <div class="panel"><p>${t('Wpłynęło')}: <strong>${sum(raised)}</strong> · ${t('Wydaliśmy')}: <strong>${sum(spent)}</strong> · ${t('Zostało')}: <strong>${sum(raised - spent)}</strong></p><p class="muted">${t('Te liczby pokaże też blok Rozliczenie i strona zbiórki, na której włączysz rozliczenie.')}</p></div>
    ${
      costs.length
        ? table(
            ['Data', 'Na co', 'Zbiórka', 'Dokument', 'Kwota', ''],
            costs.map(
              (cost: Cost) =>
                `<tr><td class="num">${day(cost.day)}</td><td>${e(cost.title)}</td><td>${e(names.get(cost.post_id ?? 0) ?? t('Cele statutowe'))}</td><td>${e(cost.document)}</td><td class="num">${sum(cost.amount)}</td><td><form method="post"><input type="hidden" name="id" value="${cost.id}"><button class="plain danger" name="_action" value="drop" data-confirm-text="${e(t('Usunąć ten wydatek?'))}">${t('Usuń')}</button></form></td></tr>`,
            ),
          )
        : empty('Nie ma jeszcze wydatków.')
    }
    <form method="post" class="panel"><h2>${t('Dodaj wydatek')}</h2><div class="fields rows">${text('c_day', 'Data', 'day', 'type="date" required', today())}${text('c_title', 'Na co', 'title', 'required maxlength="190"')}${text('c_amount', 'Kwota (zł)', 'amount', 'required inputmode="decimal"')}${await campaignChoice('c_post', post ?? '')}${text('c_document', 'Numer dokumentu', 'document', `placeholder="${e(t('widoczny tylko tutaj'))}"`)}</div><div class="form-foot"><button class="primary" name="_action" value="add">${t('Dodaj')}</button></div></form>`;
}
const zone = (): string => option('timezone');
const when = (shift: Shift): string =>
  e(`${formatDate(shift.start_at, { dateStyle: 'medium', timeStyle: 'short' })} - ${local(shift.end_at, zone()).slice(11)}`);
async function helpersScreen(params: URLSearchParams): Promise<string> {
  const view = params.get('view') === 'people' ? 'people' : '';
  const head = tabs('view', view, [
    ['', t('Dyżury')],
    ['people', t('Osoby')],
  ]);
  if (params.get('shift')) {
    const shift = await get<Shift>('SELECT * FROM {gv_shifts} WHERE id = ?', Number(params.get('shift')));
    if (!shift) return empty('Nie ma takiego dyżuru.');
    const rows = await all<Signup & Pick<Helper, 'name' | 'email' | 'phone' | 'agreed_on'>>(
      'SELECT g.*, h.name, h.email, h.phone, h.agreed_on FROM {gv_signups} g JOIN {gv_helpers} h ON h.id = g.helper_id WHERE g.shift_id = ? ORDER BY h.name',
      shift.id,
    );
    const long = Math.round((Date.parse(shift.end_at) - Date.parse(shift.start_at)) / 6e4);
    return `<p><a href="?">${t('Wszystkie dyżury')}</a></p><h2>${e(shift.title)}</h2><p>${when(shift)}${shift.place ? `, ${e(shift.place)}` : ''}</p>${
      rows.length
        ? `<form method="post"><input type="hidden" name="id" value="${shift.id}">${table(
            ['Kto', 'Stan', 'Godziny'],
            rows.map(
              (row) =>
                `<tr><td>${e(row.name)}<br><small class="muted">${e([row.email, row.phone].filter(Boolean).join(', '))}</small>${row.agreed_on ? '' : `<br><small>${t('Brak porozumienia')}</small>`}</td><td>${status({ yes: 'ok', done: 'ok', waiting: 'pending', no: 'off' }[row.status], SIGN_STATUS[row.status])}</td><td>${row.status === 'no' ? '' : `<input class="short" name="hours_${row.id}" value="${row.status === 'done' ? row.minutes / 60 : Date.parse(shift.end_at) < Date.now() && row.status === 'yes' ? long / 60 : ''}" inputmode="decimal" aria-label="${e(t('Godziny: {name}', { name: row.name }))}">`}</td></tr>`,
            ),
          )}<div class="form-foot"><button class="primary" name="_action" value="hours">${t('Zapisz godziny')}</button></div></form>`
        : empty('Nikt się jeszcze nie zgłosił.')
    }`;
  }
  if (view) {
    const rows = await all<Helper>(
      "SELECT * FROM {gv_helpers} ORDER BY CASE status WHEN 'new' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, name LIMIT 500",
    );
    const cards = await Promise.all(
      rows.map(
        async (row) =>
          `<tr><td>${e(row.name)}<br><small class="muted">${e([row.email, row.phone].filter(Boolean).join(', '))}</small></td><td class="num">${hoursText(await minutesOf(row.id))}</td><td><form method="post" class="inline"><input type="hidden" name="id" value="${row.id}"><select name="status" aria-label="${t('Stan')}">${(Object.entries(HELPER_STATUS) as [HelperStatus, string][]).map(([value, label]) => `<option value="${value}"${value === row.status ? ' selected' : ''}>${e(label)}</option>`).join('')}</select><input type="date" name="agreed" value="${row.agreed_on ?? ''}" aria-label="${t('Data porozumienia')}" title="${t('Data porozumienia')}"><input name="note" value="${e(row.note)}" placeholder="${t('Notatka')}" aria-label="${t('Notatka')}"><button name="_action" value="helper">${t('Zapisz')}</button></form></td></tr>`,
      ),
    );
    return `${head}<p class="muted">${t('Wolontariusz podpisuje porozumienie, a przy pracy ponad 30 dni musi być na piśmie. Datę wpisz tutaj.')}</p>${cards.length ? table(['Kto', 'Godziny', 'Porozumienie i notatka'], cards) : empty('Osoby pojawią się tu po pierwszym zgłoszeniu.')}`;
  }
  const from = params.has('past') ? '2000-01-01' : now();
  const shifts = await shiftsFrom(from);
  if (params.has('past')) shifts.reverse();
  return `${head}${
    shifts.length
      ? table(
          ['Dyżur', 'Kiedy', 'Zgłoszeni', ''],
          shifts.map(
            (shift) =>
              `<tr><td><a href="?shift=${shift.id}">${e(shift.title)}</a>${shift.place ? `<br><small class="muted">${e(shift.place)}</small>` : ''}</td><td>${when(shift)}</td><td class="num">${shift.taken}${shift.need ? ` / ${shift.need}` : ''}</td><td><form method="post"><input type="hidden" name="id" value="${shift.id}"><button class="plain danger" name="_action" value="drop" data-confirm-text="${e(t('Usunąć ten dyżur? Zgłoszone osoby dostaną wiadomość.'))}">${t('Usuń')}</button></form></td></tr>`,
          ),
        )
      : empty('Nie ma nadchodzących dyżurów.')
  }<p><a href="${params.has('past') ? '?' : '?past'}">${params.has('past') ? t('Tylko nadchodzące') : t('Pokaż także minione')}</a></p>
    <form method="post" class="panel"><h2>${t('Dodaj dyżur')}</h2><div class="fields rows">${text('s_title', 'Nazwa', 'title', 'required maxlength="190"')}${text('s_start', 'Początek', 'start', 'type="datetime-local" required')}${text('s_end', 'Koniec', 'end', 'type="datetime-local" required')}${text('s_place', 'Miejsce', 'place')}${text('s_need', 'Ile osób potrzeba', 'need', 'type="number" min="0" max="1000"', '1')}${text('s_weeks', 'Powtórz przez tyle tygodni', 'weeks', 'type="number" min="1" max="52"', '1')}${await campaignChoice('s_post')}${text('s_about', 'Co trzeba robić', 'about', 'maxlength="500"')}</div><p class="muted">${t('0 osób: bez limitu.')}</p><div class="form-foot"><button class="primary" name="_action" value="add">${t('Dodaj')}</button></div></form>`;
}
async function membersScreen(params: URLSearchParams): Promise<string> {
  const chosen =
    params.get('status') === 'late' ? 'late' : Object.hasOwn(MEMBER_STATUS, params.get('status') ?? '') ? params.get('status')! : '';
  const rows = (
    await all<Member>(
      `SELECT * FROM {gv_members} ${chosen && chosen !== 'late' ? 'WHERE status = ?' : "WHERE status <> 'left'"} ORDER BY CASE status WHEN 'new' THEN 0 ELSE 1 END, name LIMIT 1000`,
      ...(chosen && chosen !== 'late' ? [chosen] : []),
    )
  ).filter((row) => chosen !== 'late' || owes(row));
  const edited = params.get('id') ? await findMember(Number(params.get('id'))) : null;
  const form = `<form method="post" class="panel"><h2>${edited ? e(edited.name) : t('Dodaj członka')}</h2>${edited ? `<input type="hidden" name="id" value="${edited.id}">${edited.note ? `<p>${e(edited.note)}</p>` : ''}` : ''}<div class="fields rows">${text('m_name', 'Imię i nazwisko', 'name', 'required', edited?.name)}${text('m_email', 'E-mail', 'email', 'type="email" required', edited?.email)}${text('m_number', 'Numer członkowski', 'number', '', edited?.number)}${choice('m_status', 'Stan', 'status', Object.entries(MEMBER_STATUS), edited?.status === 'new' ? 'active' : (edited?.status ?? 'active'))}${text('m_fee', 'Składka (zł)', 'fee', 'required inputmode="decimal"', edited ? String(edited.fee / 100) : '')}${choice(
    'm_every',
    'Jak często',
    'every',
    Object.entries(EVERY).map(([code, label]): [string, string] => [code, t(label)]),
    edited?.every ?? 'y1',
  )}${text('m_since', 'Składka należy się od', 'since', 'type="date" required', edited?.since ?? today())}${text('m_until', 'Opłacona do', 'until', 'type="date"', edited?.paid_until ?? '')}</div><div class="form-foot"><button class="primary" name="_action" value="save">${t('Zapisz')}</button>${edited ? `<button name="_action" value="paid">${t('Zapłacono poza stroną')}</button>` : ''}</div></form>`;
  return `${tabs('status', chosen, [['', t('Obecni')], ['late', t('Zalegają')], ...(Object.entries(MEMBER_STATUS) as [string, string][])])}${edited ? form : ''}${
    rows.length
      ? table(
          ['Kto', 'Stan', 'Składka', 'Opłacona do'],
          rows.map(
            (row) =>
              `<tr><td><a href="?id=${row.id}">${e(row.name)}</a><br><small class="muted">${e([row.number, row.email].filter(Boolean).join(', '))}</small></td><td>${status({ new: 'pending', active: 'ok', left: 'off' }[row.status], MEMBER_STATUS[row.status])}</td><td class="num">${sum(row.fee)}<br><small>${e(everyText(row.every))}</small></td><td>${owes(row) ? status('bad', row.paid_until ? formatDate(`${row.paid_until}T12:00:00.000Z`, { dateStyle: 'medium' }) : t('Nieopłacona')) : day(row.paid_until)}</td></tr>`,
          ),
        )
      : empty('Nie ma tu nikogo.')
  }${edited ? '' : form}`;
}

export function addScreens(api: PluginApi, tellHelper: (helper: Helper, what: 'gone', shift: Shift) => Promise<void>): void {
  api.addScreen({
    slug: 'gifts',
    label: 'Wpłaty',
    icon: 'inbox',
    capability: 'giving',
    group: 'content',
    render: ({ params }) => giftsScreen(params),
    actions: {
      add: async (form) => {
        const [name, email] = [read(form, 'name'), read(form, 'email').toLowerCase()];
        if (!name || (email && !EMAIL.test(email))) throw new Error('Uzupełnij imię i nazwisko oraz poprawny e-mail.');
        const paid = dayOf(form, 'day');
        const post = Number(form.get('post')) || null;
        const id = await insert('gv_gifts', {
          make_key: `own:${crypto.randomUUID()}`,
          post_id: post,
          plan_id: null,
          member_id: null,
          order_id: null,
          kind: 'gift',
          status: 'waiting',
          amount: amountOf(form),
          name,
          email,
          shown: '',
          message: '',
          way: read(form, 'way', 60),
          paid_on: null,
          year: null,
          number: null,
          receipt: null,
          told: 0,
          data: JSON.stringify({
            language: option('language'),
            street: read(form, 'street'),
            postcode: read(form, 'postcode', 20),
            city: read(form, 'city'),
            nip: '',
            contact: false,
            page: post ?? 0,
          }),
          created_at: now(),
        });
        await receive((await findGift(id))!, paid);
        return 'Wpłata dopisana.';
      },
      hide: async (form) => {
        await run("UPDATE {gv_gifts} SET shown = '', message = '' WHERE id = ?", Number(form.get('id')));
        return 'Podpis ukryty.';
      },
      drop: async (form) => {
        if (!(await run('DELETE FROM {gv_gifts} WHERE id = ? AND order_id IS NULL', Number(form.get('id')))).changes)
          throw new Error('Tej wpłaty nie można usunąć, bo ma płatność w sklepie.');
        return 'Wpłata usunięta.';
      },
    },
  });
  api.addScreen({
    slug: 'donors',
    label: 'Darczyńcy',
    icon: 'users',
    capability: 'giving',
    group: 'people',
    render: ({ params }) => donorsScreen(params),
  });
  api.addScreen({
    slug: 'costs',
    label: 'Rozliczenie zbiórek',
    icon: 'gauge',
    capability: 'giving',
    group: 'content',
    render: ({ params }) => costsScreen(params),
    actions: {
      add: async (form) => {
        const title = read(form, 'title', 190);
        if (!title) throw new Error('Napisz, na co poszły pieniądze.');
        await insert('gv_costs', {
          post_id: Number(form.get('post')) || null,
          day: dayOf(form, 'day'),
          title,
          amount: amountOf(form),
          document: read(form, 'document', 100),
          created_at: now(),
        });
        return 'Wydatek dodany.';
      },
      drop: async (form) => {
        await run('DELETE FROM {gv_costs} WHERE id = ?', Number(form.get('id')));
        return 'Wydatek usunięty.';
      },
    },
  });
  api.addScreen({
    slug: 'helpers',
    label: 'Wolontariat',
    icon: 'calendar',
    capability: 'giving',
    group: 'people',
    render: ({ params }) => helpersScreen(params),
    actions: {
      add: async (form) => {
        const [start, end, title] = [read(form, 'start', 16), read(form, 'end', 16), read(form, 'title', 190)];
        if (!title || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(end) || end <= start)
          throw new Error('Podaj nazwę, początek i późniejszy koniec.');
        const weeks = Math.min(52, Math.max(1, Number(form.get('weeks')) || 1));
        // Weeks are counted on the calendar, so a change of clocks does not move the hour.
        const later = (value: string, week: number): string =>
          iso(
            moment(
              `${new Date(Date.parse(`${value.slice(0, 10)}T12:00:00Z`) + week * 7 * 864e5).toISOString().slice(0, 10)}${value.slice(10)}`,
              zone(),
            ),
          );
        for (let week = 0; week < weeks; week++)
          await insert('gv_shifts', {
            post_id: Number(form.get('post')) || null,
            title,
            place: read(form, 'place', 190),
            about: read(form, 'about', 500),
            start_at: later(start, week),
            end_at: later(end, week),
            need: Math.min(1000, Math.max(0, Number(form.get('need')) || 0)),
            created_at: now(),
          });
        return t('Dodane dyżury: {count}.', { count: weeks });
      },
      drop: async (form) => {
        const shift = await get<Shift>('SELECT * FROM {gv_shifts} WHERE id = ?', Number(form.get('id')));
        if (!shift) throw new Error('Nie ma takiego dyżuru.');
        const people = await all<Helper>(
          "SELECT h.* FROM {gv_helpers} h JOIN {gv_signups} g ON g.helper_id = h.id WHERE g.shift_id = ? AND g.status = 'yes'",
          shift.id,
        );
        await run('DELETE FROM {gv_shifts} WHERE id = ?', shift.id);
        if (shift.start_at > now()) for (const helper of people) await tellHelper(helper, 'gone', shift);
        return 'Dyżur usunięty.';
      },
      hours: async (form) => {
        const id = Number(form.get('id'));
        for (const [name, value] of form) {
          const signup = Number(/^hours_(\d+)$/.exec(name)?.[1]);
          if (!signup || !String(value).trim()) continue;
          const hours = Number(String(value).replace(',', '.'));
          if (!Number.isFinite(hours) || hours < 0 || hours > 200) throw new Error('Godziny muszą być liczbą.');
          await run(
            "UPDATE {gv_signups} SET status = 'done', minutes = ? WHERE id = ? AND shift_id = ?",
            Math.round(hours * 60),
            signup,
            id,
          );
        }
        await run(
          "UPDATE {gv_helpers} SET status = 'active' WHERE status = 'new' AND id IN (SELECT helper_id FROM {gv_signups} WHERE shift_id = ? AND status = 'done')",
          id,
        );
        return 'Godziny zapisane.';
      },
      helper: async (form) => {
        const state = read(form, 'status', 10);
        await run(
          'UPDATE {gv_helpers} SET status = ?, agreed_on = ?, note = ? WHERE id = ?',
          Object.hasOwn(HELPER_STATUS, state) ? state : 'active',
          read(form, 'agreed', 10) ? dayOf(form, 'agreed') : null,
          read(form, 'note', 190),
          Number(form.get('id')),
        );
        return 'Zapisane.';
      },
    },
  });
  api.addScreen({
    slug: 'members',
    label: 'Składki członkowskie',
    icon: 'user',
    capability: 'giving',
    group: 'people',
    render: ({ params }) => membersScreen(params),
    actions: {
      save: async (form) => {
        const [id, name, email, state, every] = [
          Number(form.get('id')),
          read(form, 'name'),
          read(form, 'email').toLowerCase(),
          read(form, 'status', 10),
          read(form, 'every', 5),
        ];
        if (!name || !EMAIL.test(email)) throw new Error('Uzupełnij imię i nazwisko oraz poprawny e-mail.');
        if (await get('SELECT 1 AS found FROM {gv_members} WHERE email = ? AND id <> ?', email, id || 0))
          throw new Error('Ktoś z tym adresem e-mail już jest na liście.');
        const values = {
          name,
          email,
          number: read(form, 'number', 40),
          status: Object.hasOwn(MEMBER_STATUS, state) ? (state as MemberStatus) : 'active',
          fee: toCents(read(form, 'fee', 14)) ?? 0,
          every: Object.hasOwn(EVERY, every) ? (every as Every) : 'y1',
          since: dayOf(form, 'since'),
          paid_until: read(form, 'until', 10) ? dayOf(form, 'until') : null,
          updated_at: now(),
        };
        if (id)
          await run(
            `UPDATE {gv_members} SET ${Object.keys(values)
              .map((column) => `${column} = ?`)
              .join(', ')} WHERE id = ?`,
            ...Object.values(values),
            id,
          );
        else await insert('gv_members', { ...values, told_on: '', note: '', created_at: now() });
        return 'Zapisane.';
      },
      paid: async (form) => {
        const member = await findMember(Number(form.get('id')));
        if (!member?.fee) throw new Error('Najpierw zapisz wysokość składki.');
        const id = await insert('gv_gifts', {
          make_key: `own:${crypto.randomUUID()}`,
          post_id: null,
          plan_id: null,
          member_id: null,
          order_id: null,
          kind: 'fee',
          status: 'waiting',
          amount: member.fee,
          name: member.name,
          email: '',
          shown: '',
          message: '',
          way: t('Poza stroną'),
          paid_on: null,
          year: null,
          number: null,
          receipt: null,
          told: 1,
          data: JSON.stringify({ language: option('language'), street: '', postcode: '', city: '', nip: '', contact: false, page: 0 }),
          created_at: now(),
        });
        await receive((await findGift(id))!, today());
        await prolong(member.id);
        return 'Składka zapisana.';
      },
    },
  });
}
