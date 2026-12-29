import { all } from '@/core/db';
import { t } from '@/core/i18n';
import { formatDate } from '@/core/posts';
import { isActive, type Plugin } from '@/core/plugins';
import { escapeHtml } from '@/core/util';
import { can } from '@/core/users';
import { findCase, type Case } from '../shop/cases';
import { itemFrom } from '../shop/hand';
import { failedLinks, LINK_STATUS, queue, retryLinks, type Link } from '../shop/links';
import type { Order } from '../shop/orders';
import * as allegro from './allegro';
import * as amazon from './amazon';
import { MARKET, tieByHand, type MarketName } from './market';
import { offersHtml } from './offers';
import { bringReturns, refundReturn, sendBills, sendRefusals } from './returns';

const TARGETS = Object.keys(MARKET) as MarketName[];

export default {
  slug: 'shop-markets',
  name: 'Sklep: Allegro i Amazon',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Zamówienia z Allegro i Amazon trafiają do sklepu, a wszystkie miejsca sprzedają z jednego stanu magazynowego.',
  needs: {
    network: [
      'allegro.pl',
      'api.allegro.pl',
      'allegro.pl.allegrosandbox.pl',
      'api.allegro.pl.allegrosandbox.pl',
      'api.amazon.com',
      'sellingpartnerapi-eu.amazon.com',
      'sandbox.sellingpartnerapi-eu.amazon.com',
    ],
    schedule: true,
  },
  liveOnly: true,
  settings: [
    {
      title: 'Wspólny stan',
      help: 'Ofertę łączymy z produktem, gdy ma ten sam kod: sygnaturę w Allegro albo SKU w Amazon.',
      fields: [
        {
          name: 'reserve',
          label: 'Zostaw w sklepie sztuk',
          type: 'number',
          default: 0,
          min: 0,
          max: 1000,
          help: 'O tyle mniej pokażemy na Allegro i Amazon. Chroni przed sprzedaniem tej samej sztuki w dwóch miejscach naraz.',
        },
      ],
    },
    {
      title: 'Allegro',
      help: 'Załóż aplikację na apps.developer.allegro.pl, rodzaj: działająca bez przeglądarki. Potem połącz konto na ekranie Allegro i Amazon.',
      fields: [
        { name: 'allegro', label: 'Sprzedawaj na Allegro', type: 'toggle' },
        { name: 'allegro_id', label: 'Client ID', type: 'text', when: { field: 'allegro', is: ['1'] } },
        { name: 'allegro_secret', label: 'Client Secret', type: 'secret', when: { field: 'allegro', is: ['1'] } },
        {
          name: 'allegro_renew',
          label: 'Wznawiaj oferty, gdy towar wróci',
          type: 'toggle',
          default: true,
          when: { field: 'allegro', is: ['1'] },
        },
        {
          name: 'allegro_bills',
          label: 'Dodawaj faktury do zamówień na Allegro',
          type: 'toggle',
          help: 'Dotyczy faktur i korekt wystawionych po włączeniu. Te dla KSeF pójdą, gdy dostaną numer.',
          when: { field: 'allegro', is: ['1'] },
        },
        { name: 'allegro_test', label: 'Środowisko testowe Allegro', type: 'toggle', when: { field: 'allegro', is: ['1'] } },
      ],
    },
    {
      title: 'Amazon',
      help: 'Potrzebne jest konto profesjonalne i własna aplikacja w Seller Central, w menu Aplikacje i usługi. Aby widzieć adresy kupujących, poproś tam o rolę do wysyłki zamówień.',
      fields: [
        { name: 'amazon', label: 'Sprzedawaj na Amazon', type: 'toggle' },
        { name: 'amazon_id', label: 'Client ID', type: 'text', when: { field: 'amazon', is: ['1'] } },
        { name: 'amazon_secret', label: 'Client Secret', type: 'secret', when: { field: 'amazon', is: ['1'] } },
        { name: 'amazon_refresh', label: 'Refresh Token', type: 'secret', when: { field: 'amazon', is: ['1'] } },
        { name: 'amazon_seller', label: 'Identyfikator sprzedawcy', type: 'text', when: { field: 'amazon', is: ['1'] } },
        {
          name: 'amazon_places',
          label: 'Rynki',
          type: 'checkbox',
          default: ['A1C3SOZRARQ6R3'],
          options: amazon.PLACES,
          when: { field: 'amazon', is: ['1'] },
        },
        { name: 'amazon_test', label: 'Środowisko testowe Amazon', type: 'toggle', when: { field: 'amazon', is: ['1'] } },
      ],
    },
  ],
  tables: {
    offers: {
      columns: { market: 'text', offer: 'text', name: 'text', code: 'text', item_id: 'int' },
      index: ['market'],
    },
  },
  options: ['shop_markets_allegro', 'shop_markets_amazon'],
  register(api) {
    const works = (name: MarketName): boolean =>
      isActive('shop') && !!api.settings()[name] && (name === 'allegro' ? allegro.isJoined() : amazon.isJoined(api.settings()));
    // Orders come first, so the numbers told afterwards count them in.
    const round = async (market: typeof allegro | typeof amazon): Promise<number> =>
      (await market.bringOrders(api.settings())) + (await market.sendStock(api.settings())) + (await market.sendParcels(api.settings()));
    api
      .schedule('allegro', 'Zamówienia i stany: Allegro', () => round(allegro))
      .everyMinute()
      .when(() => works('allegro'));
    api
      .schedule('amazon', 'Zamówienia i stany: Amazon', () => round(amazon))
      .everyMinutes(5)
      .when(() => works('amazon'));
    api
      .schedule('allegro-offers', 'Łączenie ofert Allegro', () => allegro.bringOffers(api.settings()))
      .hourlyAt(35)
      .when(() => works('allegro'));
    api
      .schedule(
        'allegro-returns',
        'Zwroty i faktury: Allegro',
        async () =>
          (await bringReturns(api.settings())) +
          (await sendRefusals(api.settings())) +
          (api.settings().allegro_bills ? await sendBills(api.settings()) : 0),
      )
      .everyMinutes(10)
      .when(() => works('allegro'));
    api.addAction('shop:case' as `${string}:${string}`, async (item: Case) => {
      if (item.data.market?.name === MARKET.allegro && item.status === 'rejected' && !item.data.market.refused)
        await queue('allegro', 'no', item.id, { outside_id: item.data.market.id });
    });
    api.addFilter(
      'shop:case-tools' as `${string}:${string}`,
      ((html: string, item: Case, order: Order) => {
        if (item.data.market?.name !== MARKET.allegro || item.status === 'rejected') return html;
        if (item.data.market.refunded) return `${html}<section class="panel"><h2>Allegro</h2><p>${t('Pieniądze są oddane.')}</p></section>`;
        return `${html}<form method="post" action="/admin/x/shop-markets/markets" class="panel"><h2>Allegro</h2><p class="muted">${t('Allegro odda kupującemu pieniądze za zgłoszone sztuki.')}</p><input type="hidden" name="case" value="${item.id}">${order.shipping_total ? `<p><label class="check"><input type="checkbox" name="delivery" value="1"> ${t('Oddaj też koszt dostawy')}</label></p>` : ''}<button name="_action" value="refund" data-confirm-text="${t('Oddać pieniądze kupującemu?')}">${t('Oddaj pieniądze na Allegro')}</button></form>`;
      }) as never,
    );
    api
      .schedule('amazon-offers', 'Łączenie ofert Amazon', () => amazon.bringOffers(api.settings()))
      .dailyAt('03:40')
      .when(() => works('amazon'));
    api
      .schedule('join', 'Zgoda na połączenie z Allegro', () => allegro.finishJoin(api.settings()))
      .everyMinute()
      .when(() => isActive('shop') && !!allegro.keysOf().device);
    api.addScreen({
      slug: 'markets',
      label: 'Allegro i Amazon',
      icon: 'globe',
      capability: 'manage_plugins',
      group: 'shop',
      actions: {
        join: async () => {
          await allegro.join(api.settings());
          return 'Otwórz stronę Allegro i potwierdź połączenie.';
        },
        joined: async () => {
          if (!(await allegro.finishJoin(api.settings())))
            throw new Error('Allegro jeszcze nie ma Twojej zgody. Potwierdź ją i sprawdź ponownie.');
          return 'Konto Allegro połączone.';
        },
        offers: async (form) => {
          const name = String(form.get('market')) as MarketName;
          if (!works(name)) throw new Error('Najpierw połącz konto.');
          return t('Nowo połączone oferty: {count}.', { count: await (name === 'allegro' ? allegro : amazon).bringOffers(api.settings()) });
        },
        check: async () => {
          await amazon.check(api.settings());
          return t('Połączenie działa: {name}.', { name: 'Amazon' });
        },
        refund: async (form, { user }) => {
          const item = await findCase(Number(form.get('case')));
          if (!item) throw new Error('Nie ma takiego zgłoszenia.');
          if (!can(user, 'shop_orders')) throw new Error('Nie masz do tego prawa.');
          if (!works('allegro')) throw new Error('Najpierw połącz konto.');
          const amount = await refundReturn(api.settings(), item, form.get('delivery') === '1', user.id);
          return { text: t('Allegro oddaje kupującemu {amount}.', { amount }), to: `/admin/x/shop/cases?id=${item.id}` };
        },
        tie: async (form) => {
          const item = await itemFrom(String(form.get('item') ?? ''));
          if (!item) throw new Error('Wybierz produkt z listy.');
          await tieByHand(Number(form.get('id')), item);
          return 'Oferta połączona.';
        },
        untie: async (form) => {
          await tieByHand(Number(form.get('id')), 0);
          return 'Oferta odłączona.';
        },
        retry: async () => t('Ponawiamy: {count}.', { count: await retryLinks(TARGETS) }),
      },
      render: async ({ params }) => {
        if (!isActive('shop'))
          return `<div class="panel empty">${t('Najpierw włącz wtyczkę Sklep.')} <a href="/admin/plugins">${t('Wtyczki')}</a></div>`;
        const own = api.settings();
        const keys = allegro.keysOf();
        const failed = await failedLinks(TARGETS);
        const counts = new Map(
          (
            await all<{ target: string; n: number }>(
              "SELECT target, COUNT(*) AS n FROM {shop_links} WHERE kind = 'offer' AND target IN ('allegro', 'amazon') GROUP BY target",
            )
          ).map((row) => [row.target, Number(row.n)]),
        );
        const wrong = await all<Link & { title: string }>(
          "SELECT l.*, p.title FROM {shop_links} l JOIN {shop_items} i ON i.id = l.ref JOIN {posts} p ON p.id = i.post_id WHERE l.kind = 'offer' AND l.target IN ('allegro', 'amazon') AND l.note <> '' ORDER BY l.id LIMIT 50",
        );
        const rows = await all<Link & { number: string | null }>(
          "SELECT l.*, COALESCE(o.number, i.number) AS number FROM {shop_links} l LEFT JOIN {shop_orders} o ON l.kind IN ('in', 'sent', 'off') AND o.id = l.ref LEFT JOIN {shop_invoices} i ON l.kind = 'bill' AND i.id = l.ref WHERE l.target IN ('allegro', 'amazon') AND l.kind IN ('in', 'sent', 'off', 'bill', 'no') AND (l.status <> 'done' OR (l.kind = 'in' AND l.ref > 0)) ORDER BY CASE l.status WHEN 'failed' THEN 0 WHEN 'done' THEN 2 ELSE 1 END, l.id DESC LIMIT 100",
        );
        const setup = `<p class="muted">${t('Włącz i wpisz klucze w ustawieniach wtyczki.')} <a href="/admin/plugins/shop-markets">${t('Ustawienia')}</a></p>`;
        const offers = (name: MarketName): string =>
          `<p>${t('Konto połączone.')} ${t('Połączone oferty: {count}.', { count: counts.get(name) ?? 0 })}</p><form method="post" class="inline"><input type="hidden" name="market" value="${name}"><button name="_action" value="offers">${t('Połącz oferty teraz')}</button>${name === 'amazon' ? ` <button name="_action" value="check">${t('Sprawdź połączenie')}</button>` : ''}</form>`;
        const lost = keys.lost && !allegro.isJoined();
        const waiting = keys.device && Date.now() < (keys.ends ?? 0);
        const labels = {
          in: t('Zamówienie'),
          sent: t('Informacja o wysyłce'),
          off: t('Anulowanie'),
          bill: t('Faktura'),
          no: t('Odmowa zwrotu'),
        } as Record<string, string>;
        return `${lost ? `<p class="notice error">${t('{name} zakończyło połączenie ze sklepem. Zamówienia i stany nie są przekazywane, dopóki nie połączysz konta jeszcze raz.', { name: 'Allegro' })}</p>` : ''}${failed ? `<form method="post" class="notice warning">${t('Nie udało się wysłać: {count}.', { count: failed })} <button name="_action" value="retry">${t('Spróbuj ponownie')}</button></form>` : ''}
          <section class="panel"><h2>Allegro</h2>${!own.allegro ? setup : allegro.isJoined() && !waiting ? offers('allegro') : waiting ? `<p>${t('Potwierdź połączenie na stronie Allegro. Kod: {code}', { code: escapeHtml(keys.code ?? '') })}</p><form method="post" class="inline"><a class="button primary" href="${escapeHtml(keys.link ?? '')}" target="_blank" rel="noopener">${t('Otwórz Allegro')}</a> <button name="_action" value="joined">${t('Potwierdzone, sprawdź')}</button></form>` : `<form method="post"><button name="_action" value="join" class="primary">${t('Połącz konto')}</button></form>`}</section>
          <section class="panel"><h2>Amazon</h2>${own.amazon && amazon.isJoined(own) ? offers('amazon') : setup}</section>
          ${await offersHtml(params)}
          ${wrong.length ? `<h2>${t('Stany, których nie udało się przekazać')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Gdzie')}</th><th>${t('Powód')}</th></tr></thead><tbody>${wrong.map((row) => `<tr><td>${escapeHtml(row.title)}</td><td>${escapeHtml(`${MARKET[row.target as MarketName]} ${row.outside_id}`)}</td><td>${escapeHtml(row.note)}</td></tr>`).join('')}</tbody></table></div>` : ''}
          ${rows.length ? `<h2>${t('Zamówienia')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Zamówienie')}</th><th>${t('Gdzie')}</th><th>${t('Stan')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${row.number ? `<a href="/admin/x/shop/${row.kind === 'bill' ? 'invoices' : 'orders'}?id=${row.ref}">${escapeHtml(row.number)}</a>` : escapeHtml(row.outside_id)}${row.kind === 'in' ? '' : `<br><small class="muted">${labels[row.kind]}</small>`}</td><td>${escapeHtml(MARKET[row.target as MarketName])}</td><td>${row.kind === 'in' && row.status === 'done' ? t('Przyjęte') : escapeHtml(LINK_STATUS[row.status])}${row.note ? `<br><small class="muted">${escapeHtml(row.note)}</small>` : ''}</td><td class="num">${formatDate(row.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
      },
    });
  },
} satisfies Plugin;
