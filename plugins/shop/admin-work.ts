import { all, count, insert, run } from '@/core/db';
import { t } from '@/core/i18n';
import { panelScript } from '@/core/panel-scripts';
import { formatDate, terms } from '@/core/posts';
import type { PluginApi } from '@/core/plugins';
import { escapeHtml } from '@/core/util';
import { today } from './catalog';
import { money, toCents } from './money';
import { findOrder } from './orders';
import { shelvesOf } from './lots';
import { isPicked, pickLines, pickList, pickPiece, setPicked, waitingOrders } from './packing';
import { applyPrices, pastChanges, planPrices, undoPrices, type PriceChange } from './prices';
import { newChange } from './invoices';
import { report } from './reports';
import { makeVoucher } from './vouchers';

const cash = (cents: number): string => escapeHtml(money(cents));
const when = (value: string): string => formatDate(value, { dateStyle: 'medium', timeStyle: 'short' });
const DAY = /^\d{4}-\d\d-\d\d$/;

function changeFrom(read: (name: string) => string): PriceChange | null {
  const how = (['percent', 'amount', 'set', 'clear'] as const).find((one) => one === read('how'));
  if (!how) return null;
  const field = read('field') === 'sale' ? 'sale' : 'price';
  const minus = read('way') === 'down' ? -1 : 1;
  const typed = read('by').replace(/\s/g, '').replace(',', '.');
  const by = how === 'clear' ? 0 : how === 'percent' ? Math.round(Number(typed) * 100) : (toCents(typed) ?? NaN);
  if (
    !Number.isFinite(by) ||
    by < 0 ||
    (how !== 'clear' && !by) ||
    (how === 'percent' && minus < 0 && by >= 10_000) ||
    (how === 'clear' && field !== 'sale')
  )
    throw new Error('Wpisz poprawną wartość zmiany.');
  return {
    how,
    field,
    by: how === 'set' ? by : by * minus,
    category: Number(read('category')) || 0,
    brand: read('brand').trim(),
    round: (['99', '00'] as const).find((one) => one === read('round')) ?? 'none',
    from: DAY.test(read('from')) ? read('from') : '',
    to: DAY.test(read('to')) ? read('to') : '',
  };
}
const labelOf = (change: PriceChange): string =>
  `${change.field === 'sale' ? t('Cena promocyjna') : t('Cena')}: ${change.how === 'clear' ? t('usunięta') : change.how === 'percent' ? `${change.by > 0 ? '+' : ''}${change.by / 100}%` : change.how === 'set' ? money(change.by) : `${change.by > 0 ? '+' : ''}${money(change.by)}`}${change.brand ? `, ${change.brand}` : ''}`;
async function priceScreen(params: URLSearchParams): Promise<string> {
  const read = (name: string): string => params.get(name) ?? '';
  let change: PriceChange | null = null;
  let problem = '';
  try {
    change = changeFrom(read);
  } catch (error) {
    problem = t((error as Error).message);
  }
  const steps = change ? await planPrices(change) : [];
  const categories = await terms('product_category');
  const pick = (name: string, options: Record<string, string>): string =>
    `<select id="c_${name}" name="${name}">${Object.entries(options)
      .map(
        ([value, label]) => `<option value="${escapeHtml(value)}"${read(name) === value ? ' selected' : ''}>${escapeHtml(label)}</option>`,
      )
      .join('')}</select>`;
  const box = (name: string, label: string, inside: string): string =>
    `<div><label class="label" for="c_${name}">${label}</label>${inside}</div>`;
  const form = `<form method="get" class="panel"><h2>${t('Nowa zmiana')}</h2>${problem ? `<p class="notice error">${problem}</p>` : ''}<div class="fields cols">${box('category', t('Kategoria'), pick('category', { '': t('Wszystkie'), ...Object.fromEntries(categories.map((term) => [String(term.id), term.name])) }))}${box('brand', t('Marka'), `<input id="c_brand" name="brand" value="${escapeHtml(read('brand'))}" maxlength="100">`)}${box('field', t('Która cena'), pick('field', { price: t('Zwykła'), sale: t('Promocyjna, liczona od zwykłej') }))}${box('how', t('Zmiana'), pick('how', { percent: t('O procent'), amount: t('O kwotę'), set: t('Na kwotę'), clear: t('Usuń cenę promocyjną') }))}${box('way', t('Kierunek'), pick('way', { up: t('W górę'), down: t('W dół') }))}${box('by', t('Wartość'), `<input id="c_by" name="by" value="${escapeHtml(read('by'))}" inputmode="decimal" placeholder="10">`)}${box('round', t('Zaokrąglenie'), pick('round', { none: t('Bez'), 99: t('Do ,99'), '00': t('Do pełnych złotych') }))}${box('from', t('Promocja od'), `<input type="date" id="c_from" name="from" value="${escapeHtml(read('from'))}">`)}${box('to', t('Promocja do'), `<input type="date" id="c_to" name="to" value="${escapeHtml(read('to'))}">`)}</div><div class="form-foot"><button class="primary">${t('Pokaż, co się zmieni')}</button></div></form>`;
  const preview = change
    ? steps.length
      ? `<h2>${t('Zmieni się cen: {count}', { count: steps.length })}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Teraz')}</th><th>${t('Po zmianie')}</th></tr></thead><tbody>${steps
          .slice(0, 200)
          .map(
            (step) =>
              `<tr><td><a href="/admin/content/product/${step.post}">${escapeHtml([step.title, step.variant].filter(Boolean).join(', '))}</a></td><td class="num">${escapeHtml(step.before || '-')}</td><td class="num"><strong>${escapeHtml(step.after || '-')}</strong></td></tr>`,
          )
          .join(
            '',
          )}</tbody></table></div>${steps.length > 200 ? `<p class="muted">${t('Pokazujemy pierwsze 200.')}</p>` : ''}<form method="post"><input type="hidden" name="count" value="${steps.length}">${[...params].map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`).join('')}<button name="_action" value="apply" class="primary">${t('Zmień ceny')}</button></form>`
      : `<div class="panel empty">${t('Ta zmiana niczego nie zmienia.')}</div>`
    : '';
  const past = await pastChanges();
  return `${form}${preview}${past.length ? `<h2>${t('Ostatnie zmiany')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Zmiana')}</th><th>${t('Cen')}</th><th>${t('Data')}</th><th></th></tr></thead><tbody>${past.map((row) => `<tr><td>${escapeHtml(row.label)}${row.author ? `<br><small>${escapeHtml(row.author)}</small>` : ''}</td><td class="num">${row.count}</td><td class="num">${when(row.created_at)}</td><td>${row.undone_at ? `<small>${t('Cofnięta')}</small>` : `<form method="post"><input type="hidden" name="id" value="${row.id}"><button name="_action" value="undo" data-confirm-text="${t('Cofnąć tę zmianę? Ceny poprawione później zostaną bez zmian.')}">${t('Cofnij')}</button></form>`}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}

/** Reads codes with the camera where the browser can do it; a scanner that types works everywhere. */
const CAMERA = `(() => { const button = document.querySelector('[data-camera]'), video = document.querySelector('[data-camera-view]'), form = document.querySelector('[data-scan]'); if (!button || !('BarcodeDetector' in window)) return; button.hidden = false; button.addEventListener('click', async () => { try { video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch { button.hidden = true; return; } video.hidden = false; button.hidden = true; await video.play(); const reader = new BarcodeDetector(); const look = async () => { const [found] = await reader.detect(video).catch(() => []); if (found) { video.srcObject.getTracks().forEach((track) => track.stop()); form.elements.code.value = found.rawValue; form.requestSubmit(form.querySelector('button[value=scan]')); return; } setTimeout(look, 200); }; look(); }); })();`;
async function packingScreen(params: URLSearchParams): Promise<string> {
  const id = Number(params.get('id')) || 0;
  const order = id ? await findOrder(id) : null;
  if (order) {
    const lines = await pickLines(order.id);
    const [ready, shelves] = [await isPicked(order.id), await shelvesOf(order.id)];
    return `<p><a href="?">${t('Wszystkie do spakowania')}</a></p><h2>${escapeHtml(order.number)}</h2>${ready ? `<p class="notice ok">${t('Wszystko zebrane.')} <a class="button" href="/admin/x/shop/orders?id=${order.id}">${t('Nadaj paczkę')}</a></p>` : `<form method="post" class="panel" data-scan><input type="hidden" name="id" value="${order.id}"><div class="fields"><div><label class="label" for="code">${t('Zeskanuj kod produktu')}</label><input id="code" name="code" autofocus autocomplete="off" required></div></div><div class="inline"><button name="_action" value="scan" class="primary">${t('Dodaj')}</button><button type="button" data-camera hidden>${t('Użyj aparatu')}</button></div><video data-camera-view hidden playsinline muted style="width:100%;max-width:420px;border-radius:8px"></video></form>`}<div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Zebrane')}</th></tr></thead><tbody>${lines.map((line) => `<tr><td><strong>${escapeHtml(line.name)}</strong><br><small>${escapeHtml([line.sku, line.ean].filter(Boolean).join(', '))}</small>${(shelves.get(Number(line.item_id)) ?? []).map((one) => `<br><small>${escapeHtml(one)}</small>`).join('')}</td><td><form method="post" class="inline"><input type="hidden" name="id" value="${order.id}"><input type="hidden" name="line" value="${line.id}"><input type="number" name="picked" min="0" max="${line.quantity}" value="${line.picked}" style="width:5em" aria-label="${t('Zebrane')}: ${escapeHtml(line.name)}"> / ${line.quantity} <button name="_action" value="set">${t('Zapisz')}</button></form></td></tr>`).join('')}</tbody></table></div>${order.data.note ? `<p class="notice warning">${escapeHtml(order.data.note)}</p>` : ''}${panelScript(CAMERA)}`;
  }
  const [orders, list] = [await waitingOrders(), await pickList()];
  if (!orders.length) return `<div class="panel empty">${t('Nic nie czeka na spakowanie.')}</div>`;
  return `<div class="two"><section><h2>${t('Zamówienia')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Numer')}</th><th>${t('Zebrane')}</th><th>${t('Data')}</th></tr></thead><tbody>${orders.map((one) => `<tr><td><a href="?id=${one.id}">${escapeHtml(one.number)}</a></td><td class="num">${one.picked} / ${one.pieces}</td><td class="num">${when(one.created_at)}</td></tr>`).join('')}</tbody></table></div></section><section><h2>${t('Do zebrania z półek')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Sztuk')}</th><th>${t('Zamówień')}</th></tr></thead><tbody>${list.map((row) => `<tr><td>${escapeHtml(row.name)}<br><small>${escapeHtml([row.sku, row.ean].filter(Boolean).join(', '))}</small></td><td class="num"><strong>${row.quantity}</strong></td><td class="num">${row.orders}</td></tr>`).join('')}</tbody></table></div></section></div>`;
}

const back = (days: number): string => today(new Date(Date.now() - days * 864e5));
async function reportScreen(params: URLSearchParams): Promise<string> {
  let [from, to] = [
    DAY.test(params.get('from') ?? '') ? params.get('from')! : back(29),
    DAY.test(params.get('to') ?? '') ? params.get('to')! : today(),
  ];
  if (from > to) [from, to] = [to, from];
  if (Date.parse(to) - Date.parse(from) > 750 * 864e5) from = new Date(Date.parse(to) - 750 * 864e5).toISOString().slice(0, 10);
  const length = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  const earlier = [
    new Date(Date.parse(from) - length * 864e5).toISOString().slice(0, 10),
    new Date(Date.parse(from) - 864e5).toISOString().slice(0, 10),
  ];
  const [now, then] = [await report(from, to), await report(earlier[0], earlier[1])];
  const change = (a: number, b: number): string =>
    b
      ? `<small class="muted">${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}% ${t('wobec poprzednich {count} dni', { count: length })}</small>`
      : '';
  const tile = (name: string, value: string, more = ''): string =>
    `<div class="panel" style="margin:0"><p class="muted">${name}</p><p style="font-size:1.6em;font-weight:700;margin:0">${value}</p>${more}</div>`;
  // Longer times are drawn by week, or the bars would be thinner than a line.
  const step = now.days.length > 92 ? 7 : 1;
  const bars = Array.from({ length: Math.ceil(now.days.length / step) }, (_, index) => {
    const part = now.days.slice(index * step, (index + 1) * step);
    return {
      day: part[0].day,
      revenue: part.reduce((sum, one) => sum + one.revenue, 0),
      orders: part.reduce((sum, one) => sum + one.orders, 0),
    };
  });
  const top = Math.max(1, ...bars.map((one) => one.revenue));
  const wide = 1000 / bars.length;
  const chart = `<section class="panel"><h2>${step > 1 ? t('Sprzedaż tygodniami') : t('Sprzedaż dniami')}</h2><svg viewBox="0 0 1000 220" role="img" aria-label="${t('Najwięcej: {amount}', { amount: cash(top) })}" style="width:100%;height:auto">${bars
    .map((one, index) => {
      const tall = Math.round((one.revenue / top) * 190);
      return `<g><title>${formatDate(one.day, { dateStyle: 'medium' })}: ${cash(one.revenue)}, ${t('zamówień: {count}', { count: one.orders })}</title><rect x="${(index * wide).toFixed(1)}" y="0" width="${wide.toFixed(1)}" height="200" fill="transparent"/><rect x="${(index * wide + wide * 0.12).toFixed(1)}" y="${200 - tall}" width="${(wide * 0.76).toFixed(1)}" height="${tall}" rx="2" fill="var(--accent)"/></g>`;
    })
    .join(
      '',
    )}<line x1="0" x2="1000" y1="200.500" y2="200.500" stroke="currentColor" stroke-opacity="0.25"/></svg><p class="muted" style="display:flex;justify-content:space-between"><span>${formatDate(from, { dateStyle: 'medium' })}</span><span>${formatDate(to, { dateStyle: 'medium' })}</span></p></section>`;
  const query = `from=${from}&amp;to=${to}`;
  const quick = [
    [7, t('7 dni')],
    [30, t('30 dni')],
    [90, t('90 dni')],
    [365, t('Rok')],
  ]
    .map(
      ([days, label]) =>
        `<a href="?from=${back(Number(days) - 1)}&amp;to=${today()}"${length === days && to === today() ? ' aria-current="page"' : ''}>${label}</a>`,
    )
    .join('');
  return `<div class="filters"><nav class="tabs" aria-label="${t('Okres')}">${quick}</nav><form class="inline"><input type="date" name="from" value="${from}" aria-label="${t('Od')}"><input type="date" name="to" value="${to}" aria-label="${t('Do')}"><button>${t('Pokaż')}</button><a class="button" href="/pressa/shop/report?${query}">${t('Pobierz CSV')}</a></form></div>
    <div class="cards">${tile(t('Sprzedaż brutto'), cash(now.revenue), change(now.revenue, then.revenue))}${tile(t('Zamówienia'), String(now.orders), change(now.orders, then.orders))}${tile(t('Średnie zamówienie'), cash(now.orders ? Math.round(now.revenue / now.orders) : 0), change(now.orders ? now.revenue / now.orders : 0, then.orders ? then.revenue / then.orders : 0))}${tile(t('Marża netto'), now.costed ? cash(now.margin) : '-', `<small class="muted">${now.costed ? t('z {count} sztuk z wpisanym kosztem, z {all}', { count: now.costed, all: now.pieces }) : t('Wpisz koszt zakupu przy produktach.')}</small>`)}${tile(t('Zwrócone pieniądze'), cash(now.refunded), `<small class="muted">${t('zamówień: {count}', { count: now.returns })}</small>`)}${tile(t('Klienci'), String(now.fresh + now.regular), `<small class="muted">${t('nowi: {fresh}, powracający: {regular}', { fresh: now.fresh, regular: now.regular })}</small>`)}</div>${chart}
    <div class="two"><section><h2>${t('Produkty')}</h2>${
      now.products.length
        ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Sztuk')}</th><th>${t('Sprzedaż')}</th><th>${t('Marża')}</th></tr></thead><tbody>${now.products
            .slice(0, 25)
            .map(
              (row) =>
                `<tr><td>${escapeHtml(row.name)}</td><td class="num">${row.pieces}</td><td class="num">${cash(row.revenue)}</td><td class="num">${row.margin === null ? '-' : cash(row.margin)}</td></tr>`,
            )
            .join('')}</tbody></table></div>`
        : `<div class="panel empty">${t('Nic tu nie ma.')}</div>`
    }</section><section><h2>${t('Płatności')}</h2><div class="table-wrap"><table class="list"><tbody>${now.payments.map((row) => `<tr><td>${escapeHtml(row.name)}</td><td class="num">${row.orders}</td><td class="num">${cash(row.revenue)}</td></tr>`).join('')}<tr><td>${t('Dostawa w cenie zamówień')}</td><td></td><td class="num">${cash(now.shipping)}</td></tr><tr><td>${t('Rabaty')}</td><td></td><td class="num">${cash(now.discounts)}</td></tr><tr><td>${t('VAT')}</td><td></td><td class="num">${cash(now.tax)}</td></tr></tbody></table></div>${now.abroad.length ? `<h2>${t('Sprzedaż w procedurze OSS')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Kraj')}</th><th>${t('Stawka VAT')}</th><th>${t('Netto')}</th><th>${t('VAT')}</th></tr></thead><tbody>${now.abroad.map((row) => `<tr><td>${row.country}</td><td class="num">${row.rate}%</td><td class="num">${cash(row.net)}</td><td class="num">${cash(row.tax)}</td></tr>`).join('')}</tbody></table></div>` : ''}</section></div>`;
}
/** Days and products of a report as a sheet. */
export async function reportSheet(from: string, to: string): Promise<string> {
  const data = await report(from, to);
  const number = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');
  const cell = (value: string | number): string =>
    `"${String(value)
      .replace(/^[=+\-@\t\r](?!\d)/, "'$&")
      .replace(/"/g, '""')}"`;
  const lines = [
    [t('Dzień'), t('Zamówienia'), t('Sprzedaż brutto')],
    ...data.days.map((day) => [day.day, day.orders, number(day.revenue)]),
    [],
    [t('Produkt'), t('Sztuk'), t('Sprzedaż brutto'), t('Marża netto')],
    ...data.products.map((row) => [row.name, row.pieces, number(row.revenue), row.margin === null ? '' : number(row.margin)]),
    ...(data.abroad.length
      ? [
          [],
          [t('Kraj'), t('Stawka VAT'), t('Netto'), t('VAT')],
          ...data.abroad.map((row) => [row.country, `${row.rate}%`, number(row.net), number(row.tax)]),
        ]
      : []),
  ];
  return `\uFEFF${lines.map((line) => line.map(cell).join(';')).join('\r\n')}\r\n`;
}

export function addWorkScreens(api: PluginApi): void {
  api.addScreen({
    slug: 'packing',
    label: 'Pakowanie',
    icon: 'archive',
    capability: 'shop_orders',
    group: 'shop',
    actions: {
      scan: async (form, { user }) => {
        const line = await pickPiece(Number(form.get('id')), String(form.get('code') ?? ''), user.id);
        return t('{name}: {picked} z {quantity}', { name: line.name, picked: line.picked, quantity: line.quantity });
      },
      set: async (form, { user }) => {
        await setPicked(Number(form.get('id')), Number(form.get('line')), Number(form.get('picked')), user.id);
        return 'Zapisane.';
      },
    },
    render: ({ params }) => packingScreen(params),
  });
  api.addScreen({
    slug: 'prices',
    label: 'Zmiana cen',
    icon: 'tag',
    capability: 'shop_stock',
    group: 'shop',
    actions: {
      apply: async (form, { user }) => {
        const change = changeFrom((name) => String(form.get(name) ?? ''));
        if (!change) throw new Error('Wpisz poprawną wartość zmiany.');
        // Something was saved since the preview, so the person looks again before anything happens.
        if ((await planPrices(change)).length !== Number(form.get('count')))
          throw new Error('Produkty zmieniły się od podglądu. Sprawdź go jeszcze raz.');
        return t('Zmieniono cen: {count}.', { count: (await applyPrices(change, labelOf(change), user.id)).done });
      },
      undo: async (form) => {
        const { done, left } = await undoPrices(Number(form.get('id')));
        return left
          ? t('Cofnięto cen: {count}. Bez zmian zostało: {left}, bo ktoś je potem poprawił.', { count: done, left })
          : t('Cofnięto cen: {count}.', { count: done });
      },
    },
    render: ({ params }) => priceScreen(params),
  });
  api.addScreen({
    slug: 'vouchers',
    label: 'Karty podarunkowe',
    icon: 'star',
    capability: 'shop_orders',
    group: 'shop',
    actions: {
      make: async (form) => {
        const { voucher } = await makeVoucher(toCents(form.get('amount')) ?? 0, {
          key: String(form.get('key')).slice(0, 60),
          note: String(form.get('note') ?? ''),
          days: Math.max(0, Math.trunc(Number(form.get('days')) || 0)),
        });
        return t('Karta {code} jest gotowa.', { code: voucher.code });
      },
      close: async (form) => {
        const id = Number(form.get('id'));
        const [row] = await all<{ balance: number }>('SELECT balance FROM {shop_vouchers} WHERE id = ?', id);
        if (!row || !(await run('UPDATE {shop_vouchers} SET balance = 0 WHERE id = ? AND balance = ?', id, row.balance)).changes)
          throw new Error('Nie ma takiej karty.');
        await insert('shop_voucher_moves', {
          voucher_id: id,
          order_id: null,
          change_by: -Number(row.balance),
          created_at: new Date().toISOString(),
        });
        return 'Karta wyłączona.';
      },
    },
    render: async ({ params }) => {
      const page = Math.max(1, Number(params.get('page')) || 1);
      const total = await count('SELECT COUNT(*) FROM {shop_vouchers}');
      const rows = await all<any>(
        'SELECT v.*, o.number FROM {shop_vouchers} v LEFT JOIN {shop_orders} o ON o.id = v.order_id ORDER BY v.id DESC LIMIT 50 OFFSET ?',
        (page - 1) * 50,
      );
      const pages = Math.ceil(total / 50);
      return `<form method="post" class="panel"><h2>${t('Nowa karta')}</h2><input type="hidden" name="key" value="hand:${newChange()}"><div class="inline"><label>${t('Kwota (zł)')} <input name="amount" required inputmode="decimal" size="8"></label> <label>${t('Dni ważności, 0: bez terminu')} <input type="number" name="days" value="365" min="0" style="width:6em"></label> <label>${t('Notatka')} <input name="note" maxlength="300"></label> <button name="_action" value="make" class="primary">${t('Utwórz')}</button></div></form>${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kod')}</th><th>${t('Kwota')}</th><th>${t('Zostało')}</th><th>${t('Ważna do')}</th><th>${t('Skąd')}</th><th></th></tr></thead><tbody>${rows.map((row) => `<tr><td><code>${escapeHtml(row.code)}</code></td><td class="num">${cash(Number(row.amount))}</td><td class="num"><strong>${cash(Number(row.balance))}</strong></td><td class="num">${escapeHtml(row.expires_on || '-')}</td><td>${row.order_id ? `<a href="/admin/x/shop/orders?id=${row.order_id}">${escapeHtml(row.number)}</a>` : escapeHtml(row.note || t('ręcznie'))}</td><td>${Number(row.balance) ? `<form method="post"><input type="hidden" name="id" value="${row.id}"><button name="_action" value="close" data-confirm-text="${t('Wyłączyć tę kartę? Pieniądze z niej przepadną.')}">${t('Wyłącz')}</button></form>` : ''}</td></tr>`).join('')}</tbody></table></div>${pages > 1 ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a href="?page=${page - 1}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="?page=${page + 1}">${t('Następna')}</a>` : ''}</nav>` : ''}` : `<div class="panel empty">${t('Nie ma jeszcze kart.')}</div>`}`;
    },
  });
  api.addScreen({
    slug: 'reports',
    label: 'Raporty',
    icon: 'gauge',
    capability: 'shop_reports',
    group: 'shop',
    render: ({ params }) => reportScreen(params),
  });
}
