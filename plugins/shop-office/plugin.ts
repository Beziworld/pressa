import { all, get } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { t } from '@/core/i18n';
import { option, setOption } from '@/core/options';
import { formatDate } from '@/core/posts';
import { isActive, type Plugin } from '@/core/plugins';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { sellerOf } from '../shop/invoices';
import { failedLinks, LINK_STATUS, queue, retryLinks, workLinks, type Link } from '../shop/links';
import { bringParcels, bringStock, lists, matchItems, sendCancels, sendOrders, sendStock, TARGET, type Lists } from './base';
import { BOOKS, sendInvoice } from './books';
import { epp } from './epp';

const DAY = /^\d{4}-\d\d-\d\d$/;
const TARGETS = [...Object.keys(BOOKS), TARGET];
const NAMES: Record<string, string> = { fakturownia: 'Fakturownia', wfirma: 'wFirma', [TARGET]: 'BaseLinker' };

export default {
  slug: 'shop-office',
  name: 'Sklep: księgowość i magazyn',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Przekazuje faktury do Fakturowni, wFirmy i Subiekta, a zamówienia i stany do BaseLinkera.',
  needs: { network: ['*.fakturownia.pl', 'api2.wfirma.pl', 'api.baselinker.com'], schedule: true },
  liveOnly: true,
  settings: [
    {
      title: 'Program księgowy',
      help: 'Sklep wystawia fakturę, a tu trafia jej kopia z tym samym numerem. Do KSeF wysyłaj faktury tylko z jednego miejsca: ze sklepu albo z programu księgowego.',
      fields: [
        {
          name: 'books',
          label: 'Dokąd wysyłać faktury',
          type: 'select',
          default: '',
          options: { '': 'Nigdzie', fakturownia: 'Fakturownia', wfirma: 'wFirma' },
        },
        {
          name: 'fakturownia_account',
          label: 'Nazwa konta',
          type: 'text',
          placeholder: 'mojafirma',
          help: 'Pierwsza część adresu, pod którym otwierasz Fakturownię.',
          when: { field: 'books', is: ['fakturownia'] },
        },
        {
          name: 'fakturownia_token',
          label: 'Kod autoryzacyjny API',
          type: 'secret',
          help: 'Fakturownia: Ustawienia, Ustawienia konta, Integracja.',
          when: { field: 'books', is: ['fakturownia'] },
        },
        {
          name: 'wfirma_access',
          label: 'Access Key',
          type: 'secret',
          help: 'wFirma: Ustawienia, Bezpieczeństwo, Aplikacje, Klucze API.',
          when: { field: 'books', is: ['wfirma'] },
        },
        { name: 'wfirma_secret', label: 'Secret Key', type: 'secret', when: { field: 'books', is: ['wfirma'] } },
        {
          name: 'wfirma_app',
          label: 'App Key',
          type: 'secret',
          help: 'Ten klucz wFirma przysyła po zgłoszeniu przez formularz kontaktowy.',
          when: { field: 'books', is: ['wfirma'] },
        },
        {
          name: 'wfirma_company',
          label: 'Numer firmy',
          type: 'text',
          help: 'Potrzebny tylko wtedy, gdy masz w wFirmie kilka firm.',
          when: { field: 'books', is: ['wfirma'] },
        },
      ],
    },
    {
      title: 'BaseLinker',
      fields: [
        { name: 'base', label: 'Połącz z BaseLinkerem', type: 'toggle' },
        {
          name: 'base_token',
          label: 'Token API',
          type: 'secret',
          help: 'BaseLinker: Konto i inne, Moje konto, API. Potem wybierz status i magazyn na ekranie Księgowość i magazyn.',
          when: { field: 'base', is: ['1'] },
        },
        {
          name: 'base_orders',
          label: 'Wysyłaj zamówienia do realizacji i odbieraj numery paczek',
          type: 'toggle',
          default: true,
          when: { field: 'base', is: ['1'] },
        },
        {
          name: 'base_stock',
          label: 'Stany magazynowe',
          type: 'select',
          default: '',
          options: {
            '': 'Osobno w każdym miejscu',
            send: 'Liczy sklep, BaseLinker je dostaje',
            bring: 'Liczy BaseLinker, sklep je pobiera',
          },
          help: 'Produkty łączymy po SKU.',
          when: { field: 'base', is: ['1'] },
        },
      ],
    },
  ],
  options: ['shop_office_choice', 'shop_office_since'],
  register(api) {
    const ready = (): boolean => isActive('shop');
    /** What was chosen from the lists of BaseLinker is kept next to the settings. */
    const settings = (): Record<string, any> => ({ ...api.settings(), ...chosen() });
    const chosen = (): Record<string, any> => option('shop_office_choice', {});
    const sinceOf = async (name: string): Promise<string> => {
      const kept = option<Record<string, string>>('shop_office_since', {});
      if (kept[name]) return kept[name];
      const now = new Date().toISOString();
      await setOption('shop_office_since', { ...kept, [name]: now });
      return now;
    };
    const sendBooks = async (): Promise<number> => {
      const target = api.settings().books;
      if (!BOOKS[target]) return 0;
      const since = await sinceOf(target);
      for (const { id } of await all<{ id: number }>(
        "SELECT i.id FROM {shop_invoices} i WHERE i.kind IN ('invoice', 'correction') AND i.created_at >= ? AND NOT EXISTS (SELECT 1 FROM {shop_links} l WHERE l.target = ? AND l.kind = 'invoice' AND l.ref = i.id) ORDER BY i.id LIMIT 500",
        since,
        target,
      ))
        await queue(target, 'invoice', Number(id));
      return workLinks(target, 'invoice', (link, again) => sendInvoice(target, settings(), link, again));
    };
    const works = (name: string): boolean => ready() && !!api.settings().base && !!api.settings()[name];
    api.schedule('books', 'Faktury do programu księgowego', sendBooks).everyMinutes(5).when(ready);
    api
      .schedule(
        'orders',
        'Zamówienia do BaseLinkera',
        async () =>
          (await sendOrders(settings(), await sinceOf(TARGET))) + (await sendCancels(settings())) + (await bringParcels(settings())),
      )
      .everyMinutes(3)
      .when(() => works('base_orders') && !!chosen().base_status);
    api
      .schedule('stock', 'Stany z BaseLinkerem', () =>
        api.settings().base_stock === 'send' ? sendStock(settings()) : bringStock(settings()),
      )
      .everyMinutes(5)
      .when(() => works('base_stock') && !!chosen().base_warehouse);
    api
      .schedule('match', 'Łączenie produktów z BaseLinkerem', () => matchItems(settings()))
      .hourlyAt(20)
      .when(() => !!api.settings().base && ready() && !!chosen().base_inventory);
    api.addRoute('epp', async ({ request, url, user }) => {
      const [from, to] = [url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''];
      if (!ready() || !can(user, 'shop_invoices') || !DAY.test(from) || !DAY.test(to)) return errorResponse(404, { request });
      const rows = await all<{ id: number }>(
        "SELECT id FROM {shop_invoices} WHERE kind IN ('invoice', 'correction') AND issued_on >= ? AND issued_on <= ? ORDER BY id LIMIT 20000",
        from,
        to,
      );
      const file = await epp(
        rows.map((row) => Number(row.id)),
        { office: url.searchParams.get('for') !== 'shop', from, to, seller: sellerOf(option('plugin_shop', {})) },
      );
      return new Response(new Uint8Array(file), {
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename="faktury-${from}-${to}.epp"`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    });
    api.addScreen({
      slug: 'office',
      label: 'Księgowość i magazyn',
      icon: 'transfer',
      capability: 'manage_plugins',
      group: 'shop',
      actions: {
        check: async () => {
          const books = BOOKS[api.settings().books];
          if (!books) throw new Error('Najpierw wybierz program księgowy w ustawieniach.');
          await books.check(settings());
          return t('Połączenie działa: {name}.', { name: books.name });
        },
        read: async () => {
          const found = await lists(api.settings());
          await setOption('shop_office_choice', { ...chosen(), lists: found });
          return 'Listy z BaseLinkera pobrane.';
        },
        choose: async (form) => {
          const pick = (name: string): string => String(form.get(name) ?? '').slice(0, 40);
          await setOption('shop_office_choice', {
            ...chosen(),
            base_status: pick('status'),
            base_cancel: pick('cancel'),
            base_inventory: pick('inventory'),
            base_warehouse: pick('warehouse'),
            base_source: pick('source'),
          });
          await sinceOf(TARGET);
          const fresh = pick('inventory') ? await matchItems(settings()) : 0;
          return t('Zapisane. Nowo połączone produkty: {count}.', { count: fresh });
        },
        retry: async () => t('Ponawiamy: {count}.', { count: await retryLinks(TARGETS) }),
        older: async (form) => {
          const day = String(form.get('day') ?? '');
          const target = api.settings().books;
          if (!DAY.test(day) || !BOOKS[target]) throw new Error('Wybierz program księgowy i dzień.');
          await setOption('shop_office_since', { ...option('shop_office_since', {}), [target]: `${day}T00:00:00.000Z` });
          return 'Starsze faktury pójdą w ciągu kilku minut.';
        },
      },
      render: async () => {
        if (!ready())
          return `<div class="panel empty">${t('Najpierw włącz wtyczkę Sklep.')} <a href="/admin/plugins">${t('Wtyczki')}</a></div>`;
        const own = api.settings();
        const picked = chosen();
        const found = picked.lists as Lists | undefined;
        const books = BOOKS[own.books];
        const rows = await all<Link & { name: string | null }>(
          `SELECT l.*, COALESCE(i.number, o.number) AS name FROM {shop_links} l LEFT JOIN {shop_invoices} i ON l.kind = 'invoice' AND i.id = l.ref LEFT JOIN {shop_orders} o ON l.kind IN ('order', 'cancel') AND o.id = l.ref WHERE l.kind IN ('invoice', 'order', 'cancel') AND l.target IN (${TARGETS.map(() => '?').join(', ')}) ORDER BY CASE l.status WHEN 'failed' THEN 0 WHEN 'done' THEN 2 ELSE 1 END, l.id DESC LIMIT 100`,
          ...TARGETS,
        );
        const tied = Number(
          (await get<{ n: number }>("SELECT COUNT(*) AS n FROM {shop_links} WHERE target = ? AND kind = 'item'", TARGET))?.n ?? 0,
        );
        const failed = await failedLinks(TARGETS);
        const select = (name: string, label: string, items: { id: string; name: string }[], value: string): string =>
          `<div><label class="label" for="b_${name}">${label}</label><select id="b_${name}" name="${name}"><option value="">${t('Wybierz')}</option>${items.map((one) => `<option value="${escapeHtml(one.id)}"${one.id === value ? ' selected' : ''}>${escapeHtml(one.name)}</option>`).join('')}</select></div>`;
        const today = new Date().toLocaleDateString('sv-SE', { timeZone: option('timezone') });
        return `${failed ? `<form method="post" class="notice warning">${t('Nie udało się wysłać: {count}.', { count: failed })} <button name="_action" value="retry">${t('Spróbuj ponownie')}</button></form>` : ''}
          <section class="panel"><h2>${t('Program księgowy')}</h2>${books ? `<p>${t('Faktury idą do: {name}.', { name: books.name })}</p><form method="post" class="inline"><button name="_action" value="check">${t('Sprawdź połączenie')}</button></form><form method="post" class="inline"><label class="label" for="o_day">${t('Wyślij też faktury od dnia')}</label><input type="date" id="o_day" name="day" required><button name="_action" value="older">${t('Wyślij')}</button></form>` : `<p class="muted">${t('Wybierz program w ustawieniach wtyczki.')} <a href="/admin/plugins/shop-office">${t('Ustawienia')}</a></p>`}</section>
          <section class="panel"><h2>${t('Plik dla Subiekta, Rewizora i Rachmistrza')}</h2><p class="muted">${t('Plik EPP wczytasz w programie jako komunikację EDI++. Subiekt dostanie faktury z pozycjami, a biuro rachunkowe z podsumowaniem stawek.')}</p><form method="get" action="/pressa/shop-office/epp" class="fields"><div><label class="label" for="e_from">${t('Od')}</label><input type="date" id="e_from" name="from" value="${today.slice(0, 8)}01" required></div><div><label class="label" for="e_to">${t('Do')}</label><input type="date" id="e_to" name="to" value="${today}" required></div><div><label class="label" for="e_for">${t('Dla kogo')}</label><select id="e_for" name="for"><option value="shop">Subiekt</option><option value="office">${t('Rewizor lub Rachmistrz')}</option></select></div><div class="form-foot"><button class="primary">${t('Pobierz plik')}</button></div></form></section>
          ${own.base ? `<section class="panel"><h2>BaseLinker</h2><form method="post" class="inline"><button name="_action" value="read">${t('Pobierz listy z BaseLinkera')}</button></form>${found ? `<form method="post"><div class="fields">${select('status', t('Status nowych zamówień'), found.statuses, picked.base_status ?? '')}${select('cancel', t('Status anulowanych zamówień'), found.statuses, picked.base_cancel ?? '')}${select('inventory', t('Katalog produktów'), found.inventories, picked.base_inventory ?? '')}${select('warehouse', t('Magazyn'), found.warehouses, picked.base_warehouse ?? '')}${found.sources?.length ? select('source', t('Źródło zamówień'), found.sources, picked.base_source ?? '') : ''}</div><div class="form-foot"><button name="_action" value="choose" class="primary">${t('Zapisz')}</button></div></form><p class="muted">${t('Połączone produkty: {count}.', { count: tied })}</p>` : `<p class="muted">${t('Pobierz listy, a potem wybierz status, katalog i magazyn.')}</p>`}</section>` : ''}
          ${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Dokument')}</th><th>${t('Dokąd')}</th><th>${t('Stan')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${escapeHtml(row.name ?? String(row.ref))}${row.kind === 'cancel' ? `<br><small class="muted">${t('Anulowanie')}</small>` : ''}</td><td>${escapeHtml(NAMES[row.target])}</td><td>${escapeHtml(LINK_STATUS[row.status])}${row.note ? `<br><small class="muted">${escapeHtml(row.note)}</small>` : ''}</td><td class="num">${formatDate(row.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
      },
    });
  },
} satisfies Plugin;
