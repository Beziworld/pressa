import { all, count } from '@/core/db';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import { formatDate } from '@/core/posts';
import type { PluginApi } from '@/core/plugins';
import { escapeHtml } from '@/core/util';
import { CARRIERS, carrierOf } from './carriers';
import { today } from './catalog';
import { addWorking } from './delivery-date';
import { money } from './money';
import { findOrder, moveOrder, NEXT, setTracking, sidesOf, type Order } from './orders';
import {
  callCourier,
  canSend,
  codOf,
  dropParcel,
  findParcel,
  followParcels,
  linkOf,
  pack,
  PARCEL_STATUS,
  parcelsOf,
  toHand,
  unpacked,
  type Parcel,
  type ParcelStatus,
} from './parcels';
import { newChange } from './invoices';

const LOOK: Record<ParcelStatus, string> = {
  new: 'pending',
  unsure: 'trash',
  ready: 'pending',
  moving: 'pending',
  waiting: 'pending',
  delivered: 'ok',
  returned: 'trash',
  cancelled: 'trash',
};
const badge = (status: ParcelStatus): string => `<span class="status ${LOOK[status]}">${escapeHtml(PARCEL_STATUS[status])}</span>`;
const nameOf = (carrier: string): string => (carrier === 'own' ? t('Inny przewoźnik') : (carrierOf(carrier)?.name ?? carrier));
const settingsOf = (): Record<string, any> => option('plugin_shop', {});
const follow = (parcel: Parcel): string => {
  const link = linkOf(parcel);
  const text = escapeHtml(parcel.tracking || t('Śledź'));
  return link ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener">${text}</a>` : parcel.tracking ? text : '';
};

/** The way of delivery of an order as the settings have it now, for the size and the carrier to begin with. */
const wayOf = (order: Order): Record<string, any> => {
  const [index] = order.shipping.split('-');
  return (Array.isArray(settingsOf().shipping) ? settingsOf().shipping : [])[Number(index)] ?? {};
};

/** Parcels of an order, and a form for the next one. */
export async function parcelPanel(order: Order): Promise<string> {
  const settings = settingsOf();
  const parcels = await parcelsOf(order.id);
  const rows = parcels
    .map(
      (parcel) =>
        `<li><div><strong>${escapeHtml(nameOf(parcel.carrier))}</strong> ${badge(parcel.status)}<br>${follow(parcel)}<br><small>${parcel.data.lines.map((line) => `${escapeHtml(line.name)} × ${line.quantity}`).join(', ')}${parcel.data.point ? `, ${t('punkt {code}', { code: escapeHtml(parcel.data.point) })}` : ''}${parcel.data.cod ? `, ${t('pobranie {amount}', { amount: escapeHtml(money(parcel.data.cod, order.currency)) })}` : ''}${parcel.data.said ? `<br>${escapeHtml(parcel.data.said)}` : ''}</small></div><div class="inline">${parcel.outside_id && !['cancelled', 'unsure'].includes(parcel.status) ? `<a class="button" href="/pressa/shop/label?id=${parcel.id}" target="_blank">${t('Etykieta')}</a>` : ''}${['ready', 'unsure'].includes(parcel.status) || (parcel.carrier === 'own' && parcel.status === 'moving') ? `<form method="post"><input type="hidden" name="id" value="${order.id}"><input type="hidden" name="parcel" value="${parcel.id}"><button name="_action" value="drop" data-confirm-text="${t('Anulować przesyłkę w sklepie? U przewoźnika anuluj ją osobno, jeśli już ją przyjął.')}">${t('Anuluj')}</button></form>` : ''}</div></li>`,
    )
    .join('');
  const left = ['paid', 'packing', 'sent'].includes(order.status) ? (await unpacked(order)).filter((line) => line.left) : [];
  const way = wayOf(order);
  const ready = CARRIERS.filter((carrier) => carrier.ready(settings));
  const wanted = order.data.point && order.data.point.carrier !== 'own' ? order.data.point.carrier : String(way.carrier || '');
  const weight = left.reduce((sum, line) => sum + line.weight * line.left, 0);
  const sides = sidesOf(way.parcel_size) ?? [30, 20, 10];
  const cod = await codOf(order);
  const field = (name: string, label: string, value: string | number, more = ''): string =>
    `<div><label class="label" for="p_${name}">${label}</label><input id="p_${name}" name="${name}" value="${escapeHtml(String(value))}" ${more}></div>`;
  const form = left.length
    ? `<details${parcels.length ? '' : ' open'}><summary>${parcels.length ? t('Dodaj kolejną paczkę') : t('Nadaj paczkę')}</summary><form method="post" class="fields"><input type="hidden" name="id" value="${order.id}"><input type="hidden" name="key" value="${newChange()}">
    <div><label class="label" for="p_carrier">${t('Przewoźnik')}</label><select id="p_carrier" name="carrier">${ready.map((carrier) => `<option value="${carrier.id}"${carrier.id === wanted ? ' selected' : ''}>${escapeHtml(carrier.name)}</option>`).join('')}<option value="own"${ready.some((carrier) => carrier.id === wanted) ? '' : ' selected'}>${t('Inny, wpiszę numer')}</option></select></div>
    ${ready.length ? `${field('point', t('Kod punktu odbioru'), order.data.point && order.data.point.carrier !== 'own' ? order.data.point.code : '', `maxlength="30"${order.data.point ? '' : ` placeholder="${t('puste: do drzwi')}"`}`)}<div class="cols">${field('weight', t('Waga (g)'), weight || '', 'type="number" min="1" max="50000"')}<div><label class="label" for="p_size">${t('Rozmiar')}</label><select id="p_size" name="size">${['S', 'M', 'L'].map((size) => `<option${size === (way.parcel || 'S') ? ' selected' : ''}>${size}</option>`).join('')}</select></div></div>${field('sides', t('Wymiary (cm), dla kuriera'), sides.join(' x '), 'maxlength="30"')}<label class="check"><input type="checkbox" name="insured" value="1"> ${t('Ubezpiecz na {amount}', { amount: escapeHtml(money(order.items_total, order.currency)) })}</label>` : ''}
    ${field('tracking', t('Numer przesyłki, gdy nadajesz inaczej'), '', 'maxlength="60"')}${field('link', t('Link do śledzenia'), '', 'type="url" maxlength="300"')}
    <fieldset class="field"><legend class="label">${t('Zawartość')}</legend>${left.map((line) => `<label class="inline"><input type="number" name="line_${line.line}" min="0" max="${line.left}" value="${line.left}" style="width:5.5em"> ${escapeHtml(line.name)}</label>`).join('')}</fieldset>
    ${cod ? `<p class="muted">${t('Kurier pobierze {amount}.', { amount: escapeHtml(money(cod, order.currency)) })}</p>` : ''}${NEXT[order.status].includes('sent') ? `<label class="check"><input type="checkbox" name="sent" value="1" checked> ${t('Gdy wszystko jest w paczkach, oznacz zamówienie jako wysłane i napisz do klienta')}</label>` : ''}
    <div><button name="_action" value="pack" class="primary">${t('Nadaj')}</button></div></form></details>`
    : '';
  const { point, expected } = order.data;
  const info = [
    point ? `${t('Punkt')}: ${escapeHtml([point.name, point.address].filter(Boolean).join(', '))}` : '',
    expected
      ? `${t('Obiecana dostawa')}: ${formatDate(expected.from, { dateStyle: 'medium' })}${expected.to === expected.from ? '' : ` - ${formatDate(expected.to, { dateStyle: 'medium' })}`}`
      : '',
  ]
    .filter(Boolean)
    .map((line) => `<p class="muted">${line}</p>`)
    .join('');
  if (!rows && !form && !info) return '';
  return `<section class="panel"><h2>${t('Przesyłki')}</h2>${info}${rows ? `<ul class="plain-list">${rows}</ul>` : ''}${form}</section>`;
}
export const parcelActions = {
  pack: async (form: FormData, { user }: { user: { id: number } }): Promise<string> => {
    const order = await findOrder(Number(form.get('id')));
    if (!order) throw new Error('Nie ma takiego zamówienia.');
    const read = (name: string): string => String(form.get(name) ?? '');
    const pieces = new Map(
      [...form.keys()].filter((name) => /^line_\d+$/.test(name)).map((name) => [Number(name.slice(5)), Number(read(name)) || 0]),
    );
    const sides = (sidesOf(read('sides')) ?? [30, 20, 10]) as [number, number, number];
    await pack(
      order,
      {
        carrier: read('carrier'),
        key: read('key').slice(0, 60) || newChange(),
        weight: Number(read('weight')) || 0,
        size: (['S', 'M', 'L'] as const).find((size) => size === read('size')) ?? 'S',
        sides,
        point: read('carrier') === 'own' ? '' : read('point'),
        insured: form.has('insured'),
        insurance: order.items_total,
        pieces,
        tracking: read('tracking'),
        link: read('link'),
      },
      user.id,
    );
    const all_ = (await parcelsOf(order.id)).filter((one) => one.status !== 'cancelled');
    // Written into the order, so the message about sending has the way to every parcel.
    await setTracking(
      (await findOrder(order.id))!,
      all_
        .map((one) => linkOf(one) || one.tracking)
        .filter(Boolean)
        .join(' '),
    );
    const fresh = (await findOrder(order.id))!;
    if (form.has('sent') && NEXT[fresh.status].includes('sent') && (await unpacked(fresh)).every((line) => !line.left))
      await moveOrder(fresh, 'sent', user.id);
    return 'Przesyłka nadana.';
  },
  drop: async (form: FormData): Promise<string> => {
    const parcel = await findParcel(Number(form.get('parcel')));
    if (!parcel) throw new Error('Nie ma takiej przesyłki.');
    await dropParcel(parcel);
    return 'Przesyłka anulowana.';
  },
};

export function addParcelScreen(api: PluginApi): void {
  api.addScreen({
    slug: 'parcels',
    label: 'Przesyłki',
    icon: 'truck',
    capability: 'shop_orders',
    group: 'shop',
    actions: {
      call: async (form) => {
        const { number, parcels } = await callCourier(
          String(form.get('carrier')),
          String(form.get('day')),
          String(form.get('from')),
          String(form.get('to')),
        );
        return t('Kurier zamówiony, numer {number}. Przesyłek: {count}.', { number, count: parcels });
      },
      follow: async () => t('Zmienił się stan przesyłek: {count}.', { count: await followParcels() }),
    },
    render: async ({ params }) => {
      const settings = settingsOf();
      const GROUPS: Record<string, [string, ParcelStatus[]]> = {
        ready: [t('Do nadania'), ['ready', 'new']],
        way: [t('W drodze'), ['moving', 'waiting']],
        wrong: [t('Do wyjaśnienia'), ['unsure', 'returned']],
      };
      const chosen = Object.hasOwn(GROUPS, params.get('state') ?? '') ? params.get('state')! : '';
      const states = chosen ? GROUPS[chosen][1] : [];
      const page = Math.max(1, Number(params.get('page')) || 1);
      const where = states.length ? `WHERE p.status IN (${states.map(() => '?').join(', ')})` : '';
      const total = await count(`SELECT COUNT(*) FROM {shop_parcels} p ${where}`, ...states);
      const rows = await all<any>(
        `SELECT p.id, p.order_id, p.carrier, p.status, p.tracking, p.outside_id, p.pickup, p.data, p.created_at, o.number, o.email FROM {shop_parcels} p JOIN {shop_orders} o ON o.id = p.order_id ${where} ORDER BY p.id DESC LIMIT 30 OFFSET ?`,
        ...states,
        (page - 1) * 30,
      );
      const tabs = [['', t('Wszystkie')], ...Object.entries(GROUPS).map(([key, [label]]) => [key, label])]
        .map(([key, label]) => `<a href="?state=${key}"${key === chosen ? ' aria-current="page"' : ''}>${label}</a>`)
        .join('');
      const callable = await Promise.all(
        CARRIERS.filter((carrier) => carrier.collect && carrier.ready(settings)).map(async (carrier) => ({
          carrier,
          waiting: await toHand(carrier.id),
        })),
      );
      const day = addWorking(today(), 1);
      const call = callable.some(({ waiting }) => waiting)
        ? `<form method="post" class="panel"><h2>${t('Zamów kuriera')}</h2><div class="inline"><label>${t('Przewoźnik')} <select name="carrier">${callable
            .filter(({ waiting }) => waiting)
            .map(({ carrier, waiting }) => `<option value="${carrier.id}">${escapeHtml(carrier.name)} (${waiting})</option>`)
            .join(
              '',
            )}</select></label> <label>${t('Dzień')} <input type="date" name="day" value="${day}" required></label> <label>${t('Od')} <input type="time" name="from" value="10:00" required></label> <label>${t('Do')} <input type="time" name="to" value="16:00" required></label> <button name="_action" value="call" class="primary">${t('Zamów')}</button></div></form>`
        : '';
      const warn =
        CARRIERS.some((carrier) => carrier.ready(settings)) && !canSend(settings)
          ? `<p class="notice warning"><span>${t('Uzupełnij dane nadawcy w ustawieniach dostawy.')}</span> <a class="button" href="/admin/plugins/shop">${t('Ustawienia')}</a></p>`
          : '';
      const pages = Math.ceil(total / 30);
      const pager =
        pages > 1
          ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a href="?state=${chosen}&amp;page=${page - 1}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="?state=${chosen}&amp;page=${page + 1}">${t('Następna')}</a>` : ''}</nav>`
          : '';
      const list = rows
        .map((row) => {
          const parcel: Parcel = { ...row, data: JSON.parse(row.data) };
          return `<tr><td><a href="/admin/x/shop/orders?id=${row.order_id}">${escapeHtml(row.number)}</a><br><small>${escapeHtml(row.email)}</small></td><td>${escapeHtml(nameOf(row.carrier))}<br><small>${follow(parcel)}</small></td><td>${badge(parcel.status)}${parcel.pickup && !parcel.pickup.startsWith('?') ? `<br><small>${t('kurier {number}', { number: escapeHtml(parcel.pickup) })}</small>` : ''}</td><td class="num">${formatDate(row.created_at, { dateStyle: 'medium' })}</td><td>${row.outside_id && !['cancelled', 'unsure'].includes(row.status) ? `<a class="button" href="/pressa/shop/label?id=${row.id}" target="_blank">${t('Etykieta')}</a>` : ''}</td></tr>`;
        })
        .join('');
      return `${warn}<div class="filters"><nav class="tabs" aria-label="${t('Stan')}">${tabs}</nav><form method="post"><button name="_action" value="follow">${t('Sprawdź stan przesyłek')}</button></form></div>${call}${list ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Zamówienie')}</th><th>${t('Przewoźnik')}</th><th>${t('Stan')}</th><th>${t('Nadano')}</th><th></th></tr></thead><tbody>${list}</tbody></table></div>${pager}` : `<div class="panel empty">${t('Nic tu nie ma.')}</div>`}`;
    },
  });
}
