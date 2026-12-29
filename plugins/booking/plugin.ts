import { judge, visitorKey } from '@/core/antispam';
import { all, count, now, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { isLanguage, labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import { option } from '@/core/options';
import type { Plugin, RequestContext } from '@/core/plugins';
import { findPost, permalink, savePost, translationOf, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { can } from '@/core/users';
import { currentVisit } from '@/core/visit';
import { isNip } from '../shop/money';
import type { Order } from '../shop/orders';
import { addScreens } from './admin';
import { addTools } from './tools';
import { Taken } from './holds';
import { calendar, type CalendarItem } from './ics';
import { roomItems, readRooms, roomOf, sweepHolds } from './blocks';
import { BadCode, codeFor, deliverPasses, dropPasses } from './codes';
import { watchMany } from './many';
import { TABLES } from './tables';
import { ticketPdf } from './ticket';
import { money } from '../shop/money';
import { bookingsCsv } from './occupancy';
import {
  about,
  answersOf,
  book,
  bookingOf,
  bookingsWhere,
  dueNow,
  EVENT,
  eventOf,
  expireBookings,
  freeUntil,
  moveVisit,
  offerPlaces,
  questionsOf,
  quote,
  refreshDates,
  SERVICE,
  setStatus,
  STAY,
  writeDates,
  type Booking,
  type Status,
} from './model';
import { followPayment, payFor, refundFor, waysFor } from './money';
import { feedOf, finishJoin, sendNow, syncCalendars } from './outside';
import { bookingHtml, boxHtml, eventsHtml, itemOf, roomHtml } from './pages';
import { linkOf, remind, tellMade, tellMoved, tellStatus, usePath } from './tell';
import { underTypes } from '../shared/entry';
import css from './booking.css?raw';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const PAY = {
  name: 'bk_pay',
  label: 'Płatność',
  type: 'select' as const,
  default: '',
  options: labels({ '': 'Na miejscu', part: 'Zaliczka przy rezerwacji', full: 'Całość przy rezerwacji' }),
  help: 'Płatności przyjmuje wtyczka Sklep. Bez niej rezerwacja jest od razu potwierdzona.',
};
const DEPOSIT = {
  name: 'bk_deposit',
  label: 'Zaliczka (%)',
  type: 'number' as const,
  default: 30,
  min: 1,
  max: 100,
  when: { field: 'bk_pay', is: ['part'] },
};
const free = (hours: number) => ({
  name: 'bk_free',
  label: 'Odwołanie bez kosztów do (godz. przed)',
  type: 'number' as const,
  default: hours,
  min: 0,
  max: 8760,
  help: 'Kto odwoła wcześniej, dostanie wpłatę z powrotem. Obowiązuje to, co klient widział przy rezerwacji.',
});
const PERKS = labels({
  breakfast: 'Śniadanie',
  bath: 'Własna łazienka',
  wifi: 'Wi-Fi',
  parking: 'Parking',
  air: 'Klimatyzacja',
  balcony: 'Balkon',
  kitchen: 'Aneks kuchenny',
  view: 'Widok',
  pets: 'Zwierzęta mile widziane',
  access: 'Bez barier',
});
const QUESTIONS = {
  name: 'bk_questions',
  label: 'Pytania przy rezerwacji',
  type: 'repeater' as const,
  button: 'Dodaj pytanie',
  max: 20,
  help: 'Na przykład numer rejestracyjny auta albo rasa psa. Odpowiedzi zobaczysz przy rezerwacji i w wiadomości.',
  fields: [
    { name: 'label', label: 'Pytanie', type: 'text' as const, required: true },
    {
      name: 'type',
      label: 'Odpowiedź',
      type: 'select' as const,
      default: 'text',
      options: labels({ text: 'Krótki tekst', textarea: 'Dłuższy tekst', select: 'Wybór z listy', checkbox: 'Pole do zaznaczenia' }),
    },
    { name: 'options', label: 'Odpowiedzi do wyboru, każda w osobnej linii', type: 'textarea' as const },
    { name: 'required', label: 'Wymagane', type: 'toggle' as const },
  ],
};
const WEEK = labels({ 1: 'Poniedziałek', 2: 'Wtorek', 3: 'Środa', 4: 'Czwartek', 5: 'Piątek', 6: 'Sobota', 7: 'Niedziela' });

const quoted = (post: Post, read: (name: string) => string, code: string): Promise<{ price: number; due: number }> =>
  quote(post, {
    start: read('start'),
    until: read('until'),
    ticket: read('ticket'),
    people: Number(read('people')) || 1,
    weeks: Number(read('weeks')) || 1,
    code,
  });

export default {
  slug: 'booking',
  name: 'Rezerwacje i wydarzenia',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Kalendarz wydarzeń z biletami, rezerwacja wizyt i noclegów.',
  needs: { mail: true, schedule: true, network: ['*'] },
  tables: TABLES,
  settings: [
    {
      title: 'Rezerwacje',
      fields: [
        {
          name: 'hours',
          label: 'Godziny otwarcia',
          type: 'textarea',
          default: 'pn-pt 9:00-17:00',
          help: 'Każdy zakres dni w osobnej linii, na przykład: pn-pt 9:00-13:00, 14:00-17:00. Pracownik może mieć własne.',
        },
        {
          name: 'page',
          label: 'Strona rezerwacji klienta',
          type: 'post',
          postType: 'page',
          help: 'Ma na niej być blok Moja rezerwacja. Tam prowadzą linki z wiadomości.',
        },
        { name: 'notify', label: 'Powiadomienia dla Ciebie', type: 'email', help: 'Puste: adres administratora.' },
        {
          name: 'rate',
          label: 'VAT na fakturze',
          type: 'select',
          default: '23',
          options: labels({ 23: '23%', 8: '8%', 5: '5%', 0: '0%', zw: 'Zwolniony z VAT' }),
        },
        {
          name: 'remind',
          label: 'Przypomnienie przed terminem (godz.)',
          type: 'number',
          default: 24,
          min: 0,
          max: 336,
          help: '0 wyłącza przypomnienia.',
        },
      ],
    },
    {
      title: 'SMS',
      help: 'Wysyłamy przez wybraną firmę. Koszt wiadomości ponosisz u niej.',
      fields: [
        { name: 'sms', label: 'Wysyłaj SMS-y', type: 'toggle' },
        {
          name: 'sms_by',
          label: 'Firma',
          type: 'select',
          default: 'smsapi',
          options: { smsapi: 'SMSAPI', serwersms: 'SerwerSMS' },
          when: { field: 'sms', is: ['1'] },
        },
        { name: 'sms_token', label: 'Token API z panelu tej firmy', type: 'secret', when: { field: 'sms', is: ['1'] } },
        {
          name: 'sms_from',
          label: 'Nazwa nadawcy',
          type: 'text',
          help: 'Zatwierdzona w tej firmie. Pusta: nadawca domyślny.',
          when: { field: 'sms', is: ['1'] },
        },
      ],
    },
    {
      title: 'Kalendarze Google i Outlook',
      help: 'Potem połącz kalendarz każdego pracownika na ekranie Ludzie i miejsca. Wizyty trafią do jego kalendarza, a zajęte tam godziny znikną z oferty.',
      fields: [
        {
          name: 'google_id',
          label: 'Google: Client ID',
          type: 'text',
          help: 'W Google Cloud włącz Calendar API, dodaj klienta OAuth i adres powrotu swojej witryny z końcówką /pressa/booking/joined?by=google.',
        },
        { name: 'google_secret', label: 'Google: Client Secret', type: 'secret' },
        {
          name: 'outlook_id',
          label: 'Outlook: Application ID',
          type: 'text',
          help: 'W Microsoft Entra zarejestruj aplikację z uprawnieniem Calendars.ReadWrite i adresem powrotu z końcówką /pressa/booking/joined?by=outlook.',
        },
        { name: 'outlook_secret', label: 'Outlook: Client Secret', type: 'secret' },
      ],
    },
  ],
  register(api) {
    const settings = (): Record<string, any> => api.settings();
    const supports: ('editor' | 'excerpt' | 'thumbnail' | 'revisions')[] = ['editor', 'excerpt', 'thumbnail', 'revisions'];
    api.addType({
      name: EVENT,
      label: t('Wydarzenia'),
      singular: t('Wydarzenie'),
      slug: 'wydarzenia',
      archive: true,
      supports,
      taxonomies: [],
    });
    api.addType({ name: SERVICE, label: t('Usługi'), singular: t('Usługa'), slug: 'uslugi', archive: true, supports, taxonomies: [] });
    api.addType({ name: STAY, label: t('Noclegi'), singular: t('Nocleg'), slug: 'noclegi', archive: true, supports, taxonomies: [] });
    api.addCapability({
      name: 'bookings',
      label: 'Rezerwacje',
      help: 'Terminy i dane klientów, dodawanie i odwoływanie rezerwacji, wpuszczanie na wydarzenia.',
    });
    api.addPostFields(
      'Termin i zapisy',
      [
        { name: 'bk_day', label: 'Dzień', type: 'date', required: true },
        { name: 'bk_from', label: 'Od godziny', type: 'time', help: 'Pusta: cały dzień.' },
        { name: 'bk_to', label: 'Do godziny', type: 'time' },
        { name: 'bk_last_day', label: 'Ostatni dzień', type: 'date', help: 'Gdy trwa dłużej niż dzień.' },
        { name: 'bk_zone', label: 'Strefa czasowa', type: 'text', placeholder: 'Europe/Warsaw', help: 'Pusta: strefa witryny.' },
        {
          name: 'bk_repeat',
          label: 'Powtarzaj',
          type: 'select',
          default: '',
          options: labels({ '': 'Nie', day: 'Co dzień', week: 'Co tydzień', month: 'Co miesiąc', year: 'Co rok' }),
        },
        {
          name: 'bk_every',
          label: 'Co ile',
          type: 'number',
          default: 1,
          min: 1,
          max: 99,
          help: '2 przy tygodniach znaczy: co drugi tydzień.',
          when: { field: 'bk_repeat', is: ['day', 'week', 'month', 'year'] },
        },
        { name: 'bk_days', label: 'Dni tygodnia', type: 'checkbox', options: WEEK, when: { field: 'bk_repeat', is: ['week'] } },
        {
          name: 'bk_by',
          label: 'Którego dnia miesiąca',
          type: 'select',
          default: 'date',
          options: labels({
            date: 'Tego samego dnia, na przykład 15.',
            weekday: 'Tego samego dnia tygodnia, na przykład w drugi wtorek',
            last: 'Ostatniego takiego dnia tygodnia, na przykład w ostatni piątek',
          }),
          when: { field: 'bk_repeat', is: ['month'] },
        },
        { name: 'bk_until', label: 'Powtarzaj do dnia', type: 'date', when: { field: 'bk_repeat', is: ['day', 'week', 'month', 'year'] } },
        {
          name: 'bk_count',
          label: 'Ile razy',
          type: 'number',
          min: 0,
          max: 1500,
          help: '0: bez limitu.',
          when: { field: 'bk_repeat', is: ['day', 'week', 'month', 'year'] },
        },
        {
          name: 'bk_skip',
          label: 'Dni bez wydarzenia',
          type: 'textarea',
          placeholder: '2027-05-01',
          help: 'Trafiają tu też terminy odwołane w panelu.',
        },
        { name: 'bk_extra', label: 'Dodatkowe dni', type: 'textarea', placeholder: '2027-05-08' },
        { name: 'bk_place', label: 'Miejsce', type: 'text' },
        { name: 'bk_address', label: 'Adres', type: 'text' },
        { name: 'bk_online', inner: true, label: 'Link do spotkania online', type: 'url', help: 'Zobaczą go tylko zapisani.' },
        { name: 'bk_signup', label: 'Przyjmuj zapisy', type: 'toggle' },
        {
          name: 'bk_total',
          label: 'Liczba miejsc na termin',
          type: 'number',
          min: 0,
          default: 0,
          help: '0: bez limitu.',
          when: { field: 'bk_signup', is: ['1'] },
        },
        { name: 'bk_queue', label: 'Prowadź listę rezerwową', type: 'toggle', when: { field: 'bk_signup', is: ['1'] } },
        {
          name: 'bk_tickets',
          label: 'Bilety',
          type: 'repeater',
          button: 'Dodaj bilet',
          max: 20,
          help: 'Bez biletów wstęp jest wolny.',
          fields: [
            { name: 'name', label: 'Nazwa', type: 'text', required: true, placeholder: 'Normalny' },
            { name: 'price', label: 'Cena brutto (zł)', type: 'text' },
            { name: 'seats', label: 'Limit', type: 'number', min: 0, help: '0: wspólny limit.' },
          ],
        },
        PAY,
        DEPOSIT,
        free(24),
        QUESTIONS,
        {
          name: 'bk_program',
          label: 'Program',
          type: 'repeater',
          button: 'Dodaj punkt',
          max: 100,
          fields: [
            { name: 'time', label: 'Godzina', type: 'time' },
            { name: 'title', label: 'Tytuł', type: 'text', required: true },
            { name: 'who', label: 'Kto', type: 'text' },
            { name: 'about', label: 'Opis', type: 'textarea' },
          ],
        },
        {
          name: 'bk_speakers',
          label: 'Prelegenci',
          type: 'repeater',
          button: 'Dodaj osobę',
          max: 60,
          fields: [
            { name: 'name', label: 'Imię i nazwisko', type: 'text', required: true },
            { name: 'role', label: 'Kim jest', type: 'text' },
            { name: 'photo', label: 'Zdjęcie', type: 'image' },
            { name: 'about', label: 'Opis', type: 'textarea' },
          ],
        },
      ],
      { types: [EVENT] },
    );
    api.addPostFields(
      'Rezerwacja',
      [
        { name: 'bk_minutes', label: 'Czas trwania (min)', type: 'number', default: 60, min: 5, max: 1440, step: 5 },
        { name: 'bk_step', label: 'Terminy co (min)', type: 'number', min: 5, max: 1440, step: 5, help: 'Puste: tyle, ile trwa usługa.' },
        { name: 'bk_before', label: 'Przygotowanie przed (min)', type: 'number', default: 0, min: 0, max: 480 },
        { name: 'bk_after', label: 'Sprzątanie po (min)', type: 'number', default: 0, min: 0, max: 480 },
        { name: 'bk_price', label: 'Cena brutto za osobę (zł)', type: 'text' },
        {
          name: 'bk_seats',
          label: 'Osób na jednym terminie',
          type: 'number',
          default: 1,
          min: 1,
          max: 500,
          help: 'Więcej niż 1: zajęcia grupowe.',
        },
        { name: 'bk_lead', label: 'Najpóźniej (godz. przed)', type: 'number', default: 2, min: 0, max: 2160 },
        { name: 'bk_ahead', label: 'Najwcześniej (dni przed)', type: 'number', default: 60, min: 1, max: 730 },
        { name: 'bk_repeats', label: 'Ile tygodni z rzędu można zarezerwować', type: 'number', default: 1, min: 1, max: 52 },
        { name: 'bk_move', label: 'Klient może sam zmienić termin', type: 'toggle', default: true },
        {
          name: 'bk_meet',
          label: 'Spotkanie online',
          type: 'select',
          default: '',
          options: labels({
            '': 'Nie',
            google: 'Google Meet, link tworzy kalendarz pracownika',
            outlook: 'Microsoft Teams, link tworzy kalendarz pracownika',
            link: 'Stały link, ten sam dla wszystkich',
          }),
          help: 'Meet i Teams działają, gdy pracownik ma połączony kalendarz Google albo Outlook. Teams wymaga konta firmowego Microsoft 365.',
        },
        {
          name: 'bk_online',
          inner: true,
          label: 'Link do spotkania online',
          type: 'url',
          help: 'Zobaczą go tylko zapisani.',
          when: { field: 'bk_meet', is: ['link'] },
        },
        QUESTIONS,
        PAY,
        DEPOSIT,
        free(24),
      ],
      { types: [SERVICE] },
    );
    api.addPostFields(
      'Rezerwacja',
      [
        { name: 'bk_units', label: 'Ile takich pokoi lub domków', type: 'number', default: 1, min: 1, max: 500 },
        { name: 'bk_guests', label: 'Najwięcej osób', type: 'number', default: 2, min: 1, max: 100 },
        { name: 'bk_night', label: 'Cena za noc brutto (zł)', type: 'text' },
        { name: 'bk_least', label: 'Najkrótszy pobyt (noce)', type: 'number', default: 1, min: 1, max: 60 },
        {
          name: 'bk_seasons',
          label: 'Ceny w sezonie',
          type: 'repeater',
          button: 'Dodaj sezon',
          max: 40,
          fields: [
            { name: 'from', label: 'Od dnia', type: 'date', required: true },
            { name: 'to', label: 'Do dnia', type: 'date', required: true },
            { name: 'price', label: 'Cena za noc (zł)', type: 'text' },
            { name: 'least', label: 'Najkrótszy pobyt (noce)', type: 'number', min: 1 },
          ],
        },
        { name: 'bk_size', label: 'Powierzchnia (m²)', type: 'number', min: 0, max: 2000 },
        { name: 'bk_beds', label: 'Łóżka', type: 'text', placeholder: '1 podwójne i sofa' },
        { name: 'bk_perks', label: 'W cenie i w pokoju', type: 'checkbox', options: PERKS },
        { name: 'bk_photos', label: 'Zdjęcia pokoju', type: 'gallery' },
        { name: 'bk_arrive', label: 'Przyjazd od', type: 'time', default: '15:00' },
        { name: 'bk_leave', label: 'Wyjazd do', type: 'time', default: '11:00' },
        { name: 'bk_ahead', label: 'Najwcześniej (dni przed)', type: 'number', default: 365, min: 1, max: 1095 },
        QUESTIONS,
        PAY,
        DEPOSIT,
        free(72),
      ],
      { types: [STAY] },
    );
    api.addPostFields(
      'Karnet na rezerwacje',
      [
        {
          name: 'bk_pass',
          label: 'Liczba wejść',
          type: 'number',
          default: 0,
          min: 0,
          max: 1000,
          help: 'Po opłaceniu zamówienia klient dostanie e-mailem kod, którym zapłaci za tyle wizyt. 0: to nie jest karnet.',
        },
        { name: 'bk_pass_days', label: 'Ważny przez (dni)', type: 'number', default: 0, min: 0, max: 3650, help: '0: bez terminu.' },
        { name: 'bk_pass_for', label: 'Na które usługi', type: 'relationship', postType: SERVICE, help: 'Puste: na wszystkie.' },
      ],
      { types: ['product'] },
    );

    const pathOf = async (code: string): Promise<string> => {
      const main = await findPost(option<Record<string, any>>('plugin_booking', {}).page);
      const post = main && code !== mainLanguage() ? ((await translationOf(main, code)) ?? main) : main;
      return post?.status === 'publish' ? permalink(post) : '/';
    };
    usePath(pathOf);
    const makePage = async (missing: () => Promise<boolean>): Promise<void> => {
      if (!(await missing())) return;
      const post = await savePost({
        type: 'page',
        status: 'publish',
        title: t('Moja rezerwacja', {}, mainLanguage()),
        content: '<div class="block-dynamic" data-block="booking-mine" data-attrs="{}"></div>',
        comments_open: 0,
        meta: { seo_noindex: true },
      });
      await api.saveSettings({ page: post.id });
    };
    api.addAction('plugin.activated', async (slug) => {
      if (slug === 'booking') {
        await makePage(async () => !(await findPost(settings().page)));
        await refreshDates();
      }
    });
    api.addAction('post.saved', async (post) => {
      if (post.type === EVENT) await writeDates(post);
    });
    api.addAction('post.trashed', async (post) => {
      if (post.type === EVENT) await run('DELETE FROM {bk_dates} WHERE post_id = ?', post.id);
    });

    api.addBlock({
      name: 'booking-mine',
      label: 'Moja rezerwacja',
      icon: 'calendar',
      category: 'dynamic',
      description: 'Strona, na której klient zobaczy, zmieni i odwoła swoją rezerwację.',
      keywords: 'rezerwacja wizyta bilet',
      fields: [],
      render: () => bookingHtml(),
    });
    api.addBlock({
      name: 'booking-events',
      label: 'Kalendarz wydarzeń',
      icon: 'calendar',
      category: 'dynamic',
      description: 'Nadchodzące wydarzenia na liście albo w miesiącu.',
      keywords: 'wydarzenia kalendarz terminy',
      fields: [
        { name: 'look', label: 'Wygląd', type: 'select', default: 'list', options: labels({ list: 'Lista', month: 'Miesiąc' }) },
        { name: 'count', label: 'Ile wydarzeń', type: 'number', default: 10, min: 1, max: 60 },
      ],
      render: (attributes) => eventsHtml(attributes),
    });
    api.addFilter(
      'content',
      async (html, post) => {
        const visit = currentVisit();
        if (
          !post ||
          ![EVENT, SERVICE, STAY].includes(post.type) ||
          !visit ||
          decodeURI(new URL(siteUrl(await permalink(post))).pathname) !== decodeURI(new URL(siteUrl(visit.url.pathname)).pathname)
        )
          return html;
        return `${post.type === STAY ? await roomHtml(post, PERKS) : ''}${html}${await boxHtml(post)}`;
      },
      50,
    );
    api.addFilter('head', (html) => `${html}<style>${css}</style>`);
    // Free times change without any change of the content, so these pages are made anew for everybody.
    api.addFilter('cache.page', (keep, url) => keep && !underTypes(url, ['wydarzenia', 'uslugi', 'noclegi']));

    const go = (to: string): Response => new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store' } });
    const codeOf = (error: unknown): string => {
      const text = (error as Error).message;
      if (error instanceof BadCode) return 'code';
      return error instanceof Taken
        ? text.includes('miejsc')
          ? 'full'
          : 'taken'
        : /płatności/.test(text)
          ? 'pay'
          : /późno|zamknięte/.test(text)
            ? 'late'
            : /termin|dzień|noc/i.test(text)
              ? 'time'
              : 'other';
    };
    /** Leads to the payment, or to the page of the booking when there is nothing to pay now. */
    const pay = async (bookings: Booking[], due: number, way: string): Promise<string> => {
      const page = await linkOf(bookings[0]);
      return due ? payFor(bookings, due, way, new URL(page).pathname + new URL(page).search, String(settings().rate || '23')) : page;
    };
    api.addRoute('book', async ({ request, user, address }: RequestContext) => {
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const read = (name: string, most = 200): string => {
        const value = form.get(name);
        return typeof value === 'string' ? value.trim().slice(0, most) : '';
      };
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      const post = await findPost(Number(read('post')));
      if (!post || ![EVENT, SERVICE, STAY].includes(post.type) || post.status !== 'publish' || (post.password && !user))
        return errorResponse(404, { request });
      return withLanguage(code, true, async () => {
        const own = code === mainLanguage() ? post : ((await translationOf(post, code)) ?? post);
        const fail = async (problem: string): Promise<Response> => go(`${await permalink(own)}?problem=${problem}#problem`);
        if (judge('booking', read) !== 'human') return fail('slow');
        if (!read('name') || !EMAIL.test(read('email')) || (read('nip') && !isNip(read('nip').replace(/[\s-]/g, '')))) return fail('data');
        if (!/^[\w-]{20,40}$/.test(read('key')) || !read('start')) return fail('time');
        const answers = answersOf(questionsOf((await about(post)).fields), read);
        if (!answers) return fail('answers');
        const visitor = visitorKey('booking', address);
        if ((await api.records.count('try', { ref: visitor, since: new Date(Date.now() - 6e5).toISOString() })) >= 15) return fail('many');
        await api.records.add('try', {}, visitor);
        let bookings: Booking[];
        let due: number;
        try {
          ({ bookings, due } = await book({
            key: read('key'),
            post,
            start: read('start', 40),
            until: read('until', 10),
            source: Number(read('source')) || undefined,
            people: Number(read('people') || 1),
            ticket: read('ticket'),
            weeks: Number(read('weeks')) || 1,
            queue: !!read('queue'),
            code: read('code', 60),
            name: read('name'),
            email: read('email').toLowerCase(),
            phone: read('phone', 40),
            data: {
              note: read('note', 1000),
              language: code,
              answers,
              address: {
                street: read('street'),
                postcode: read('postcode', 20),
                city: read('city'),
                company: read('company'),
                nip: read('nip', 20).replace(/[\s-]/g, ''),
              },
            },
          }));
        } catch (error) {
          return fail(codeOf(error));
        }
        try {
          return go(await pay(bookings, due, read('payment')));
        } catch (error) {
          // Without a way to pay nothing is kept, so the time is free for the next attempt.
          for (const one of bookings) if (!one.order_id) await setStatus(one, 'cancelled', 'shop');
          return fail(codeOf(error));
        }
      });
    });
    api.addRoute('price', async ({ url, user, address }) => {
      const read = (name: string): string => (url.searchParams.get(name) ?? '').trim().slice(0, 200);
      const give = (text: string, due = 0, status = 200): Response =>
        Response.json({ text, due }, { status, headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' } });
      const language = isLanguage(read('language')) ? read('language') : mainLanguage();
      return withLanguage(language, true, async () => {
        const post = await findPost(Number(read('post')));
        if (!post || ![EVENT, SERVICE, STAY].includes(post.type) || post.status !== 'publish' || (post.password && !user))
          return give('', 0, 404);
        const visitor = visitorKey('booking-code', address);
        if (read('code')) {
          // Asking for prices must not be a way to guess codes of other people.
          if ((await api.records.count('code', { ref: visitor, since: new Date(Date.now() - 6e5).toISOString() })) >= 30)
            return give(t('Za dużo prób. Spróbuj ponownie za kilka minut.'));
          try {
            await codeFor(read('code'), (await about(post)).post.id);
          } catch (error) {
            await api.records.add('code', {}, visitor);
            return give(t((error as Error).message), (await quoted(post, read, '')).due);
          }
        }
        const { price, due } = await quoted(post, read, read('code'));
        const say = (cents: number): string => money(cents, 'PLN', language);
        const pays = (await waysFor(due)).length > 0;
        return give(
          !price
            ? read('code')
              ? t('Do zapłaty: 0 zł.')
              : t('Bezpłatnie.')
            : !pays
              ? t('Do zapłaty na miejscu: {amount}.', { amount: say(price) })
              : due < price
                ? t('Teraz płacisz: {amount}. Na miejscu: {rest}.', { amount: say(due), rest: say(price - due) })
                : t('Teraz płacisz: {amount}.', { amount: say(due) }),
          pays ? due : 0,
        );
      });
    });
    api.addRoute('ticket.pdf', async ({ url, request }) => {
      const one = await bookingOf(url.searchParams.get('booking') ?? '');
      if (one?.kind !== 'event' || one.status !== 'confirmed') return errorResponse(404, { request });
      return withLanguage(
        one.data.language || mainLanguage(),
        true,
        async () =>
          new Response(new Uint8Array(await ticketPdf(one)), {
            headers: {
              'content-type': 'application/pdf',
              'content-disposition': `attachment; filename="bilet-${one.id}.pdf"`,
              'cache-control': 'private, no-store',
              'x-robots-tag': 'noindex',
            },
          }),
      );
    });
    api.addRoute('export.csv', async ({ url, user, request }) => {
      if (!can(user, 'bookings')) return errorResponse(404, { request });
      return new Response(`\uFEFF${await bookingsCsv(url.searchParams)}`, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="rezerwacje.csv"',
          'cache-control': 'private, no-store',
        },
      });
    });
    api.addRoute('change', async ({ request }) => {
      const form = request.method === 'POST' ? await request.formData() : new FormData();
      const one = await bookingOf(String(form.get('booking') ?? ''));
      if (!one) return go('/');
      const page = await linkOf(one);
      const what = form.get('do');
      try {
        if (Date.parse(one.start_at) <= Date.now()) return go(`${page}&problem=late#problem`);
        if (what === 'cancel') await setStatus(one, 'cancelled', 'customer');
        else if (what === 'move') await moveVisit(one, String(form.get('start') ?? ''));
        else if (what === 'accept' && one.data.offered && one.status === 'held' && !one.order_id) {
          const post = await findPost(one.post_id);
          const found = post && eventOf((await about(post)).fields);
          const due = dueNow([{ price: one.price, deposit: found?.deposit ?? 0 }]);
          if ((await waysFor(due)).length)
            return go(
              await payFor(
                [one],
                due,
                String(form.get('payment') ?? ''),
                new URL(page).pathname + new URL(page).search,
                String(settings().rate || '23'),
              ),
            );
          await setStatus(one, 'confirmed', 'shop');
        }
        return go(`${page}&said=ok`);
      } catch (error) {
        return go(`${page}&problem=${codeOf(error)}#problem`);
      }
    });
    api.addRoute('calendar.ics', async ({ url, request }) => {
      const give = (name: string, items: CalendarItem[]): Response =>
        new Response(calendar(name, items), {
          headers: {
            'content-type': 'text/calendar; charset=utf-8',
            'content-disposition': 'inline; filename="calendar.ics"',
            'cache-control': 'private, max-age=300',
            'x-robots-tag': 'noindex',
          },
        });
      const mark = url.searchParams.get('booking');
      if (mark) {
        const one = await bookingOf(mark);
        if (!one) return errorResponse(404, { request });
        const post = await findPost(one.post_id);
        const event = post && one.kind === 'event' ? eventOf((await about(post)).fields) : null;
        return give(one.data.title, [
          {
            uid: itemOf(one),
            start: one.start_at,
            end: one.end_at,
            title: one.data.title,
            place: event ? [event.place, event.address].filter(Boolean).join(', ') : one.data.meet || option('site_title'),
            url: await linkOf(one),
            changed: one.updated_at,
            cancelled: one.status === 'cancelled',
          },
        ]);
      }
      const room = url.searchParams.get('room');
      if (room) {
        const found = roomOf(room);
        if (!found) return errorResponse(404, { request });
        return give(option('site_title'), await roomItems(found.post, found.unit, t('Zajęte', {}, mainLanguage())));
      }
      const feed = url.searchParams.get('feed');
      if (feed) {
        const source = feedOf(feed);
        if (!source) return errorResponse(404, { request });
        const rows = await bookingsWhere(
          "source_id = ? AND status IN ('held', 'confirmed') AND end_at > ? ORDER BY start_at LIMIT 2000",
          source,
          new Date(Date.now() - 30 * 864e5).toISOString(),
        );
        return give(
          option('site_title'),
          rows.map((one) => ({
            uid: itemOf(one),
            start: one.start_at,
            end: one.end_at,
            title: `${one.data.title}: ${one.name}`,
            about: [
              one.phone,
              one.email,
              one.data.meet,
              ...(one.data.answers ?? []).map(({ label, value }) => `${label}: ${value}`),
              one.data.note,
            ]
              .filter(Boolean)
              .join('\n'),
            changed: one.updated_at,
          })),
        );
      }
      const id = Number(url.searchParams.get('event')) || 0;
      const rows = await all<{ post_id: number; start_at: string; end_at: string }>(
        `SELECT d.* FROM {bk_dates} d JOIN {posts} p ON p.id = d.post_id WHERE p.status = 'publish' AND d.end_at > ? ${id ? 'AND d.post_id = ?' : ''} ORDER BY d.start_at LIMIT 1000`,
        new Date(Date.now() - 30 * 864e5).toISOString(),
        ...(id ? [id] : []),
      );
      const known = new Map<number, { title: string; place: string; url: string; about: string; changed: string }>();
      for (const post_id of new Set(rows.map((row) => Number(row.post_id)))) {
        const post = await findPost(post_id);
        if (!post) continue;
        const event = eventOf((await about(post)).fields);
        known.set(post_id, {
          title: post.title,
          place: event ? [event.place, event.address].filter(Boolean).join(', ') : '',
          url: siteUrl(await permalink(post)),
          about: post.excerpt ?? '',
          changed: post.updated_at,
        });
      }
      return give(
        id && known.has(id) ? known.get(id)!.title : option('site_title'),
        rows.flatMap((row) => {
          const one = known.get(Number(row.post_id));
          return one
            ? [
                {
                  uid: `event-${row.post_id}-${row.start_at.replace(/\D/g, '')}@${new URL(siteUrl('/')).hostname}`,
                  start: row.start_at,
                  end: row.end_at,
                  ...one,
                },
              ]
            : [];
        }),
      );
    });
    api.addRoute('joined', async ({ url, user, request }) => {
      if (!can(user, 'manage_plugins')) return errorResponse(404, { request });
      const source = String(url.searchParams.get('state') ?? '').split('.')[0];
      try {
        await finishJoin(
          url.searchParams.get('by') as 'google' | 'outlook',
          url.searchParams.get('code') ?? '',
          url.searchParams.get('state') ?? '',
        );
        void syncCalendars().catch((error) => console.error('[booking]', error));
      } catch (error) {
        return errorResponse(422, { request, title: t((error as Error).message) });
      }
      return go(`/admin/x/booking/sources?id=${Number(source) || 0}`);
    });

    const on = (name: string, work: (...values: any[]) => unknown): void => api.addAction(name as `${string}:${string}`, work);
    const quietly = (work: Promise<unknown>): void => {
      void work.catch((error) => console.error('[booking]', error));
    };
    on('shop:status', async (order: Order) => {
      await followPayment(order);
      if (['paid', 'packing', 'sent', 'done'].includes(order.status)) await deliverPasses(order);
      else if (order.status === 'refunded' || order.status === 'cancelled') await dropPasses(order.id);
    });
    on('booking:status', (one: Booking) => (one.status === 'confirmed' ? quietly(sendNow(one)) : undefined));
    on('booking:made', (one: Booking) => {
      quietly(tellMade(one));
      if (one.status === 'confirmed') quietly(sendNow(one));
    });
    on('booking:moved', (one: Booking) => quietly(tellMoved(one)));
    on('booking:status', async (one: Booking, before: Status, reason: string) => {
      let back = '';
      if (
        one.status === 'cancelled' &&
        before === 'confirmed' &&
        one.order_id &&
        reason !== 'refunded' &&
        (reason === 'customer' ? Date.now() < freeUntil(one) : one.data.refund === 'refund')
      ) {
        back = await refundFor(one);
        await run('UPDATE {bk_bookings} SET data = ? WHERE id = ?', JSON.stringify({ ...one.data, refund: back }), one.id);
      }
      quietly(tellStatus(one, before, reason, back));
      if (one.status === 'cancelled' && one.kind === 'event') quietly(offerPlaces(one.post_id));
    });
    api
      .schedule('expire', 'Zwalnianie niepotwierdzonych rezerwacji', async () => (await expireBookings()) + (await offerPlaces()))
      .everyMinute();
    api.schedule('remind', 'Przypomnienia o rezerwacjach', remind).everyMinutes(5);
    api
      .schedule('dates', 'Terminy wydarzeń na kolejne miesiące', async () => {
        await api.records.prune('try', new Date(Date.now() - 864e5).toISOString());
        await api.records.prune('code', new Date(Date.now() - 864e5).toISOString());
        await run('DELETE FROM {bk_holds} WHERE outside > 0 AND outside NOT IN (SELECT id FROM {bk_calendars})');
        await sweepHolds();
        return refreshDates();
      })
      .dailyAt('02:20');
    api
      .schedule('calendars', 'Kalendarze Google, Outlook i ICS', syncCalendars)
      .everyMinutes(5)
      .when(async () => (await count('SELECT COUNT(*) FROM {bk_calendars}')) > 0);
    api
      .schedule('rooms', 'Kalendarze noclegów z innych serwisów', readRooms)
      .everyMinutes(15)
      .when(async () => (await count('SELECT COUNT(*) FROM {x_booking_rooms}')) > 0);
    watchMany(api);
    addScreens(api);
    addTools(api);
    api.addFilter('personal.export', async (data, email) => ({
      ...data,
      bookings: await all(
        'SELECT kind, start_at, end_at, status, people, ticket, name, phone, price, data, created_at FROM {bk_bookings} WHERE LOWER(email) = ?',
        email,
      ),
    }));
    // What is still ahead has to be cancelled first, or nobody would know whom to expect; what has been loses the name.
    api.addAction('personal.erase', async (email, removed) => {
      for (const one of await bookingsWhere("LOWER(email) = ? AND start_at > ? AND status <> 'cancelled'", email, now()))
        await setStatus(one, 'cancelled', 'customer');
      removed(
        (await run("UPDATE {bk_bookings} SET name = '-', email = '', phone = '', data = '{}' WHERE LOWER(email) = ?", email)).changes +
          (await run("UPDATE {x_booking_codes} SET email = '' WHERE email = ?", email.toLowerCase())).changes,
      );
    });
  },
} satisfies Plugin;
