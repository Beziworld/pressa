import { all, count, run } from '@/core/db';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import { formatDate } from '@/core/posts';
import type { PluginApi } from '@/core/plugins';
import { escapeHtml } from '@/core/util';
import { REASONS, setStock, today, type Item, type Move } from './catalog';
import {
  answerCase,
  CASE_KIND,
  CASE_STATUS,
  dueOf,
  findCase,
  NEXT_CASE,
  owed,
  restock,
  WANTS,
  type Case,
  type CaseKind,
  type CaseStatus,
} from './cases';
import { parcelActions, parcelPanel } from './admin-parcels';
import { gatewayOf } from './gateways';
import { changeLot, hasLots, looseOf, lotsOf, placesOf, type Lot } from './lots';
import { deleteReview, findReview, readPhoto, setReview, type Review, type ReviewStatus } from './reviews';
import { parcelsOf } from './parcels';
import { INVOICE_KIND, invoicesOf, KSEF_STATUS } from './invoices';
import { money, toCents } from './money';
import { paymentsOf, REFUND_STATUS, refreshPayments, refundPayment, refundsOf, sendRefund } from './payments';
import {
  addNote,
  eventsOf,
  findOrder,
  linesOf,
  moveOrder,
  NEXT,
  ORDER_STATUS,
  orderTable,
  setTracking,
  type Order,
  type OrderStatus,
} from './orders';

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
const status = (value: OrderStatus): string => `<span class="status ${LOOK[value]}">${escapeHtml(ORDER_STATUS[value])}</span>`;
const when = (value: string): string => formatDate(value, { dateStyle: 'medium', timeStyle: 'short' });
const isStatus = (value: string): value is OrderStatus => Object.hasOwn(ORDER_STATUS, value);
const pager = (page: number, pages: number, link: (to: number) => string): string =>
  pages > 1
    ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a href="${link(page - 1)}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="${link(page + 1)}">${t('Następna')}</a>` : ''}</nav>`
    : '';

export function addScreens(api: PluginApi): void {
  api.addScreen({
    slug: 'orders',
    label: 'Zamówienia',
    icon: 'inbox',
    capability: 'shop_orders',
    group: 'shop',
    guarded: ['refund'],
    actions: {
      move: async (form, { user }) => {
        const order = await findOrder(Number(form.get('id')));
        const next = String(form.get('status'));
        if (!order || !isStatus(next)) throw new Error('Nie ma takiego zamówienia.');
        // Written down first, because the message about sending carries it.
        if (form.has('tracking')) await setTracking(order, String(form.get('tracking') ?? ''));
        const fresh = (await findOrder(order.id))!;
        if (!(await moveOrder({ ...fresh, status: String(form.get('seen')) as OrderStatus }, next, user.id)))
          throw new Error('Ktoś zmienił ten stan przed chwilą. Sprawdź zamówienie jeszcze raz.');
        return 'Stan zamówienia zmieniony.';
      },
      refund: async (form, { user }) => {
        const amount = toCents(form.get('amount'));
        if (!amount) throw new Error('Podaj kwotę zwrotu.');
        return (await refundPayment(Number(form.get('payment')), amount, user.id)) === 'done'
          ? t('Pieniądze zwrócone.')
          : t('Zwrot zlecony. Operator wyśle pieniądze w ciągu kilku dni.');
      },
      ...parcelActions,
      settled: async (form, { user }) => {
        const order = await findOrder(Number(form.get('id')));
        if (
          !order ||
          order.paid_at ||
          !(await run('UPDATE {shop_orders} SET paid_at = ? WHERE id = ? AND paid_at IS NULL', new Date().toISOString(), order.id)).changes
        )
          throw new Error('To zamówienie jest już opłacone.');
        await addNote(order.id, t('Płatność otrzymana.'), user.id);
        return 'Zapisano płatność.';
      },
      again: async (form) => {
        await sendRefund(Number(form.get('refund')));
        return 'Zwrot wysłany ponownie.';
      },
      check: async (form) => {
        await refreshPayments(Number(form.get('id')));
        return 'Operator zapytany o płatność.';
      },
      note: async (form, { user }) => {
        const text = String(form.get('text') ?? '').trim();
        const order = await findOrder(Number(form.get('id')));
        if (!order || !text) throw new Error('Wpisz treść notatki.');
        await addNote(order.id, text, user.id);
        return 'Notatka dodana.';
      },
    },
    render: async ({ params }) => {
      const id = Number(params.get('id')) || 0;
      const order = id ? await findOrder(id) : null;
      return order ? orderScreen(order) : orderList(params);
    },
  });
  api.addScreen({
    slug: 'cases',
    label: 'Zwroty i reklamacje',
    icon: 'undo',
    capability: 'shop_orders',
    group: 'shop',
    actions: {
      answer: async (form, { user }) => {
        const item = await findCase(Number(form.get('id')));
        if (!item) throw new Error('Nie ma takiego zgłoszenia.');
        await answerCase(
          { ...item, status: String(form.get('seen')) as CaseStatus },
          String(form.get('status')) as CaseStatus,
          String(form.get('answer') ?? ''),
          user.id,
        );
        return 'Zgłoszenie zapisane.';
      },
      restock: async (form, { user }) => {
        const item = await findCase(Number(form.get('id')));
        if (!item) throw new Error('Nie ma takiego zgłoszenia.');
        await restock(item, user.id);
        return 'Towar jest z powrotem na stanie.';
      },
    },
    render: async ({ params }) => {
      const item = Number(params.get('id')) ? await findCase(Number(params.get('id'))) : null;
      return item ? caseScreen(item) : caseList(params);
    },
  });
  api.addScreen({
    slug: 'reviews',
    label: 'Opinie',
    icon: 'star',
    capability: 'shop_orders',
    group: 'shop',
    actions: {
      set: async (form) => {
        const id = Number(form.get('id'));
        const status = String(form.get('status')) as ReviewStatus;
        if (!(await findReview(id)) || !['pending', 'approved', 'rejected'].includes(status)) throw new Error('Nie ma takiej opinii.');
        await setReview(id, status, String(form.get('reply') ?? ''));
        return 'Opinia zapisana.';
      },
      remove: async (form) => {
        const review = await findReview(Number(form.get('id')));
        if (!review) throw new Error('Nie ma takiej opinii.');
        await deleteReview(review);
        return 'Opinia usunięta.';
      },
    },
    render: ({ params }) => reviewList(params),
  });
  api.addScreen({
    slug: 'stock',
    label: 'Magazyn',
    icon: 'archive',
    capability: 'shop_stock',
    group: 'shop',
    actions: {
      set: async (form, { user }) => {
        const text = String(form.get('stock') ?? '').trim();
        if (text && !/^\d{1,7}$/.test(text)) throw new Error('Podaj liczbę sztuk albo zostaw puste pole.');
        const seen = String(form.get('seen') ?? '');
        const [item] = await all<Item>('SELECT * FROM {shop_items} WHERE id = ?', Number(form.get('id')));
        if (!item) throw new Error('Nie ma takiego produktu.');
        if (String(item.stock ?? '') !== seen) throw new Error('Stan zmienił się w międzyczasie. Otwórz ekran ponownie.');
        if (await hasLots(item.id)) throw new Error('Te sztuki są rozłożone na partie. Zmień liczbę przy partii, w historii produktu.');
        await setStock(item.id, text ? Number(text) : null, String(form.get('reason') ?? '').trim() || 'hand', user.id);
        return 'Stan zapisany.';
      },
      lot: async (form, { user }) => {
        const read = (name: string): string => String(form.get(name) ?? '').trim();
        await changeLot(
          {
            itemId: Number(read('item')),
            id: Number(read('id')) || undefined,
            place: read('place'),
            batch: read('batch'),
            expires: read('expires'),
            quantity: /^\d{1,7}$/.test(read('quantity')) ? Number(read('quantity')) : NaN,
            delivery: form.has('delivery'),
          },
          user.id,
        );
        return 'Partia zapisana.';
      },
    },
    render: async ({ params }) => (Number(params.get('item')) ? historyScreen(Number(params.get('item'))) : stockScreen(params)),
  });
}

async function orderList(params: URLSearchParams): Promise<string> {
  const chosen = params.get('status') ?? '';
  const search = (params.get('q') ?? '').trim();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const like = `%${search.replace(/[%_!]/g, '!$&')}%`;
  const where = `(number LIKE ? ESCAPE '!' OR email LIKE ? ESCAPE '!')${isStatus(chosen) ? ' AND status = ?' : ''}`;
  const values = [like, like, ...(isStatus(chosen) ? [chosen] : [])];
  const total = await count(`SELECT COUNT(*) FROM {shop_orders} WHERE ${where}`, ...values);
  const rows = await all<Order>(
    `SELECT id, number, status, email, total, currency, created_at FROM {shop_orders} WHERE ${where} ORDER BY id DESC LIMIT 30 OFFSET ?`,
    ...values,
    (page - 1) * 30,
  );
  const tallies = new Map(
    (await all<{ status: OrderStatus; n: number }>('SELECT status, COUNT(*) AS n FROM {shop_orders} GROUP BY status')).map((row) => [
      row.status,
      Number(row.n),
    ]),
  );
  const link = (more: Record<string, string>): string =>
    `?${new URLSearchParams(Object.entries({ status: chosen, q: search, ...more }).filter(([, value]) => value))}`;
  const tabs = [['', t('Wszystkie')], ...Object.entries(ORDER_STATUS).filter(([key]) => tallies.has(key as OrderStatus))]
    .map(
      ([key, label]) =>
        `<a href="${escapeHtml(link({ status: key, page: '' }))}"${key === chosen ? ' aria-current="page"' : ''}>${escapeHtml(label)}${key ? `<span class="count">${tallies.get(key as OrderStatus)}</span>` : ''}</a>`,
    )
    .join('');
  const head = `<div class="filters"><nav class="tabs" aria-label="${t('Stan')}">${tabs}</nav><form class="inline"><input type="hidden" name="status" value="${escapeHtml(chosen)}"><input type="search" name="q" value="${escapeHtml(search)}" aria-label="${t('Szukaj')}" placeholder="${t('Numer lub e-mail')}"><button>${t('Szukaj')}</button></form></div>`;
  if (!rows.length)
    return `${head}<div class="panel empty">${search || chosen ? t('Nic nie pasuje do tych filtrów.') : t('Nie ma jeszcze zamówień.')}</div>`;
  return `${head}<div class="table-wrap"><table class="list"><thead><tr><th>${t('Numer')}</th><th>${t('Klient')}</th><th>${t('Stan')}</th><th>${t('Kwota')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows.map((order) => `<tr><td><a href="?id=${order.id}">${escapeHtml(order.number)}</a></td><td>${escapeHtml(order.email)}</td><td>${status(order.status)}</td><td class="num">${escapeHtml(money(order.total, order.currency))}</td><td class="num">${when(order.created_at)}</td></tr>`).join('')}</tbody></table></div>${pager(page, Math.ceil(total / 30), (to) => escapeHtml(link({ page: String(to) })))}`;
}

async function papers(order: Order): Promise<string> {
  const list = await invoicesOf(order.id);
  const more =
    order.status === 'cancelled' || order.total <= 0
      ? ''
      : `<p><a class="button" href="/admin/x/shop/invoices?order=${order.id}">${t('Wystaw dokument')}</a></p>`;
  return list.length || more
    ? `<section class="panel"><h2>${t('Faktury')}</h2>${list.length ? `<ul class="plain-list">${list.map((one) => `<li><span><a href="/admin/x/shop/invoices?id=${one.id}">${escapeHtml(one.number)}</a>, ${escapeHtml(money(one.total, order.currency))}<br><small>${escapeHtml(INVOICE_KIND[one.kind])}${one.ksef_status ? `, ${escapeHtml(KSEF_STATUS[one.ksef_status])}` : ''}</small></span></li>`).join('')}</ul>` : ''}${more}</section>`
    : '';
}
async function orderScreen(order: Order): Promise<string> {
  const [lines, events] = [await linesOf(order.id), await eventsOf(order.id)];
  const { data } = order;
  const [payments, refunds] = [await paymentsOf(order.id), await refundsOf(order.id)];
  const STATE = { started: ['pending', t('W trakcie')], paid: ['ok', t('Zapłacone')], failed: ['', t('Nieudana')] };
  const paying = payments.length
    ? `<section class="panel"><h2>${t('Płatności')}</h2><ul class="plain-list">${payments
        .map((payment) => {
          const left = payment.amount - payment.refunded;
          return `<li><div><strong>${escapeHtml(money(payment.amount, payment.currency))}</strong>, ${escapeHtml({ p24: 'Przelewy24', payu: 'PayU', stripe: 'Stripe' }[payment.operator] ?? payment.operator)} <span class="status ${STATE[payment.status][0]}">${STATE[payment.status][1]}</span><br><small>${when(payment.created_at)}${payment.outside_id ? `, ${escapeHtml(payment.outside_id)}` : ''}</small>${refunds
            .filter((refund) => refund.payment_id === payment.id)
            .map(
              (refund) =>
                `<br><small>${t('Zwrot')}: ${escapeHtml(money(refund.amount, payment.currency))}, ${escapeHtml(REFUND_STATUS[refund.status])}${refund.note ? `. ${escapeHtml(refund.note)}` : ''}</small>${refund.status === 'waiting' && refund.note ? `<form method="post" class="inline"><input type="hidden" name="refund" value="${refund.id}"><button name="_action" value="again">${t('Ponów zwrot')}</button></form>` : ''}`,
            )
            .join(
              '',
            )}${payment.status === 'paid' && left > 0 && gatewayOf(payment.operator) ? `<form method="post" class="inline form-foot"><input type="hidden" name="payment" value="${payment.id}"><label for="refund-${payment.id}">${t('Zwróć (zł)')}</label><input id="refund-${payment.id}" name="amount" value="${(left / 100).toFixed(2).replace('.', ',')}" inputmode="decimal" size="9" required><button name="_action" value="refund" data-confirm-text="${t('Zwrócić tę kwotę klientowi? Tego nie da się cofnąć.')}">${t('Zwróć')}</button></form>` : ''}</div></li>`;
        })
        .join(
          '',
        )}</ul>${payments.some((payment) => payment.status === 'started') ? `<form method="post" class="form-foot"><input type="hidden" name="id" value="${order.id}"><button name="_action" value="check">${t('Zapytaj operatora')}</button></form>` : ''}</section>`
    : '';
  const place = (one: typeof data.address): string =>
    [one.name, one.street, `${one.postcode} ${one.city}`, one.country].filter(Boolean).map(escapeHtml).join('<br>');
  const row = (label: string, value: string): string => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const next = NEXT[order.status];
  const warn: Partial<Record<OrderStatus, string>> = {
    cancelled: t('Anulować zamówienie? Produkty wrócą na stan, a klient dostanie wiadomość.'),
    refunded: t(
      'Oznaczyć jako zwrócone? Płatność online zwrócisz przyciskiem przy płatności, inne trzeba oddać osobno. Stan magazynu się nie zmieni.',
    ),
  };
  const change = next.length
    ? `<form method="post" class="panel"><h2>${t('Zmień stan')}</h2><input type="hidden" name="id" value="${order.id}"><input type="hidden" name="seen" value="${order.status}">${next.includes('sent') && !(await parcelsOf(order.id)).length ? `<div class="fields"><div><label class="label" for="tracking">${t('Numer lub link do śledzenia')}</label><input id="tracking" name="tracking" value="${escapeHtml(data.tracking ?? '')}" maxlength="300"></div></div>` : ''}<input type="hidden" name="_action" value="move"><div class="form-foot">${next.map((value, index) => `<button name="status" value="${value}"${index ? '' : ' class="primary"'}${warn[value] ? ` data-confirm-text="${escapeHtml(warn[value]!)}"` : ''}>${escapeHtml(ORDER_STATUS[value])}</button>`).join('')}</div></form>`
    : '';
  const said = (event: (typeof events)[number]): string => {
    const [code, ...rest] = event.text.split(': ');
    return event.kind === 'parcel'
      ? `${t('Przesyłka')} ${escapeHtml(event.text.slice(event.text.indexOf(':') + 1))}`
      : event.kind === 'invoice'
        ? `${t('Dokument')} <a href="/admin/x/shop/invoices?id=${Number(event.text.split(':')[0])}">${escapeHtml(event.text.slice(event.text.indexOf(':') + 1))}</a>`
        : event.kind === 'case' && code.includes(':')
          ? (([kind, id, state]) =>
              `<a href="/admin/x/shop/cases?id=${Number(id)}">${escapeHtml(CASE_KIND[kind as CaseKind] ?? kind)}</a>${state ? `: ${escapeHtml(CASE_STATUS[state as CaseStatus] ?? state)}` : ''}`)(
              code.split(':'),
            )
          : event.kind === 'status' && isStatus(code)
            ? `<strong>${escapeHtml(ORDER_STATUS[code])}</strong>${rest.length ? `: ${rest[0] === 'late' ? t('brak płatności w terminie') : escapeHtml(rest.join(': '))}` : ''}`
            : escapeHtml(event.kind === 'note' ? event.text : t(event.text)).replace(/\n/g, '<br>');
  };
  return `<p><a href="?">${t('Wszystkie zamówienia')}</a></p><div class="panel-head"><h2>${escapeHtml(order.number)}</h2>${status(order.status)}</div><div class="two"><div><section class="panel">${orderTable(order, lines, 'pl', true)}</section>
    <section class="panel"><h2>${t('Klient')}</h2><dl class="answers">${row(t('E-mail'), `<a href="mailto:${escapeHtml(order.email)}">${escapeHtml(order.email)}</a>`)}${row(t('Telefon'), escapeHtml(data.phone))}${row(t('Adres'), place(data.address))}${data.delivery ? row(t('Adres dostawy'), place(data.delivery)) : ''}${row(t('Firma'), escapeHtml([data.company, data.nip && `NIP ${data.nip}`].filter(Boolean).join(', ')))}${row(t('Uwagi'), escapeHtml(data.note).replace(/\n/g, '<br>'))}${data.extra.map((item) => row(escapeHtml(item.label), escapeHtml(item.value))).join('')}${data.consents.map((item) => row(t('Zgoda'), `${escapeHtml(item.text)}<br><small>${escapeHtml(item.version)}, ${when(item.at)}</small>`)).join('')}</dl></section></div>
    <div>${['credit'].includes(order.payment) && !order.paid_at && !['cancelled', 'refunded', 'held'].includes(order.status) ? `<form method="post" class="panel"><h2>${t('Płatność odroczona')}</h2><input type="hidden" name="id" value="${order.id}"><button name="_action" value="settled">${t('Pieniądze dotarły')}</button></form>` : ''}${await parcelPanel(order)}${change}${paying}${await papers(order)}<section class="panel"><h2>${t('Historia')}</h2><form method="post" class="fields"><input type="hidden" name="id" value="${order.id}"><div><label class="label" for="text">${t('Notatka dla zespołu')}</label><textarea id="text" name="text" rows="2" required></textarea></div><div><button name="_action" value="note">${t('Dodaj notatkę')}</button></div></form><ul class="plain-list">${events.map((event) => `<li><span>${said(event)}<br><small>${when(event.created_at)}${event.author ? `, ${escapeHtml(event.author)}` : ''}</small></span></li>`).join('')}</ul></section></div></div>`;
}

async function reviewList(params: URLSearchParams): Promise<string> {
  const NAMES: Record<ReviewStatus, string> = { pending: t('Do sprawdzenia'), approved: t('Opublikowane'), rejected: t('Odrzucone') };
  const chosen = (Object.hasOwn(NAMES, params.get('status') ?? '') ? params.get('status') : 'pending') as ReviewStatus;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const total = await count('SELECT COUNT(*) FROM {shop_reviews} WHERE status = ?', chosen);
  const rows = await all<Review & { title: string; photos: any }>(
    'SELECT r.*, p.title FROM {shop_reviews} r JOIN {posts} p ON p.id = r.post_id WHERE r.status = ? ORDER BY r.id DESC LIMIT 20 OFFSET ?',
    chosen,
    (page - 1) * 20,
  );
  const head = `<div class="filters"><nav class="tabs" aria-label="${t('Stan')}">${Object.entries(NAMES)
    .map(([key, label]) => `<a href="?status=${key}"${key === chosen ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('')}</nav></div>`;
  if (!rows.length) return `${head}<div class="panel empty">${t('Nic tu nie ma.')}</div>`;
  return `${head}${rows
    .map((row) => {
      const photos = (JSON.parse(row.photos) as string[]).filter((name) => readPhoto(name));
      return `<form method="post" class="panel fields"><input type="hidden" name="id" value="${row.id}"><div><strong>${'★'.repeat(Number(row.rating))}${'☆'.repeat(5 - Number(row.rating))}</strong> <a href="/admin/content/product/${row.post_id}">${escapeHtml(row.title)}</a><br><small>${escapeHtml(row.author)}, ${when(row.created_at)}${row.verified ? `, ${t('kupione, zamówienie {number}', { number: row.order_id ?? '-' })}` : `, ${escapeHtml(row.email)}`}</small></div><p>${escapeHtml(row.text).replace(/\n/g, '<br>')}</p>${photos.length ? `<div class="inline">${photos.map((name) => `<a href="/pressa/shop/photo?name=${name}" target="_blank"><img src="/pressa/shop/photo?name=${name}" alt="" width="120" height="120" style="object-fit:cover;border-radius:6px"></a>`).join('')}</div>` : ''}<div><label class="label" for="reply_${row.id}">${t('Odpowiedź sklepu')}</label><textarea id="reply_${row.id}" name="reply" rows="2" maxlength="3000">${escapeHtml(row.reply)}</textarea></div><div class="inline"><button name="status" value="approved" class="primary">${chosen === 'approved' ? t('Zapisz') : t('Opublikuj')}</button>${chosen === 'rejected' ? '' : `<button name="status" value="rejected">${t('Odrzuć')}</button>`}<button form="remove_${row.id}" class="danger">${t('Usuń')}</button></div><input type="hidden" name="_action" value="set"></form><form method="post" id="remove_${row.id}" data-confirm-text="${t('Usunąć tę opinię na zawsze?')}"><input type="hidden" name="id" value="${row.id}"><input type="hidden" name="_action" value="remove"></form>`;
    })
    .join('')}${pager(page, Math.ceil(total / 20), (to) => `?status=${chosen}&amp;page=${to}`)}`;
}
async function caseList(params: URLSearchParams): Promise<string> {
  const chosen = params.get('status') ?? 'open';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const known = chosen !== 'all' && chosen !== 'draft' && chosen in CASE_STATUS;
  const where = known ? 'c.status = ?' : "c.status != 'draft'";
  const values = known ? [chosen] : [];
  const total = await count(`SELECT COUNT(*) FROM {shop_cases} c WHERE ${where}`, ...values);
  const rows = await all<Case & { number: string; email: string; data: string }>(
    `SELECT c.*, o.number, o.email FROM {shop_cases} c JOIN {shop_orders} o ON o.id = c.order_id WHERE ${where} ORDER BY c.sent_at ${known && chosen === 'open' ? '' : 'DESC'} LIMIT 30 OFFSET ?`,
    ...values,
    (page - 1) * 30,
  );
  const tabs = [...Object.entries(CASE_STATUS).filter(([key]) => key !== 'draft'), ['all', t('Wszystkie')]]
    .map(([key, label]) => `<a href="?status=${key}"${key === chosen ? ' aria-current="page"' : ''}>${escapeHtml(label)}</a>`)
    .join('');
  const head = `<nav class="tabs" aria-label="${t('Stan')}">${tabs}</nav>`;
  if (!rows.length) return `${head}<div class="panel empty">${t('Nic tu nie ma.')}</div>`;
  return `${head}<div class="table-wrap"><table class="list"><thead><tr><th>${t('Zgłoszenie')}</th><th>${t('Zamówienie')}</th><th>${t('Stan')}</th><th>${t('Otrzymano')}</th><th>${t('Termin')}</th></tr></thead><tbody>${rows.map((item) => `<tr><td><a href="?id=${item.id}">${escapeHtml(CASE_KIND[item.kind])}</a></td><td><a href="/admin/x/shop/orders?id=${item.order_id}">${escapeHtml(item.number)}</a><br><small>${escapeHtml(item.email)}</small></td><td>${caseStatus(item.status)}</td><td class="num">${when(item.sent_at!)}</td><td class="num">${item.status === 'open' ? `<span class="${dueOf(item) < new Date(Date.now() + 3 * 864e5).toISOString() ? 'danger' : ''}">${formatDate(dueOf(item), { dateStyle: 'medium' })}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>${pager(page, Math.ceil(total / 30), (to) => `?status=${encodeURIComponent(chosen)}&amp;page=${to}`)}`;
}
const caseStatus = (value: CaseStatus): string =>
  `<span class="status ${{ draft: '', open: 'pending', accepted: 'ok', rejected: 'trash', closed: 'ok' }[value]}">${escapeHtml(CASE_STATUS[value])}</span>`;
async function caseScreen(item: Case): Promise<string> {
  const order = (await findOrder(item.order_id))!;
  const back = await owed(item, order);
  const bill = (await invoicesOf(order.id)).findLast((one) => one.kind === 'invoice');
  const row = (label: string, value: string): string => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const next = NEXT_CASE[item.status];
  const LABEL: Partial<Record<CaseStatus, string>> = { accepted: t('Uznaj'), rejected: t('Odrzuć'), closed: t('Zakończ') };
  const deadline =
    item.status === 'open'
      ? `<p class="notice ${dueOf(item) < new Date(Date.now() + 3 * 864e5).toISOString() ? 'error' : 'warning'}">${item.kind === 'withdrawal' ? t('Pieniądze oddaj do {date}. Możesz poczekać na towar albo dowód nadania.', { date: formatDate(dueOf(item), { dateStyle: 'long' }) }) : t('Odpowiedz do {date}.', { date: formatDate(dueOf(item), { dateStyle: 'long' }) })}${item.kind === 'complaint' ? ` ${t('Brak odpowiedzi w terminie oznacza uznanie reklamacji.')}` : ''}</p>`
      : '';
  const answer = next.length
    ? `<form method="post" class="panel"><h2>${t('Decyzja')}</h2><input type="hidden" name="id" value="${item.id}"><input type="hidden" name="seen" value="${item.status}"><input type="hidden" name="_action" value="answer">${next.includes('closed') ? '' : `<div class="fields"><div><label class="label" for="answer">${t('Wiadomość do klienta')}</label><textarea id="answer" name="answer" rows="4" maxlength="5000">${escapeHtml(item.data.answer ?? '')}</textarea></div></div>`}<div class="form-foot">${next.map((value, index) => `<button name="status" value="${value}"${index ? '' : ' class="primary"'}>${LABEL[value]}</button>`).join('')}</div></form>`
    : '';
  const stock =
    item.kind !== 'complaint' && !item.stocked && item.status !== 'rejected'
      ? `<form method="post" class="panel"><h2>${t('Towar wrócił')}</h2><p class="muted">${t('Dodaj go do stanu, gdy nadaje się do sprzedaży.')}</p><input type="hidden" name="id" value="${item.id}"><button name="_action" value="restock">${t('Przyjmij na stan')}</button></form>`
      : '';
  return `<p><a href="?">${t('Wszystkie zgłoszenia')}</a></p><div class="panel-head"><h2>${escapeHtml(CASE_KIND[item.kind])}</h2>${caseStatus(item.status)}</div>${deadline}${item.data.late ? `<p class="notice warning">${t('Termin na odstąpienie mógł już minąć. Sprawdź datę dostawy.')}</p>` : ''}<div class="two"><section class="panel"><dl class="answers">${row(t('Zamówienie'), `<a href="/admin/x/shop/orders?id=${order.id}">${escapeHtml(order.number)}</a>`)}${row(t('Otrzymano'), when(item.sent_at ?? item.created_at))}${row(t('Klient'), `${escapeHtml(item.data.name)}<br><a href="mailto:${escapeHtml(item.data.email)}">${escapeHtml(item.data.email)}</a>`)}${row(t('Produkty'), item.data.lines.map((line) => `${escapeHtml(line.name)}, ${line.quantity}, ${escapeHtml(money(line.amount, order.currency))}`).join('<br>'))}${row(t('Oczekiwanie'), escapeHtml(WANTS[item.data.wants] ?? ''))}${row(t('Treść'), escapeHtml(item.data.reason).replace(/\n/g, '<br>'))}${item.kind === 'complaint' ? '' : row(t('Do zwrotu'), `<strong>${escapeHtml(money(back.goods + back.shipping, order.currency))}</strong>${back.shipping ? `<br><small>${t('Razem z dostawą {price}. Jeśli klient wybrał droższą niż najtańsza zwykła, możesz oddać tylko tyle, ile kosztuje najtańsza.', { price: money(back.shipping, order.currency) })}</small>` : ''}<br><a href="/admin/x/shop/orders?id=${order.id}">${t('Zwróć pieniądze w zamówieniu')}</a>${bill ? `<br><a href="/admin/x/shop/invoices?id=${bill.id}&amp;case=${item.id}">${t('Wystaw korektę faktury')}</a>` : ''}`)}</dl></section><div>${answer}${stock}</div></div>`;
}

type StockRow = Item & { title: string };
async function stockScreen(params: URLSearchParams): Promise<string> {
  const search = (params.get('q') ?? '').trim();
  const low = params.get('low') === '1';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const like = `%${search.replace(/[%_!]/g, '!$&')}%`;
  const where = `i.active = 1 AND p.status != 'trash' AND (p.title LIKE ? ESCAPE '!' OR i.name LIKE ? ESCAPE '!' OR i.sku LIKE ? ESCAPE '!' OR i.ean LIKE ? ESCAPE '!')${low ? ' AND i.stock IS NOT NULL AND i.stock <= i.low_stock' : ''}`;
  const from = `FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id WHERE ${where}`;
  const total = await count(`SELECT COUNT(*) ${from}`, like, like, like, like);
  const rows = await all<StockRow>(
    `SELECT i.*, p.title ${from} ORDER BY p.title, i.position LIMIT 50 OFFSET ?`,
    like,
    like,
    like,
    like,
    (page - 1) * 50,
  );
  const link = (more: Record<string, string>): string =>
    `?${new URLSearchParams(Object.entries({ q: search, low: low ? '1' : '', ...more }).filter(([, value]) => value))}`;
  const head = `<div class="filters"><nav class="tabs" aria-label="${t('Stan')}"><a href="${escapeHtml(link({ low: '', page: '' }))}"${low ? '' : ' aria-current="page"'}>${t('Wszystkie')}</a><a href="${escapeHtml(link({ low: '1', page: '' }))}"${low ? ' aria-current="page"' : ''}>${t('Kończą się')}</a></nav><form class="inline">${low ? '<input type="hidden" name="low" value="1">' : ''}<input type="search" name="q" value="${escapeHtml(search)}" aria-label="${t('Szukaj')}" placeholder="${t('Nazwa, kod lub EAN')}"><button>${t('Szukaj')}</button></form></div><p class="muted">${t('Puste pole oznacza, że sztuk nikt nie liczy i produkt jest zawsze dostępny.')}</p>`;
  if (!rows.length) return `${head}<div class="panel empty">${t('Nic tu nie ma.')}</div>`;
  return `${head}<div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Kod')}</th><th>${t('Cena')}</th><th>${t('Sztuk')}</th><th></th></tr></thead><tbody>${rows
    .map((item) => {
      const name = [item.title, item.name].filter(Boolean).join(', ');
      return `<tr><td><a href="/admin/content/product/${item.post_id}">${escapeHtml(name)}</a></td><td>${escapeHtml(item.sku)}</td><td class="num">${escapeHtml(money(item.price))}</td><td><form method="post" class="inline"><input type="hidden" name="id" value="${item.id}"><input type="hidden" name="seen" value="${item.stock ?? ''}"><input name="stock" value="${item.stock ?? ''}" inputmode="numeric" size="6" aria-label="${escapeHtml(t('Liczba sztuk: {name}', { name }))}"><button name="_action" value="set">${t('Zapisz')}</button></form></td><td><a href="?item=${item.id}">${t('Historia')}</a></td></tr>`;
    })
    .join('')}</tbody></table></div>${pager(page, Math.ceil(total / 50), (to) => escapeHtml(link({ page: String(to) })))}`;
}
async function historyScreen(id: number): Promise<string> {
  const [item] = await all<StockRow>('SELECT i.*, p.title FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id WHERE i.id = ?', id);
  if (!item) return `<div class="panel empty">${t('Nic tu nie ma.')}</div>`;
  const moves = await all<Move & { author: string | null; number: string | null }>(
    'SELECT m.*, u.name AS author, o.number FROM {shop_moves} m LEFT JOIN {users} u ON u.id = m.user_id LEFT JOIN {shop_orders} o ON o.id = m.order_id WHERE m.item_id = ? ORDER BY m.id DESC LIMIT 200',
    id,
  );
  const places = placesOf(option('plugin_shop', {}));
  const [lots, loose] = [await lotsOf(id, places), await looseOf(id)];
  const placeField = (value: string, key: string): string =>
    places.length
      ? `<select name="place" aria-label="${t('Miejsce')}"><option value=""></option>${[...new Set([...places, ...(value ? [value] : [])])].map((place) => `<option${place === value ? ' selected' : ''}>${escapeHtml(place)}</option>`).join('')}</select>`
      : `<input name="place" value="${escapeHtml(value)}" maxlength="100" aria-label="${t('Miejsce')}" id="place_${key}">`;
  const cells = (lot: Partial<Lot>, key: string): string =>
    `<td>${placeField(lot.place ?? '', key)}</td><td><input name="batch" value="${escapeHtml(lot.batch ?? '')}" maxlength="60" aria-label="${t('Partia')}"></td><td><input type="date" name="expires" value="${escapeHtml(lot.expires_on ?? '')}" aria-label="${t('Ważne do')}"></td><td><input type="number" name="quantity" min="0" value="${lot.quantity ?? (loose || '')}" required style="width:7em" aria-label="${t('Sztuk')}"></td>`;
  const forms = [...lots, null]
    .map((lot) => {
      const key = lot ? String(lot.id) : 'new';
      return `<form method="post" id="lot_${key}"><input type="hidden" name="_action" value="lot"><input type="hidden" name="item" value="${id}">${lot ? `<input type="hidden" name="id" value="${lot.id}">` : ''}</form>`;
    })
    .join('');
  const tied = (html: string, key: string): string => html.replace(/<(input|select) /g, `<$1 form="lot_${key}" `);
  const shelf = `<section><h3>${t('Miejsca i partie')}</h3>${lots.length && loose ? `<p class="muted">${t('Poza partiami: {count} szt.', { count: loose })}</p>` : ''}${forms}<div class="table-wrap"><table class="list"><thead><tr><th>${t('Miejsce')}</th><th>${t('Partia')}</th><th>${t('Ważne do')}</th><th>${t('Sztuk')}</th><th></th></tr></thead><tbody>${lots.map((lot) => `<tr${lot.expires_on && lot.expires_on < today() ? ' class="danger"' : ''}>${tied(cells(lot, String(lot.id)), String(lot.id))}<td><button form="lot_${lot.id}">${t('Zapisz')}</button></td></tr>`).join('')}<tr>${tied(cells({}, 'new'), 'new')}<td><label class="check"><input form="lot_new" type="checkbox" name="delivery" value="1"${loose ? '' : ' checked'}> ${t('nowa dostawa')}</label> <button form="lot_new" class="primary">${t('Dodaj')}</button></td></tr></tbody></table></div></section>`;
  return `<p><a href="?">${t('Magazyn')}</a></p><h2>${escapeHtml([item.title, item.name].filter(Boolean).join(', '))}</h2>${shelf}<h3>${t('Historia')}</h3>${moves.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Data')}</th><th>${t('Zmiana')}</th><th>${t('Stan')}</th><th>${t('Powód')}</th><th>${t('Kto')}</th></tr></thead><tbody>${moves.map((move) => `<tr><td class="num">${when(move.created_at)}</td><td class="num">${move.change_by > 0 ? '+' : ''}${move.change_by}</td><td class="num">${move.after_stock ?? '-'}</td><td>${escapeHtml(REASONS[move.reason] ?? move.reason)}${move.number ? ` <a href="/admin/x/shop/orders?id=${move.order_id}">${escapeHtml(move.number)}</a>` : ''}</td><td>${escapeHtml(move.author ?? '')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Stan nie zmienił się jeszcze ani razu.')}</div>`}`;
}
