import { all, count, run, transaction, insert } from '@/core/db';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { priceOf, today } from './catalog';
import { sendOffer } from './firm-pages';
import {
  debtOf,
  findFirm,
  findQuotation,
  groupsOf,
  membersOf,
  OFFER_STATUS,
  overdue,
  saveFirm,
  saveMember,
  type OfferStatus,
} from './firms';
import { firmOf } from './lookup';
import { money, toCents } from './money';

const settingsOf = (): Record<string, any> => option('plugin_shop', {});
const cash = (cents: number): string => escapeHtml(money(cents));
const typed = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');
const box = (name: string, label: string, value: string | number, more = ''): string =>
  `<div><label class="label" for="f_${name}">${label}</label><input id="f_${name}" name="${name}" value="${escapeHtml(String(value))}" ${more}></div>`;
const groupPick = (value: string): string =>
  `<div><label class="label" for="f_group">${t('Grupa cenowa')}</label><select id="f_group" name="group"><option value="">${t('Zwykłe ceny')}</option>${groupsOf(
    settingsOf(),
  )
    .map((group) => `<option value="${escapeHtml(group.key)}"${group.key === value ? ' selected' : ''}>${escapeHtml(group.name)}</option>`)
    .join('')}</select></div>`;

async function firmScreen(id: number): Promise<string> {
  const firm = await findFirm(id);
  if (!firm) return `<div class="panel empty">${t('Nic tu nie ma.')}</div>`;
  const members = await membersOf(id);
  const orders = await all<any>(
    'SELECT id, number, total, status, created_at FROM {shop_orders} WHERE firm_id = ? ORDER BY id DESC LIMIT 15',
    id,
  );
  return `<p><a href="?">${t('Wszystkie firmy')}</a></p><h2>${escapeHtml(firm.name)}</h2><div class="two"><div><form method="post" class="panel"><input type="hidden" name="id" value="${id}"><div class="fields">${box('name', t('Nazwa'), firm.name, 'required')}${box('nip', t('NIP'), firm.nip)}${box('street', t('Ulica i numer'), firm.street)}${box('city', t('Kod pocztowy i miejscowość'), firm.city)}${groupPick(firm.group_key)}${box('credit', t('Limit kupiecki (zł)'), typed(firm.credit), 'inputmode="decimal"')}${box('days', t('Termin płatności (dni)'), firm.days, 'type="number" min="0" max="365"')}${box('note', t('Notatka'), firm.note)}</div><div class="form-foot"><button name="_action" value="save" class="primary">${t('Zapisz')}</button></div></form></div><div><section class="panel"><h2>${t('Osoby')}</h2>${members.length ? `<ul class="plain-list">${members.map((one) => `<li><div><strong>${escapeHtml(one.name)}</strong>, ${escapeHtml(one.email)}<br><small>${one.approver ? t('akceptuje zamówienia') : one.most === null ? t('zamawia bez limitu') : t('samodzielnie do {amount}', { amount: cash(one.most) })}</small></div><form method="post"><input type="hidden" name="id" value="${id}"><input type="hidden" name="user" value="${one.user_id}"><button name="_action" value="leave">${t('Usuń z firmy')}</button></form></li>`).join('')}</ul>` : ''}<form method="post" class="fields"><input type="hidden" name="id" value="${id}">${box('email', t('E-mail konta'), '', 'type="email" required')}${box('most', t('Samodzielnie do kwoty (zł)'), '', `inputmode="decimal" placeholder="${t('puste: bez limitu')}"`)}<label class="check"><input type="checkbox" name="approver" value="1"> ${t('Akceptuje zamówienia innych')}</label><div><button name="_action" value="join">${t('Dodaj osobę')}</button></div></form><p class="muted">${t('Osoba musi mieć konto. Założysz je w Użytkownikach.')}</p></section><section class="panel"><h2>${t('Zamówienia')}</h2><p>${t('Do zapłaty: {amount}', { amount: cash(await debtOf(id)) })}</p>${orders.length ? `<ul class="plain-list">${orders.map((order) => `<li><a href="/admin/x/shop/orders?id=${order.id}">${escapeHtml(order.number)}</a> <span>${cash(Number(order.total))}</span></li>`).join('')}</ul>` : ''}</section></div></div>`;
}
async function firmList(): Promise<string> {
  const rows = await all<any>(
    'SELECT f.*, (SELECT COUNT(*) FROM {shop_members} m WHERE m.firm_id = f.id) AS people FROM {shop_firms} f ORDER BY f.name LIMIT 500',
  );
  const late = await overdue();
  const groups = groupsOf(settingsOf());
  return `${late.length ? `<section class="panel"><h2>${t('Po terminie płatności')}</h2><ul class="plain-list">${late.map((order) => `<li><span><a href="/admin/x/shop/orders?id=${order.id}">${escapeHtml(order.number)}</a>, ${escapeHtml(order.firm_name)}<br><small>${t('termin {date}', { date: order.due_on })}</small></span><strong>${cash(Number(order.total) - Number(order.voucher_total))}</strong></li>`).join('')}</ul></section>` : ''}<form method="post" class="panel"><h2>${t('Nowa firma')}</h2><div class="inline"><label>${t('NIP')} <input name="nip" maxlength="30"></label> <label>${t('Nazwa')} <input name="name" maxlength="300" placeholder="${t('puste: z rejestru')}"></label> <button name="_action" value="add" class="primary">${t('Dodaj')}</button></div></form>${groups.length ? `<p>${t('Cenniki')}: ${groups.map((group) => `<a href="?prices=${encodeURIComponent(group.key)}">${escapeHtml(group.name)}</a>`).join(', ')}, <a href="/admin/x/shop/sheets">${t('wczytaj z CSV')}</a></p>` : `<p class="muted">${t('Grupy cenowe dodasz w ustawieniach sklepu.')} <a href="/admin/plugins/shop">${t('Ustawienia')}</a></p>`}${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Firma')}</th><th>${t('Grupa cenowa')}</th><th>${t('Limit')}</th><th>${t('Osób')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td><a href="?id=${row.id}">${escapeHtml(row.name)}</a><br><small>${escapeHtml(row.nip)}</small></td><td>${escapeHtml(groups.find((group) => group.key === row.group_key)?.name ?? '-')}</td><td class="num">${Number(row.credit) ? cash(Number(row.credit)) : '-'}</td><td class="num">${row.people}</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma jeszcze firm.')}</div>`}`;
}
async function priceScreen(key: string, params: URLSearchParams): Promise<string> {
  const group = groupsOf(settingsOf()).find((one) => one.key === key);
  if (!group) return `<div class="panel empty">${t('Nic tu nie ma.')}</div>`;
  const search = (params.get('q') ?? '').trim();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const like = `%${search.replace(/[%_!]/g, '!$&')}%`;
  const from =
    "FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id LEFT JOIN {shop_group_prices} g ON g.item_id = i.id AND g.group_key = ? WHERE i.active = 1 AND p.status != 'trash' AND (p.title LIKE ? ESCAPE '!' OR i.sku LIKE ? ESCAPE '!')";
  const total = await count(`SELECT COUNT(*) ${from}`, key, like, like);
  const rows = await all<any>(
    `SELECT i.*, p.title, g.price AS own ${from} ORDER BY p.title, i.position LIMIT 50 OFFSET ?`,
    key,
    like,
    like,
    (page - 1) * 50,
  );
  const pages = Math.ceil(total / 50);
  return `<p><a href="?">${t('Wszystkie firmy')}</a></p><h2>${escapeHtml(group.name)}</h2><p class="muted">${t('Bez własnej ceny obowiązuje zwykła, niższa o {percent}%.', { percent: group.percent })}</p><form class="inline"><input type="hidden" name="prices" value="${escapeHtml(key)}"><input type="search" name="q" value="${escapeHtml(search)}" aria-label="${t('Szukaj')}"><button>${t('Szukaj')}</button></form><form method="post"><input type="hidden" name="group" value="${escapeHtml(key)}"><div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Zwykła cena')}</th><th>${t('Cena grupy brutto (zł)')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${escapeHtml([row.title, row.name].filter(Boolean).join(', '))}<br><small>${escapeHtml(row.sku)}</small></td><td class="num">${cash(priceOf(row).now)}</td><td><input name="item_${row.id}" value="${row.own === null ? '' : typed(Number(row.own))}" inputmode="decimal" style="width:8em" aria-label="${escapeHtml(row.title)}"></td></tr>`).join('')}</tbody></table></div><div class="form-foot"><button name="_action" value="prices" class="primary">${t('Zapisz ceny')}</button></div></form>${pages > 1 ? `<nav class="pager">${page > 1 ? `<a href="?prices=${encodeURIComponent(key)}&amp;q=${encodeURIComponent(search)}&amp;page=${page - 1}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="?prices=${encodeURIComponent(key)}&amp;q=${encodeURIComponent(search)}&amp;page=${page + 1}">${t('Następna')}</a>` : ''}</nav>` : ''}`;
}
async function offerScreen(id: number): Promise<string> {
  const offer = await findQuotation(id);
  if (!offer) return `<div class="panel empty">${t('Nic tu nie ma.')}</div>`;
  const { data } = offer;
  const open = ['asked', 'sent'].includes(offer.status);
  const day = offer.valid_to || today(new Date(Date.now() + 14 * 864e5));
  return `<p><a href="?">${t('Wszystkie oferty')}</a></p><div class="panel-head"><h2>${escapeHtml(data.company || data.name)}</h2><span class="status ${offer.status === 'asked' ? 'pending' : ''}">${escapeHtml(OFFER_STATUS[offer.status])}</span></div><section class="panel"><p>${escapeHtml(data.name)}, <a href="mailto:${escapeHtml(offer.email)}">${escapeHtml(offer.email)}</a>${data.phone ? `, ${escapeHtml(data.phone)}` : ''}</p>${data.message ? `<p>${escapeHtml(data.message).replace(/\n/g, '<br>')}</p>` : ''}</section><form method="post"><input type="hidden" name="id" value="${id}"><div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Liczba')}</th><th>${t('Zwykła cena')}</th><th>${t('Cena w ofercie brutto (zł)')}</th></tr></thead><tbody>${data.lines.map((line, index) => `<tr><td>${escapeHtml(line.name)}</td><td class="num">${line.quantity}</td><td class="num">${cash(line.usual)}</td><td>${open ? `<input name="price_${index}" value="${typed(line.price)}" required inputmode="decimal" style="width:8em" aria-label="${escapeHtml(line.name)}">` : cash(line.price)}</td></tr>`).join('')}</tbody></table></div>${open ? `<div class="panel fields"><div><label class="label" for="f_answer">${t('Wiadomość do klienta')}</label><textarea id="f_answer" name="answer" rows="3" maxlength="3000">${escapeHtml(data.answer ?? '')}</textarea></div>${box('valid', t('Oferta ważna do'), day, 'type="date" required')}<div class="inline"><button name="_action" value="send" class="primary">${offer.status === 'sent' ? t('Wyślij ponownie') : t('Wyślij ofertę')}</button><button name="_action" value="close" formnovalidate>${t('Zamknij')}</button></div></div>` : ''}</form>`;
}
async function offerList(params: URLSearchParams): Promise<string> {
  const chosen = Object.hasOwn(OFFER_STATUS, params.get('status') ?? '') ? (params.get('status') as OfferStatus) : 'asked';
  const rows = await all<any>('SELECT * FROM {shop_offers} WHERE status = ? ORDER BY id DESC LIMIT 200', chosen);
  return `<div class="filters"><nav class="tabs" aria-label="${t('Stan')}">${Object.entries(OFFER_STATUS)
    .map(([key, label]) => `<a href="?status=${key}"${key === chosen ? ' aria-current="page"' : ''}>${escapeHtml(label)}</a>`)
    .join('')}</nav></div>${
    rows.length
      ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Klient')}</th><th>${t('Wartość')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows
          .map((row) => {
            const data = JSON.parse(row.data);
            return `<tr><td><a href="?id=${row.id}">${escapeHtml(data.company || data.name)}</a><br><small>${escapeHtml(row.email)}</small></td><td class="num">${cash(data.lines.reduce((all_: number, line: any) => all_ + line.price * line.quantity, 0))}</td><td class="num">${formatDate(row.created_at, { dateStyle: 'medium' })}</td></tr>`;
          })
          .join('')}</tbody></table></div>`
      : `<div class="panel empty">${t('Nic tu nie ma.')}</div>`
  }`;
}

export function addFirmScreens(api: PluginApi): void {
  api.addScreen({
    slug: 'firms',
    label: 'Firmy',
    icon: 'user',
    capability: 'shop_orders',
    group: 'shop',
    actions: {
      add: async (form) => {
        const [nip, name] = [String(form.get('nip') ?? '').trim(), String(form.get('name') ?? '').trim()];
        const known = nip ? await firmOf(nip).catch(() => null) : null;
        if (!name && !known?.name) throw new Error('Rejestr nie odpowiada albo nie zna tego numeru. Wpisz nazwę firmy.');
        await saveFirm({
          name: name || known!.name,
          nip,
          street: known?.street ?? '',
          city: known ? `${known.postcode} ${known.city}`.trim() : '',
          group_key: '',
          credit: 0,
          days: 14,
          note: '',
        });
        return 'Firma dodana.';
      },
      save: async (form) => {
        const read = (key: string): string => String(form.get(key) ?? '');
        await saveFirm(
          {
            name: read('name'),
            nip: read('nip'),
            street: read('street'),
            city: read('city'),
            group_key: groupsOf(settingsOf()).some((group) => group.key === read('group')) ? read('group') : '',
            credit: toCents(read('credit')) ?? 0,
            days: Number(read('days')),
            note: read('note'),
          },
          Number(form.get('id')),
        );
        return 'Firma zapisana.';
      },
      join: async (form) => {
        const [user] = await all<{ id: number }>(
          'SELECT id FROM {users} WHERE LOWER(email) = ?',
          String(form.get('email') ?? '')
            .trim()
            .toLowerCase(),
        );
        if (!user) throw new Error('Nie ma konta z takim adresem e-mail.');
        if (!(await findFirm(Number(form.get('id'))))) throw new Error('Nie ma takiej firmy.');
        await saveMember(Number(form.get('id')), Number(user.id), form.has('approver'), toCents(form.get('most')));
        return 'Osoba dodana.';
      },
      leave: async (form) => {
        await run('DELETE FROM {shop_members} WHERE user_id = ? AND firm_id = ?', Number(form.get('user')), Number(form.get('id')));
        return 'Osoba usunięta z firmy.';
      },
      prices: async (form) => {
        const key = String(form.get('group'));
        if (!groupsOf(settingsOf()).some((group) => group.key === key)) throw new Error('Nie ma takiej grupy.');
        await transaction(async () => {
          for (const [name, value] of form) {
            const item = Number(/^item_(\d+)$/.exec(name)?.[1]);
            if (!item) continue;
            const price = toCents(value);
            await run('DELETE FROM {shop_group_prices} WHERE group_key = ? AND item_id = ?', key, item);
            if (price) await insert('shop_group_prices', { group_key: key, item_id: item, price });
          }
        });
        return 'Ceny zapisane.';
      },
    },
    render: ({ params }) =>
      params.get('prices')
        ? priceScreen(params.get('prices')!, params)
        : Number(params.get('id'))
          ? firmScreen(Number(params.get('id')))
          : firmList(),
  });
  api.addScreen({
    slug: 'offers',
    label: 'Oferty',
    icon: 'mail',
    capability: 'shop_orders',
    group: 'shop',
    actions: {
      send: async (form) => {
        const id = Number(form.get('id'));
        const offer = await findQuotation(id);
        await sendOffer(
          id,
          (offer?.data.lines ?? []).map((_, index) => toCents(form.get(`price_${index}`)) ?? 0),
          String(form.get('valid') ?? ''),
          String(form.get('answer') ?? ''),
        );
        return 'Oferta wysłana.';
      },
      close: async (form) => {
        await run("UPDATE {shop_offers} SET status = 'closed' WHERE id = ? AND status IN ('asked', 'sent')", Number(form.get('id')));
        return 'Oferta zamknięta.';
      },
    },
    render: ({ params }) => (Number(params.get('id')) ? offerScreen(Number(params.get('id'))) : offerList(params)),
  });
}
