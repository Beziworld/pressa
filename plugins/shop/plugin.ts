import { createHash } from 'node:crypto';
import { judge, visitorKey } from '@/core/antispam';
import { all, count, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { isLanguage, labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import { plainPage } from '@/core/plain-page';
import { sendMail } from '@/core/mail';
import { findMedia, timedUrl } from '@/core/media';
import { option, setOption } from '@/core/options';
import { doAction } from '@/core/hooks';
import { isActive, type Plugin, type RequestContext } from '@/core/plugins';
import { secret, type Field } from '@/core/fields';
import { findPost, meta, permalink, savePost, type Post } from '@/core/posts';
import { resolve } from '@/core/query';
import { contentHtml, siteUrl } from '@/core/render';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { addScreens } from './admin';
import { addTools } from './tools';
import { addFirmScreens } from './admin-firms';
import { addWorkScreens, reportSheet } from './admin-work';
import { addFirmRoutes, firmHtml, quickHtml } from './firm-pages';
import { orderAgain, remindTransfers } from './again';
import { askConsent, clientOf, creditLeft, currentClient, meetClient, needsConsent, remindDebts } from './firms';
import { remindCarts, resumeCart } from './reminders';
import { addInvoiceScreen, invoiceSheet } from './admin-invoices';
import { addParcelScreen } from './admin-parcels';
import { labelsOf } from './many';
import { changeCart, MOST, openCart, pruneCarts, putInto } from './cart';
import { offerOf, originOf, shownItems, syncProduct, today, trackPrices, TYPE, type Item } from './catalog';
import { isNip, toCents } from './money';
import {
  CodeGone,
  announceOrder,
  announceStatus,
  boxOf,
  findOrder,
  finishEmpty,
  fits,
  linesOf,
  orderByToken,
  orderUrl,
  paymentsFor,
  placeOrder,
  recentOrders,
  shipped,
  shippingsFor,
  shippingRate,
  SoldOut,
  type Address,
  type Order,
  type OrderData,
  type Payment,
} from './orders';
import { casePhoto, draftCase, dropCasePhotos, findCase, sendCase, storeCasePhotos, WANTS, watchCases, type CaseKind } from './cases';
import { isPhoto, photosFrom } from './photos';
import { cleanCode, quoteCart } from './discounts';
import { findGoods, ordersSheet } from './hand';
import { gatewayOf } from './gateways';
import { durabilityOf, durabilitySvg, noticePicture } from './guarantee';
import { canInvoice, findInvoice, issueFor, mayOpen } from './invoices';
import { FEEDS, feed, type Feed } from './feeds';
import { isDay } from './reports';
import { filtersHtml, isProductList, narrow, paramsOf, readChosen, withoutSecret } from './filters';
import { addReview, askForReviews, orderOfKey, readPhoto, reviewsOn } from './reviews';
import { EVERY, lineKey, pruneCustomFiles, questionsOf, rhythmsOf, readAnswers, readCustomFile, type Answer } from './custom';
import { settlePoints } from './loyalty';
import { balanceHtml, deliverVouchers, dropVouchers, findVoucher, sendGifts, usable } from './vouchers';
import { expireLots, soonExpired } from './lots';
import { amountUnder, linesUnder, RATES_NOW, rateUnder, taxingOf } from './taxes';
import { shownProduct, tellWatchers, watchItem } from './wishes';
import { findParcel, followParcels, labelOf, pruneLabels } from './parcels';
import { findPoint, refreshPoints, searchPoints } from './points';
import { certificateDays, handOver, isOffline, receiptOf, signIn, tokenDays, workKsef } from './ksef';
import { expireUnpaid, onlinePayments, refreshPayments, refreshRefunds, refreshWays, settle, startPayment } from './payments';
import { addPayoutScreen, bringPayouts } from './payouts';
import { addStockScreens } from './admin-stock';
import { countingSheet, findCounting } from './counting';
import { stockSheet, tierSheet } from './sheets';
import { TABLES } from './tables';
import { pruneTiers } from './tiers';
import { growVariants } from './variants';
import { addSubscriptions, promiseOf, subscribe } from './subscriptions';
import {
  cardHtml,
  cartHtml,
  checkoutHtml,
  countriesOf,
  extraFields,
  caseLink,
  caseOfLink,
  filesOf,
  granted,
  grantFor,
  listHtml,
  pageOf,
  afterProduct,
  compareHtml,
  productHtml,
  promised,
  wishesHtml,
  withdrawHtml,
} from './pages';
import css from './shop.css?raw';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const ON = (name: string): { field: string; is: string[] } => ({ field: `${name}_mode`, is: ['test', 'live'] });
const RATE = labels({ 23: '23%', 8: '8%', 5: '5%', 0: '0%', zw: 'Zwolniony z VAT' });

export default {
  slug: 'shop',
  name: 'Sklep',
  version: '1.9.0',
  author: 'Beziworld Custom Development',
  description: 'Produkty z wariantami i stanami, koszyk, kasa na jednej stronie i zamówienia. Ostatniej sztuki nikt nie kupi dwa razy.',
  needs: {
    mail: true,
    schedule: true,
    network: [
      'api.stripe.com',
      'secure.payu.com',
      'secure.snd.payu.com',
      'secure.przelewy24.pl',
      'api.tpay.com',
      'openapi.sandbox.tpay.com',
      'sandbox.przelewy24.pl',
      'api.ksef.mf.gov.pl',
      'api-demo.ksef.mf.gov.pl',
      'api-test.ksef.mf.gov.pl',
      'api-shipx-pl.easypack24.net',
      'sandbox-api-shipx-pl.easypack24.net',
      'dpdservices.dpd.com.pl',
      'dpdservicesdemo.dpd.com.pl',
      'dhl24.com.pl',
      'sandbox.dhl24.com.pl',
      'api.orlenpaczka.pl',
      'api-test.orlenpaczka.pl',
      'e-nadawca.api.poczta-polska.pl',
      'int-e-nadawca.api.poczta-polska.pl',
      'wl-api.mf.gov.pl',
      'ec.europa.eu',
    ],
  },
  tables: TABLES,
  settings: [
    {
      title: 'Strony',
      help: 'Koszyk i kasę utworzyliśmy przy włączeniu wtyczki. Możesz je przenieść i dopisać do nich własny tekst.',
      fields: [
        { name: 'cart_page', label: 'Koszyk', type: 'post', postType: 'page' },
        { name: 'checkout_page', label: 'Zamówienie', type: 'post', postType: 'page' },
        {
          name: 'terms_page',
          label: 'Regulamin',
          type: 'post',
          postType: 'page',
          help: 'Klient go akceptuje, a przy zamówieniu zostaje jego wersja. Treść wysyłamy razem z potwierdzeniem.',
        },
        { name: 'privacy_page', label: 'Polityka prywatności', type: 'post', postType: 'page' },
        {
          name: 'guarantee',
          label: 'Informacja o prawnym obowiązku zgodności towaru z umową',
          type: 'select',
          default: 'on',
          options: { on: 'Pokazuj przy produkcie i w zamówieniu', off: 'Nie pokazuj' },
          help: 'Od 27 września 2026 sklepy w Unii pokazują ją konsumentom przed zakupem towaru, na wzorze z rozporządzenia 2025/1960. Wyłącz tylko wtedy, gdy sprzedajesz samym firmom albo pokazujesz ją w inny sposób.',
        },
        { name: 'wish_page', label: 'Lista życzeń', type: 'post', postType: 'page' },
        { name: 'compare_page', label: 'Porównanie produktów', type: 'post', postType: 'page' },
        {
          name: 'withdraw_page',
          label: 'Odstąpienie i reklamacje',
          type: 'post',
          postType: 'page',
          help: 'Link do niej jest na dole każdej strony, bo prawo wymaga łatwego dostępu.',
        },
        { name: 'notify', label: 'Powiadomienia o zamówieniach', type: 'email', help: 'Puste: adres administracyjny.' },
      ],
    },
    {
      title: 'Dostawa',
      fields: [
        {
          name: 'countries',
          label: 'Kraje dostawy',
          type: 'text',
          default: 'PL',
          placeholder: 'PL, DE, CZ',
          help: 'Dwuliterowe kody, po przecinku.',
        },
        {
          name: 'shipping',
          label: 'Sposoby dostawy',
          type: 'repeater',
          button: 'Dodaj sposób',
          fields: [
            { name: 'name', label: 'Nazwa', type: 'text', required: true, placeholder: 'Kurier' },
            {
              name: 'kind',
              label: 'Rodzaj',
              type: 'select',
              required: true,
              default: 'courier',
              options: { courier: 'Przesyłka do drzwi', point: 'Automat paczkowy lub punkt', pickup: 'Odbiór osobisty' },
            },
            {
              name: 'carrier',
              label: 'Przewoźnik',
              type: 'select',
              default: '',
              options: { '': 'Inny', inpost: 'InPost', dpd: 'DPD', dhl: 'DHL', orlen: 'ORLEN Paczka', post: 'Pocztex' },
              when: { field: 'kind', is: ['courier', 'point'] },
            },
            {
              name: 'places',
              label: 'Punkty odbioru',
              type: 'textarea',
              placeholder: 'Sklep w centrum; Długa 5, Warszawa',
              help: 'Jeden w wierszu: nazwa, średnik i adres. Pusty: jeden punkt, bez wyboru.',
              when: { field: 'kind', is: ['pickup'] },
            },
            { name: 'price', label: 'Cena (zł)', type: 'text', placeholder: '14,99' },
            { name: 'free_from', label: 'Bezpłatnie od kwoty (zł)', type: 'text' },
            {
              name: 'weights',
              label: 'Cena zależna od wagi',
              type: 'textarea',
              placeholder: '2000 = 14,99\n10000 = 21,99',
              help: 'W każdym wierszu największa waga w gramach i cena. Zastępuje cenę powyżej, a cięższej paczki tak nie wyślesz.',
            },
            {
              name: 'sizes',
              label: 'Cena zależna od wymiarów',
              type: 'textarea',
              placeholder: '64 x 38 x 8 = 12,99\n64 x 38 x 19 = 14,99',
              help: 'W każdym wierszu największa paczka w centymetrach i cena, od najmniejszej. Działa, gdy wszystkie produkty w koszyku mają wpisane wymiary.',
            },
            {
              name: 'parcel',
              label: 'Rozmiar automatu',
              type: 'select',
              default: 'S',
              options: { S: 'S', M: 'M', L: 'L' },
              help: 'Od tego zaczniesz przy nadawaniu.',
              when: { field: 'kind', is: ['point'] },
            },
            { name: 'days_from', label: 'Dostawa od (dni robocze)', type: 'number', min: 0, max: 60 },
            {
              name: 'days_to',
              label: 'Dostawa do (dni robocze)',
              type: 'number',
              min: 0,
              max: 60,
              help: 'Klient zobaczy dzień dostawy. Puste: nie pokazujemy.',
            },
            { name: 'countries', label: 'Tylko do krajów', type: 'text', placeholder: 'PL', help: 'Puste: do wszystkich.' },
            { name: 'about', label: 'Opis', type: 'text', placeholder: '1-2 dni robocze' },
            { name: 'cod', label: 'Można zapłacić przy odbiorze', type: 'toggle' },
          ],
        },
      ],
    },
    {
      title: 'Magazyny',
      help: 'Potrzebne, gdy towar leży w kilku miejscach. Sztuki rozłożysz na ekranie Magazyn, przy produkcie. Najpierw sprzedajemy to, co ma najbliższą datę ważności, potem według kolejności miejsc.',
      fields: [
        {
          name: 'depots',
          label: 'Miejsca',
          type: 'repeater',
          button: 'Dodaj miejsce',
          fields: [{ name: 'name', label: 'Nazwa', type: 'text', required: true, placeholder: 'Magazyn główny' }],
        },
        { name: 'expiry_days', label: 'Ostrzegaj przed końcem ważności (dni)', type: 'number', default: 30, min: 0, max: 365 },
      ],
    },
    {
      title: 'Nadawanie paczek',
      help: 'Połącz przewoźników, z którymi masz umowę. Etykietę wydrukujesz z zamówienia, a stan przesyłki sprawdzimy sami. Zacznij od środowiska testowego.',
      fields: [
        { name: 'cutoff', label: 'Zamówienia do godziny wysyłamy tego samego dnia', type: 'number', default: 12, min: 0, max: 24 },
        { name: 'packing_days', label: 'Dni robocze na przygotowanie', type: 'number', default: 0, min: 0, max: 60 },
        { name: 'sender_name', label: 'Nadawca, imię i nazwisko', type: 'text' },
        { name: 'sender_phone', label: 'Telefon nadawcy', type: 'text' },
        { name: 'sender_email', label: 'E-mail nadawcy', type: 'email', help: 'Pusty: adres administracyjny.' },
        { name: 'sender_street', label: 'Ulica i numer nadawcy', type: 'text', help: 'Puste: adres sprzedawcy z ustawień faktur.' },
        { name: 'sender_city', label: 'Kod i miejscowość nadawcy', type: 'text', placeholder: '00-001 Warszawa' },
        {
          name: 'label_size',
          label: 'Etykiety',
          type: 'select',
          default: 'A6',
          options: { A6: 'Drukarka etykiet (A6)', A4: 'Zwykła drukarka (A4)' },
        },
        ...[
          ['inpost', 'InPost'],
          ['dpd', 'DPD'],
          ['dhl', 'DHL'],
          ['orlen', 'ORLEN Paczka'],
          ['post', 'Pocztex'],
        ].map(([name, label]): Field => ({
          name: `${name}_mode`,
          label,
          type: 'select',
          default: '',
          options: { '': 'Niepołączony', test: 'Środowisko testowe', live: 'Produkcja' },
        })),
        { name: 'inpost_org', label: 'InPost: ID organizacji', type: 'text', when: ON('inpost') },
        {
          name: 'inpost_token',
          label: 'InPost: token ShipX',
          type: 'secret',
          help: 'Z Managera Paczek: Moje konto, API.',
          when: ON('inpost'),
        },
        {
          name: 'inpost_sending',
          label: 'InPost: jak nadajesz',
          type: 'select',
          default: 'dispatch_order',
          options: { dispatch_order: 'Kurier odbiera', parcel_locker: 'W paczkomacie', pok: 'W punkcie' },
          when: ON('inpost'),
        },
        {
          name: 'inpost_dropoff',
          label: 'InPost: kod miejsca nadania',
          type: 'text',
          help: 'Gdy nadajesz w paczkomacie albo punkcie.',
          when: ON('inpost'),
        },
        { name: 'dpd_login', label: 'DPD: login', type: 'text', when: ON('dpd') },
        { name: 'dpd_password', label: 'DPD: hasło', type: 'secret', when: ON('dpd') },
        { name: 'dpd_fid', label: 'DPD: numer klienta (FID)', type: 'text', when: ON('dpd') },
        { name: 'dhl_login', label: 'DHL24: login', type: 'text', when: ON('dhl') },
        { name: 'dhl_password', label: 'DHL24: hasło', type: 'secret', when: ON('dhl') },
        {
          name: 'dpd_points',
          label: 'DPD: klucz do listy punktów Pickup',
          type: 'secret',
          when: ON('dpd'),
          help: 'Poproś o niego opiekuna w DPD. Potrzebny tylko do dostawy do punktów.',
        },
        { name: 'dhl_account', label: 'DHL24: numer SAP', type: 'text', when: ON('dhl') },
        { name: 'orlen_partner', label: 'ORLEN Paczka: PartnerID', type: 'text', when: ON('orlen') },
        { name: 'orlen_key', label: 'ORLEN Paczka: PartnerKey', type: 'secret', when: ON('orlen') },
        { name: 'post_login', label: 'Elektroniczny Nadawca: login', type: 'text', when: ON('post') },
        { name: 'post_password', label: 'Elektroniczny Nadawca: hasło', type: 'secret', when: ON('post') },
        { name: 'post_office', label: 'Elektroniczny Nadawca: numer urzędu nadania', type: 'text', when: ON('post') },
        { name: 'cod_account', label: 'Konto do pobrań Poczty', type: 'text', when: ON('post') },
      ],
    },
    {
      title: 'Płatności',
      fields: [
        { name: 'transfer', label: 'Przelew tradycyjny', type: 'toggle', default: true },
        {
          name: 'account',
          label: 'Dane do przelewu',
          type: 'textarea',
          placeholder: 'Nazwa firmy\nPL00 0000 0000 0000 0000 0000 0000',
          when: { field: 'transfer', is: ['1'] },
          help: 'Bez nich przelew się nie pokaże.',
        },
        {
          name: 'transfer_days',
          label: 'Na wpłatę czekamy (dni)',
          type: 'number',
          default: 7,
          min: 1,
          max: 60,
          when: { field: 'transfer', is: ['1'] },
          help: 'Po tym czasie zamówienie się anuluje, a produkty wrócą na stan.',
        },
        {
          name: 'transfer_remind',
          label: 'Przypomnij o przelewie na tyle dni przed anulowaniem',
          type: 'number',
          default: 2,
          min: 0,
          max: 30,
          when: { field: 'transfer', is: ['1'] },
          help: 'Klient dostanie jedną wiadomość z danymi do przelewu. Zero wyłącza przypomnienie.',
        },
        { name: 'p24', label: 'Przelewy24', type: 'toggle', help: 'BLIK, szybkie przelewy i karty.' },
        { name: 'p24_merchant', label: 'Przelewy24: ID sprzedawcy', type: 'text', when: { field: 'p24', is: ['1'] } },
        {
          name: 'p24_pos',
          label: 'Przelewy24: ID sklepu',
          type: 'text',
          when: { field: 'p24', is: ['1'] },
          help: 'Puste: takie samo jak ID sprzedawcy.',
        },
        { name: 'p24_crc', label: 'Przelewy24: klucz CRC', type: 'secret', when: { field: 'p24', is: ['1'] } },
        {
          name: 'p24_reports',
          label: 'Przelewy24: klucz do raportów',
          type: 'secret',
          when: { field: 'p24', is: ['1'] },
          help: 'Klucze są w panelu Przelewy24, w danych API sklepu. Dodaj tam też adres IP swojego serwera.',
        },
        { name: 'p24_sandbox', label: 'Przelewy24: środowisko testowe', type: 'toggle', when: { field: 'p24', is: ['1'] } },
        { name: 'payu', label: 'PayU', type: 'toggle', help: 'BLIK, szybkie przelewy i karty.' },
        { name: 'payu_pos', label: 'PayU: ID punktu płatności (pos_id)', type: 'text', when: { field: 'payu', is: ['1'] } },
        { name: 'payu_second', label: 'PayU: drugi klucz (MD5)', type: 'secret', when: { field: 'payu', is: ['1'] } },
        { name: 'payu_client', label: 'PayU: client_id', type: 'text', when: { field: 'payu', is: ['1'] } },
        { name: 'payu_secret', label: 'PayU: client_secret', type: 'secret', when: { field: 'payu', is: ['1'] } },
        { name: 'payu_sandbox', label: 'PayU: środowisko testowe', type: 'toggle', when: { field: 'payu', is: ['1'] } },
        { name: 'tpay', label: 'Tpay', type: 'toggle', help: 'BLIK, szybkie przelewy, karty i portfele w telefonie.' },
        { name: 'tpay_client', label: 'Tpay: Client ID', type: 'text', when: { field: 'tpay', is: ['1'] } },
        { name: 'tpay_secret', label: 'Tpay: Secret', type: 'secret', when: { field: 'tpay', is: ['1'] } },
        {
          name: 'tpay_code',
          label: 'Tpay: kod bezpieczeństwa',
          type: 'secret',
          when: { field: 'tpay', is: ['1'] },
          help: 'Client ID i Secret są w panelu Tpay przy kluczach do Open API, a kod bezpieczeństwa w ustawieniach powiadomień.',
        },
        { name: 'tpay_sandbox', label: 'Tpay: środowisko testowe', type: 'toggle', when: { field: 'tpay', is: ['1'] } },
        { name: 'stripe', label: 'Stripe', type: 'toggle', help: 'Karty, BLIK, Apple Pay i Google Pay. Metody włączysz w panelu Stripe.' },
        {
          name: 'stripe_key',
          label: 'Stripe: klucz tajny',
          type: 'secret',
          when: { field: 'stripe', is: ['1'] },
          help: 'Zaczyna się od sk_live_ albo sk_test_.',
        },
        {
          name: 'stripe_hook',
          label: 'Stripe: sekret webhooka',
          type: 'secret',
          when: { field: 'stripe', is: ['1'] },
          help: 'W panelu Stripe dodaj webhook na adres swojej witryny z końcówką /pressa/shop/notify?by=stripe i zdarzenia checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, refund.updated i refund.failed.',
        },
        { name: 'cod', label: 'Płatność przy odbiorze', type: 'toggle' },
        { name: 'cod_fee', label: 'Dopłata za płatność przy odbiorze (zł)', type: 'text', when: { field: 'cod', is: ['1'] } },
      ],
    },
    {
      title: 'Raty i płatność odroczona',
      fields: [
        {
          name: 'pay_later',
          label: 'Pokazuj raty i płatność odroczoną',
          type: 'toggle',
          help: 'Pokażemy to, co masz włączone w PayU lub Przelewy24, gdy kwota zamówienia się w tym mieści. Metody ze Stripe klient zobaczy na jego stronie. Lista odświeża się co godzinę i po zapisaniu ustawień.',
        },
      ],
    },
    {
      title: 'Rabaty',
      help: 'Promocja bez kodu działa sama. Gdy pasuje kilka takich, liczy się najkorzystniejsza dla klienta, a kod obniża to, co zostało.',
      fields: [
        {
          name: 'promos',
          label: 'Promocje',
          type: 'repeater',
          button: 'Dodaj promocję',
          fields: [
            { name: 'name', label: 'Nazwa dla klienta', type: 'text', required: true, placeholder: 'Zimowa wyprzedaż' },
            { name: 'code', label: 'Kod', type: 'text', placeholder: 'ZIMA10', help: 'Pusty: bez kodu.' },
            {
              name: 'kind',
              label: 'Rodzaj',
              type: 'select',
              required: true,
              default: 'percent',
              options: { percent: 'Procent', amount: 'Kwota (zł)', shipping: 'Dostawa gratis', cheapest: 'Co któraś sztuka gratis' },
            },
            {
              name: 'value',
              label: 'Wartość',
              type: 'text',
              placeholder: '10',
              help: 'Procent, kwota albo liczba sztuk: 3 znaczy „kup dwie, trzecia gratis”. Gratis jest najtańsza.',
              when: { field: 'kind', is: ['percent', 'amount', 'cheapest'] },
            },
            { name: 'min', label: 'Od kwoty (zł)', type: 'text' },
            { name: 'category', label: 'Tylko z kategorii', type: 'term', taxonomy: 'product_category' },
            {
              name: 'products',
              label: 'Tylko te produkty',
              type: 'relationship',
              postType: TYPE,
              help: 'Puste: wszystkie.',
            },
            { name: 'from', label: 'Od dnia', type: 'date' },
            { name: 'to', label: 'Do dnia', type: 'date' },
            { name: 'limit', label: 'Ile razy można użyć kodu', type: 'number', min: 0, help: 'Puste lub 0: bez limitu.' },
            {
              name: 'limit_each',
              label: 'Ile razy może go użyć jeden klient',
              type: 'number',
              min: 0,
              help: 'Liczymy po adresie e-mail i koncie. Puste lub 0: bez limitu.',
            },
          ],
        },
      ],
    },
    {
      title: 'Opinie',
      help: 'Opinię z linku w wiadomości do zamówienia oznaczamy „Kupione w tym sklepie”. Prawo wymaga informacji, skąd są opinie, więc pokazujemy ją nad nimi.',
      fields: [
        {
          name: 'reviews',
          label: 'Kto może dodać opinię',
          type: 'select',
          default: 'buyers',
          options: { buyers: 'Tylko kupujący', all: 'Każdy', off: 'Nikt, wyłącz opinie' },
        },
        {
          name: 'review_ask',
          label: 'Proś o opinię po doręczeniu',
          type: 'toggle',
          help: 'Jedna wiadomość do zakończonego zamówienia. Napisz o tym w polityce prywatności.',
          when: { field: 'reviews', is: ['buyers', 'all'] },
        },
        {
          name: 'review_days',
          label: 'Po ilu dniach',
          type: 'number',
          default: 7,
          min: 1,
          max: 60,
          when: { field: 'review_ask', is: ['1'] },
        },
      ],
    },
    {
      title: 'Niedokończone zamówienia',
      fields: [
        {
          name: 'remind',
          label: 'Przypominaj o koszyku',
          type: 'toggle',
          help: 'Tylko osobom, które w kasie zaznaczą, że tego chcą. Jedna wiadomość.',
        },
        {
          name: 'remind_hours',
          label: 'Po ilu godzinach',
          type: 'number',
          default: 4,
          min: 1,
          max: 72,
          when: { field: 'remind', is: ['1'] },
        },
      ],
    },
    {
      title: 'Porównywarki cen',
      help: 'Pliki dla Google Merchant Center, katalogu Meta (ten sam co dla Google) i Ceneo. Zawierają wszystko, co jest w sprzedaży, bez produktów dla zalogowanych i pełnoletnich.',
      fields: [
        {
          name: 'feeds',
          label: 'Udostępniaj pliki',
          type: 'checkbox',
          options: { google: 'Google i Meta: /pressa/shop/feed?for=google', ceneo: 'Ceneo: /pressa/shop/feed?for=ceneo' },
        },
      ],
    },
    {
      title: 'Firmy i hurt',
      help: 'Firmy, osoby i cenniki prowadzisz na ekranie Firmy. Klient z konta firmy widzi jej ceny po zalogowaniu.',
      fields: [
        {
          name: 'groups',
          label: 'Grupy cenowe',
          type: 'repeater',
          button: 'Dodaj grupę',
          fields: [
            {
              name: 'key',
              label: 'Skrót',
              type: 'text',
              required: true,
              placeholder: 'hurt',
              help: 'Nie zmieniaj go później, bo po nim poznajemy grupę.',
            },
            { name: 'name', label: 'Nazwa', type: 'text', required: true, placeholder: 'Hurtownie' },
            { name: 'percent', label: 'Taniej o (%)', type: 'text', placeholder: '15' },
            { name: 'net', label: 'Pokazuj ceny netto', type: 'toggle' },
          ],
        },
        {
          name: 'quotes',
          label: 'Przyjmuj prośby o wycenę',
          type: 'toggle',
          help: 'W koszyku pojawi się formularz. Odpowiesz własnymi cenami, a klient zamówi z linku.',
        },
        {
          name: 'nip_lookup',
          label: 'Uzupełniaj dane firmy z NIP',
          type: 'toggle',
          default: true,
          help: 'Z białej listy Ministerstwa Finansów i unijnego rejestru VIES. Miejscowość z kodu pocztowego bierzemy z listy GeoNames, którą sklep ma u siebie.',
        },
        { name: 'firm_page', label: 'Zamówienia firmy', type: 'post', postType: 'page' },
      ],
    },
    {
      title: 'Karty podarunkowe i punkty',
      help: 'Kartę sprzedajesz jako produkt rodzaju „Karta podarunkowa” albo tworzysz ręcznie. VAT rozliczasz dopiero przy zakupie opłaconym kartą.',
      fields: [
        { name: 'vouchers', label: 'Przyjmuj karty podarunkowe', type: 'toggle' },
        {
          name: 'voucher_days',
          label: 'Ile dni ważna jest karta',
          type: 'number',
          default: 365,
          min: 0,
          help: '0: bez terminu.',
          when: { field: 'vouchers', is: ['1'] },
        },
        {
          name: 'loyalty',
          label: 'Punkty za zakupy',
          type: 'toggle',
          help: 'Dla klientów z kontem. Punkty dopisujemy do zakończonego zamówienia.',
        },
        { name: 'loyalty_earn', label: 'Punktów za każdy wydany złoty', type: 'text', default: '1', when: { field: 'loyalty', is: ['1'] } },
        {
          name: 'loyalty_value',
          label: 'Wartość jednego punktu (zł)',
          type: 'text',
          default: '0,01',
          when: { field: 'loyalty', is: ['1'] },
        },
      ],
    },
    {
      title: 'Zwroty i reklamacje',
      fields: [
        {
          name: 'withdraw_days',
          label: 'Dni na odstąpienie od umowy',
          type: 'number',
          default: 14,
          min: 14,
          max: 365,
          help: 'Prawo daje klientowi 14. Późniejsze zgłoszenia też przyjmiemy, ale oznaczymy je.',
        },
        { name: 'returns', label: 'Przyjmuję zwroty także po tym terminie', type: 'toggle' },
      ],
    },
    {
      title: 'Faktury',
      help: 'Numery nadajemy po kolei, bez luk. Wystawionej faktury nie da się zmienić ani usunąć, można ją tylko skorygować.',
      fields: [
        {
          name: 'invoices',
          label: 'Wystawiaj automatycznie',
          type: 'select',
          default: 'off',
          options: {
            off: 'Nie, wystawię ręcznie',
            companies: 'Faktury dla firm',
            receipts: 'Faktury dla firm, innym potwierdzenie sprzedaży',
            all: 'Faktury dla wszystkich',
          },
        },
        {
          name: 'invoice_when',
          label: 'Kiedy',
          type: 'select',
          default: 'sent',
          options: { sent: 'Po wysłaniu zamówienia', paid: 'Po zapłacie' },
          when: { field: 'invoices', is: ['companies', 'receipts', 'all'] },
        },
        { name: 'seller_name', label: 'Nazwa sprzedawcy', type: 'text' },
        { name: 'seller_nip', label: 'NIP sprzedawcy', type: 'text' },
        { name: 'seller_street', label: 'Ulica i numer', type: 'text' },
        { name: 'seller_city', label: 'Kod pocztowy i miejscowość', type: 'text', placeholder: '00-001 Warszawa' },
        {
          name: 'oss',
          label: 'Jestem w procedurze OSS',
          type: 'toggle',
          help: 'Klienci prywatni z innych krajów Unii zapłacą VAT według stawki swojego kraju. Cena brutto się nie zmieni.',
        },
        {
          name: 'oss_rates',
          label: 'Stawki VAT w krajach Unii',
          type: 'textarea',
          default: RATES_NOW,
          help: 'Kraj = stawka podstawowa. Trzy liczby po średniku zastąpią nasze 23, 8 i 5%. Stawki się zmieniają, więc sprawdź je z księgowością przed włączeniem.',
          when: { field: 'oss', is: ['1'] },
        },
        {
          name: 'wdt',
          label: 'Sprzedaję firmom w Unii bez VAT (WDT)',
          type: 'toggle',
          help: 'Tylko gdy masz numer VAT-UE. Numer kupującego sprawdzamy w VIES przy każdym zamówieniu, a bez potwierdzenia doliczamy VAT.',
        },
        { name: 'seller_exempt', label: 'Sklep zwolniony z VAT', type: 'toggle', help: 'Wszystkie pozycje, także dostawa, będą bez VAT.' },
        {
          name: 'exemption',
          label: 'Podstawa zwolnienia z VAT',
          type: 'text',
          placeholder: 'art. 113 ust. 1 i 9 ustawy o VAT',
          help: 'Potrzebna, gdy sprzedajesz coś ze stawką „zwolniony”.',
        },
        {
          name: 'number_invoice',
          label: 'Wzór numeru faktury',
          type: 'text',
          placeholder: 'FV/{nr}/{rok}',
          help: 'Musi zawierać {nr} i {rok}. Z {miesiac} numery zaczynają się co miesiąc od nowa.',
        },
        { name: 'number_correction', label: 'Wzór numeru korekty', type: 'text', placeholder: 'KOR/{nr}/{rok}' },
        { name: 'number_proforma', label: 'Wzór numeru proformy', type: 'text', placeholder: 'PRO/{nr}/{rok}' },
        { name: 'number_receipt', label: 'Wzór numeru potwierdzenia', type: 'text', placeholder: 'PS/{nr}/{rok}' },
        { name: 'invoice_note', label: 'Uwagi na dokumentach', type: 'textarea' },
      ],
    },
    {
      title: 'KSeF',
      help: 'Faktury dla firm trafiają do KSeF same, a klient dostaje je po nadaniu numeru. Zacznij od środowiska testowego i nie podawaj w nim prawdziwych danych.',
      fields: [
        {
          name: 'ksef',
          label: 'Środowisko',
          type: 'select',
          default: 'off',
          options: { off: 'Wyłączone', test: 'Testowe', demo: 'Demo', prod: 'Produkcyjne' },
        },
        {
          name: 'ksef_outside',
          label: 'Faktury wysyła do KSeF inny program',
          type: 'toggle',
          help: 'Zaznacz, a panel przestanie przypominać o wyłączonym KSeF.',
          when: { field: 'ksef', is: ['off'] },
        },
        {
          name: 'ksef_by',
          label: 'Logowanie',
          type: 'select',
          default: 'token',
          options: { token: 'Token KSeF', certificate: 'Certyfikat KSeF' },
          when: { field: 'ksef', is: ['test', 'demo', 'prod'] },
        },
        {
          name: 'ksef_token',
          label: 'Token KSeF',
          type: 'secret',
          help: 'Z prawem do wystawiania i przeglądania faktur.',
          when: { field: 'ksef_by', is: ['token'] },
        },
        {
          name: 'ksef_cert',
          label: 'Certyfikat',
          type: 'textarea',
          placeholder: '-----BEGIN CERTIFICATE-----',
          when: { field: 'ksef_by', is: ['certificate'] },
        },
        {
          name: 'ksef_key',
          label: 'Klucz prywatny certyfikatu',
          type: 'secret',
          help: 'Cała treść pliku, z wierszami BEGIN i END.',
          when: { field: 'ksef_by', is: ['certificate'] },
        },
        { name: 'ksef_password', label: 'Hasło klucza', type: 'secret', when: { field: 'ksef_by', is: ['certificate'] } },
        {
          name: 'ksef_offline_cert',
          label: 'Certyfikat do faktur offline',
          type: 'textarea',
          placeholder: '-----BEGIN CERTIFICATE-----',
          help: 'Certyfikat KSeF typu Offline. Z nim klient dostanie fakturę z dwoma kodami także wtedy, gdy KSeF nie odpowiada. Bez niego poczeka na numer.',
          when: { field: 'ksef', is: ['test', 'demo', 'prod'] },
        },
        {
          name: 'ksef_offline_key',
          label: 'Klucz certyfikatu do faktur offline',
          type: 'secret',
          help: 'Cała treść pliku, z wierszami BEGIN i END.',
          when: { field: 'ksef', is: ['test', 'demo', 'prod'] },
        },
        {
          name: 'ksef_offline_password',
          label: 'Hasło klucza do faktur offline',
          type: 'secret',
          when: { field: 'ksef', is: ['test', 'demo', 'prod'] },
        },
        {
          name: 'ksef_people',
          label: 'Wysyłaj też faktury dla osób prywatnych',
          type: 'toggle',
          help: 'Prawo tego nie wymaga.',
          when: { field: 'ksef', is: ['test', 'demo', 'prod'] },
        },
      ],
    },
    {
      title: 'Kasa',
      fields: [
        {
          name: 'extra',
          label: 'Własne pola',
          type: 'repeater',
          button: 'Dodaj pole',
          fields: [
            { name: 'label', label: 'Etykieta', type: 'text', required: true },
            {
              name: 'type',
              label: 'Rodzaj',
              type: 'select',
              required: true,
              default: 'text',
              options: { text: 'Krótki tekst', textarea: 'Dłuższy tekst', select: 'Lista wyboru', checkbox: 'Pole do zaznaczenia' },
            },
            { name: 'options', label: 'Opcje', type: 'textarea', help: 'Jedna w wierszu.', when: { field: 'type', is: ['select'] } },
            { name: 'required', label: 'Wymagane', type: 'toggle' },
          ],
        },
      ],
    },
    {
      title: 'Wiadomości do klienta',
      help: 'Puste: nasza treść. Numer zamówienia jest w temacie.',
      fields: [
        { name: 'text_paid', label: 'Po otrzymaniu płatności', type: 'textarea' },
        { name: 'text_packing', label: 'Gdy pakujemy', type: 'textarea', help: 'Puste: nie piszemy.' },
        { name: 'text_sent', label: 'Po wysłaniu', type: 'textarea' },
        { name: 'text_done', label: 'Po zakończeniu', type: 'textarea', help: 'Puste: nie piszemy.' },
        { name: 'text_cancelled', label: 'Po anulowaniu', type: 'textarea' },
        { name: 'text_refunded', label: 'Po zwrocie pieniędzy', type: 'textarea' },
      ],
    },
  ],
  register(api) {
    const settings = api.settings;
    api.addType({
      name: TYPE,
      label: t('Produkty'),
      singular: t('Produkt'),
      slug: 'produkt',
      archive: true,
      supports: ['editor', 'excerpt', 'thumbnail', 'revisions'],
      taxonomies: ['product_category'],
      group: 'shop',
    });
    api.addTaxonomy({
      name: 'product_category',
      label: t('Kategorie produktów'),
      singular: t('Kategoria produktów'),
      slug: 'kategoria-produktow',
      hierarchical: true,
    });
    // Two products with one code would be mixed up at packing and in the feeds of comparison sites.
    api.addFilter('post.copy', (values, post) => {
      if (post.type !== 'product') return values;
      const { shop_sku: _sku, shop_ean: _ean, ...rest } = values;
      const variants = rest.shop_variants;
      return Array.isArray(variants) ? { ...rest, shop_variants: variants.map((row) => ({ ...row, sku: '', ean: '' })) } : rest;
    });
    api.addCapability({ name: 'shop_orders', label: 'Zamówienia', help: 'Dane klientów i zmiana stanu zamówień.' });
    api.addCapability({ name: 'shop_invoices', label: 'Faktury', help: 'Wystawianie, korekty i pobieranie dokumentów sprzedaży.' });
    api.addCapability({ name: 'shop_reports', label: 'Raporty sprzedaży', help: 'Obroty, marża i najczęściej kupowane produkty.' });
    api.addCapability({ name: 'shop_stock', label: 'Magazyn', help: 'Liczba sztuk i jej historia.' });
    api.addPostFields(
      'Sprzedaż',
      [
        {
          name: 'shop_kind',
          label: 'Rodzaj',
          type: 'select',
          required: true,
          default: 'simple',
          options: {
            simple: 'Zwykły produkt',
            variants: 'Z wariantami',
            digital: 'Pliki do pobrania',
            service: 'Usługa',
            bundle: 'Zestaw produktów',
            voucher: 'Karta podarunkowa',
          },
        },
        {
          name: 'shop_bundle',
          label: 'Skład zestawu',
          type: 'repeater',
          button: 'Dodaj produkt',
          max: 30,
          when: { field: 'shop_kind', is: ['bundle'] },
          help: 'Zestawów jest tyle, na ile starczy produktów. Sprzedaż zdejmuje ze stanu każdy z nich.',
          fields: [
            { name: 'product', label: 'Produkt', type: 'post', postType: TYPE, required: true },
            { name: 'variant', label: 'Wariant', type: 'text', help: 'Nazwa, gdy produkt ma warianty.' },
            { name: 'quantity', label: 'Sztuk', type: 'number', default: 1, min: 1 },
          ],
        },
        { name: 'shop_price', label: 'Cena brutto (zł)', type: 'text', placeholder: '49,99', help: 'Bez ceny produktu nie da się kupić.' },
        {
          name: 'shop_sale_price',
          label: 'Cena promocyjna (zł)',
          type: 'text',
          help: 'Najniższą cenę z 30 dni przed obniżką pokażemy sami.',
        },
        { name: 'shop_sale_from', label: 'Promocja od', type: 'date' },
        { name: 'shop_sale_to', label: 'Promocja do', type: 'date', help: 'Ten dzień jeszcze się liczy.' },
        {
          name: 'shop_cost',
          label: 'Koszt zakupu netto (zł)',
          type: 'text',
          inner: true,
          help: 'Widoczny tylko tutaj i w raportach. Z niego liczymy marżę.',
        },
        { name: 'shop_rate', label: 'VAT', type: 'select', required: true, default: '23', options: RATE },
        {
          name: 'shop_tiers',
          label: 'Ceny za ilość',
          type: 'repeater',
          button: 'Dodaj próg',
          max: 20,
          help: 'Od podanej liczby sztuk każda z nich kosztuje mniej. Wpisz cenę za sztukę albo procent zniżki.',
          fields: [
            { name: 'from', label: 'Od ilu sztuk', type: 'number', min: 2, required: true },
            { name: 'price', label: 'Cena za sztukę brutto (zł)', type: 'text' },
            { name: 'percent', label: 'Albo zniżka (%)', type: 'number', min: 0, max: 99, step: 0.01 },
          ],
        },
        {
          name: 'shop_options',
          label: 'Cechy, z których powstaną warianty',
          type: 'repeater',
          inner: true,
          button: 'Dodaj cechę',
          max: 4,
          when: { field: 'shop_kind', is: ['variants'] },
          help: 'Na przykład rozmiar i kolor. Dopłatę dopisz po plusie: XL + 10.',
          fields: [
            { name: 'name', label: 'Cecha', type: 'text', placeholder: 'Rozmiar' },
            { name: 'values', label: 'Wartości po przecinku', type: 'text', required: true, placeholder: 'S, M, L, XL + 10' },
          ],
        },
        {
          name: 'shop_code_start',
          label: 'Początek kodu wariantów',
          type: 'text',
          inner: true,
          when: { field: 'shop_kind', is: ['variants'] },
          help: 'KOSZ da kody KOSZ-S-CZARNY. Puste: warianty bez kodów.',
        },
        {
          name: 'shop_grow',
          label: 'Przy zapisie dopisz brakujące warianty z tych cech',
          type: 'toggle',
          inner: true,
          when: { field: 'shop_kind', is: ['variants'] },
          help: 'Warianty, które już są, zostaną bez zmian. Produkt ma ich najwyżej 100.',
        },
        {
          name: 'shop_variants',
          label: 'Warianty',
          type: 'repeater',
          button: 'Dodaj wariant',
          max: 100,
          when: { field: 'shop_kind', is: ['variants'] },
          help: 'Zmiana nazwy tworzy nowy wariant ze stanem od zera.',
          fields: [
            { name: 'name', label: 'Nazwa', type: 'text', required: true, placeholder: 'Rozmiar M, czarny' },
            { name: 'price', label: 'Cena brutto (zł)', type: 'text', help: 'Pusta: jak produktu.' },
            { name: 'sale_price', label: 'Cena promocyjna (zł)', type: 'text' },
            { name: 'cost', label: 'Koszt netto (zł)', type: 'text', inner: true },
            { name: 'sku', label: 'Kod', type: 'text' },
            { name: 'ean', label: 'EAN', type: 'text' },
            { name: 'weight', label: 'Waga (g)', type: 'number', min: 0 },
            { name: 'image', label: 'Zdjęcie', type: 'image' },
          ],
        },
        { name: 'shop_sku', label: 'Kod', type: 'text', when: { field: 'shop_kind', is: ['simple', 'digital', 'service', 'bundle'] } },
        { name: 'shop_ean', label: 'EAN', type: 'text', when: { field: 'shop_kind', is: ['simple'] } },
        {
          name: 'shop_weight',
          label: 'Waga (g)',
          type: 'number',
          min: 0,
          when: { field: 'shop_kind', is: ['simple', 'variants', 'bundle'] },
        },
        {
          name: 'shop_low_stock',
          label: 'Ostrzegaj, gdy zostanie sztuk',
          type: 'number',
          min: 0,
          default: 0,
          help: 'Liczbę sztuk wpiszesz na ekranie Magazyn.',
        },
        {
          name: 'shop_unit_amount',
          label: 'Zawartość w jednostkach',
          type: 'number',
          min: 0,
          step: 0.001,
          help: 'Na przykład 0,5 przy pół kilograma. Pokażemy cenę za jednostkę.',
        },
        { name: 'shop_unit', label: 'Jednostka', type: 'select', options: { '': '-', kg: 'kg', l: 'l', m: 'm', 'm²': 'm²', szt: 'szt' } },
        {
          name: 'shop_files',
          inner: true,
          label: 'Pliki dla kupującego',
          type: 'repeater',
          button: 'Dodaj plik',
          when: { field: 'shop_kind', is: ['digital'] },
          help: 'W bibliotece ustaw im dostęp tylko z linku, inaczej otworzy je każdy.',
          fields: [
            { name: 'title', label: 'Nazwa', type: 'text' },
            { name: 'file', label: 'Plik', type: 'file', required: true },
          ],
        },
        { name: 'shop_min', label: 'Najmniej sztuk w zamówieniu', type: 'number', min: 0 },
        {
          name: 'shop_step',
          label: 'Sprzedaż po tyle sztuk',
          type: 'number',
          min: 0,
          help: 'Na przykład 6, gdy sprzedajesz w zgrzewkach.',
        },
        {
          name: 'shop_every',
          label: 'Dostawy cykliczne',
          type: 'checkbox',
          options: EVERY,
          help: 'Klient wybierze przy produkcie, jak często ma go dostawać. Kolejne zamówienia składają się same.',
        },
        { name: 'shop_every_off', label: 'Taniej przy dostawach cyklicznych (%)', type: 'number', min: 0, max: 90, default: 0 },
        {
          name: 'shop_custom',
          label: 'Personalizacja',
          type: 'repeater',
          button: 'Dodaj pytanie',
          max: 10,
          help: 'Na przykład tekst graweru albo plik do nadruku. Rzeczy zrobione na życzenie nie podlegają odstąpieniu od umowy.',
          fields: [
            { name: 'label', label: 'Pytanie', type: 'text', required: true, placeholder: 'Tekst graweru' },
            {
              name: 'type',
              label: 'Rodzaj',
              type: 'select',
              required: true,
              default: 'text',
              options: { text: 'Krótki tekst', textarea: 'Dłuższy tekst', select: 'Lista wyboru', file: 'Plik' },
            },
            { name: 'options', label: 'Opcje', type: 'textarea', help: 'Jedna w wierszu.', when: { field: 'type', is: ['select'] } },
            {
              name: 'most',
              label: 'Najwięcej znaków',
              type: 'number',
              min: 1,
              max: 2000,
              when: { field: 'type', is: ['text', 'textarea'] },
            },
            { name: 'price', label: 'Dopłata za sztukę (zł)', type: 'text' },
            { name: 'required', label: 'Wymagane', type: 'toggle' },
          ],
        },
        { name: 'shop_gallery', label: 'Galeria', type: 'gallery' },
        { name: 'shop_video', label: 'Film (YouTube lub Vimeo)', type: 'url' },
        { name: 'shop_brand', label: 'Marka', type: 'text' },
        {
          name: 'shop_related',
          label: 'Produkty powiązane',
          type: 'relationship',
          postType: TYPE,
          help: 'Puste: inne z tej samej kategorii.',
        },
        { name: 'shop_nofeed', label: 'Nie pokazuj w porównywarkach cen', type: 'toggle' },
        {
          name: 'shop_features',
          label: 'Cechy',
          type: 'repeater',
          button: 'Dodaj cechę',
          help: 'Z cech powstają filtry na liście produktów. Kilka wartości oddziel przecinkiem.',
          fields: [
            { name: 'name', label: 'Cecha', type: 'text', placeholder: 'Materiał' },
            { name: 'value', label: 'Wartość', type: 'text', placeholder: 'Bawełna' },
          ],
        },
        { name: 'shop_release', label: 'Przedsprzedaż, wysyłka od', type: 'date' },
        { name: 'shop_members', label: 'Cena tylko dla zalogowanych', type: 'toggle' },
        {
          name: 'shop_secret',
          label: 'Produkt tylko dla zalogowanych',
          type: 'toggle',
          help: 'Inni nie zobaczą go na listach ani pod adresem.',
        },
        { name: 'shop_adult', label: 'Tylko dla pełnoletnich', type: 'toggle' },
        {
          name: 'shop_final',
          label: 'Bez prawa odstąpienia',
          type: 'toggle',
          help: 'Na przykład rzeczy robione na zamówienie albo zapieczętowane ze względów higienicznych. Napisz o tym w opisie.',
        },
        {
          name: 'shop_producer',
          label: 'Producent (GPSR)',
          type: 'textarea',
          placeholder: 'Nazwa, adres pocztowy i e-mail producenta lub osoby odpowiedzialnej w UE',
        },
        { name: 'shop_warnings', label: 'Ostrzeżenia i bezpieczeństwo', type: 'textarea' },
        {
          name: 'shop_durable_years',
          label: 'Gwarancja trwałości producenta (lata)',
          type: 'number',
          min: 3,
          max: 99,
          help: 'Pokaże unijną etykietę GARAN. Wpisz tylko gwarancję producenta, która nic nie kosztuje, obejmuje cały produkt i trwa dłużej niż dwa lata.',
        },
        {
          name: 'shop_durable_brand',
          label: 'Producent na etykiecie',
          type: 'text',
          help: 'Puste: marka produktu.',
        },
        {
          name: 'shop_durable_model',
          label: 'Model na etykiecie',
          type: 'text',
          help: 'Puste: kod produktu (SKU). Bez producenta i modelu etykieta się nie pokaże.',
        },
        {
          name: 'shop_size',
          label: 'Wymiary paczki (cm)',
          type: 'text',
          placeholder: '30 x 20 x 10',
          when: { field: 'shop_kind', is: ['simple', 'variants'] },
        },
      ],
      { types: [TYPE] },
    );
    api.addStrings(() => {
      const own = settings();
      return [
        ...(own.shipping ?? []).flatMap((way: any) => [way.name, way.about]),
        ...extraFields(own).flatMap((field) => [field.label, ...field.options]),
        ...(own.promos ?? []).map((promo: any) => promo.name),
        own.invoice_note,
        own.text_paid,
        own.text_packing,
        own.text_done,
        own.text_sent,
        own.text_cancelled,
        own.text_refunded,
      ].filter(Boolean);
    });
    addScreens(api);
    addTools(api);
    addParcelScreen(api);
    addInvoiceScreen(api);
    addWorkScreens(api);
    addFirmScreens(api);
    addPayoutScreen(api);
    addStockScreens(api);
    addSubscriptions(
      api,
      async (code) => (await pageOf(settings(), 'checkout_page', code))?.path ?? '/',
      (page) => go(page),
    );
    api.addFilter('shop:payments' as `${string}:${string}`, (list: Payment[], own: Record<string, any>) => [
      ...onlinePayments(own, async () => (await pageOf(own, 'checkout_page'))?.path ?? '/'),
      ...list,
      ...(currentClient()?.firm.credit
        ? [
            {
              id: 'credit',
              name: t('Przelew z terminem {days} dni', { days: currentClient()!.firm.days }),
              about: t('Najpierw towar, potem płatność, w ramach limitu firmy.'),
              text: String(own.account ?? ''),
              fee: 0,
              later: true,
              hold: 0,
            } satisfies Payment,
          ]
        : []),
    ]);

    const makePages = async (missing: (name: string) => Promise<boolean>): Promise<void> => {
      const pages = {
        cart_page: [t('Koszyk', {}, mainLanguage()), 'shop-cart'],
        checkout_page: [t('Zamówienie', {}, mainLanguage()), 'shop-checkout'],
        withdraw_page: [t('Odstąpienie od umowy i reklamacje', {}, mainLanguage()), 'shop-withdraw'],
        wish_page: [t('Lista życzeń', {}, mainLanguage()), 'shop-wishes'],
        compare_page: [t('Porównanie produktów', {}, mainLanguage()), 'shop-compare'],
        firm_page: [t('Zamówienia firmy', {}, mainLanguage()), 'shop-firm'],
      } as const;
      for (const [name, [title, block]] of Object.entries(pages)) {
        if (!(await missing(name))) continue;
        const post = await savePost({
          type: 'page',
          status: 'publish',
          title,
          content: `<div class="block-dynamic" data-block="${block}" data-attrs="{}"></div>`,
          comments_open: 0,
          meta: { seo_noindex: true },
        });
        await api.saveSettings({ [name]: post.id });
      }
    };
    api.addAction('plugin.activated', async (slug) => {
      if (slug === 'shop') await makePages(async (name) => !(await findPost(settings()[name])));
    });
    // A shop from before one of these pages existed gets it as well; one the owner has taken away stays away.
    api.addAction('site.ready', () => makePages(async (name) => option<Record<string, any>>('plugin_shop', {})[name] === undefined));
    api.addAction('post.saved', async (post) => {
      await growVariants(post);
      await syncProduct(post);
    });

    api.addBlock({
      name: 'shop-cart',
      label: 'Koszyk sklepu',
      icon: 'inbox',
      category: 'dynamic',
      description: 'Zawartość koszyka kupującego.',
      keywords: 'sklep zakupy',
      fields: [],
      render: () => cartHtml(settings()),
    });
    api.addBlock({
      name: 'shop-checkout',
      label: 'Kasa sklepu',
      icon: 'form',
      category: 'dynamic',
      description: 'Formularz zamówienia i strona po jego złożeniu.',
      keywords: 'sklep zamówienie',
      fields: [],
      render: () => checkoutHtml(settings()),
    });
    api.addBlock({
      name: 'shop-firm',
      label: 'Zamówienia firmy',
      icon: 'user',
      category: 'dynamic',
      description: 'Zamówienia, limit i zgody dla osób z jednej firmy.',
      keywords: 'sklep b2b',
      fields: [],
      render: () => firmHtml(),
    });
    api.addBlock({
      name: 'shop-quick',
      label: 'Szybkie zamówienie',
      icon: 'list',
      category: 'dynamic',
      description: 'Dodawanie do koszyka po kodach, także wklejonych z arkusza.',
      keywords: 'sklep hurt kody',
      fields: [],
      render: () => quickHtml(),
    });
    api.addBlock({
      name: 'shop-wishes',
      label: 'Lista życzeń',
      icon: 'star',
      category: 'dynamic',
      description: 'Produkty odłożone na później.',
      keywords: 'sklep ulubione',
      fields: [],
      render: () => wishesHtml(),
    });
    api.addBlock({
      name: 'shop-compare',
      label: 'Porównanie produktów',
      icon: 'columns',
      category: 'dynamic',
      description: 'Wybrane produkty obok siebie, cecha po cesze.',
      keywords: 'sklep porównywarka',
      fields: [],
      render: () => compareHtml(),
    });
    api.addBlock({
      name: 'shop-withdraw',
      label: 'Odstąpienie i reklamacje',
      icon: 'form',
      category: 'dynamic',
      description: 'Formularz odstąpienia od umowy, zwrotu i reklamacji.',
      keywords: 'sklep zwrot',
      fields: [],
      render: () => withdrawHtml(settings()),
    });
    api.addBlock({
      name: 'shop-balance',
      label: 'Saldo karty podarunkowej',
      icon: 'form',
      category: 'dynamic',
      description: 'Klient wpisuje kod karty i widzi, ile na niej zostało.',
      keywords: 'sklep karta voucher',
      fields: [],
      render: () => (settings().vouchers ? balanceHtml('', false) : ''),
    });
    api.addBlock({
      name: 'shop-products',
      label: 'Produkty',
      icon: 'gallery',
      category: 'dynamic',
      description: 'Najnowsze produkty, także z jednej kategorii.',
      keywords: 'sklep oferta',
      fields: [
        { name: 'count', label: 'Ile produktów', type: 'number', default: 8, min: 1, max: 48 },
        { name: 'category', label: 'Kategoria', type: 'term', taxonomy: 'product_category' },
      ],
      render: (attributes) => listHtml(attributes),
    });
    // The box belongs to the page of the product, not to feeds, the API and other places that print its text.
    api.addFilter(
      'content',
      async (html, post) => {
        const visit = currentVisit();
        if (
          post?.type !== TYPE ||
          !visit ||
          decodeURI(new URL(siteUrl(await permalink(post))).pathname) !== decodeURI(new URL(siteUrl(visit.url.pathname)).pathname)
        )
          return html;
        return `${await productHtml(post, (await pageOf(settings(), 'cart_page'))?.path ?? '/')}${html}${await afterProduct(post)}`;
      },
      50,
    );
    api.addFilter('query.args', (args) => withoutSecret(narrow(args)));
    api.addFilter('sitemap', async (urls) => {
      const hidden = await all<Post>(
        "SELECT p.* FROM {posts} p JOIN {post_meta} m ON m.post_id = p.id WHERE p.type = ? AND m.name = 'shop_secret' AND m.value IN ('true', '1', '\"1\"')",
        TYPE,
      );
      const paths = new Set(await Promise.all(hidden.map((post) => permalink(post))));
      return paths.size ? urls.filter(({ path }) => !paths.has(path)) : urls;
    });
    // Somebody not signed in is led to the sign-in instead of the page.
    api.addFilter('request', async (response, url) => {
      await meetClient();
      if (response || currentVisit()?.user) return response;
      const found = await resolve(url).catch(() => null);
      return found?.post?.type === TYPE && (await meta((await originOf(found.post)).id)).shop_secret
        ? new Response(null, { status: 303, headers: { Location: '/admin/login', 'Cache-Control': 'no-store' } })
        : null;
    });
    api.addFilter('list.before', async (html, query) => html + (await filtersHtml(query)));
    api.addFilter('list.params', (params, query) => {
      const visit = currentVisit();
      return visit && isProductList(query) ? [...params, ...paramsOf(readChosen(visit.url.searchParams))] : params;
    });
    api.addFilter('entry.card', async (html, post) => (post.type === TYPE ? cardHtml(post) : html));
    const isPersonal = async (url: URL): Promise<boolean> => {
      for (const name of ['cart_page', 'checkout_page', 'withdraw_page', 'wish_page', 'compare_page', 'firm_page'] as const) {
        const post = await findPost(settings()[name]);
        if (!post) continue;
        for (const one of [
          post,
          ...(post.translation ? await all<Post>('SELECT * FROM {posts} WHERE translation = ?', post.translation) : []),
        ])
          if (decodeURI(url.pathname) === decodeURI(await permalink(one))) return true;
      }
      return false;
    };
    api.addFilter('cache.page', async (keep, url) => keep && !(await isPersonal(url)));
    api.addFilter('head', (html) => `${html}<style>${css}</style>`);
    api.addFilter('footer', async (html) => {
      const [cart, away] = [await pageOf(settings(), 'cart_page'), await pageOf(settings(), 'withdraw_page')];
      const law = away ? `<p class="shop-law"><a href="${escapeHtml(away.path)}">${escapeHtml(t('Odstąp od umowy tutaj'))}</a></p>` : '';
      return cart
        ? `${html}${law}<a class="shop-badge" data-plugin="shop" href="${escapeHtml(cart.path)}" hidden>${escapeHtml(t('Koszyk'))} <b>0</b></a>`
        : html + law;
    });

    /** Answers with the cookies of the basket and leads back to where the person was. */
    const go = (to: string, cookies: string[] = []): Response => {
      const headers = new Headers({ Location: to, 'Cache-Control': 'no-store' });
      for (const cookie of cookies) headers.append('Set-Cookie', cookie);
      return new Response(null, { status: 303, headers });
    };
    const backTo = ({ request, url }: RequestContext): string => {
      const from = request.headers.get('referer') ?? '';
      return URL.canParse(from) && new URL(from).host === (request.headers.get('host') ?? url.host) ? new URL(from).pathname : '/';
    };
    const codeOf = ({ request }: RequestContext): string => {
      const first = new URL(request.headers.get('referer') || siteUrl('/')).pathname.split('/')[1];
      return isLanguage(first) ? first : mainLanguage();
    };
    api.addRoute('add', async (context) => {
      const { request, user } = context;
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const [item, quantity] = [Number(form.get('item')), Math.trunc(Number(form.get('quantity') ?? 1))];
      const offer = await offerOf(item);
      if (!offer || !(quantity >= 1 && quantity <= MOST) || ((offer.fields.shop_members || offer.fields.shop_secret) && !user))
        return errorResponse(422, { request, title: 'Tego produktu nie da się teraz kupić' });
      let custom: Answer[];
      try {
        custom = await readAnswers(questionsOf(offer.fields), form, rhythmsOf(offer.fields));
      } catch (error) {
        return errorResponse(422, { request, title: t((error as Error).message) });
      }
      const cookies = await changeCart(request, user, (data) => putInto(data, item, quantity, custom));
      if (request.headers.get('accept') === 'application/json') {
        const headers = new Headers({ 'Cache-Control': 'no-store' });
        for (const cookie of cookies) headers.append('Set-Cookie', cookie);
        return Response.json({ ok: true }, { headers });
      }
      return go((await pageOf(settings(), 'cart_page', codeOf(context)))?.path ?? backTo(context), cookies);
    });
    /** The things of an earlier order once more, for whoever has its link or made it with an account. */
    api.addRoute('again', async (context) => {
      const { request, user } = context;
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const byLink = form.has('order') ? await orderByToken(String(form.get('order'))) : null;
      const own = !byLink && user ? await findOrder(Number(form.get('id')) || 0) : null;
      const firm = own?.firm_id ? await clientOf(user!.id) : null;
      const order =
        byLink ??
        (own && (Number(own.user_id) === user!.id || (firm?.member.approver && firm.firm.id === Number(own.firm_id))) ? own : null);
      if (!order) return errorResponse(404, { request });
      let lost = 0;
      const cookies = await changeCart(request, user, async (data) => {
        const result = await orderAgain(data, order, !!user);
        lost = result.lost;
        return result.data;
      });
      const path = (await pageOf(settings(), 'cart_page', codeOf(context)))?.path ?? backTo(context);
      return go(lost ? `${path}${path.includes('?') ? '&' : '?'}again=1` : path, cookies);
    });
    api.addRoute('change', async (context) => {
      const { request, user } = context;
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const [key, quantity] = [
        String(form.get('line')),
        form.get('remove') ? 0 : Math.min(MOST, Math.max(0, Math.trunc(Number(form.get('quantity')) || 0))),
      ];
      return go(
        backTo(context),
        await changeCart(request, user, (data) => ({
          ...data,
          lines: data.lines.map((line) => (lineKey(line) === key ? { ...line, quantity } : line)).filter((line) => line.quantity > 0),
        })),
      );
    });

    api.addRoute('code', async (context) => {
      const { request, user } = context;
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const code = cleanCode(form.get('code'));
      if (form.has('drop')) return go(backTo(context), await changeCart(request, user, (data) => ({ ...data, voucher: undefined })));
      if (settings().vouchers && code.startsWith('KP-')) {
        // Codes are long, and guessing them is slowed down as well.
        const ref = visitorKey('shop-voucher', context.address);
        const tries = await api.records.count('voucher', { ref, since: new Date(Date.now() - 36e5).toISOString() });
        if (!usable(tries < 15 ? await findVoucher(code) : null)) await api.records.add('voucher', {}, ref);
        return go(backTo(context), await changeCart(request, user, (data) => ({ ...data, voucher: tries < 15 ? code : undefined })));
      }
      return go(backTo(context), await changeCart(request, user, (data) => ({ ...data, code })));
    });
    api.addRoute('balance', async (context) => {
      const { request, url } = context;
      const form = request.method === 'POST' ? await request.formData() : null;
      const said = String(form?.get('language') ?? url.searchParams.get('language') ?? '');
      const wanted = cleanCode(form?.get('code') ?? '');
      let blocked = false;
      if (form && settings().vouchers) {
        const ref = visitorKey('shop-voucher', context.address);
        blocked = (await api.records.count('voucher', { ref, since: new Date(Date.now() - 36e5).toISOString() })) >= 15;
        if (!blocked && !(await findVoucher(wanted))) await api.records.add('voucher', {}, ref);
      }
      if (!settings().vouchers) return errorResponse(404, { request });
      return withLanguage(isLanguage(said) ? said : mainLanguage(), true, async () =>
        plainPage(
          t('Saldo karty podarunkowej'),
          `<h1>${escapeHtml(t('Saldo karty podarunkowej'))}</h1>${await balanceHtml(form ? wanted || '-' : '', blocked)}`,
        ),
      );
    });
    api.addRoute('custom', async ({ url, user, request }) => {
      const file = can(user, 'shop_orders') ? readCustomFile(url.searchParams.get('name') ?? '') : null;
      // Sent as a download, because a drawing from a stranger could carry a script.
      return file
        ? new Response(new Uint8Array(file.bytes), {
            headers: {
              'content-type': file.type,
              'content-disposition': `attachment; filename="${url.searchParams.get('name')}"`,
              'cache-control': 'private, no-store',
              'x-content-type-options': 'nosniff',
              'content-security-policy': "default-src 'none'; sandbox",
            },
          })
        : errorResponse(404, { request });
    });
    /** Leads to the page of withdrawals with something in the address. */
    const casePage = async (code: string, values: Record<string, string>): Promise<Response> =>
      go(
        `${(await pageOf(settings(), 'withdraw_page', code))?.path ?? '/'}?${new URLSearchParams(Object.entries(values).filter(([, value]) => value))}`,
      );
    api.addRoute('find', async (context) => {
      const { request, address } = context;
      if (request.method !== 'POST') return go('/');
      const [form, code, ref] = [await request.formData(), codeOf(context), visitorKey('shop-find', address)];
      if ((await api.records.count('find', { ref, since: new Date(Date.now() - 6e5).toISOString() })) >= 10)
        return casePage(code, { problem: 'many' });
      await api.records.add('find', {}, ref);
      const [order] = await all<{ id: number }>(
        'SELECT id FROM {shop_orders} WHERE number = ? AND LOWER(email) = ?',
        String(form.get('number') ?? '').trim(),
        String(form.get('email') ?? '')
          .trim()
          .toLowerCase(),
      );
      return casePage(code, order ? { case: grantFor(Number(order.id)) } : { problem: 'order' });
    });
    api.addRoute('case', async (context) => {
      const { request } = context;
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const read = (name: string, most = 200): string =>
        String(form.get(name) ?? '')
          .trim()
          .slice(0, most);
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      const from = { order: read('order'), case: read('case') };
      const order = from.order ? await orderByToken(from.order) : await findOrder(granted(from.case));
      if (!order || order.status === 'cancelled') return casePage(code, { problem: 'order' });
      const kind = read('kind') as CaseKind;
      if (
        !['withdrawal', 'complaint', ...(settings().returns ? ['return'] : [])].includes(kind) ||
        !read('name') ||
        !EMAIL.test(read('email')) ||
        (kind === 'complaint' && !read('reason', 5000))
      )
        return casePage(code, { ...from, kind, problem: 'data' });
      const pieces = new Map(
        [...form.keys()].filter((name) => /^line_\d+$/.test(name)).map((name) => [Number(name.slice(5)), Number(read(name)) || 0]),
      );
      let photos: string[] = [];
      try {
        photos = kind === 'complaint' ? await storeCasePhotos(photosFrom(form)) : [];
      } catch {
        return casePage(code, { ...from, kind, problem: 'photos' });
      }
      try {
        const id = await draftCase(
          order,
          kind,
          {
            name: read('name'),
            email: read('email').toLowerCase(),
            reason: read('reason', 5000),
            wants: kind === 'complaint' && read('wants') in WANTS ? read('wants') : '',
            language: code,
            pieces,
            ...(photos.length ? { photos } : {}),
          },
          Number(settings().withdraw_days) || 14,
        );
        return casePage(code, { confirm: caseLink(id) });
      } catch {
        dropCasePhotos(photos);
        return casePage(code, { ...from, kind, problem: 'lines' });
      }
    });
    api.addRoute('confirm', async (context) => {
      const { request } = context;
      if (request.method !== 'POST') return go('/');
      const link = String((await request.formData()).get('confirm') ?? '');
      const id = caseOfLink(link);
      if (id) await sendCase(id, '');
      return casePage(codeOf(context), { confirm: link });
    });

    api.addRoute('order', async (context) => {
      const { request, user, address } = context;
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const read = (name: string, most = 200): string => {
        const value = form.get(name);
        return typeof value === 'string' ? value.trim().slice(0, most) : '';
      };
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      return withLanguage(code, true, async () => {
        const page = (await pageOf(settings(), 'checkout_page', code))?.path ?? '/';
        const cart = await openCart(request, user);
        const answers = Object.fromEntries(
          [...form.keys()]
            .filter(
              (name) => !['check', 'stamp', 'work', 'key', 'website_confirm', 'terms', 'digital', 'adult', 'every', 'seen'].includes(name),
            )
            .map((name) => [name, read(name, 2000)]),
        );
        const fail = async (problem: string): Promise<Response> =>
          go(`${page}?problem=1#problem`, await changeCart(request, user, (data) => ({ ...data, form: answers, problem })));
        if (!/^[\w-]{30,60}$/.test(read('key'))) return fail(t('Odśwież stronę i spróbuj ponownie.'));
        const quote = await quoteCart(cart?.data ?? { lines: [] }, settings(), user?.id ?? null);
        const { lines, total } = quote;
        // The order may be there already: the person pressed twice, or the answer got lost on the way.
        const token = createHash('sha256')
          .update(`order:${read('key')}`)
          .digest('base64url');
        if (await orderByToken(token)) return go(orderPath(page, token));
        if (!lines.length) return go(page);
        const verdict = judge('shop', read);
        if (verdict !== 'human') return fail(t('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.'));
        const visitor = visitorKey('shop', address);
        if ((await recentOrders(visitor, 10)) >= 10) return fail(t('Za dużo zamówień naraz. Spróbuj ponownie za kilka minut.'));
        if (lines.some((line) => line.problem)) return go((await pageOf(settings(), 'cart_page', code))?.path ?? page);
        if (Number(read('seen')) !== total)
          return fail(t('Ceny zmieniły się, gdy wypełniasz formularz. Sprawdź podsumowanie i wyślij jeszcze raz.'));

        const country = read('country').toUpperCase();
        if (!countriesOf(settings()).includes(country)) return fail(t('Do tego kraju nie wysyłamy.'));
        const goods = shipped(lines);
        const place = (prefix: string): Address => ({
          name: read(prefix ? 'to_name' : 'name'),
          street: read(`${prefix}street`),
          postcode: read(`${prefix}postcode`, 20),
          city: read(`${prefix}city`),
          country,
        });
        const [home, other] = [place(''), goods && read('other') ? place('to_') : undefined];
        const whole = (one: Address): boolean => !!(one.name && one.street && one.postcode && one.city);
        if (!EMAIL.test(read('email'))) return fail(t('Podaj poprawny adres e-mail.'));
        if (!whole(home) || (other && !whole(other)) || (goods && read('phone', 40).replace(/\D/g, '').length < 7))
          return fail(t('Uzupełnij imię i nazwisko, adres i telefon.'));
        if (country === 'PL' && [home, other].some((one) => one && !/^\d{2}-?\d{3}$/.test(one.postcode)))
          return fail(t('Kod pocztowy ma mieć postać 00-000.'));
        const company = !!read('invoice');
        if (company && (!read('company') || (country === 'PL' && !isNip(read('nip'))))) return fail(t('Podaj nazwę firmy i poprawny NIP.'));

        const weight = lines.reduce((sum, line) => sum + line.item.weight * line.quantity, 0);
        const shipping = goods
          ? (shippingsFor(
              settings().shipping ?? [],
              { total, weight, sides: boxOf(lines), free: quote.freeShipping },
              country,
              toCents,
            ).find((way) => `${way.id}:${way.price}` === read('shipping')) ?? null)
          : null;
        if (goods && !shipping) return fail(t('Wybierz sposób dostawy jeszcze raz, bo jego cena mogła się zmienić.'));
        let point: OrderData['point'];
        if (shipping?.point) {
          const wanted = read(`point_${shipping.id}`, 40);
          const said = shipping.carrier === 'own' ? t('Wybierz punkt odbioru.') : t('Podaj poprawny kod punktu odbioru.');
          if (!wanted) return fail(said);
          // When the list does not answer, a code that looks right is taken, so nobody is kept from buying.
          const found = await findPoint(shipping.carrier, wanted, shipping.places).catch(() =>
            /^[A-Z0-9-]{4,30}$/i.test(wanted)
              ? { carrier: shipping.carrier, code: wanted.toUpperCase(), name: wanted.toUpperCase(), address: '' }
              : null,
          );
          if (!found) return fail(said);
          point = { carrier: found.carrier, code: found.code, name: found.name, address: found.address };
        }
        const days = shipping && promised(settings(), shipping, lines);
        const vat = read('invoice') ? read('nip', 20) : '';
        const taxing = await taxingOf(settings(), country, vat);
        const taxed = linesUnder(taxing, lines, settings());
        const way = shipping && { ...shipping, price: amountUnder(taxing, shipping.price, shippingRate()) };
        const payment = (await paymentsFor(settings(), shipping, toCents)).find((way) => way.id === read('payment'));
        if (!payment) return fail(t('Wybierz sposób płatności, który pasuje do dostawy.'));
        const client = currentClient();
        const worth = Math.max(0, total + (shipping?.price ?? 0) + payment.fee - (quote.voucher?.balance ?? 0));
        if (worth && !fits(payment, worth)) return fail(t('Ten sposób płatności nie obejmuje takiej kwoty. Wybierz inny.'));
        if (payment.id === 'credit' && (!client || (await creditLeft(client.firm)) < worth))
          return fail(t('To zamówienie przekracza limit kupiecki firmy. Wybierz inną płatność.'));
        const held = await needsConsent(client, total + (shipping?.price ?? 0) + payment.fee);
        const own = extraFields(settings()).map((field) => ({
          ...field,
          value: field.type === 'checkbox' ? (read(field.name) ? t('tak') : '') : read(field.name, 2000),
        }));
        const missing = own.find(
          (field) => (field.required && !field.value) || (field.type === 'select' && field.value && !field.options.includes(field.value)),
        );
        if (missing) return fail(t('Uzupełnij pole „{label}”.', { label: t(missing.label) }));

        const at = new Date().toISOString();
        const consents: OrderData['consents'] = [];
        const terms = await pageOf(settings(), 'terms_page', code);
        const versionOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8);
        const agree = (name: string, text: string, version: string): boolean => {
          if (!read(name)) return false;
          consents.push({ text, version, at });
          return true;
        };
        if (terms && !agree('terms', t('Akceptuję regulamin: {title}', { title: terms.post.title }), versionOf(terms.post.content)))
          return fail(t('Zaakceptuj regulamin.'));
        const now = t('Chcę dostać pliki od razu i wiem, że wtedy tracę prawo odstąpienia od umowy.');
        if (lines.some((line) => line.fields.shop_kind === 'digital') && !agree('digital', now, versionOf(now)))
          return fail(t('Potwierdź, że chcesz dostać pliki od razu.'));
        const again = promiseOf(lines, shipping?.price ?? 0);
        if (
          again.length &&
          !agree(
            'every',
            `${t('Zgadzam się na zamówienia cykliczne:')} ${again.join('; ')}. ${t('Zrezygnuję w każdej chwili, bez podania powodu.')}`,
            versionOf(again.join()),
          )
        )
          return fail(t('Potwierdź zamówienia cykliczne.'));
        const grown = t('Mam ukończone 18 lat.');
        if (lines.some((line) => line.fields.shop_adult) && !agree('adult', grown, versionOf(grown)))
          return fail(t('Te produkty sprzedajemy tylko osobom pełnoletnim.'));

        try {
          const {
            order,
            token: secret,
            fresh,
          } = await placeOrder({
            key: read('key'),
            email: read('email').toLowerCase(),
            userId: user?.id ?? null,
            visitor,
            lines: taxed,
            shipping: way,
            payment,
            currency: 'PLN',
            code: quote.code,
            limit: quote.limit,
            each: quote.each,
            voucher: quote.voucher,
            points: quote.pointsUsed,
            firmId: client?.firm.id ?? null,
            held,
            offerId: quote.offer || undefined,
            data: {
              address: home,
              ...(other ? { delivery: other } : {}),
              ...(point ? { point } : {}),
              ...(days ? { expected: days } : {}),
              ...(taxing.kind === 'home' ? {} : { taxing, shippingRate: rateUnder(taxing, shippingRate(), settings()) }),
              phone: read('phone', 40),
              company: company ? read('company') : '',
              nip: company ? read('nip', 20).replace(/[\s-]/g, '') : '',
              note: read('note', 2000),
              language: code,
              shippingName: shipping ? t(shipping.name) : '',
              paymentName: payment.name,
              paymentText: total || shipping?.price ? payment.text : '',
              promos: [
                ...quote.names.map((name) => t(name)),
                ...(quote.pointsUsed ? [t('punkty: {count}', { count: quote.pointsUsed })] : []),
              ],
              extra: own.filter((field) => field.value).map((field) => ({ label: field.label, value: field.value })),
              consents,
            },
          });
          if (again.length && fresh) await subscribe(order, lines, shipping);
          const cookies = await changeCart(request, user, ({ wishes, compare, points }) => ({ lines: [], wishes, compare, points }));
          const target = orderPath(page, secret);
          if (fresh) void tellAll(order, orderUrl(page, secret), terms?.post ?? null).catch((error) => console.error('[shop]', error));
          return go(
            payment.start && order.status === 'new'
              ? await payment.start(order, secret).catch((error) => {
                  console.error('[shop]', error);
                  return target;
                })
              : target,
            cookies,
          );
        } catch (error) {
          if (error instanceof SoldOut || error instanceof CodeGone) return fail(error.message);
          throw error;
        }
      });
    });
    // Operators report here. A forged report gets an answer that says nothing, and one we could not deal with is sent again by them.
    api.addRoute(
      'notify',
      async ({ request, url }) => {
        const gateway = gatewayOf(url.searchParams.get('by') ?? '');
        const refuse = new Response('refused', { status: 400 });
        if (
          request.method !== 'POST' ||
          !gateway?.ready(option('plugin_shop', {})) ||
          Number(request.headers.get('content-length') ?? 0) > 262_144
        )
          return refuse;
        const body = await request.text();
        try {
          const said = await gateway.read(option('plugin_shop', {}), body, request.headers);
          if (!said) return refuse;
          await settle(gateway.id, said);
          return new Response(gateway.thanks ?? 'OK');
        } catch (error) {
          console.error('[shop]', (error as Error).message);
          return new Response('later', { status: 503 });
        }
      },
      { foreign: true },
    );
    api.addRoute('pay', async (context) => {
      const { request } = context;
      if (request.method !== 'POST') return go('/');
      const token = String((await request.formData()).get('order') ?? '');
      const order = await orderByToken(token);
      if (!order) return errorResponse(404, { request });
      return withLanguage(order.data.language || mainLanguage(), true, async () => {
        const back = orderPath((await pageOf(settings(), 'checkout_page', order.data.language || mainLanguage()))?.path ?? '/', token);
        // The money may have come a moment ago, and nobody should pay twice.
        await refreshPayments(order.id);
        if ((await orderByToken(token))!.status !== 'new') return go(back);
        try {
          return go(await startPayment(order, siteUrl(back)));
        } catch (error) {
          console.error('[shop]', (error as Error).message);
          return go(`${back}&failed=1`);
        }
      });
    });
    const orderPath = (page: string, token: string): string => `${page}?order=${token}`;
    async function tellAll(order: Order, link: string, terms: Post | null): Promise<void> {
      // The customer has to get the terms on something lasting, and a message is that.
      await announceOrder(order, link, terms ? `<hr><h2>${escapeHtml(terms.title)}</h2>${await contentHtml(terms)}` : '');
    }
    /** Writes once, when a sale takes the number of pieces across the line set for the product. */
    async function warnLow(order: Order): Promise<void> {
      const rows = await all<Item & { title: string; sold: number }>(
        'SELECT i.*, p.title, (SELECT -SUM(m.change_by) FROM {shop_moves} m WHERE m.order_id = ? AND m.item_id = i.id) AS sold FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id WHERE i.id IN (SELECT item_id FROM {shop_moves} WHERE order_id = ?) AND i.stock IS NOT NULL AND i.low_stock > 0 AND i.stock <= i.low_stock',
        order.id,
        order.id,
      );
      const crossed = rows.filter((item) => item.stock! + Number(item.sold) > item.low_stock);
      if (crossed.length)
        await doAction(
          'shop:low',
          crossed.map((item) => ({
            item: Number(item.id),
            product: Number(item.post_id),
            title: item.title,
            variant: item.name,
            sku: item.sku,
            stock: Number(item.stock),
            low: Number(item.low_stock),
          })),
        );
      const to = settings().notify || option('admin_email');
      if (!crossed.length || !to) return;
      const say = (text: string): string => escapeHtml(t(text, {}, mainLanguage()));
      await sendMail({
        to,
        subject: t('Kończą się produkty', {}, mainLanguage()),
        html: `<ul>${crossed.map((item) => `<li>${escapeHtml([item.title, item.name].filter(Boolean).join(', '))}: ${item.stock}</li>`).join('')}</ul><p><a href="${siteUrl('/admin/x/shop/stock?low=1')}">${say('Otwórz magazyn')}</a></p>`,
      }).catch((error) => console.error('[shop]', error.message));
    }
    api.addAction('shop:status' as `${string}:${string}`, (order: Order, before: string) => {
      if (order.status !== before && !(order.payment === 'cod' && order.status === 'paid'))
        void announceStatus(order).catch((error) => console.error('[shop]', error));
    });
    api.addRoute('file', async ({ request, url }) => {
      const order = await orderByToken(url.searchParams.get('order') ?? '');
      const wanted = Number(url.searchParams.get('file'));
      if (!order?.paid_at || ['cancelled', 'refunded'].includes(order.status)) return errorResponse(404, { request });
      const file = (await filesOf((await linesOf(order.id)).map((line) => line.post_id))).find((item) => item.id === wanted);
      const media = file && (await findMedia(file.id));
      return media ? go(timedUrl(media, new Date(Date.now() + 36e5))) : errorResponse(404, { request });
    });

    api.addAction('shop:status' as `${string}:${string}`, async (order: Order) => {
      if (await issueFor(order)) void workKsef().catch((error) => console.error('[shop]', error));
    });
    api.addAction('shop:order' as `${string}:${string}`, async (order: Order) => {
      if (order.status === 'paid' && order.paid_at && (await issueFor(order)))
        void workKsef().catch((error) => console.error('[shop]', error));
    });
    api.addAction('shop:order' as `${string}:${string}`, (order: Order) => {
      void warnLow(order).catch((error) => console.error('[shop]', error));
    });
    // Goes last, when every plugin that sells something has already heard about the money.
    for (const name of ['shop:order', 'shop:status'])
      api.addAction(name as `${string}:${string}`, (order: Order) => finishEmpty(order), 90);
    api.addRoute('invoice', async ({ request, url, user }) => {
      const id = Number(url.searchParams.get('id')) || 0;
      const invoice = mayOpen(id, url.searchParams.get('mark') ?? '') || can(user, 'shop_invoices') ? await findInvoice(id) : null;
      if (!invoice) return errorResponse(404, { request });
      const as = url.searchParams.get('as');
      const give = (body: string | Uint8Array<ArrayBuffer>, type: string, end: string): Response =>
        new Response(body, {
          headers: {
            'content-type': type,
            'content-disposition': `${end === 'pdf' ? 'inline' : 'attachment'}; filename="${invoice.number.replace(/[^\w-]+/g, '-')}${end === 'upo' ? '-UPO.xml' : `.${end}`}"`,
            'cache-control': 'private, no-store',
            'x-robots-tag': 'noindex',
            'x-content-type-options': 'nosniff',
          },
        });
      if (as === 'xml' && invoice.xml) return give(invoice.xml, 'application/xml; charset=utf-8', 'xml');
      if (as === 'upo' && invoice.ksef_number) {
        const upo =
          invoice.upo ??
          (await signIn(settings())
            .then((token) => receiptOf(invoice, token))
            .catch(() => null));
        if (upo && !invoice.upo) await run('UPDATE {shop_invoices} SET upo = ? WHERE id = ?', upo, id);
        return upo ? give(upo, 'application/xml; charset=utf-8', 'upo') : errorResponse(404, { request });
      }
      // Without a number a picture leaves only as an offline invoice with both codes.
      if (invoice.ksef_status && invoice.ksef_status !== 'done') {
        const leaves = isOffline(invoice) && (await handOver(invoice));
        if (!leaves && !can(user, 'shop_invoices'))
          return plainPage(
            t('Faktura {number}', { number: invoice.number }),
            `<h1>${escapeHtml(t('Faktura {number}', { number: invoice.number }))}</h1><p>${t('Ta faktura czeka na numer w KSeF. Wyślemy Ci ją e-mailem, gdy tylko go dostanie.')}</p>`,
            { status: 409 },
          );
      }
      const { invoicePdf } = await import('./invoice-pdf');
      return give(
        new Uint8Array(await invoicePdf(invoice, invoice.parent_id ? await findInvoice(invoice.parent_id) : null)),
        'application/pdf',
        'pdf',
      );
    });
    api.addRoute('invoices', async ({ request, url, user }) => {
      const month = url.searchParams.get('month') ?? '';
      if (!can(user, 'shop_invoices') || !/^\d{4}-\d{2}$/.test(month)) return errorResponse(404, { request });
      const rows = await all<{ id: number }>(
        "SELECT id FROM {shop_invoices} WHERE kind <> 'proforma' AND issued_on >= ? AND issued_on <= ? ORDER BY issued_on, id",
        `${month}-01`,
        `${month}-31`,
      );
      return new Response(await invoiceSheet(rows.map((row) => Number(row.id))), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="faktury-${month}.csv"`,
          'cache-control': 'private, no-store',
        },
      });
    });
    /** Puts a product on a list of the visitor or takes it off. */
    const listed =
      (name: 'wishes' | 'compare', most: number, page: 'wish_page' | 'compare_page') =>
      async (context: RequestContext): Promise<Response> => {
        const { request, user } = context;
        if (request.method !== 'POST') return go('/');
        const form = await request.formData();
        const product = Number(form.get('product'));
        if (!Number.isInteger(product) || (await findPost(product))?.type !== TYPE) return errorResponse(422, { request });
        const cookies = await changeCart(request, user, (data) => ({
          ...data,
          [name]: form.has('off')
            ? (data[name] ?? []).filter((id) => id !== product)
            : [...(data[name] ?? []).filter((id) => id !== product), product].slice(-most),
        }));
        const target = (await pageOf(settings(), page, codeOf(context)))?.path ?? backTo(context);
        if ((request.headers.get('accept') ?? '').includes('application/json')) {
          const response = Response.json({ url: target });
          for (const cookie of cookies) response.headers.append('Set-Cookie', cookie);
          return response;
        }
        return go(target, cookies);
      };
    api.addRoute('wish', listed('wishes', 100, 'wish_page'));
    api.addRoute('compare', listed('compare', 4, 'compare_page'));
    api.addRoute('watch', async (context) => {
      const { request, address } = context;
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const read = (name: string): string => String(form.get(name) ?? '').trim();
      const ref = visitorKey('shop-watch', address);
      if (
        judge('watch', read) === 'human' &&
        EMAIL.test(read('email')) &&
        (await api.records.count('watch', { ref, since: new Date(Date.now() - 36e5).toISOString() })) < 20
      ) {
        await api.records.add('watch', {}, ref);
        await watchItem(
          Number(read('item')) || 0,
          read('email').toLowerCase().slice(0, 190),
          isLanguage(read('language')) ? read('language') : mainLanguage(),
        );
      }
      // The same answer in every case, so nobody learns who waits for what.
      return go(`${backTo(context)}?watched=1`);
    });
    api.addRoute('review', async (context) => {
      const { request, address } = context;
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const read = (name: string, most = 200): string => {
        const value = form.get(name);
        return typeof value === 'string' ? value.slice(0, most) : '';
      };
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      const [back, key] = [backTo(context), read('review')];
      const again = (problem: string): Response =>
        go(`${back}?${new URLSearchParams({ ...(key ? { review: key } : {}), problem })}#review`);
      const order = orderOfKey(key);
      const ref = visitorKey('shop-review', address);
      if (
        !reviewsOn(settings()) ||
        (!order && judge('review', read) !== 'human') ||
        (await api.records.count('review', { ref, since: new Date(Date.now() - 36e5).toISOString() })) >= 10
      )
        return again('Za dużo prób albo formularz wysłany zbyt szybko. Spróbuj ponownie za chwilę.');
      await api.records.add('review', {}, ref);
      if ((await findPost(Number(read('product'))))?.type !== TYPE) return again('Nie ma takiego produktu.');
      try {
        await withLanguage(code, true, () =>
          addReview({
            postId: Number(read('product')),
            orderId: order,
            author: read('author'),
            email: read('email'),
            rating: Number(read('rating')),
            text: read('text', 6000),
            photos: photosFrom(form),
          }),
        );
      } catch (error) {
        return again((error as Error).message);
      }
      return go(`${back}?reviewed=1#reviews`);
    });
    api.addRoute('guarantee', async ({ url, user, request }) => {
      const headers = { 'x-content-type-options': 'nosniff' };
      if (!url.searchParams.has('product'))
        return new Response(new Uint8Array(await noticePicture(url.searchParams.get('language') ?? '')), {
          headers: { ...headers, 'content-type': 'image/webp', 'cache-control': 'public, max-age=604800' },
        });
      const id = Number(url.searchParams.get('product')) || 0;
      const fields = (await shownProduct(id)) ? await meta(id) : {};
      const durable = durabilityOf(fields, (await shownItems(id, fields))[0]?.sku);
      return durable
        ? new Response(await durabilitySvg(durable, url.searchParams.has('short')), {
            headers: {
              ...headers,
              'content-type': 'image/svg+xml',
              'cache-control': user ? 'private, max-age=60' : 'public, max-age=86400',
              'content-security-policy': "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; sandbox",
            },
          })
        : errorResponse(404, { request });
    });
    api.addRoute('photo', async ({ url, user, request }) => {
      const name = url.searchParams.get('name') ?? '';
      const own = caseOfLink(url.searchParams.get('confirm') ?? '');
      const staff = can(user, 'shop_orders') ? Number(url.searchParams.get('case')) || 0 : 0;
      if (own || staff) {
        const picture = casePhoto(await findCase(own || staff), name);
        return picture
          ? new Response(new Uint8Array(picture), {
              headers: { 'content-type': 'image/webp', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
            })
          : errorResponse(404, { request });
      }
      const bytes =
        isPhoto(name) &&
        (can(user, 'shop_orders') ||
          (await all("SELECT id FROM {shop_reviews} WHERE status = 'approved' AND photos LIKE ?", `%${name}%`)).length)
          ? readPhoto(name)
          : null;
      return bytes
        ? new Response(new Uint8Array(bytes), {
            headers: {
              'content-type': 'image/webp',
              'cache-control': user ? 'private, max-age=60' : 'public, max-age=86400',
              'x-content-type-options': 'nosniff',
            },
          })
        : errorResponse(404, { request });
    });
    api.addRoute('report', async ({ url, user, request }) => {
      const [from, to] = [url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''];
      if (!can(user, 'shop_reports') || ![from, to].every(isDay) || from > to) return errorResponse(404, { request });
      return new Response(await reportSheet(from, to), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="sprzedaz-${from}-${to}.csv"`,
          'cache-control': 'private, no-store',
        },
      });
    });
    const csv = (text: string, name: string): Response =>
      new Response(text, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${name}-${today()}.csv"`,
          'cache-control': 'private, no-store',
        },
      });
    /** The orders of the list as a sheet, with the same filters. */
    api.addRoute('orders.csv', async ({ url, user, request }) =>
      can(user, 'shop_orders') ? csv(await ordersSheet(url.searchParams), 'zamowienia') : errorResponse(404, { request }),
    );
    /** The stock, the prices for groups and for a number of pieces, and the protocol of a counting. */
    api.addRoute('stock.csv', async ({ user, request }) =>
      can(user, 'shop_stock') ? csv(await stockSheet(), 'stan') : errorResponse(404, { request }),
    );
    api.addRoute('tiers.csv', async ({ url, user, request }) =>
      can(user, 'shop_stock')
        ? csv(await tierSheet(settings(), url.searchParams.get('group') ?? '*', url.searchParams.has('all')), 'ceny')
        : errorResponse(404, { request }),
    );
    api.addRoute('counting.csv', async ({ url, user, request }) => {
      const id = Number(url.searchParams.get('id')) || 0;
      return can(user, 'shop_stock') && (await findCounting(id))
        ? csv(await countingSheet(id), 'inwentaryzacja')
        : errorResponse(404, { request });
    });
    /** Things that fit what a person is typing into an order in the panel. */
    api.addRoute('goods', async ({ url, user, request }) =>
      can(user, 'shop_orders')
        ? Response.json(await findGoods(url.searchParams.get('q') ?? ''), { headers: { 'cache-control': 'private, no-store' } })
        : errorResponse(404, { request }),
    );
    /** Labels of many orders in one file. A label the carrier does not give is named in a list inside. */
    api.addRoute('labels', async ({ url, user, request }) => {
      if (!can(user, 'shop_orders')) return errorResponse(404, { request });
      const file = await labelsOf(url.searchParams.getAll('ids[]').map(Number).filter(Number.isInteger).slice(0, 100));
      return file
        ? new Response(new Uint8Array(file), {
            headers: {
              'content-type': 'application/zip',
              'content-disposition': `attachment; filename="etykiety-${today()}.zip"`,
              'cache-control': 'private, no-store',
            },
          })
        : errorResponse(404, { request, title: t('Te zamówienia nie mają jeszcze etykiet.') });
    });
    /** Keeps the address of somebody who wants to be reminded, or forgets it. */
    api.addRoute('remind', async ({ request, user }) => {
      if (request.method !== 'POST' || !settings().remind) return new Response(null, { status: 404 });
      const form = await request.formData();
      const [email, code] = [
        String(form.get('email') ?? '')
          .trim()
          .toLowerCase()
          .slice(0, 190),
        String(form.get('language') ?? ''),
      ];
      if (!(await openCart(request, user))) return new Response(null, { status: 204 });
      await changeCart(request, user, ({ remind, ...data }) =>
        form.has('on') && EMAIL.test(email) ? { ...data, remind: { email, language: isLanguage(code) ? code : mainLanguage() } } : data,
      );
      return new Response(null, { status: 204 });
    });
    api.addRoute('resume', async ({ url }) => {
      const to = url.searchParams.get('to') ?? '/';
      const target = to.startsWith('/') && !to.startsWith('//') && !to.includes('\\') ? to : '/';
      const token = await resumeCart(url.searchParams.get('cart') ?? '');
      return go(
        target,
        token
          ? [`shop_cart=${token}; Path=/; Max-Age=5184000; SameSite=Lax; HttpOnly${siteUrl().startsWith('https:') ? '; Secure' : ''}`]
          : [],
      );
    });
    api
      .schedule('remind', 'Przypomnienia o niedokończonych zamówieniach', () =>
        remindCarts(async (code) => (await pageOf(settings(), 'cart_page', code))?.path ?? '/'),
      )
      .everyMinutes(15);
    api.addRoute('feed', async ({ url, request }) => {
      const kind = url.searchParams.get('for') as Feed;
      if (!FEEDS.includes(kind) || !(settings().feeds ?? []).includes(kind)) return errorResponse(404, { request });
      const parts = feed(kind);
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          pull: async (controller) => {
            const { value, done } = await parts.next();
            if (done) controller.close();
            else controller.enqueue(encoder.encode(value));
          },
        }),
        { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=900' } },
      );
    });
    /** Cards and points follow the state of an order. */
    const settleExtras = async (order: Order): Promise<void> => {
      // A gift to an organisation is outside of VAT like a gift card, but buys nothing and earns no points.
      if (order.data.giving) return;
      if (order.paid_at && ['paid', 'packing', 'sent', 'done'].includes(order.status)) await deliverVouchers(order);
      if (['cancelled', 'refunded'].includes(order.status)) await dropVouchers(order.id);
      await settlePoints(order);
    };
    api.addAction('shop:status' as `${string}:${string}`, settleExtras);
    api.addAction('shop:order' as `${string}:${string}`, settleExtras);
    addFirmRoutes(api, { go, backTo, page: async (name) => (await pageOf(settings(), name))?.path ?? '/' });
    api.addAction('shop:order' as `${string}:${string}`, async (order: Order) => {
      if (order.status === 'held') await askConsent(order);
    });
    /** Whether the shop makes invoices for companies that nothing sends to KSeF. */
    const missesKsef = async (): Promise<boolean> => {
      const all = settings();
      if ((all.ksef ?? 'off') !== 'off' || all.ksef_outside || !canInvoice(all)) return false;
      // The accounting program sends the invoices it gets from the shop.
      if (isActive('shop-office') && option<Record<string, any>>('plugin_shop-office', {}).books) return false;
      return (all.invoices ?? 'off') !== 'off' || !!(await count("SELECT COUNT(*) FROM {shop_invoices} WHERE kind = 'invoice'"));
    };
    let round = 0;
    /** Says what stands between invoices and KSeF: a certificate or a token that ends, or KSeF switched off. */
    const watchKsef = async (): Promise<{ days: number; text: string; subject: string }> => {
      const mine = ++round;
      const [certificate] = certificateDays(settings());
      const token = tokenDays(settings(), option<string>('shop_ksef_token', '') || '');
      const found = [
        ...(certificate && certificate.days <= 30
          ? [
              {
                days: certificate.days,
                title: 'Certyfikat KSeF wymaga wymiany',
                text:
                  certificate.days < 0
                    ? 'Certyfikat KSeF {name} stracił ważność. Pobierz nowy i wklej go w ustawieniach.'
                    : 'Certyfikat KSeF {name} straci ważność za {days} dni. Pobierz nowy i wklej go w ustawieniach.',
                values: { name: certificate.name, days: certificate.days } as Record<string, string | number>,
              },
            ]
          : []),
        // The day is an estimate, so the reminder ends when the token evidently still works.
        ...(token !== null && token <= 30 && token >= -30
          ? [
              {
                days: token,
                title: 'Sprawdź ważność tokena KSeF',
                text:
                  token < 0
                    ? 'Token KSeF mógł stracić ważność. Sprawdź to w Aplikacji Podatnika i w razie potrzeby wklej nowy.'
                    : 'Token KSeF może przestać działać za {days} dni. Sprawdź to w Aplikacji Podatnika i w razie potrzeby wklej nowy.',
                values: (token < 0 ? {} : { days: token }) as Record<string, string | number>,
              },
            ]
          : []),
      ].sort((a, b) => a.days - b.days);
      const [first] = found;
      const off = !first && (await missesKsef());
      const link = { screen: 'settings', label: 'Ustawienia' };
      // Settings saved in the meantime are looked at by a later round.
      if (mine === round)
        api.notice(
          first
            ? { type: first.days < 7 ? 'error' : 'warning', text: first.text, values: first.values, link }
            : off
              ? {
                  type: 'warning',
                  text: 'Od 1 stycznia 2027 faktury dla firm muszą być w KSeF, a sklep ich tam nie wysyła. Włącz KSeF albo zaznacz, że robi to inny program.',
                  link,
                }
              : null,
        );
      return { days: first?.days ?? 999, text: first ? t(first.text, first.values, mainLanguage()) : '', subject: first?.title ?? '' };
    };
    const watchLater = (): void => void watchKsef().catch((error) => console.error('[shop]', error));
    watchLater();
    api.addAction('option.saved', async (name, value, before) => {
      if (name !== 'plugin_shop' && name !== 'plugin_shop-office') return;
      const tokenOf = (all: unknown): string => secret((all as Record<string, any> | null)?.ksef_token ?? '');
      // The same token is encrypted anew at every saving, so what counts is the token itself.
      if (name === 'plugin_shop' && tokenOf(value) && tokenOf(value) !== tokenOf(before)) await setOption('shop_ksef_token', today());
      watchLater();
    });
    api
      .schedule('certificates', 'Sprawdzanie, do kiedy ważny jest certyfikat KSeF', async () => {
        const { days, text, subject } = await watchKsef();
        const to = settings().notify || option('admin_email');
        if (text && to && [30, 14, 7, 1, -1].includes(days))
          await sendMail({
            to,
            subject: t(subject, {}, mainLanguage()),
            html: `<p>${escapeHtml(text)}</p>`,
          }).catch((error) => console.error('[shop]', error.message));
        return text ? 1 : 0;
      })
      .dailyAt('07:00');
    api.schedule('gifts', 'Wysyłanie kart podarunkowych na wybrany dzień', () => sendGifts()).cron('10 7-21 * * *');
    api.schedule('transfers', 'Przypomnienia o przelewach', remindTransfers).hourlyAt(20);
    api.schedule('debts', 'Przypomnienia o terminie płatności firm', remindDebts).dailyAt('09:00');
    api.schedule('lots', 'Zdejmowanie przeterminowanych partii', expireLots).dailyAt('00:20');
    api
      .schedule('expiry', 'Ostrzeżenia o kończącej się ważności', async () => {
        const days = Number(settings().expiry_days ?? 30);
        const lots = days ? await soonExpired(days) : [];
        const to = settings().notify || option('admin_email');
        if (lots.length && to)
          await withLanguage(mainLanguage(), true, () =>
            sendMail({
              to,
              subject: t('Kończy się ważność partii: {count}', { count: lots.length }),
              html: `<ul>${lots.map((lot) => `<li>${escapeHtml([lot.title, lot.name].filter(Boolean).join(', '))}: ${escapeHtml([lot.batch, lot.place].filter(Boolean).join(', '))}, ${lot.quantity}, ${lot.expires_on}</li>`).join('')}</ul>`,
            }),
          ).catch((error) => console.error('[shop]', error.message));
        return lots.length;
      })
      .weeklyOn(1, '08:00');
    api.schedule('custom', 'Usuwanie plików z porzuconych koszyków', pruneCustomFiles).dailyAt('04:50');
    api.schedule('watch', 'Powiadomienia o powrocie produktów', tellWatchers).everyMinutes(5);
    api
      .schedule('reviews', 'Prośby o opinie po doręczeniu', async () => {
        for (const kind of ['watch', 'review', 'voucher', 'lookup'])
          await api.records.prune(kind, new Date(Date.now() - 864e5).toISOString());
        return askForReviews();
      })
      .dailyAt('10:15');
    const looked = new Map<string, { until: number; list: Promise<unknown> }>();
    // One address for two things: a form spends points of the customer, a question asks for points of collection.
    api.addRoute('points', async (context) => {
      const { request, user, url } = context;
      if (request.method === 'POST') {
        const on = (await request.formData()).has('on');
        return go(backTo(context), await changeCart(request, user, (data) => ({ ...data, points: on || undefined })));
      }
      const [by, query] = [url.searchParams.get('by') ?? '', (url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 60)];
      if (!['inpost', 'orlen', 'dpd', 'dhl', 'post'].includes(by) || !(settings().shipping ?? []).some((way: any) => way?.carrier === by))
        return Response.json([], { status: 404 });
      const key = `${by}:${query}`;
      if ((looked.get(key)?.until ?? 0) < Date.now()) {
        if (looked.size > 500) looked.clear();
        const list = searchPoints(by, query);
        looked.set(key, { until: Date.now() + 36e5, list });
        list.catch(() => looked.delete(key));
      }
      try {
        return Response.json(await looked.get(key)!.list, { headers: { 'cache-control': 'public, max-age=3600' } });
      } catch (error) {
        console.error('[shop]', (error as Error).message);
        return Response.json([], { status: 502 });
      }
    });
    api.addRoute('label', async ({ url, user, request }) => {
      const parcel = can(user, 'shop_orders') ? await findParcel(Number(url.searchParams.get('id')) || 0) : null;
      if (!parcel) return errorResponse(404, { request });
      try {
        return new Response(new Uint8Array(await labelOf(parcel)), {
          headers: {
            'content-type': 'application/pdf',
            'content-disposition': `inline; filename="etykieta-${parcel.id}.pdf"`,
            'cache-control': 'private, no-store',
            'x-content-type-options': 'nosniff',
          },
        });
      } catch (error) {
        return errorResponse(422, { request, title: t((error as Error).message) });
      }
    });
    api.schedule('parcels', 'Sprawdzanie, gdzie są przesyłki', () => followParcels()).everyMinutes(15);
    api.schedule('points', 'Pobieranie listy punktów odbioru', () => refreshPoints()).hourly();
    api.schedule('labels', 'Usuwanie starych etykiet', pruneLabels).dailyAt('04:40');
    api.schedule('ksef', 'Wysyłanie faktur do KSeF', () => workKsef(3)).everyMinute();
    api.schedule('expire', 'Anulowanie nieopłaconych zamówień', expireUnpaid).everyMinute();
    api
      .schedule('payments', 'Pytanie operatorów o niezakończone płatności i zwroty', async () => {
        await refreshPayments();
        await refreshRefunds();
      })
      .everyMinutes(10);
    api
      .schedule('ways', 'Pobieranie listy rat i płatności odroczonych', refreshWays)
      .hourlyAt(10)
      .when(() => !!settings().pay_later);
    api.addAction('option.saved', (name) => {
      if (name === 'plugin_shop' && settings().pay_later) void refreshWays().catch((error) => console.error('[shop]', error));
    });
    api.schedule('payouts', 'Porównanie wypłat od operatorów', bringPayouts).dailyAt('06:30');
    api.schedule('prices', 'Zapis cen do informacji o najniższej cenie', () => trackPrices()).everyMinutes(5);
    api
      .schedule('cases', 'Pilnowanie terminów zwrotów i reklamacji', async () => {
        await api.records.prune('find', new Date(Date.now() - 864e5).toISOString());
        return watchCases();
      })
      .dailyAt('07:30');
    api.schedule('carts', 'Usuwanie porzuconych koszyków', pruneCarts).dailyAt('04:30');
    api.schedule('tiers', 'Usuwanie cen produktów, których już nie ma', pruneTiers).dailyAt('04:40');
    // Orders are documents of the shop and have to stay, so they only leave the person's account and basket.
    api.addFilter('personal.export', async (data, email) => ({
      ...data,
      orders: await all('SELECT number, status, total, currency, data, created_at FROM {shop_orders} WHERE LOWER(email) = ?', email),
      reviews: await all('SELECT author, rating, text, created_at FROM {shop_reviews} WHERE LOWER(email) = ?', email),
      invoices: await all(
        'SELECT i.number, i.issued_on, i.total, i.data FROM {shop_invoices} i JOIN {shop_orders} o ON o.id = i.order_id WHERE LOWER(o.email) = ?',
        email,
      ),
    }));
    api.addAction('personal.erase', async (email, removed) => {
      removed((await run('DELETE FROM {shop_carts} WHERE user_id IN (SELECT id FROM {users} WHERE LOWER(email) = ?)', email)).changes);
      removed((await run('DELETE FROM {shop_watch} WHERE LOWER(email) = ?', email)).changes);
      removed((await run('DELETE FROM {shop_subscriptions} WHERE LOWER(email) = ?', email)).changes);
      removed((await run("UPDATE {shop_reviews} SET author = '-', email = '' WHERE LOWER(email) = ?", email)).changes);
    });
  },
} satisfies Plugin;
