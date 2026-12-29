import { withDefaults, type Field } from '../fields.ts';
import { ownFields, t } from '../i18n.ts';
import { option } from '../options.ts';
import { contentTypes, taxonomies } from '../types.ts';
import { branchFields } from './local.ts';

/** Names in templates, with what they stand for. */
export const VARIABLES = [
  'title',
  'site',
  'tagline',
  'sep',
  'page',
  'category',
  'author',
  'date',
  'year',
  'excerpt',
  'description',
] as const;
const HELP = 'Zmienne: %title%, %site%, %tagline%, %sep%, %page%, %category%, %author%, %date%, %year%, %excerpt%, %description%.';

/** Schema types offered for an entry; an empty choice follows the kind of the content. */
export const SCHEMAS: Record<string, string> = {
  '': 'Zgodnie z rodzajem treści',
  Article: 'Artykuł',
  NewsArticle: 'Wiadomość',
  BlogPosting: 'Wpis na blogu',
  TechArticle: 'Poradnik techniczny',
  AboutPage: 'O nas',
  ContactPage: 'Kontakt',
  CollectionPage: 'Zbiór treści',
  WebPage: 'Zwykła strona',
  none: 'Bez schematu',
};

export const seoSections = (): { title: string; help?: string; fields: Field[] }[] => [
  {
    title: 'Wyszukiwarki',
    fields: [
      {
        name: 'enabled',
        label: 'Dodawaj znaczniki SEO do stron',
        type: 'toggle',
        default: true,
        help: 'Wyłącz, jeśli robi to inna wtyczka.',
      },
      {
        name: 'separator',
        label: 'Znak między tytułem a nazwą witryny',
        type: 'select',
        required: true,
        default: '-',
        options: { '-': '-', '|': '|', '·': '·', '•': '•', '›': '›' },
      },
      { name: 'home_title', label: 'Tytuł strony głównej', type: 'text', help: 'Puste: nazwa i opis witryny.' },
      { name: 'home_description', label: 'Opis strony głównej', type: 'textarea' },
      { name: 'hide_archives', label: 'Nie indeksuj archiwów dat i autorów', type: 'toggle' },
      { name: 'google', label: 'Kod weryfikacyjny Google', type: 'text', help: 'Sama wartość z atrybutu content.' },
      { name: 'bing', label: 'Kod weryfikacyjny Bing', type: 'text' },
      { name: 'pinterest', label: 'Kod weryfikacyjny Pinterest', type: 'text' },
    ],
  },
  {
    title: 'Szablony tytułów i opisów',
    help: HELP,
    fields: [
      ...contentTypes().flatMap((type): Field[] => [
        {
          name: `title_${type.name}`,
          label: t('{name}: tytuł', { name: type.label }),
          type: 'text',
          default: '%title% %page% %sep% %site%',
        },
        { name: `description_${type.name}`, label: t('{name}: opis', { name: type.label }), type: 'text', default: '%excerpt%' },
      ]),
      ...taxonomies().flatMap((item): Field[] => [
        {
          name: `title_tax_${item.name}`,
          label: t('{name}: tytuł', { name: item.label }),
          type: 'text',
          default: '%title% %page% %sep% %site%',
        },
        { name: `description_tax_${item.name}`, label: t('{name}: opis', { name: item.label }), type: 'text', default: '%description%' },
      ]),
      { name: 'title_author', label: 'Strona autora: tytuł', type: 'text', default: '%title% %page% %sep% %site%' },
      { name: 'title_date', label: 'Archiwum dat: tytuł', type: 'text', default: '%title% %page% %sep% %site%' },
    ],
  },
  {
    title: 'Media społecznościowe i organizacja',
    fields: [
      { name: 'image', label: 'Domyślny obraz udostępnień', type: 'image', help: 'Najlepiej 1200 × 630 px.' },
      { name: 'organization', label: 'Nazwa organizacji', type: 'text', help: 'Puste: nazwa witryny.' },
      { name: 'logo', label: 'Logo organizacji', type: 'image' },
      { name: 'profiles', label: 'Profile w sieci', type: 'textarea', help: 'Jeden adres w wierszu.' },
    ],
  },
  {
    title: 'Firma i oddziały',
    help: 'Dane dla wyników lokalnych i dla bloków „Oddziały” i „Godziny otwarcia”. Godziny wpisz tak: 9:00-17:00, a przerwę po przecinku.',
    fields: branchFields(),
  },
  {
    title: 'Automaty',
    fields: [
      { name: 'auto_redirects', label: 'Przekierowuj stare adresy po zmianie adresu treści', type: 'toggle', default: true },
      { name: 'log_missing', label: 'Zapisuj nieznalezione adresy', type: 'toggle', default: true },
      {
        name: 'llms',
        label: 'Udostępniaj plik llms.txt i wersje Markdown',
        type: 'toggle',
        default: true,
        help: 'Krótki przewodnik po witrynie dla asystentów AI: najważniejsze strony i najnowsze wpisy z opisami. Każda strona dostaje też wersję Markdown pod adresem z dopiskiem ?format=markdown.',
      },
      {
        name: 'news',
        label: 'Mapa wiadomości dla Google News',
        type: 'toggle',
        help: 'Adres /sitemap-news.xml z treściami z ostatnich dwóch dni. Dla redakcji, które Google News już zna.',
      },
      {
        name: 'outer_links',
        label: 'Sprawdzaj odnośniki do innych stron',
        type: 'toggle',
        default: true,
        help: 'Serwer pyta je co kilka tygodni, po kolei.',
      },
      {
        name: 'indexnow',
        label: 'Powiadamiaj wyszukiwarki o zmianach (IndexNow)',
        type: 'toggle',
        help: 'Po publikacji i zmianie treści jej adres trafi do Bing, Seznam, Yandex i Naver. Google z tego nie korzysta.',
      },
    ],
  },
];
export const seoFieldList = (): Field[] => seoSections().flatMap((section) => section.fields);
/** Saved settings with defaults; on the public site texts come in the language of the page. */
export const seoSettings = (): Record<string, any> => {
  const fields = seoFieldList();
  return ownFields(fields, withDefaults(fields, option('seo')));
};

/** Fields of an entry. They are declared like any others, so they are translated, exported and moved with it. */
export const seoEntryFields = (type: string): Field[] => {
  const definition = contentTypes().find((item) => item.name === type);
  if (!definition) return [];
  const main = taxonomies().find((item) => item.hierarchical && definition?.taxonomies.includes(item.name));
  return [
    {
      name: 'seo_focus',
      label: 'Fraza główna',
      type: 'text',
      placeholder: 'pielęgnacja ogrodu zimą',
      help: 'To, co ktoś wpisze w wyszukiwarkę, aby trafić na tę stronę. Odmianę rozpoznamy. Cudzysłów wymaga dokładnego brzmienia.',
    },
    { name: 'seo_synonyms', label: 'Synonimy frazy', type: 'text', help: 'Oddziel przecinkami.' },
    { name: 'seo_related', label: 'Dodatkowe frazy', type: 'text', help: 'Do pięciu, oddzielonych przecinkami. Każdą ocenimy osobno.' },
    {
      name: 'seo_title',
      label: 'Tytuł w wynikach wyszukiwania',
      type: 'text',
      help: 'Puste: według szablonu z ustawień SEO. Możesz użyć zmiennych, na przykład %title% %sep% %site%.',
    },
    { name: 'seo_description', label: 'Opis', type: 'textarea', help: 'Puste: zajawka. Najlepiej od 120 do 156 znaków.' },
    { name: 'seo_image', label: 'Obraz udostępnień', type: 'image', help: 'Puste: obraz wyróżniający.' },
    { name: 'seo_social_title', label: 'Tytuł udostępnień', type: 'text', help: 'Puste: tytuł z wyników wyszukiwania.' },
    { name: 'seo_social_description', label: 'Opis udostępnień', type: 'textarea' },
    ...(main
      ? [
          {
            name: 'seo_primary',
            label: 'Kategoria główna',
            type: 'term',
            taxonomy: main.name,
            help: 'Trafia do okruszków i adresu, gdy treść ma kilka kategorii.',
          } satisfies Field,
        ]
      : []),
    {
      name: 'seo_cornerstone',
      label: 'Treść kluczowa',
      type: 'toggle',
      help: 'Najważniejsze teksty witryny: mają być dłuższe, aktualne i najczęściej linkowane.',
    },
    { name: 'seo_schema', label: 'Rodzaj w danych strukturalnych', type: 'select', options: SCHEMAS },
    { name: 'seo_canonical', label: 'Adres kanoniczny', type: 'url', help: 'Tylko gdy ten sam tekst ma inne, właściwe miejsce.' },
    { name: 'seo_noindex', label: 'Nie pokazuj w wyszukiwarkach', type: 'toggle' },
    { name: 'seo_nofollow', label: 'Nie podążaj za odnośnikami', type: 'toggle' },
  ];
};
/** What an owner may say about a category or a tag. */
export interface TermSeo {
  title?: string;
  description?: string;
  noindex?: boolean;
}
