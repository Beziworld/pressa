import { all, count } from '@/core/db';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import { panelScript } from '@/core/panel-scripts';
import type { ScreenAnswer, ScreenContext } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { contentHtml } from '@/core/render';
import { escapeHtml } from '@/core/util';
import {
  announceCorrection,
  correctOrder,
  differenceOf,
  handPayments,
  lockedBy,
  makeByHand,
  ordersWhere,
  readAddress,
  readRows,
  settleDifference,
  waysTo,
} from './hand';
import { moveMany, packMany, type Outcome } from './many';
import { invoicesOf } from './invoices';
import { money, toCents } from './money';
import { announceOrder, findOrder, linesOf, newKey, ORDER_STATUS, orderUrl, type Order, type OrderStatus } from './orders';
import { countriesOf, pageOf } from './pages';

const e = escapeHtml;
const settingsOf = (): Record<string, any> => option('plugin_shop', {});
const LOOK: Record<OrderStatus, string> = {
  held: 'pending',
  new: 'pending',
  paid: 'pending',
  packing: 'pending',
  sent: 'ok',
  done: 'ok',
  cancelled: 'trash',
  refunded: 'trash',
};
const typed = (cents: number): string => (Number(cents) / 100).toFixed(2).replace('.', ',');
/** What a person typed before an error, so that nothing has to be written again. */
const kept = new WeakMap<object, FormData>();
const isState = (value: string): value is OrderStatus => Object.hasOwn(ORDER_STATUS, value);

export async function orderList(params: URLSearchParams): Promise<string> {
  const read = (name: string): string => (params.get(name) ?? '').trim();
  const chosen = isState(read('status')) ? read('status') : '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { where, values } = ordersWhere(params);
  const total = await count(`SELECT COUNT(*) FROM {shop_orders} WHERE ${where}`, ...values);
  const rows = await all<Pick<Order, 'id' | 'number' | 'status' | 'email' | 'total' | 'currency' | 'created_at'> & { data: any }>(
    `SELECT id, number, status, email, total, currency, created_at, data FROM {shop_orders} WHERE ${where} ORDER BY id DESC LIMIT 30 OFFSET ?`,
    ...values,
    (page - 1) * 30,
  );
  const tallies = new Map(
    (await all<{ status: OrderStatus; n: number }>('SELECT status, COUNT(*) AS n FROM {shop_orders} GROUP BY status')).map((row) => [
      row.status,
      Number(row.n),
    ]),
  );
  const mine = { status: chosen, q: read('q'), from: read('from'), to: read('to') };
  const link = (more: Record<string, string>): string =>
    e(`?${new URLSearchParams(Object.entries({ ...mine, ...more }).filter(([, value]) => value))}`);
  const tabs = [['', t('Wszystkie')], ...Object.entries(ORDER_STATUS).filter(([key]) => tallies.has(key as OrderStatus))]
    .map(
      ([key, label]) =>
        `<a href="${link({ status: key })}"${key === chosen ? ' aria-current="page"' : ''}>${e(label)}${key ? `<span class="count">${tallies.get(key as OrderStatus)}</span>` : ''}</a>`,
    )
    .join('');
  const filtered = !!(mine.q || mine.from || mine.to);
  const sheet = (rows_: string): string => `/pressa/shop/orders.csv${link({ rows: rows_ })}`;
  const head = `<div class="page-actions"><a class="button primary" href="?new=1">${t('Nowe zamówienie')}</a>${total ? `<a class="button" href="${sheet('')}">${t('Pobierz zamówienia (CSV)')}</a><a class="button" href="${sheet('lines')}">${t('Pobierz sprzedane produkty (CSV)')}</a>` : ''}</div><div class="filters"><nav class="tabs" aria-label="${t('Stan')}">${tabs}</nav><form class="inline"><input type="hidden" name="status" value="${chosen}"><input type="search" name="q" value="${e(mine.q)}" aria-label="${t('Szukaj')}" placeholder="${t('Numer, nazwisko, NIP, przesyłka')}"><input type="date" name="from" value="${e(mine.from)}" aria-label="${t('Od dnia')}"><input type="date" name="to" value="${e(mine.to)}" aria-label="${t('Do dnia')}"><button>${t('Szukaj')}</button>${filtered ? `<a class="button plain" href="?status=${chosen}">${t('Wyczyść')}</a>` : ''}</form></div>`;
  if (!rows.length)
    return `${head}<div class="panel empty">${filtered || chosen ? t('Nic nie pasuje do tych filtrów.') : t('Nie ma jeszcze zamówień.')}</div>`;
  const pages = Math.ceil(total / 30);
  const pager =
    pages > 1
      ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a href="${link({ page: String(page - 1) })}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="${link({ page: String(page + 1) })}">${t('Następna')}</a>` : ''}</nav>`
      : '';
  const name = (row: { data: any }): string => {
    try {
      const data = JSON.parse(row.data);
      return data.company || data.address?.name || '';
    } catch {
      return '';
    }
  };
  const states = Object.entries(ORDER_STATUS).filter(([key]) => ['packing', 'paid', 'sent', 'done', 'cancelled'].includes(key));
  return `${head}<form method="post"><div class="table-wrap"><table class="list"><thead><tr><th class="check"><input type="checkbox" data-check-all aria-label="${t('Zaznacz wszystkie')}"></th><th>${t('Numer')}</th><th>${t('Klient')}</th><th>${t('Stan')}</th><th>${t('Kwota')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows
    .map(
      (order) =>
        `<tr><td class="check"><input type="checkbox" name="ids[]" value="${order.id}" aria-label="${e(t('Zaznacz: {title}', { title: order.number }))}"></td><td><a href="?id=${order.id}">${e(order.number)}</a></td><td>${name(order) ? `${e(name(order))}<br><small>${e(order.email)}</small>` : e(order.email)}</td><td><span class="status ${LOOK[order.status]}">${e(ORDER_STATUS[order.status])}</span></td><td class="num">${e(money(order.total, order.currency))}</td><td class="num">${formatDate(order.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`,
    )
    .join(
      '',
    )}</tbody></table></div><div class="form-foot"><select name="status" aria-label="${t('Nowy stan')}">${states.map(([key, label]) => `<option value="${key}">${e(label)}</option>`).join('')}</select><button name="_action" value="many" data-confirm-text="${t('Zmienić stan zaznaczonych zamówień? Klienci dostaną wiadomości.')}">${t('Zmień stan')}</button><button name="_action" value="packMany" data-confirm-text="${t('Nadać paczki do zaznaczonych zamówień? Przewoźnik może policzyć za każdą z nich.')}">${t('Nadaj paczki')}</button><button formaction="/pressa/shop/labels" formmethod="get" name="as" value="zip">${t('Pobierz etykiety')}</button></div></form>${pager}`;
}

/** A field with its label. `kept` text wins over the usual one. */
const field = (form: FormData | undefined, name: string, label: string, value = '', more = ''): string =>
  `<div><label class="label" for="h_${name}">${label}</label><input id="h_${name}" name="${name}" value="${e(form ? String(form.get(name) ?? '') : value)}" ${more}></div>`;
const RATES = ['23', '8', '5', '0', 'zw', 'np'];
/** Rows for products of the shop and for things it does not have. */
function rowsHtml(form: FormData | undefined, first: number): string {
  const read = (name: string): string => e(String(form?.get(name) ?? ''));
  const highest = (prefix: string): number =>
    Math.max(
      0,
      ...[...(form?.keys() ?? [])]
        .filter((name) => new RegExp(`^${prefix}_\\d+$`).test(name))
        .map((name) => Number(name.split('_').at(-1)) + 1),
    );
  const product = (index: number | string): string =>
    `<tr><td><input name="item_${index}" value="${read(`item_${index}`)}" list="h_goods" autocomplete="off" aria-label="${t('Produkt')}" placeholder="${t('Nazwa, kod lub EAN')}" style="width:100%;min-width:14em"></td><td><input name="amount_${index}" value="${read(`amount_${index}`)}" inputmode="numeric" aria-label="${t('Liczba')}" placeholder="1" style="width:5em"></td><td><input name="price_${index}" value="${read(`price_${index}`)}" inputmode="decimal" aria-label="${t('Cena za sztukę (zł)')}" placeholder="${t('zwykła')}" style="width:7em"></td></tr>`;
  const own = (index: number): string =>
    `<tr><td><input name="own_${index}" value="${read(`own_${index}`)}" maxlength="200" aria-label="${t('Nazwa')}" style="width:100%;min-width:12em"></td><td><input name="own_amount_${index}" value="${read(`own_amount_${index}`)}" inputmode="numeric" aria-label="${t('Liczba')}" placeholder="1" style="width:5em"></td><td><input name="own_price_${index}" value="${read(`own_price_${index}`)}" inputmode="decimal" aria-label="${t('Cena za sztukę (zł)')}" style="width:7em"></td><td><select name="own_rate_${index}" aria-label="VAT">${RATES.map((rate) => `<option${rate === (read(`own_rate_${index}`) || '23') ? ' selected' : ''}>${rate}</option>`).join('')}</select></td></tr>`;
  const list = (count_: number, row: (index: number) => string): string =>
    Array.from({ length: count_ }, (_, index) => row(index)).join('');
  return `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Liczba')}</th><th>${t('Cena za sztukę (zł)')}</th></tr></thead><tbody data-rows>${list(Math.max(first, highest('item')), product)}</tbody></table></div><p><button type="button" data-more hidden>${t('Dodaj wiersz')}</button></p><datalist id="h_goods"></datalist><a hidden data-goods href="/pressa/shop/goods"></a>
  <details${highest('own') && [0, 1, 2].some((index) => read(`own_${index}`)) ? ' open' : ''}><summary>${t('Pozycje spoza sklepu')}</summary><div class="table-wrap"><table class="list"><thead><tr><th>${t('Nazwa')}</th><th>${t('Liczba')}</th><th>${t('Cena za sztukę (zł)')}</th><th>VAT</th></tr></thead><tbody>${list(3, own)}</tbody></table></div></details>${panelScript(ROWS)}`;
}
/** Suggests products while somebody types, and adds rows. */
const ROWS = `(() => {
  const body = document.querySelector('[data-rows]');
  const more = document.querySelector('[data-more]');
  const list = document.querySelector('#h_goods');
  const address = document.querySelector('[data-goods]').href;
  more.hidden = false;
  more.addEventListener('click', () => {
    const row = body.lastElementChild.cloneNode(true);
    const index = body.children.length;
    row.querySelectorAll('input').forEach((input) => {
      input.name = input.name.replace(/\\d+$/, index);
      input.value = '';
    });
    body.append(row);
    row.querySelector('input').focus();
  });
  let timer, last = '';
  body.addEventListener('input', (event) => {
    const text = event.target.value.trim();
    if (!event.target.name.startsWith('item_') || text.length < 2 || text === last || /#\\d+$/.test(text)) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      last = text;
      const answer = await fetch(address + '?q=' + encodeURIComponent(text)).catch(() => null);
      if (!answer || !answer.ok) return;
      list.replaceChildren(...(await answer.json()).map((one) => {
        const option = document.createElement('option');
        option.value = one.label;
        option.label = (one.price / 100).toFixed(2).replace('.', ',') + ' zł' + (one.stock === null ? '' : ', ' + one.stock);
        return option;
      }));
    }, 250);
  });
})();`;
const countryField = (form: FormData | undefined, name: string, value: string): string => {
  const chosen = String(form?.get(name) ?? value) || 'PL';
  const list = [...new Set([...countriesOf(settingsOf()), chosen])];
  return `<div><label class="label" for="h_${name}">${t('Kraj')}</label><select id="h_${name}" name="${name}">${list.map((code) => `<option${code === chosen ? ' selected' : ''}>${e(code)}</option>`).join('')}</select></div>`;
};
const addressFields = (form: FormData | undefined, prefix: string, one?: Order['data']['address']): string =>
  `${field(form, `${prefix}name`, t('Imię i nazwisko'), one?.name, 'maxlength="200"')}${field(form, `${prefix}street`, t('Ulica i numer'), one?.street, 'maxlength="200"')}<div class="cols">${field(form, `${prefix}postcode`, t('Kod pocztowy'), one?.postcode, 'maxlength="20"')}${field(form, `${prefix}city`, t('Miasto'), one?.city, 'maxlength="200"')}${countryField(form, `${prefix}country`, one?.country ?? 'PL')}</div>`;

export async function newScreen(context: ScreenContext): Promise<string> {
  const form = kept.get(context);
  const ways = [
    ...new Map(
      countriesOf(settingsOf())
        .flatMap((country) => waysTo(country))
        .map((way) => [way.id, way]),
    ).values(),
  ];
  const payments = [
    ...new Map((await Promise.all([null, ...ways].map((way) => handPayments(way)))).flat().map((way) => [way.id, way])).values(),
  ];
  const pick = (name: string, options: [string, string][]): string =>
    options
      .map(
        ([value, label]) => `<option value="${e(value)}"${value === String(form?.get(name) ?? '') ? ' selected' : ''}>${e(label)}</option>`,
      )
      .join('');
  return `<p><a href="?">${t('Wszystkie zamówienia')}</a></p><form method="post"><input type="hidden" name="key" value="${e(String(form?.get('key') ?? newKey()))}"><div class="two"><div><section class="panel"><h2>${t('Produkty')}</h2>${rowsHtml(form, 5)}</section>
  <section class="panel"><h2>${t('Dostawa i płatność')}</h2><div class="fields"><div><label class="label" for="h_shipping">${t('Dostawa')}</label><select id="h_shipping" name="shipping"><option value="">${t('Bez dostawy')}</option>${pick(
    'shipping',
    ways.map((way) => [way.id, way.name]),
  )}</select></div>${field(form, 'shipping_price', t('Koszt dostawy (zł)'), '', `inputmode="decimal" placeholder="${t('puste: z cennika')}"`)}${ways.some((way) => way.point) ? field(form, 'point', t('Kod punktu odbioru'), '', 'maxlength="40"') : ''}<div><label class="label" for="h_payment">${t('Płatność')}</label><select id="h_payment" name="payment">${pick(
    'payment',
    payments.map((way) => [way.id, way.name]),
  )}</select></div></div></section></div>
  <div><section class="panel"><h2>${t('Klient')}</h2><div class="fields">${field(form, 'email', t('E-mail'), '', 'type="email" required maxlength="190"')}${field(form, 'phone', t('Telefon'), '', 'maxlength="40"')}${addressFields(form, '')}${field(form, 'company', t('Firma'), '', 'maxlength="200"')}${field(form, 'nip', 'NIP', '', 'maxlength="20"')}<div><label class="label" for="h_note">${t('Uwagi')}</label><textarea id="h_note" name="note" rows="2" maxlength="2000">${e(String(form?.get('note') ?? ''))}</textarea></div></div></section>
  <section class="panel"><label class="check"><input type="checkbox" name="tell" value="1"${!form || form.has('tell') ? ' checked' : ''}> ${t('Wyślij klientowi potwierdzenie z linkiem do zamówienia')}</label><div class="form-foot"><button name="_action" value="make" class="primary">${t('Złóż zamówienie')}</button></div></section></div></div></form>`;
}

export async function correctScreen(order: Order, context: ScreenContext): Promise<string> {
  const form = kept.get(context);
  const { data } = order;
  const why = await lockedBy(order);
  const lines = await linesOf(order.id);
  const invoice = (await invoicesOf(order.id)).findLast((one) => one.kind === 'invoice' || one.kind === 'receipt');
  const read = (name: string, value: string): string => e(form ? String(form.get(name) ?? '') : value);
  return `<p><a href="?id=${order.id}">${t('Wróć do zamówienia {number}', { number: e(order.number) })}</a></p>${invoice ? `<p class="notice warning"><span>${t('Do tego zamówienia jest już dokument {number}. Po zmianie wystaw jego korektę.', { number: e(invoice.number) })}</span> <a class="button" href="/admin/x/shop/invoices?id=${invoice.id}">${t('Otwórz dokument')}</a></p>` : ''}<form method="post"><input type="hidden" name="id" value="${order.id}"><input type="hidden" name="seen" value="${e(order.updated_at)}"><div class="two"><div><section class="panel"><h2>${t('Produkty')}</h2>${
    why
      ? `<p class="muted">${e(why)}</p>`
      : `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Liczba')}</th><th>${t('Cena za sztukę (zł)')}</th></tr></thead><tbody>${lines.map((line) => `<tr><td>${e(line.name)}${Number(line.discount) ? `<br><small>${t('Rabat')}: ${e(money(line.discount, order.currency))}</small>` : ''}</td><td><input name="line_${line.id}" value="${read(`line_${line.id}`, String(line.quantity))}" inputmode="numeric" required aria-label="${t('Liczba')}: ${e(line.name)}" style="width:5em"></td><td><input name="cost_${line.id}" value="${read(`cost_${line.id}`, typed(line.price))}" inputmode="decimal" required aria-label="${t('Cena za sztukę (zł)')}: ${e(line.name)}" style="width:7em"></td></tr>`).join('')}</tbody></table></div><p class="muted">${t('Zero sztuk usuwa produkt z zamówienia. Stan magazynu zmieni się sam.')}</p><h3>${t('Dodaj produkty')}</h3>${rowsHtml(form, 2)}<div class="fields">${field(form, 'shipping_price', t('Dostawa i płatność (zł)'), typed(order.shipping_total), 'inputmode="decimal" required')}</div>`
  }</section></div><div><section class="panel"><h2>${t('Klient')}</h2><div class="fields">${field(form, 'email', t('E-mail'), order.email, 'type="email" required maxlength="190"')}${field(form, 'phone', t('Telefon'), data.phone, 'maxlength="40"')}${addressFields(form, '', data.address)}${field(form, 'company', t('Firma'), data.company, 'maxlength="200"')}${field(form, 'nip', 'NIP', data.nip, 'maxlength="20"')}</div></section>${data.delivery ? `<section class="panel"><h2>${t('Adres dostawy')}</h2><div class="fields">${addressFields(form, 'to_', data.delivery)}</div></section>` : ''}<section class="panel"><label class="check"><input type="checkbox" name="tell" value="1"${form?.has('tell') ? ' checked' : ''}> ${t('Wyślij klientowi zamówienie po zmianie')}</label><div class="form-foot"><button name="_action" value="correct" class="primary">${t('Zapisz zmiany')}</button></div></section></div></div></form>`;
}
/** Says what is left to settle after a correction of a paid order. */
export function differencePanel(order: Order): string {
  const left = differenceOf(order);
  if (!left) return '';
  const amount = e(money(Math.abs(left), order.currency));
  return `<form method="post" class="notice warning"><span>${left > 0 ? t('Po zmianie zamówienia klient ma dopłacić {amount}.', { amount }) : t('Po zmianie zamówienia oddaj klientowi {amount}.', { amount })}</span><input type="hidden" name="id" value="${order.id}"><button name="_action" value="squared">${t('Rozliczone')}</button></form>`;
}

const said = (text: string, { problems }: Outcome): string =>
  problems.length ? `${text} ${t('Nie udało się: {list}', { list: problems.slice(0, 10).join('; ') })}` : text;
const chosenOf = (form: FormData): number[] => {
  const ids = form.getAll('ids[]').map(Number).filter(Number.isInteger).slice(0, 100);
  if (!ids.length) throw new Error('Zaznacz zamówienia na liście.');
  return ids;
};
/** Runs an action and keeps the form for the case that it does not work. */
const keeping =
  (work: (form: FormData, context: ScreenContext) => Promise<ScreenAnswer>) =>
  async (form: FormData, context: ScreenContext): Promise<ScreenAnswer> => {
    kept.set(context, form);
    return work(form, context);
  };
const text = (form: FormData, name: string, most = 200): string =>
  String(form.get(name) ?? '')
    .trim()
    .slice(0, most);
const priceOf = (form: FormData, name: string): number | null => {
  if (!text(form, name)) return null;
  const cents = toCents(text(form, name));
  if (cents === null) throw new Error('Podaj poprawną cenę.');
  return cents;
};
export const handActions = {
  make: keeping(async (form, { user }) => {
    const { order, token, fresh } = await makeByHand(
      {
        key: /^[\w-]{30,60}$/.test(text(form, 'key')) ? text(form, 'key') : newKey(),
        email: text(form, 'email'),
        phone: text(form, 'phone', 40),
        address: readAddress(form),
        company: text(form, 'company'),
        nip: text(form, 'nip', 20),
        note: text(form, 'note', 2000),
        shipping: text(form, 'shipping'),
        shippingPrice: priceOf(form, 'shipping_price'),
        point: text(form, 'point', 40),
        payment: text(form, 'payment'),
        ...readRows(form),
      },
      user.id,
    );
    if (fresh && form.has('tell')) {
      const settings = settingsOf();
      const [page, terms] = [await pageOf(settings, 'checkout_page'), await pageOf(settings, 'terms_page')];
      void announceOrder(
        order,
        orderUrl(page?.path ?? '/', token),
        terms ? `<hr><h2>${e(terms.post.title)}</h2>${await contentHtml(terms.post)}` : '',
      ).catch((error) => console.error('[shop]', error));
    }
    return { text: t('Zamówienie {number} złożone.', { number: order.number }), to: `/admin/x/shop/orders?id=${order.id}` };
  }),
  correct: keeping(async (form, { user }) => {
    const order = await findOrder(Number(form.get('id')));
    if (!order) throw new Error('Nie ma takiego zamówienia.');
    const lines = new Map(
      [...form.keys()]
        .filter((name) => /^line_\d+$/.test(name))
        .map((name) => [
          Number(name.slice(5)),
          {
            quantity: /^\d{1,4}$/.test(text(form, name)) ? Number(text(form, name)) : NaN,
            price: priceOf(form, `cost_${name.slice(5)}`) ?? 0,
          },
        ]),
    );
    const { lines: add, loose } = readRows(form);
    const fresh = await correctOrder(
      order,
      {
        seen: text(form, 'seen', 40),
        email: text(form, 'email').toLowerCase(),
        phone: text(form, 'phone', 40),
        address: readAddress(form),
        delivery: order.data.delivery && readAddress(form, 'to_'),
        company: text(form, 'company'),
        nip: text(form, 'nip', 20),
        lines,
        add,
        loose,
        shipping: priceOf(form, 'shipping_price'),
      },
      user.id,
    );
    if (form.has('tell')) await announceCorrection(fresh).catch((error) => console.error('[shop]', error.message));
    return { text: t('Zamówienie poprawione.'), to: `/admin/x/shop/orders?id=${order.id}` };
  }),
  squared: async (form: FormData): Promise<string> => {
    const order = await findOrder(Number(form.get('id')));
    if (order) await settleDifference(order);
    return 'Różnica rozliczona.';
  },
  many: async (form: FormData, { user }: ScreenContext): Promise<string> => {
    const status = text(form, 'status');
    if (!isState(status) || !['packing', 'paid', 'sent', 'done', 'cancelled'].includes(status)) throw new Error('Wybierz nowy stan.');
    const outcome = await moveMany(chosenOf(form), status, user.id);
    return said(t('Zmienione zamówienia: {count}.', { count: outcome.done }), outcome);
  },
  packMany: async (form: FormData, { user }: ScreenContext): Promise<string> => {
    const outcome = await packMany(chosenOf(form), user.id);
    return said(t('Nadane paczki: {count}.', { count: outcome.done }), outcome);
  },
};
