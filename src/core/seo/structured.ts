import { labels, t } from '../i18n.ts';

/**
 * Reads the structured data of a finished page and says, in plain words, what search engines will
 * miss. The rules come from the documentation of Google for each kind of a rich result.
 */
export interface Problem {
  grade: 'bad' | 'ok';
  text: string;
}
export interface Fact {
  type: string;
  label: string;
  name: string;
  /** Whether Google shows it in a special way. */ rich: boolean;
  problems: Problem[];
  data: Record<string, any>;
}
export interface Facts {
  facts: Fact[];
  broken: string[];
}

const NAMES = labels({
  Article: 'Artykuł',
  Product: 'Produkt',
  Event: 'Wydarzenie',
  Recipe: 'Przepis',
  JobPosting: 'Oferta pracy',
  LocalBusiness: 'Firma lokalna',
  BreadcrumbList: 'Okruszki',
  FAQPage: 'Pytania i odpowiedzi',
  HowTo: 'Instrukcja',
  Review: 'Recenzja',
  VideoObject: 'Film',
  Organization: 'Organizacja',
  WebSite: 'Witryna',
  WebPage: 'Strona',
  ProfilePage: 'Strona autora',
  Course: 'Kurs',
  SoftwareApplication: 'Program',
  Book: 'Książka',
});
/** Names of properties as an owner would call them. */
const WORDS = labels({
  name: 'nazwa',
  image: 'zdjęcie',
  headline: 'tytuł',
  author: 'autor',
  datePublished: 'data publikacji',
  dateModified: 'data zmiany',
  offers: 'cena',
  price: 'cena',
  priceCurrency: 'waluta',
  availability: 'dostępność',
  description: 'opis',
  brand: 'marka',
  gtin: 'kod EAN',
  startDate: 'początek',
  endDate: 'koniec',
  location: 'miejsce',
  address: 'adres',
  organizer: 'organizator',
  eventStatus: 'stan wydarzenia',
  recipeIngredient: 'składniki',
  recipeInstructions: 'kroki',
  totalTime: 'czas',
  recipeYield: 'liczba porcji',
  nutrition: 'kalorie',
  datePosted: 'data ogłoszenia',
  hiringOrganization: 'pracodawca',
  jobLocation: 'miejsce pracy',
  title: 'nazwa stanowiska',
  baseSalary: 'wynagrodzenie',
  employmentType: 'wymiar etatu',
  validThrough: 'termin zgłoszeń',
  geo: 'położenie na mapie',
  openingHoursSpecification: 'godziny otwarcia',
  telephone: 'telefon',
  url: 'adres strony',
  priceRange: 'poziom cen',
  itemListElement: 'pozycje',
  mainEntity: 'treść główna',
  step: 'kroki',
  itemReviewed: 'co oceniasz',
  reviewRating: 'ocena',
  ratingValue: 'ocena',
  thumbnailUrl: 'miniatura',
  uploadDate: 'data dodania',
  duration: 'długość',
  contentUrl: 'plik filmu',
  logo: 'logo',
  sameAs: 'profile w sieci',
  applicationCategory: 'kategoria',
  provider: 'organizator',
});
interface Rule {
  need: string[];
  want: string[];
  rich: boolean;
  more?: (item: any, add: (grade: Problem['grade'], text: string) => void) => void;
}
const list = <T>(value: T | T[] | undefined | null): T[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
const has = (item: any, name: string): boolean => list(item?.[name]).some((value) => value !== '' && value !== null && value !== undefined);
const past = (value: unknown): boolean => {
  const time = Date.parse(String(value));
  return Number.isFinite(time) && time < Date.now() - 864e5;
};
const RULES: Record<string, Rule> = {
  Article: {
    rich: true,
    need: [],
    want: ['headline', 'image', 'author', 'datePublished', 'dateModified'],
    more: (item, add) => {
      if (list(item.author).some((author) => !author?.name)) add('bad', t('Autor nie ma nazwy.'));
    },
  },
  Product: {
    rich: true,
    need: ['name'],
    want: ['image', 'description', 'brand', 'gtin'],
    more: (item, add) => {
      if (!['offers', 'review', 'aggregateRating'].some((name) => has(item, name)))
        add('bad', t('Produkt musi mieć cenę, ocenę albo recenzję.'));
      for (const offer of list(item.offers)) {
        const price = offer?.price ?? offer?.lowPrice ?? offer?.priceSpecification?.price;
        if (price === undefined || !/^\d+(\.\d+)?$/.test(String(price))) add('bad', t('Cena musi być liczbą z kropką, na przykład 19.99.'));
        if (!/^[A-Z]{3}$/.test(String(offer?.priceCurrency ?? offer?.priceSpecification?.priceCurrency ?? '')))
          add('bad', t('Podaj walutę trzema literami, na przykład PLN.'));
        if (!offer?.availability) add('ok', t('Dodaj informację, czy produkt jest dostępny.'));
      }
    },
  },
  Event: {
    rich: true,
    need: ['name', 'startDate', 'location'],
    want: ['endDate', 'description', 'image', 'offers', 'organizer', 'eventStatus'],
    more: (item, add) => {
      if (list(item.location).some((place) => place?.['@type'] === 'Place' && !place.address))
        add('bad', t('Miejsce wydarzenia nie ma adresu.'));
      if (past(item.endDate ?? item.startDate)) add('ok', t('To wydarzenie już się skończyło.'));
      if (item.endDate && Date.parse(item.endDate) < Date.parse(item.startDate)) add('bad', t('Koniec wydarzenia jest przed początkiem.'));
    },
  },
  Recipe: {
    rich: true,
    need: ['name', 'image'],
    want: ['author', 'recipeIngredient', 'recipeInstructions', 'totalTime', 'recipeYield', 'nutrition', 'description'],
  },
  JobPosting: {
    rich: true,
    need: ['title', 'description', 'datePosted', 'hiringOrganization'],
    want: ['baseSalary', 'employmentType', 'validThrough'],
    more: (item, add) => {
      if (!has(item, 'jobLocation') && item.jobLocationType !== 'TELECOMMUTE')
        add('bad', t('Podaj miejsce pracy albo zaznacz pracę zdalną.'));
      if (item.jobLocationType === 'TELECOMMUTE' && !has(item, 'jobLocation') && !has(item, 'applicantLocationRequirements'))
        add('bad', t('Przy pracy zdalnej podaj kraj, z którego można pracować.'));
      if (past(item.validThrough)) add('bad', t('Termin zgłoszeń minął. Usuń ogłoszenie albo zmień datę.'));
    },
  },
  LocalBusiness: {
    rich: true,
    need: ['name', 'address'],
    want: ['telephone', 'openingHoursSpecification', 'geo', 'image', 'priceRange', 'url'],
    more: (item, add) => {
      if (
        has(item, 'address') &&
        !list(item.address).some((address) => typeof address === 'string' || (address.addressLocality && address.streetAddress))
      )
        add('ok', t('Adres nie jest pełny: podaj ulicę i miejscowość.'));
      if (has(item, 'aggregateRating')) add('ok', t('Google nie pokazuje gwiazdek przy ocenie własnej firmy na jej stronie.'));
    },
  },
  BreadcrumbList: {
    rich: true,
    need: ['itemListElement'],
    want: [],
    more: (item, add) => {
      if (list(item.itemListElement).some((step: any) => !step?.position || !(step.name || step.item?.name)))
        add('bad', t('Każdy okruszek musi mieć nazwę i kolejność.'));
    },
  },
  FAQPage: {
    rich: false,
    need: ['mainEntity'],
    want: [],
    more: (item, add) => {
      if (list(item.mainEntity).some((question: any) => !question?.name || !question.acceptedAnswer?.text))
        add('bad', t('Każde pytanie musi mieć odpowiedź.'));
    },
  },
  HowTo: { rich: false, need: ['name', 'step'], want: [] },
  Review: {
    rich: true,
    need: ['author', 'itemReviewed', 'reviewRating'],
    want: ['datePublished'],
    more: (item, add) => {
      const rating = Number(item.reviewRating?.ratingValue);
      if (has(item, 'reviewRating') && (!Number.isFinite(rating) || rating > Number(item.reviewRating.bestRating ?? 5)))
        add('bad', t('Ocena musi być liczbą nie większą niż najwyższa możliwa.'));
      if (has(item, 'itemReviewed') && !item.itemReviewed.name && !item.itemReviewed['@id'])
        add('bad', t('Nie wiadomo, czego dotyczy recenzja.'));
    },
  },
  VideoObject: {
    rich: true,
    need: ['name', 'thumbnailUrl', 'uploadDate'],
    want: ['description', 'duration'],
    more: (item, add) => {
      if (!has(item, 'contentUrl') && !has(item, 'embedUrl')) add('bad', t('Film nie ma adresu pliku ani odtwarzacza.'));
    },
  },
  Organization: { rich: true, need: ['name', 'url'], want: ['logo', 'sameAs'] },
  ProfilePage: { rich: true, need: ['mainEntity'], want: [] },
  SoftwareApplication: { rich: true, need: ['name', 'offers'], want: ['applicationCategory'] },
  Course: { rich: true, need: ['name', 'description', 'provider'], want: [] },
};
const ARTICLES = ['Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'Report'];
const PLACES = [
  'Store',
  'Restaurant',
  'CafeOrCoffeeShop',
  'Bakery',
  'Hotel',
  'BedAndBreakfast',
  'HairSalon',
  'BeautySalon',
  'Dentist',
  'Physician',
  'MedicalClinic',
  'Pharmacy',
  'VeterinaryCare',
  'AutoRepair',
  'LegalService',
  'AccountingService',
  'RealEstateAgent',
  'InsuranceAgency',
  'TravelAgency',
  'HomeAndConstructionBusiness',
  'ExerciseGym',
  'ChildCare',
  'Library',
  'GovernmentOffice',
  'EducationalOrganization',
];
const PAGES = ['WebPage', 'AboutPage', 'ContactPage', 'CollectionPage', 'ItemPage'];
const kindOf = (type: string): string =>
  ARTICLES.includes(type)
    ? 'Article'
    : PLACES.includes(type)
      ? 'LocalBusiness'
      : PAGES.includes(type)
        ? 'WebPage'
        : type.endsWith('Event')
          ? 'Event'
          : type;

/** Dates and addresses in the wrong shape are left out by search engines without a word. */
function shapes(item: any, add: (grade: Problem['grade'], text: string) => void): void {
  for (const name of ['datePublished', 'dateModified', 'startDate', 'endDate', 'datePosted', 'validThrough', 'uploadDate'])
    if (has(item, name) && !/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/.test(String(item[name])))
      add('bad', t('{name}: data musi mieć postać 2026-05-10.', { name: wordFor(name) }));
  for (const name of ['url', 'image', 'thumbnailUrl', 'logo'])
    for (const value of list(item[name])) {
      const address = typeof value === 'string' ? value : (value?.url ?? value?.contentUrl);
      if (typeof address === 'string' && !/^https?:\/\//.test(address))
        add('bad', t('{name}: adres musi zaczynać się od https://.', { name: wordFor(name) }));
    }
}
const wordFor = (name: string): string => t(WORDS[name as keyof typeof WORDS] ?? name);

/** Checks one described thing. */
export function judge(item: Record<string, any>): Fact {
  const type = String(list(item['@type'])[0] ?? '');
  const kind = kindOf(type);
  const rule = RULES[kind];
  const problems: Problem[] = [];
  const add = (grade: Problem['grade'], text: string): void => {
    if (!problems.some((one) => one.text === text)) problems.push({ grade, text });
  };
  if (!type) add('bad', t('Nie wiadomo, czego dotyczą te dane.'));
  for (const name of rule?.need ?? [])
    if (!has(item, name)) add('bad', t('Brakuje: {name}. Bez tego Google pominie te dane.', { name: wordFor(name) }));
  rule?.more?.(item, add);
  shapes(item, add);
  for (const name of rule?.want ?? []) if (!has(item, name)) add('ok', t('Warto dodać: {name}.', { name: wordFor(name) }));
  return {
    type,
    label: t(NAMES[kind as keyof typeof NAMES] ?? (type || '?')),
    name: String(item.name ?? item.headline ?? item.title ?? item.itemReviewed?.name ?? ''),
    rich: !!rule?.rich,
    problems,
    data: item,
  };
}
export function readFacts(html: string): Facts {
  const facts: Fact[] = [];
  const broken: string[] = [];
  for (const [, body] of html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch (error) {
      broken.push((error as Error).message.slice(0, 200));
      continue;
    }
    for (const root of list(data as Record<string, any>))
      for (const item of list<any>(root?.['@graph'] ?? root)) if (item && typeof item === 'object') facts.push(judge(item));
  }
  // What gives a rich result comes first, with the worst at the top.
  const weight = (fact: Fact): number =>
    (fact.problems.some((one) => one.grade === 'bad') ? 4 : 0) +
    (fact.rich ? 2 : 0) +
    (['Organization', 'WebSite'].includes(fact.type) || fact.label === t('Strona') ? -3 : 0);
  return { facts: facts.sort((a, b) => weight(b) - weight(a)), broken };
}
