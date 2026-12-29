import { all, count } from '@/core/db';
import { mainLanguage, t } from '@/core/i18n';
import { panelScript } from '@/core/panel-scripts';
import { formatDate } from '@/core/posts';
import type { PluginApi, ScreenContext } from '@/core/plugins';
import { escapeHtml } from '@/core/util';
import { findCase } from './cases';
import { today } from './catalog';
import { fa3Sums } from './fa3';
import {
  buyerNow,
  buyerOf,
  canInvoice,
  correct,
  correctionsOf,
  findInvoice,
  hydrateInvoice,
  INVOICE_KIND,
  issue,
  issueLoose,
  KSEF_STATUS,
  linesNow,
  mailInvoice,
  newChange,
  repair,
  type Buyer,
  type Invoice,
  type KsefStatus,
} from './invoices';
import { signIn, workKsef } from './ksef';
import { money, RATES, toCents } from './money';
import { rateLabel } from './taxes';
import { findOrder, type Order } from './orders';
import { option } from '@/core/options';

const LOOK: Record<KsefStatus, string> = { '': '', waiting: 'pending', sending: 'pending', sent: 'pending', done: 'ok', failed: 'trash' };
const badge = (value: KsefStatus): string => `<span class="status ${LOOK[value]}">${escapeHtml(KSEF_STATUS[value])}</span>`;
const day = (value: string): string => formatDate(value, { dateStyle: 'medium' });
const typed = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');
const buyerFrom = (form: FormData): Buyer => {
  const read = (name: string): string => String(form.get(name) ?? '');
  return { name: read('name'), nip: read('nip'), street: read('street'), city: read('city'), country: read('country') };
};
const field = (name: string, label: string, value: string, more = ''): string =>
  `<div><label class="label" for="b_${name}">${label}</label><input id="b_${name}" name="${name}" value="${escapeHtml(value)}" ${more}></div>`;
const buyerFields = (buyer: Buyer, fixed = false): string =>
  `<div class="fields">${field('name', t('Nabywca'), buyer.name, 'required maxlength="300"')}${fixed ? '' : field('nip', t('NIP lub numer VAT-UE'), buyer.nip, 'maxlength="30"')}${field('street', t('Ulica i numer'), buyer.street, 'maxlength="300"')}${field('city', t('Kod pocztowy i miejscowość'), buyer.city, 'required maxlength="200"')}${field('country', t('Kraj'), buyer.country, 'required maxlength="2" pattern="[A-Za-z]{2}"')}</div>`;
/** What a person typed before an error, so that nothing has to be written again. */
const kept = new WeakMap<object, FormData>();
const kindOf = (value: unknown): 'invoice' | 'receipt' | 'proforma' => (value === 'receipt' || value === 'proforma' ? value : 'invoice');
/** Ways of paying of a document without an order. The names go on the document. */
const PAID_BY = ['Przelew', 'Gotówka', 'Karta'];
const kick = (): void => {
  void workKsef().catch((error) => console.error('[shop]', error));
};

/** Documents of a month as a sheet for accounting, one row for each rate. */
export async function invoiceSheet(ids: number[]): Promise<string> {
  // A cell that begins like a formula would be run by a spreadsheet.
  const cell = (value: string | number): string =>
    `"${String(value)
      .replace(/^[=+\-@\t\r](?!\d)/, "'$&")
      .replace(/"/g, '""')}"`;
  const rows = [
    [
      t('Numer'),
      t('Rodzaj'),
      t('Data wystawienia'),
      t('Data sprzedaży'),
      t('Nabywca'),
      'NIP',
      t('Stawka VAT'),
      t('Netto'),
      t('VAT'),
      t('Brutto'),
      t('Waluta'),
      t('Numer KSeF'),
      t('Zamówienie'),
    ],
  ];
  for (const id of ids) {
    const one = (await findInvoice(id))!;
    for (const sum of fa3Sums(one.data))
      rows.push([
        one.number,
        INVOICE_KIND[one.kind],
        one.issued_on,
        one.data.soldOn || one.issued_on,
        one.data.buyer.name,
        one.data.buyer.nip,
        rateLabel(sum.rate),
        typed(sum.gross - sum.tax),
        typed(sum.tax),
        typed(sum.gross),
        one.data.currency,
        one.ksef_number,
        one.data.order,
      ]);
  }
  return `\uFEFF${rows.map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`;
}

export function addInvoiceScreen(api: PluginApi): void {
  const chosen = async (form: FormData): Promise<Invoice> => {
    const invoice = await findInvoice(Number(form.get('id')));
    if (!invoice) throw new Error('Nie ma takiego dokumentu.');
    return invoice;
  };
  api.addScreen({
    slug: 'invoices',
    label: 'Faktury',
    icon: 'post',
    capability: 'shop_invoices',
    group: 'shop',
    actions: {
      issue: async (form, { user }) => {
        const order = await findOrder(Number(form.get('order')));
        if (!order) throw new Error('Nie ma takiego zamówienia.');
        const { invoice, fresh } = await issue(order, kindOf(form.get('kind')), user.id, buyerFrom(form));
        if (!fresh) return t('To zamówienie ma już dokument {number}.', { number: invoice.number });
        if (invoice.ksef_status) kick();
        else await mailInvoice(invoice.id);
        return t('Wystawiono {number}.', { number: invoice.number });
      },
      loose: async (form, context) => {
        kept.set(context, form);
        const read = (name: string): string => String(form.get(name) ?? '').trim();
        const lines = [...form.keys()]
          .filter((name) => /^name_\d{1,3}$/.test(name) && read(name))
          .slice(0, 100)
          .map((name) => {
            const index = name.slice(5);
            return {
              name: read(name),
              quantity: Number(read(`quantity_${index}`) || 1),
              price: toCents(read(`price_${index}`)) ?? 0,
              rate: read(`rate_${index}`),
            };
          });
        const by = PAID_BY.includes(read('payment')) ? read('payment') : PAID_BY[0];
        const { invoice, fresh } = await issueLoose(
          {
            kind: read('kind') === 'proforma' ? 'proforma' : 'invoice',
            buyer: buyerFrom(form),
            email: read('email'),
            lines,
            payment: t(by, {}, mainLanguage()),
            soldOn: read('sold'),
            due: read('due'),
            paidOn: read('paid'),
            note: read('note'),
            key: read('key'),
          },
          context.user.id,
        );
        if (fresh) {
          if (invoice.ksef_status) kick();
          else if (invoice.data.email) await mailInvoice(invoice.id);
        }
        return { text: t('Wystawiono {number}.', { number: invoice.number }), to: `/admin/x/shop/invoices?id=${invoice.id}` };
      },
      correct: async (form, { user }) => {
        const invoice = await chosen(form);
        const now = await linesNow(invoice);
        const lines = now.map((line, index) => {
          const total = toCents(form.get(`total_${index}`));
          if (total === null) throw new Error('Wpisz poprawną kwotę.');
          return { quantity: Number(form.get(`quantity_${index}`)), total };
        });
        const { invoice: made, fresh } = await correct(
          invoice,
          { lines, buyer: buyerFrom(form), reason: String(form.get('reason') ?? ''), key: String(form.get('key') ?? '').slice(0, 40) },
          user.id,
        );
        if (fresh) {
          if (made.ksef_status) kick();
          else await mailInvoice(made.id);
        }
        return t('Wystawiono {number}.', { number: made.number });
      },
      repair: async (form) => {
        await repair(await chosen(form), buyerFrom(form));
        kick();
        return 'Faktura poprawiona i wysłana ponownie.';
      },
      mail: async (form) => {
        await mailInvoice((await chosen(form)).id, true);
        return 'Link wysłany do klienta.';
      },
      test: async () => {
        await signIn(option<Record<string, any>>('plugin_shop', {}));
        return 'KSeF przyjął logowanie.';
      },
      send: async () => {
        await workKsef(4);
        return 'Kolejka KSeF sprawdzona.';
      },
    },
    render: async (context) => {
      const { params } = context;
      if (params.has('new')) return looseScreen(context);
      const invoice = Number(params.get('id')) ? await findInvoice(Number(params.get('id'))) : null;
      if (invoice) return invoiceScreen(invoice, Number(params.get('case')) || 0);
      const order = Number(params.get('order')) ? await findOrder(Number(params.get('order'))) : null;
      return order ? newScreen(order) : invoiceList(params);
    },
  });
}
const missing = (): string =>
  canInvoice(option('plugin_shop', {}))
    ? ''
    : `<p class="notice warning"><span>${t('Uzupełnij dane sprzedawcy, żeby wystawiać dokumenty.')}</span> <a class="button" href="/admin/plugins/shop">${t('Ustawienia')}</a></p>`;
function newScreen(order: Order): string {
  return `<p><a href="/admin/x/shop/orders?id=${order.id}">${t('Zamówienie {number}', { number: escapeHtml(order.number) })}</a></p>${missing()}<form method="post" class="panel"><h2>${t('Nowy dokument')}</h2><input type="hidden" name="order" value="${order.id}"><div class="fields"><div><label class="label" for="kind">${t('Rodzaj')}</label><select id="kind" name="kind"><option value="invoice">${escapeHtml(INVOICE_KIND.invoice)}</option><option value="proforma">${escapeHtml(INVOICE_KIND.proforma)}</option><option value="receipt">${escapeHtml(INVOICE_KIND.receipt)}</option></select></div></div>${buyerFields(buyerOf(order))}<p class="muted">${t('Kwota: {total}. Po wystawieniu dokumentu nie da się usunąć, można go tylko skorygować.', { total: escapeHtml(money(order.total, order.currency)) })}</p><div class="form-foot"><button name="_action" value="issue" class="primary">${t('Wystaw')}</button></div></form>`;
}
/** A form for a document of something sold outside the shop; from a proforma it starts with what stands there. */
async function looseScreen(context: ScreenContext): Promise<string> {
  const form = kept.get(context);
  const from = await findInvoice(Number(context.params.get('new')) || 0);
  const base = from?.kind === 'proforma' ? from : null;
  const read = (name: string, or = ''): string => String(form?.get(name) ?? or);
  const kind = read('kind', base ? 'invoice' : (context.params.get('kind') ?? ''));
  const buyer = form ? buyerFrom(form) : (base?.data.buyer ?? { name: '', nip: '', street: '', city: '', country: 'PL' });
  const lines = base?.data.lines ?? [];
  const typedRows = [...(form?.keys() ?? [])].filter((name) => /^name_\d{1,3}$/.test(name)).length;
  const row = (index: number): string => {
    const line = lines[index];
    const rate = read(`rate_${index}`, line?.rate ?? '23');
    return `<tr><td><input name="name_${index}" value="${escapeHtml(read(`name_${index}`, line?.name))}" maxlength="300" aria-label="${t('Nazwa')}" style="width:100%;min-width:12em"></td><td><input name="quantity_${index}" value="${escapeHtml(read(`quantity_${index}`, line ? String(line.quantity) : ''))}" inputmode="numeric" placeholder="1" aria-label="${t('Liczba')}" style="width:5em"></td><td><input name="price_${index}" value="${escapeHtml(read(`price_${index}`, line ? typed(line.total / line.quantity) : ''))}" inputmode="decimal" aria-label="${t('Cena brutto za sztukę (zł)')}" style="width:8em"></td><td><select name="rate_${index}" aria-label="${t('Stawka VAT')}">${RATES.map((one) => `<option value="${one}"${one === rate ? ' selected' : ''}>${escapeHtml(rateLabel(one))}</option>`).join('')}</select></td></tr>`;
  };
  const date = (name: string, label: string, value = '', help = ''): string =>
    `<div><label class="label" for="b_${name}">${label}</label><input type="date" id="b_${name}" name="${name}" value="${escapeHtml(read(name, value))}"${help ? ` aria-describedby="b_${name}_help"` : ''}>${help ? `<p class="help" id="b_${name}_help">${help}</p>` : ''}</div>`;
  const by = read('payment', PAID_BY[0]);
  return `<p><a href="?">${t('Wszystkie dokumenty')}</a></p>${missing()}<form method="post" class="panel"><h2>${t('Dokument bez zamówienia')}</h2><p class="muted">${t('Dla sprzedaży poza sklepem. Stanów w magazynie nie zmienia.')}</p><input type="hidden" name="key" value="${escapeHtml(read('key', newChange()))}"><div class="fields"><div><label class="label" for="kind">${t('Rodzaj')}</label><select id="kind" name="kind">${(['invoice', 'proforma'] as const).map((one) => `<option value="${one}"${one === kind ? ' selected' : ''}>${escapeHtml(INVOICE_KIND[one])}</option>`).join('')}</select></div></div>${buyerFields(buyer)}<div class="fields">${field('email', t('E-mail (wyślemy na niego dokument)'), read('email', base?.data.email), 'type="email" maxlength="200"')}</div><div class="table-wrap"><table class="list"><thead><tr><th>${t('Nazwa')}</th><th>${t('Liczba')}</th><th>${t('Cena brutto za sztukę (zł)')}</th><th>${t('Stawka VAT')}</th></tr></thead><tbody data-rows>${Array.from({ length: Math.max(3, lines.length, typedRows) }, (_, index) => row(index)).join('')}</tbody></table></div><p><button type="button" data-more hidden>${t('Dodaj wiersz')}</button></p><div class="fields"><div><label class="label" for="b_payment">${t('Sposób płatności')}</label><select id="b_payment" name="payment">${PAID_BY.map((one) => `<option value="${one}"${one === by ? ' selected' : ''}>${t(one)}</option>`).join('')}</select></div>${date('due', t('Termin płatności'))}${date('paid', t('Zapłacono dnia'), '', t('Zostaw puste, jeśli faktura czeka na wpłatę.'))}${date('sold', t('Data sprzedaży'), today())}<div><label class="label" for="b_note">${t('Uwagi')}</label><textarea id="b_note" name="note" rows="2" maxlength="1000">${escapeHtml(read('note'))}</textarea></div></div><p class="muted">${t('Wystawionej faktury nie da się usunąć, można ją tylko skorygować.')}</p><div class="form-foot"><button name="_action" value="loose" class="primary">${t('Wystaw')}</button></div></form>${panelScript(MORE_ROWS)}`;
}
/** Adds an empty line to the document. */
const MORE_ROWS = `(() => {
  const body = document.querySelector('[data-rows]');
  const more = document.querySelector('[data-more]');
  more.hidden = false;
  more.addEventListener('click', () => {
    const row = body.lastElementChild.cloneNode(true);
    const index = body.children.length;
    row.querySelectorAll('input, select').forEach((input) => {
      input.name = input.name.replace(/\\d+$/, index);
      if (input.tagName === 'INPUT') input.value = '';
    });
    body.append(row);
    row.querySelector('input').focus();
  });
})();`;
async function invoiceList(params: URLSearchParams): Promise<string> {
  const settings = option<Record<string, any>>('plugin_shop', {});
  const status = params.get('ksef') ?? '';
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const GROUPS: Record<string, [string, string[]]> = {
    open: [t('Czekają na KSeF'), ['waiting', 'sending', 'sent']],
    failed: [t('Odrzucone'), ['failed']],
  };
  const states = Object.hasOwn(GROUPS, status) ? GROUPS[status][1] : [];
  const where = [
    '1 = 1',
    ...(states.length ? [`ksef_status IN (${states.map(() => '?').join(', ')})`] : []),
    ...(month ? ['issued_on >= ? AND issued_on <= ?'] : []),
  ].join(' AND ');
  const values = [...states, ...(month ? [`${month}-01`, `${month}-31`] : [])];
  const total = await count(`SELECT COUNT(*) FROM {shop_invoices} WHERE ${where}`, ...values);
  const rows = (
    await all(`SELECT * FROM {shop_invoices} WHERE ${where} ORDER BY id DESC LIMIT 30 OFFSET ?`, ...values, (page - 1) * 30)
  ).map(hydrateInvoice);
  const link = (to: Record<string, string | number>): string =>
    `?${escapeHtml(
      new URLSearchParams(
        Object.entries({ ksef: status, month, ...to })
          .filter(([, value]) => value)
          .map(([name, value]) => [name, String(value)]),
      ).toString(),
    )}`;
  const on = settings.ksef && settings.ksef !== 'off';
  const tabs = on
    ? `<nav class="tabs" aria-label="KSeF"><a href="${link({ ksef: '' })}"${states.length ? '' : ' aria-current="page"'}>${t('Wszystkie')}</a>${Object.entries(
        GROUPS,
      )
        .map(([key, [label]]) => `<a href="${link({ ksef: key })}"${key === status ? ' aria-current="page"' : ''}>${label}</a>`)
        .join('')}</nav>`
    : '';
  const ksef = on
    ? `<form method="post" class="inline"><button name="_action" value="send">${t('Sprawdź kolejkę KSeF')}</button> <button name="_action" value="test">${t('Sprawdź logowanie do KSeF')}</button></form>`
    : '';
  const pick = `<form method="get" class="inline"><input type="hidden" name="ksef" value="${escapeHtml(status)}"><label for="month">${t('Miesiąc')}</label> <input type="month" id="month" name="month" value="${month}" placeholder="2026-12"> <button>${t('Pokaż')}</button>${month ? ` <a class="button" href="/pressa/shop/invoices?month=${month}">${t('Pobierz CSV')}</a>` : ''}</form>`;
  const pages = Math.ceil(total / 30);
  const pager =
    pages > 1
      ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a href="${link({ page: page - 1 })}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="${link({ page: page + 1 })}">${t('Następna')}</a>` : ''}</nav>`
      : '';
  return `${missing()}${tabs}<div class="filters">${pick}${ksef}<a class="button" href="?new=1">${t('Dokument bez zamówienia')}</a></div>${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Numer')}</th><th>${t('Nabywca')}</th><th>${t('Data wystawienia')}</th><th>${t('Kwota')}</th><th>KSeF</th></tr></thead><tbody>${rows.map((one) => `<tr><td><a href="?id=${one.id}">${escapeHtml(one.number)}</a><br><small>${escapeHtml(INVOICE_KIND[one.kind])}</small></td><td>${escapeHtml(one.data.buyer.name)}${one.data.buyer.nip ? `<br><small>${escapeHtml(one.data.buyer.nip)}</small>` : ''}</td><td class="num">${day(one.issued_on)}</td><td class="num">${escapeHtml(money(one.total, one.data.currency))}</td><td>${one.kind === 'receipt' || one.kind === 'proforma' ? '' : badge(one.ksef_status)}</td></tr>`).join('')}</tbody></table></div>${pager}` : `<div class="panel empty">${t('Nic tu nie ma.')}</div>`}`;
}
async function invoiceScreen(invoice: Invoice, caseId: number): Promise<string> {
  const { data } = invoice;
  const parent = invoice.parent_id ? await findInvoice(invoice.parent_id) : null;
  const later = await correctionsOf(invoice.id);
  const row = (label: string, value: string): string => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const file = (as: string, label: string): string =>
    `<a class="button" href="/pressa/shop/invoice?id=${invoice.id}&amp;as=${as}"${as === 'pdf' ? ' target="_blank" rel="noopener"' : ''}>${label}</a>`;
  const place = (buyer: Buyer): string =>
    [buyer.name, buyer.street, buyer.city, buyer.country, buyer.nip && `NIP ${buyer.nip}`].filter(Boolean).map(escapeHtml).join('<br>');
  const cash = (cents: number): string => escapeHtml(money(cents, data.currency));
  const table = (lines: typeof data.lines): string =>
    `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Nazwa')}</th><th>${t('Liczba')}</th><th>${t('VAT')}</th><th>${t('Brutto')}</th></tr></thead><tbody>${lines.map((line) => `<tr><td>${escapeHtml(line.name)}</td><td class="num">${line.quantity}</td><td>${escapeHtml(rateLabel(line.rate))}</td><td class="num">${cash(line.total)}</td></tr>`).join('')}</tbody></table></div>`;
  const ksef = invoice.ksef_status
    ? `<section class="panel"><div class="panel-head"><h2>KSeF</h2>${badge(invoice.ksef_status)}</div><dl class="answers">${row(t('Numer KSeF'), escapeHtml(invoice.ksef_number))}${row(t('Środowisko'), escapeHtml({ test: t('Testowe'), demo: t('Demo'), prod: t('Produkcyjne') }[invoice.ksef_env] ?? ''))}${row(t('Odpowiedź'), escapeHtml(invoice.ksef_error))}</dl>${invoice.ksef_status === 'failed' ? `<form method="post"><p>${t('Ta faktura nie została wystawiona, bo KSeF jej nie przyjął. Popraw dane i wyślij ją ponownie z tym samym numerem.')}</p><input type="hidden" name="id" value="${invoice.id}">${buyerFields(data.buyer, !!parent)}<div class="form-foot"><button name="_action" value="repair" class="primary">${t('Popraw i wyślij')}</button></div></form>` : ''}</section>`
    : '';
  const next =
    invoice.kind === 'proforma'
      ? `<section class="panel"><h2>${t('Po wpłacie')}</h2><p class="muted">${t('Proforma nie jest fakturą. Gdy dostaniesz pieniądze, wystaw do niej fakturę.')}</p><a class="button" href="?${invoice.order_id ? `order=${invoice.order_id}` : `new=${invoice.id}`}">${t('Wystaw fakturę')}</a></section>`
      : '';
  const settled = [invoice, ...later].every((one) => !one.ksef_status || one.ksef_status === 'done');
  const lines = invoice.kind === 'invoice' ? await linesNow(invoice) : [];
  const item = caseId ? await findCase(caseId) : null;
  // Pieces from the case of a customer are taken off lines of the same name, so the owner only checks them.
  const back = new Map(item && item.order_id === invoice.order_id ? item.data.lines.map((line) => [line.name, { ...line }]) : []);
  const fix =
    invoice.kind !== 'invoice' || !lines.some((line) => line.total)
      ? ''
      : !settled
        ? `<section class="panel"><h2>${t('Korekta')}</h2><p class="muted">${t('Korektę wystawisz, gdy KSeF nada numer poprzedniemu dokumentowi.')}</p></section>`
        : `<form method="post" class="panel" id="correct"><h2>${t('Wystaw korektę')}</h2><p class="muted">${t('Wpisz, ile zostaje po korekcie. Przy pełnym zwrocie wpisz wszędzie zero, także przy dostawie.')}</p><input type="hidden" name="id" value="${invoice.id}"><input type="hidden" name="key" value="${newChange()}"><div class="table-wrap"><table class="list"><thead><tr><th>${t('Nazwa')}</th><th>${t('Sztuk po korekcie')}</th><th>${t('Wartość brutto po korekcie (zł)')}</th></tr></thead><tbody>${lines
            .map((line, index) => {
              const gone = back.get(line.name);
              const quantity = Math.max(0, line.quantity - (gone?.quantity ?? 0));
              const total = quantity ? Math.max(0, line.total - (gone?.amount ?? 0)) : 0;
              if (gone) back.delete(line.name);
              return `<tr><td>${escapeHtml(line.name)}<br><small>${t('Teraz: {count}, {total}', { count: line.quantity, total: cash(line.total) })}</small></td><td><input type="number" name="quantity_${index}" min="0" max="${line.quantity}" value="${quantity}" required aria-label="${t('Sztuk po korekcie')}"></td><td><input name="total_${index}" value="${typed(total)}" inputmode="decimal" required aria-label="${t('Wartość brutto po korekcie (zł)')}"></td></tr>`;
            })
            .join(
              '',
            )}</tbody></table></div><details class="fields"><summary>${t('Popraw dane nabywcy')}</summary>${buyerFields(await buyerNow(invoice), true)}<p class="muted">${t('Błędnego NIP nie da się skorygować. Wystaw korektę do zera, a potem nową fakturę.')}</p></details><div class="fields">${field('reason', t('Przyczyna korekty'), item ? t('Zwrot towaru') : '', 'required maxlength="250"')}</div><div class="form-foot"><button name="_action" value="correct" class="primary">${t('Wystaw korektę')}</button></div></form>`;
  return `<p><a href="?">${t('Wszystkie dokumenty')}</a></p><div class="panel-head"><h2>${escapeHtml(INVOICE_KIND[invoice.kind])} ${escapeHtml(invoice.number)}</h2><div>${file('pdf', 'PDF')} ${invoice.xml ? file('xml', 'XML') : ''} ${invoice.ksef_status === 'done' ? file('upo', 'UPO') : ''}</div></div><div class="two"><div><section class="panel"><dl class="answers">${row(t('Data wystawienia'), day(invoice.issued_on))}${row(t('Zamówienie'), invoice.order_id ? `<a href="/admin/x/shop/orders?id=${invoice.order_id}">${escapeHtml(data.order)}</a>` : escapeHtml(data.order))}${parent ? row(t('Do faktury'), `<a href="?id=${parent.id}">${escapeHtml(parent.number)}</a>`) : ''}${row(t('Korekty'), later.map((one) => `<a href="?id=${one.id}">${escapeHtml(one.number)}</a>, ${cash(one.total)}`).join('<br>'))}${row(t('Przyczyna korekty'), escapeHtml(data.reason ?? ''))}${row(t('Termin płatności'), data.due ? day(data.due) : '')}${row(t('Nabywca'), place(data.buyer))}${row(data.before ? t('Zmiana kwoty') : t('Kwota'), `<strong>${cash(invoice.total)}</strong>`)}</dl></section>${data.before ? `<h3>${t('Przed korektą')}</h3>${table(data.before)}<h3>${t('Po korekcie')}</h3>` : ''}${table(data.lines)}</div><div>${ksef}<form method="post" class="panel"><h2>${t('Klient')}</h2><p class="muted">${invoice.mailed_at ? t('Link wysłany {date}.', { date: day(invoice.mailed_at) }) : t('Klient nie dostał jeszcze linku.')}</p><input type="hidden" name="id" value="${invoice.id}"><button name="_action" value="mail">${t('Wyślij link do dokumentu')}</button></form>${next}${fix}</div></div>`;
}
