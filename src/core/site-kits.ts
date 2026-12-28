import { t } from './i18n.ts';
import { option, setOption } from './options.ts';
import { isActive, findPlugin, togglePlugin } from './plugins.ts';
import { savePost, termIds, type Post } from './posts.ts';
import { contentType } from './types.ts';

/**
 * What a kind of site needs beside its pages: plugins, a few entries that show how it is filled in,
 * and forms. Everything is ordinary content, and its titles say that it is an example.
 */
interface Sample {
  type: string;
  title: string;
  excerpt?: string;
  html?: string;
  meta?: Record<string, unknown>;
  terms?: Record<string, string>;
  password?: string;
}
interface Extra {
  title: string;
  html: string;
}
interface FormStart {
  slug: string;
  title: string;
  button: string;
  quiet?: boolean;
  inputs: { label: string; type: string; required?: boolean; options?: string; consent?: string }[];
}
export interface Kit {
  plugins: string[];
  pages: Extra[];
  samples: Sample[];
  forms: FormStart[];
  settings?: Record<string, Record<string, unknown>>;
}
const block = (name: string, data: object = {}): string =>
  `<div class="block-dynamic" data-block="${name}" data-attrs="${JSON.stringify(data).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></div>`;
const day = (shift: number): string => new Date(Date.now() + shift * 864e5).toISOString().slice(0, 10);
const monday = (): string => day(-((new Date().getUTCDay() + 6) % 7));
const example = (text: string): string => t('Przykład: {text}', { text });
const person = (): FormStart['inputs'] => [
  { label: t('Imię i nazwisko'), type: 'text', required: true },
  { label: t('E-mail'), type: 'email', required: true },
  { label: t('Telefon'), type: 'tel' },
];

export function kitOf(kind: string): Kit | null {
  const kits: Record<string, () => Partial<Kit>> = {
    restaurant: () => ({
      plugins: ['restaurant', 'booking'],
      pages: [
        { title: t('Menu'), html: block('restaurant-card') },
        { title: t('Na wynos'), html: block('restaurant-order') },
      ],
      samples: [
        {
          type: 'dish',
          title: example(t('Żurek na zakwasie')),
          excerpt: t('Z białą kiełbasą i jajkiem.'),
          meta: { rs_price: '24,00', rs_allergens: ['gluten', 'eggs', 'celery'], rs_away: true },
          terms: { dish_section: t('Zupy') },
        },
        {
          type: 'dish',
          title: example(t('Pierogi z kapustą i grzybami')),
          excerpt: t('Ręcznie lepione, z masłem.'),
          meta: {
            rs_sizes: [
              { name: t('8 sztuk'), price: '29,00' },
              { name: t('12 sztuk'), price: '39,00' },
            ],
            rs_allergens: ['gluten', 'milk'],
            rs_diets: ['vegetarian'],
            rs_away: true,
          },
          terms: { dish_section: t('Dania główne') },
        },
        {
          type: 'service',
          title: t('Rezerwacja stolika'),
          excerpt: t('Wybierz dzień i godzinę.'),
          meta: { bk_minutes: 120, bk_step: 30, bk_seats: 20, bk_ahead: 30, bk_lead: 2 },
        },
      ],
    }),
    school: () => ({
      plugins: ['school', 'papers', 'people'],
      pages: [
        { title: t('Plan lekcji'), html: block('school-plan') },
        { title: t('Jadłospis'), html: block('school-meals') },
        { title: t('Dokumenty'), html: block('papers-list') },
        { title: t('Nauczyciele'), html: block('people-list') },
      ],
      samples: [
        {
          type: 'class_plan',
          title: example(t('Klasa 1a')),
          meta: {
            sc_lessons: [
              { day: '1', from: '08:00', to: '08:45', what: t('Język polski'), who: '', where: '12' },
              { day: '1', from: '08:55', to: '09:40', what: t('Matematyka'), who: '', where: '12' },
              { day: '2', from: '08:00', to: '08:45', what: t('Plastyka'), who: '', where: '3' },
            ],
          },
        },
        {
          type: 'school_meals',
          title: example(t('Jadłospis tygodnia')),
          meta: {
            sc_week: monday(),
            sc_days: [
              { day: '1', noon: t('Zupa pomidorowa, naleśniki z serem'), allergens: ['gluten', 'milk', 'eggs'] },
              { day: '2', noon: t('Rosół, kurczak z ryżem'), allergens: ['celery'] },
            ],
          },
        },
        { type: 'person', title: example(t('Anna Nowak')), meta: { pe_role: t('Wychowawczyni'), pe_hours: t('Konsultacje: środa 15:00') } },
      ],
    }),
    doctor: () => ({
      plugins: ['people', 'booking', 'papers'],
      pages: [
        { title: t('Specjaliści'), html: block('people-list') },
        {
          title: t('Dla pacjenta'),
          html: `<h2>${t('Przed wizytą')}</h2><ul><li>${t('Weź listę przyjmowanych leków i ostatnie wyniki badań.')}</li><li>${t('Odwołaj wizytę, jeśli nie możesz przyjść. Ktoś inny skorzysta z terminu.')}</li></ul><h2>${t('Do pobrania')}</h2>${block('papers-list')}`,
        },
      ],
      samples: [
        {
          type: 'service',
          title: example(t('Pierwsza wizyta')),
          excerpt: t('Badanie i plan leczenia.'),
          meta: { bk_minutes: 45, bk_price: '250', bk_lead: 12, bk_ahead: 60 },
        },
        {
          type: 'person',
          title: example(t('Anna Nowak')),
          meta: { pe_role: t('Lekarz dentysta'), pe_scope: t('leczenie zachowawcze, protetyka'), pe_number: 'PWZ 0000000' },
        },
      ],
    }),
    estate: () => ({
      plugins: ['estate', 'people', 'booking'],
      pages: [
        {
          title: t('Oferty'),
          html: block('listing', {
            type: 'property',
            layout: 'grid',
            count: 12,
            shown: ['image', 'es_price', 'es_area', 'es_rooms'],
            filters: ['es_deal', 'es_kind', 'es_price', 'es_area', 'es_place'],
            sort: 'date',
            sorts: ['date', 'es_price', '-es_price'],
            map: true,
          }),
        },
        { title: t('Agenci'), html: block('people-list') },
      ],
      samples: [
        {
          type: 'property',
          title: example(t('Mieszkanie z balkonem, 3 pokoje')),
          excerpt: t('Drugie piętro, blisko parku.'),
          meta: {
            es_deal: 'sale',
            es_kind: 'flat',
            es_state: 'free',
            es_number: 'A-001',
            es_price: 640000,
            es_area: 58,
            es_rooms: 3,
            es_floor: '2',
            es_extras: ['balcony', 'cellar'],
          },
        },
        { type: 'person', title: example(t('Jan Kowalski')), meta: { pe_role: t('Agent nieruchomości'), pe_phone: '+48 000 000 000' } },
        { type: 'service', title: t('Oglądanie nieruchomości'), meta: { bk_minutes: 30, bk_lead: 24, bk_ahead: 21 } },
      ],
    }),
    office: () => ({
      plugins: ['office', 'papers', 'people', 'bip', 'booking'],
      pages: [
        { title: t('Przetargi'), html: block('office-tenders') },
        { title: t('Dokumenty'), html: block('papers-list') },
        { title: t('Kontakt do wydziałów'), html: block('people-list', { split: true }) },
      ],
      samples: [
        {
          type: 'tender',
          title: example(t('Remont dachu szkoły')),
          meta: { of_number: 'ZP.271.1', of_day: day(-3), of_end: day(18), of_hour: '10:00', of_kind: t('Tryb podstawowy') },
        },
        {
          type: 'public_alert',
          title: example(t('Przerwa w dostawie wody')),
          html: `<p>${t('Ulice Lipowa i Klonowa, od 8:00 do 14:00.')}</p>`,
          meta: { of_level: 'warning', of_to: day(3), of_top: true },
        },
      ],
    }),
    parish: () => ({
      plugins: ['parish', 'booking', 'giving'],
      pages: [
        { title: t('Msze i nabożeństwa'), html: block('parish-times') },
        { title: t('Intencje'), html: block('parish-intentions') },
        { title: t('Kalendarz'), html: block('booking-events') },
      ],
      samples: [
        {
          type: 'intentions',
          title: example(t('Intencje na ten tydzień')),
          meta: { pr_week: monday(), pr_rows: [{ day: monday(), hour: '18:00', what: t('W intencji parafian') }] },
        },
      ],
      settings: {
        parish: {
          times: [
            { kind: 'sunday', hours: '8:00, 10:00, 18:00', about: '' },
            { kind: 'weekday', hours: '18:00', about: '' },
          ],
        },
      },
    }),
    hotel: () => ({
      plugins: ['booking'],
      pages: [
        {
          title: t('Pokoje'),
          html: block('listing', {
            type: 'stay',
            layout: 'grid',
            count: 12,
            shown: ['image', 'excerpt', 'bk_guests', 'bk_night'],
            filters: ['bk_guests', 'bk_perks'],
            sort: 'position',
            sorts: [],
            map: false,
          }),
        },
      ],
      samples: [
        {
          type: 'stay',
          title: example(t('Pokój dwuosobowy')),
          excerpt: t('Z widokiem na ogród.'),
          meta: {
            bk_units: 4,
            bk_guests: 2,
            bk_night: '320',
            bk_perks: ['breakfast', 'bath', 'wifi'],
            bk_beds: t('1 podwójne'),
            bk_size: 18,
            bk_seasons: [
              { from: `${new Date().getUTCFullYear() + 1}-07-01`, to: `${new Date().getUTCFullYear() + 1}-08-31`, price: '420', least: 3 },
            ],
          },
        },
        {
          type: 'stay',
          title: example(t('Pokój rodzinny')),
          excerpt: t('Dwa pokoje z łazienką.'),
          meta: { bk_units: 2, bk_guests: 4, bk_night: '480', bk_perks: ['breakfast', 'bath', 'wifi', 'pets'] },
        },
      ],
    }),
    workshop: () => ({
      plugins: ['booking'],
      pages: [
        {
          title: t('Wycena ze zdjęciem'),
          html: `<p>${t('Opisz, co trzeba zrobić, i dołącz zdjęcie. Odpiszemy z ceną i terminem.')}</p>${block('form', { form: 'wycena' })}`,
        },
      ],
      samples: [
        {
          type: 'service',
          title: example(t('Przegląd')),
          excerpt: t('Sprawdzenie i spis rzeczy do naprawy.'),
          meta: { bk_minutes: 60, bk_price: '150' },
        },
      ],
      forms: [
        {
          slug: 'wycena',
          title: t('Wycena'),
          button: t('Poproś o wycenę'),
          inputs: [...person(), { label: t('Co trzeba zrobić'), type: 'textarea', required: true }, { label: t('Zdjęcie'), type: 'file' }],
        },
      ],
    }),
    law: () => ({
      plugins: ['people', 'papers'],
      pages: [
        { title: t('Zespół'), html: block('people-list') },
        {
          title: t('Kontakt poufny'),
          html: `<p>${t('Wiadomość trafi tylko do panelu kancelarii. Nie wysyłamy jej e-mailem.')}</p>${block('form', { form: 'poufny' })}`,
        },
        {
          title: t('Publikacje'),
          html: block('listing', {
            type: 'post',
            layout: 'list',
            count: 20,
            shown: ['date', 'excerpt'],
            filters: ['q'],
            sort: 'date',
            sorts: [],
            map: false,
          }),
        },
      ],
      samples: [
        {
          type: 'person',
          title: example(t('Jan Kowalski')),
          meta: { pe_role: t('Adwokat'), pe_scope: t('prawo rodzinne, spadki'), pe_langs: t('polski, angielski') },
        },
      ],
      forms: [
        {
          slug: 'poufny',
          title: t('Kontakt poufny'),
          button: t('Wyślij bezpiecznie'),
          quiet: true,
          inputs: [...person(), { label: t('Sprawa'), type: 'textarea', required: true }],
        },
      ],
    }),
    club: () => ({
      plugins: ['club', 'papers'],
      pages: [
        { title: t('Terminarz'), html: block('club-matches', { kind: 'coming', count: 20 }) },
        {
          title: t('Wyniki'),
          html: `${block('club-matches', { kind: 'results', count: 20 })}<h2>${t('Tabela')}</h2>${block('club-table')}`,
        },
      ],
      samples: [
        {
          type: 'team',
          title: example(t('Seniorzy')),
          meta: {
            cl_coach: t('Jan Kowalski'),
            cl_train: t('wtorek i czwartek 18:00'),
            cl_players: [{ number: '1', name: t('Anna Nowak'), role: t('bramka') }],
          },
        },
        {
          type: 'league',
          title: example(t('Liga okręgowa')),
          meta: {
            cl_win: 3,
            cl_draw: 1,
            cl_own: t('Seniorzy'),
            cl_games: [
              { home: t('Seniorzy'), away: 'Orzeł', hs: 2, as: 1 },
              { home: 'Orzeł', away: 'Start', hs: 0, as: 0 },
            ],
          },
        },
      ],
    }),
    jobs: () => ({
      plugins: ['jobs'],
      pages: [{ title: t('Oferty pracy'), html: block('jobs-list') }],
      samples: [
        {
          type: 'job',
          title: example(t('Specjalistka lub specjalista do spraw klientów')),
          html: `<h2>${t('Co będziesz robić')}</h2><ul><li>${t('Rozmawiać z klientami i pomagać im w wyborze.')}</li></ul>`,
          meta: {
            jb_city: t('Kraków'),
            jb_where: 'mixed',
            jb_contract: ['FULL_TIME'],
            jb_from: '6000',
            jb_to: '8000',
            jb_per: 'MONTH',
            jb_until: day(30),
          },
        },
      ],
      forms: [
        {
          slug: 'rekrutacja',
          title: t('Rekrutacja'),
          button: t('Wyślij zgłoszenie'),
          inputs: [
            ...person(),
            { label: t('CV'), type: 'file', required: true },
            { label: t('Kilka słów o Tobie'), type: 'textarea' },
            {
              label: t('Zgoda na przetwarzanie danych'),
              type: 'consent',
              required: true,
              consent: t('Zgadzam się na przetwarzanie moich danych w celu tej rekrutacji.'),
            },
          ],
        },
      ],
    }),
    directory: () => ({
      plugins: ['directory'],
      pages: [
        { title: t('Firmy'), html: block('directory-list') },
        { title: t('Dodaj firmę'), html: block('directory-join') },
      ],
      samples: [
        {
          type: 'company',
          title: example(t('Piekarnia pod lipą')),
          excerpt: t('Chleb na zakwasie i drożdżówki.'),
          meta: { dr_phone: '+48 000 000 000', dr_star: day(30) },
          terms: { company_group: t('Jedzenie') },
        },
        { type: 'company', title: example(t('Serwis rowerów')), excerpt: t('Naprawy i przeglądy.'), terms: { company_group: t('Usługi') } },
      ],
      settings: {
        directory: {
          join: true,
          prices: [
            { days: 30, price: '49' },
            { days: 365, price: '399' },
          ],
        },
      },
    }),
    photo: () => ({
      plugins: ['proofs'],
      pages: [],
      samples: [
        {
          type: 'proof',
          title: example(t('Ślub Anny i Jana')),
          html: `<p>${t('Dodaj zdjęcia w polu „Zdjęcia”, a klientowi wyślij adres tej strony i hasło.')}</p>`,
          meta: { pf_limit: 40, pf_extra: '15' },
        },
      ],
    }),
    artist: () => ({
      plugins: ['works', 'booking', 'papers'],
      pages: [
        { title: t('Twórczość'), html: block('works-list') },
        { title: t('Trasa'), html: block('booking-events') },
        { title: t('Dla prasy'), html: block('papers-list') },
      ],
      samples: [
        {
          type: 'work',
          title: example(t('Pierwsza książka')),
          excerpt: t('Powieść o powrotach.'),
          meta: {
            wk_kind: 'book',
            wk_day: day(-90),
            wk_by: t('Wydawnictwo'),
            wk_pages: 240,
            wk_press: [{ text: t('Trudno ją odłożyć.'), who: t('Gazeta') }],
          },
        },
      ],
    }),
    ngo: () => ({ plugins: ['giving', 'papers'], pages: [{ title: t('Sprawozdania'), html: block('papers-list') }] }),
    event: () => ({ plugins: ['booking'] }),
  };
  const made = Object.hasOwn(kits, kind) ? kits[kind]() : null;
  return made && { plugins: [], pages: [], samples: [], forms: [], ...made };
}
/** Switches on what a kit needs. Returns names of plugins that were off until now. */
export async function startPlugins(kit: Kit): Promise<string[]> {
  const started: string[] = [];
  for (const slug of kit.plugins)
    if (findPlugin(slug) && !isActive(slug)) {
      await togglePlugin(slug, true);
      started.push(slug);
    }
  if (kit.forms.length && !isActive('forms')) await togglePlugin('forms', true);
  for (const [slug, values] of Object.entries(kit.settings ?? {}))
    if (isActive(slug)) await setOption(`plugin_${slug}`, { ...values, ...option<Record<string, unknown>>(`plugin_${slug}`, {}) });
  return started;
}
/** Adds forms and examples. What is there already, under the same name, stays as it is. */
export async function fillKit(kit: Kit, author: number): Promise<Post[]> {
  if (kit.forms.length) {
    const { pluginSettings } = await import('./plugins.ts');
    const settings = pluginSettings('forms') as { forms: FormStart[] };
    const fresh = kit.forms.filter((form) => !settings.forms.some((item) => item.slug === form.slug));
    if (fresh.length)
      await setOption('plugin_forms', {
        ...option<Record<string, unknown>>('plugin_forms', {}),
        forms: [
          ...settings.forms,
          ...fresh.map((form) => ({
            recipient: '',
            thanks: t('Dziękujemy. Odpowiemy najszybciej, jak to możliwe.'),
            ...form,
            inputs: form.inputs.map((input) => ({ required: false, options: '', ...input })),
          })),
        ],
      });
  }
  const made: Post[] = [];
  for (const sample of kit.samples) {
    if (!contentType(sample.type)) continue;
    const terms = Object.fromEntries(
      await Promise.all(Object.entries(sample.terms ?? {}).map(async ([name, term]) => [name, await termIds(name, [term])] as const)),
    );
    made.push(
      await savePost(
        {
          type: sample.type,
          status: 'publish',
          title: sample.title,
          excerpt: sample.excerpt ?? '',
          content: sample.html ?? '',
          meta: sample.meta,
          terms,
          comments_open: 0,
        },
        undefined,
        author,
      ),
    );
  }
  return made;
}
