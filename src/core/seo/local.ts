import type { Block } from '../blocks.ts';
import type { Field } from '../fields.ts';
import { labels, language, t } from '../i18n.ts';
import { findMedia, mediaUrl } from '../media.ts';
import { option, siteAddress } from '../options.ts';
import { findPost, formatDate, permalink } from '../posts.ts';
import { escapeHtml } from '../util.ts';

/** Places of a company: address, hours and a map, for people and for local results of search engines. */
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
type Day = (typeof DAYS)[number];
const SCHEMA_DAYS: Record<Day, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};
/** The most exact kind a company can choose; search engines understand all of them. */
const KINDS: Record<string, string> = labels({
  LocalBusiness: 'Firma (ogólnie)',
  Store: 'Sklep',
  Restaurant: 'Restauracja',
  CafeOrCoffeeShop: 'Kawiarnia',
  Bakery: 'Piekarnia',
  Hotel: 'Hotel',
  BedAndBreakfast: 'Pensjonat',
  HairSalon: 'Salon fryzjerski',
  BeautySalon: 'Salon kosmetyczny',
  Dentist: 'Stomatolog',
  Physician: 'Lekarz',
  MedicalClinic: 'Przychodnia',
  Pharmacy: 'Apteka',
  VeterinaryCare: 'Weterynarz',
  AutoRepair: 'Warsztat samochodowy',
  LegalService: 'Kancelaria',
  AccountingService: 'Biuro rachunkowe',
  RealEstateAgent: 'Biuro nieruchomości',
  InsuranceAgency: 'Ubezpieczenia',
  TravelAgency: 'Biuro podróży',
  HomeAndConstructionBusiness: 'Budowa i remonty',
  ExerciseGym: 'Siłownia',
  ChildCare: 'Przedszkole lub żłobek',
  EducationalOrganization: 'Szkoła lub kursy',
  Library: 'Biblioteka',
  GovernmentOffice: 'Urząd',
});
const DAY_NAMES = labels({
  mon: 'Poniedziałek',
  tue: 'Wtorek',
  wed: 'Środa',
  thu: 'Czwartek',
  fri: 'Piątek',
  sat: 'Sobota',
  sun: 'Niedziela',
});
export interface Branch {
  name: string;
  kind: string;
  street: string;
  postcode: string;
  city: string;
  country: string;
  phone: string;
  email: string;
  place: { lat: number; lng: number } | null;
  image: number | null;
  price: string;
  page: number | null;
  special: string;
  hours: Partial<Record<Day, string>>;
}
export const branchFields = (): Field[] => [
  {
    name: 'branches',
    label: 'Oddziały',
    type: 'repeater',
    button: 'Dodaj oddział',
    max: 200,
    fields: [
      { name: 'name', label: 'Nazwa', type: 'text', required: true },
      { name: 'kind', label: 'Rodzaj działalności', type: 'select', required: true, default: 'LocalBusiness', options: KINDS },
      { name: 'street', label: 'Ulica i numer', type: 'text' },
      { name: 'postcode', label: 'Kod pocztowy', type: 'text' },
      { name: 'city', label: 'Miejscowość', type: 'text' },
      { name: 'country', label: 'Kraj (kod)', type: 'text', default: 'PL' },
      { name: 'phone', label: 'Telefon', type: 'text', placeholder: '+48 12 345 67 89' },
      { name: 'email', label: 'E-mail', type: 'email' },
      { name: 'place', label: 'Miejsce na mapie', type: 'place' },
      { name: 'image', label: 'Zdjęcie', type: 'image' },
      { name: 'price', label: 'Poziom cen', type: 'select', options: { $: '$', $$: '$$', $$$: '$$$', $$$$: '$$$$' } },
      { name: 'page', label: 'Strona oddziału', type: 'post', postType: 'page', help: 'Na niej wyszukiwarka znajdzie dane tego oddziału.' },
      {
        name: 'hours',
        label: 'Godziny otwarcia',
        type: 'group',
        fields: DAYS.map((day): Field => ({ name: day, label: DAY_NAMES[day], type: 'text', placeholder: '9:00-17:00' })),
      },
      {
        name: 'special',
        label: 'Dni wyjątkowe',
        type: 'textarea',
        placeholder: '2026-12-24 | 9:00-13:00\n2026-12-25 |',
        help: 'Każdy w osobnym wierszu: data | godziny. Bez godzin: zamknięte.',
      },
    ],
  },
];

type Span = [string, string];
/** Hours as people write them, such as `9-17` or `8.00 - 12.00, 13:00–18:00`. A day without hours is closed. */
export function spansOf(text: unknown): Span[] {
  const time = (hour: string, minute = '00'): string | null =>
    Number(hour) < 25 && Number(minute) < 60 ? `${hour.padStart(2, '0')}:${minute}` : null;
  return String(text ?? '')
    .split(/[,;]/)
    .flatMap((part): Span[] => {
      const found = /^\s*(\d{1,2})(?:[:.](\d\d))?\s*[-\u2013\u2014]\s*(\d{1,2})(?:[:.](\d\d))?\s*$/.exec(part);
      const [from, to] = found ? [time(found[1], found[2]), time(found[3], found[4])] : [null, null];
      return from && to ? [[from, to === '24:00' ? '23:59' : to]] : [];
    });
}
const specialOf = (text: unknown): { day: string; spans: Span[] }[] =>
  String(text ?? '')
    .split('\n')
    .flatMap((line) => {
      const [day, hours = ''] = line.split('|').map((part) => part.trim());
      return /^\d{4}-\d\d-\d\d$/.test(day) ? [{ day, spans: spansOf(hours) }] : [];
    });
const absolute = (address: string): string => (address.startsWith('/') ? siteAddress() + address : address);
export const branchesOf = (settings: Record<string, any>): Branch[] =>
  (Array.isArray(settings.branches) ? settings.branches : []).filter((row: Branch) => row?.name);

/** One place in the words of schema.org. */
export async function branchFacts(branch: Branch, index: number, organization: string): Promise<Record<string, unknown>> {
  const [image, page] = [await findMedia(branch.image), branch.page ? await findPost(Number(branch.page)) : undefined];
  const url = page?.status === 'publish' ? absolute(await permalink(page)) : `${siteAddress()}/`;
  // Days with the same hours go together, as in the examples of Google.
  const groups = new Map<string, string[]>();
  for (const day of DAYS)
    for (const [from, to] of spansOf(branch.hours?.[day]))
      groups.set(`${from}|${to}`, [...(groups.get(`${from}|${to}`) ?? []), SCHEMA_DAYS[day]]);
  const today = new Date().toISOString().slice(0, 10);
  const special = specialOf(branch.special)
    .filter((item) => item.day >= today)
    .flatMap(({ day, spans }) =>
      (spans.length ? spans : [['00:00', '00:00']]).map(([opens, closes]) => ({
        '@type': 'OpeningHoursSpecification',
        opens,
        closes,
        validFrom: day,
        validThrough: day,
      })),
    );
  return {
    '@type': KINDS[branch.kind] ? branch.kind : 'LocalBusiness',
    '@id': `${siteAddress()}/#branch-${index + 1}`,
    name: branch.name,
    url,
    parentOrganization: { '@id': organization },
    address: {
      '@type': 'PostalAddress',
      streetAddress: branch.street || undefined,
      postalCode: branch.postcode || undefined,
      addressLocality: branch.city || undefined,
      addressCountry: branch.country || undefined,
    },
    telephone: branch.phone || undefined,
    email: branch.email || undefined,
    priceRange: branch.price || undefined,
    ...(image ? { image: absolute(mediaUrl(image, 'large')) } : {}),
    ...(branch.place ? { geo: { '@type': 'GeoCoordinates', latitude: branch.place.lat, longitude: branch.place.lng } } : {}),
    ...(groups.size
      ? {
          openingHoursSpecification: [...groups].map(([key, days]) => ({
            '@type': 'OpeningHoursSpecification',
            dayOfWeek: days,
            opens: key.split('|')[0],
            closes: key.split('|')[1],
          })),
        }
      : {}),
    ...(special.length ? { specialOpeningHoursSpecification: special } : {}),
  };
}

/** Name of a day in the language of the page; the second of January 2023 was a Monday. */
const dayName = (index: number): string => {
  const name = new Date(Date.UTC(2023, 0, 2 + index)).toLocaleDateString(language(), { weekday: 'long', timeZone: 'UTC' });
  return name[0].toUpperCase() + name.slice(1);
};
const shown = (spans: Span[]): string =>
  spans.length ? spans.map(([from, to]) => `${from.replace(/^0/, '')} - ${to.replace(/^0/, '')}`).join(', ') : t('zamknięte');
export function hoursHtml(branch: Branch): string {
  const days = DAYS.map((day) => spansOf(branch.hours?.[day]));
  if (!days.some((spans) => spans.length)) return '';
  const today = new Date().toISOString().slice(0, 10);
  const special = specialOf(branch.special);
  const coming = special.filter((item) => item.day >= today && item.day <= new Date(Date.now() + 45 * 864e5).toISOString().slice(0, 10));
  // Days with equal hours that follow each other share a line.
  const rows: { from: number; to: number; text: string }[] = [];
  days.forEach((spans, index) => {
    const text = shown(spans);
    const last = rows.at(-1);
    if (last?.text === text) last.to = index;
    else rows.push({ from: index, to: index, text });
  });
  const data = {
    days,
    special: Object.fromEntries(special.map((item) => [item.day, item.spans])),
    zone: option('timezone'),
    words: { open: t('Teraz otwarte, do {hour}'), closed: t('Teraz zamknięte') },
  };
  return `<div class="block-hours" data-use="hours" data-hours="${escapeHtml(JSON.stringify(data))}"><p class="hours-now" hidden></p><dl>${rows.map(({ from, to, text }) => `<div><dt>${escapeHtml(from === to ? dayName(from) : `${dayName(from)} - ${dayName(to).toLowerCase()}`)}</dt><dd>${escapeHtml(text)}</dd></div>`).join('')}${coming.map(({ day, spans }) => `<div class="hours-special"><dt>${escapeHtml(formatDate(`${day}T12:00:00.000Z`, { day: 'numeric', month: 'long' }))}</dt><dd>${escapeHtml(shown(spans))}</dd></div>`).join('')}</dl></div>`;
}
async function branchHtml(branch: Branch, hours: boolean): Promise<string> {
  const page = branch.page ? await findPost(Number(branch.page)) : undefined;
  const link = page?.status === 'publish' ? await permalink(page) : '';
  const place = [branch.street, [branch.postcode, branch.city].filter(Boolean).join(' ')].filter(Boolean).map(escapeHtml).join('<br>');
  return `<li><h3>${link ? `<a href="${escapeHtml(link)}">${escapeHtml(branch.name)}</a>` : escapeHtml(branch.name)}</h3>${place ? `<p>${place}</p>` : ''}<p>${[branch.phone && `<a href="tel:${escapeHtml(branch.phone.replace(/[^\d+]/g, ''))}">${escapeHtml(branch.phone)}</a>`, branch.email && `<a href="mailto:${escapeHtml(branch.email)}">${escapeHtml(branch.email)}</a>`].filter(Boolean).join('<br>')}</p>${hours ? hoursHtml(branch) : ''}</li>`;
}
/** Blocks filled from the settings, so a change of hours is made in one place. */
export const localBlocks = (settings: () => Record<string, any>): Block[] => {
  const list = (city: unknown): Branch[] => {
    const wanted = String(city ?? '')
      .trim()
      .toLowerCase();
    return branchesOf(settings()).filter(
      (branch) => !wanted || [branch.name, branch.city].some((text) => String(text ?? '').toLowerCase() === wanted),
    );
  };
  const hint = (): string => `<p>${escapeHtml(t('Dodaj oddziały w ustawieniach SEO, w części „Firma i oddziały”.'))}</p>`;
  const which: Field = { name: 'which', label: 'Oddział lub miejscowość', type: 'text', help: 'Nazwa z ustawień SEO. Puste: wszystkie.' };
  return [
    {
      name: 'branches',
      label: 'Oddziały',
      icon: 'map',
      category: 'dynamic',
      description: 'Adresy, telefony i godziny oddziałów z mapą.',
      keywords: 'lokalizacje firma adres kontakt sklepy',
      fields: [
        which,
        { name: 'map', label: 'Pokaż mapę', type: 'toggle', default: true },
        { name: 'hours', label: 'Pokaż godziny', type: 'toggle', default: true },
      ],
      render: async ({ which: name, map, hours }, post) => {
        const branches = list(name);
        if (!branches.length) return post ? '' : hint();
        const points = branches
          .filter((branch) => branch.place)
          .map((branch) => ({
            at: [branch.place!.lat, branch.place!.lng] as [number, number],
            title: branch.name,
            text: [branch.street, branch.city].filter(Boolean).join(', '),
          }));
        // Lists of entries need the blocks, and the blocks need this file, so the map comes when it is wanted.
        const { mapHtml } = await import('../listing.ts');
        return `<div class="block-branches"><ul>${(await Promise.all(branches.map((branch) => branchHtml(branch, !!hours)))).join('')}</ul>${map && points.length ? mapHtml({ points }) : ''}</div>`;
      },
    },
    {
      name: 'hours',
      label: 'Godziny otwarcia',
      icon: 'clock',
      category: 'dynamic',
      description: 'Godziny oddziału i informacja, czy jest teraz otwarty.',
      keywords: 'otwarte czynne firma',
      fields: [which],
      render: ({ which: name }, post) => {
        const branches = list(name).filter((branch) => hoursHtml(branch));
        return branches.length
          ? branches.map((branch) => `${branches.length > 1 ? `<h3>${escapeHtml(branch.name)}</h3>` : ''}${hoursHtml(branch)}`).join('')
          : post
            ? ''
            : hint();
      },
    },
  ];
};
