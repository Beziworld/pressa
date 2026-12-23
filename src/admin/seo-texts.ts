import type { Check } from '@/core/seo/analysis';
import { accessTexts } from './access-texts';
import { t } from './t';

/** What each result of the analysis means for the person who writes. */
const TEXTS: Record<string, () => string> = {
  'phrase-none': () => t('Wpisz frazę główną, aby ocenić, czy tekst na nią odpowiada.'),
  'phrase-good': () => t('Fraza ma dobrą długość.'), 'phrase-long': () => t('Fraza jest długa. Mało kto wpisuje w wyszukiwarkę tyle słów.'),
  'phrase-used': () => t('Tej frazy używają już inne treści ({count}). Będą ze sobą konkurować.'),
  'title-start': () => t('Tytuł zaczyna się od frazy.'), 'title-late': () => t('Fraza jest w tytule, ale daleko. Przesuń ją bliżej początku.'), 'title-none': () => t('W tytule nie ma frazy.'),
  'description-yes': () => t('Opis zawiera frazę.'), 'description-no': () => t('W opisie nie ma frazy.'),
  'intro-yes': () => t('Pierwszy akapit mówi, o czym jest tekst.'), 'intro-no': () => t('Użyj frazy w pierwszym akapicie, aby od razu było wiadomo, o czym jest tekst.'),
  'density-good': () => t('Fraza pada w tekście odpowiednio często: {found}.'), 'density-low': () => t('Fraza pada rzadko: {found}. Użyj jej jeszcze raz albo wstaw synonim.'), 'density-high': () => t('Fraza pada za często: {found}. Zastąp część synonimami.'), 'density-none': () => t('W tekście nie ma frazy.'),
  'slug-yes': () => t('Adres zawiera frazę.'), 'slug-no': () => t('W adresie nie ma frazy.'),
  'heads-good': () => t('Fraza jest w śródtytułach.'), 'heads-none': () => t('Żaden śródtytuł nie nawiązuje do frazy.'), 'heads-many': () => t('Fraza jest w prawie każdym śródtytule. To wygląda nienaturalnie.'),
  'alt-yes': () => t('Opis obrazu zawiera frazę.'), 'alt-no': () => t('Żaden opis obrazu nie nawiązuje do frazy.'),
  'spread-good': () => t('Fraza jest rozłożona równo w całym tekście.'), 'spread-poor': () => t('Fraza skupia się w jednym miejscu. Wróć do niej w dalszych częściach.'),
  'link-competes': () => t('Odnośnik z tą samą frazą prowadzi gdzie indziej i podpowiada wyszukiwarce inną stronę.'),
  'title-empty': () => t('Dodaj tytuł.'), 'title-fits': () => t('Tytuł mieści się w wynikach.'), 'title-wide': () => t('Tytuł jest za szeroki i zostanie ucięty.'), 'title-short': () => t('Tytuł jest krótki. Masz jeszcze miejsce na konkret.'),
  'description-empty': () => t('Nie ma opisu. Wyszukiwarka wybierze fragment sama.'), 'description-fits': () => t('Opis ma dobrą długość.'), 'description-long': () => t('Opis ma {length} znaków i może zostać ucięty po 156.'), 'description-short': () => t('Opis ma {length} znaków. Wykorzystaj miejsce do 156.'),
  'length-good': () => t('Tekst ma {words} słów. Wystarczy.'), 'length-short': () => t('Tekst ma {words} słów. Zalecamy co najmniej {wanted}.'),
  'inner-yes': () => t('Tekst prowadzi do innych stron witryny.'), 'inner-no': () => t('Dodaj odnośnik do innej treści w witrynie.'), 'outer-yes': () => t('Tekst odsyła do źródeł poza witryną.'), 'outer-no': () => t('Rozważ odnośnik do źródła poza witryną.'),
  'images-no': () => t('W tekście nie ma obrazów.'), 'h1-in-text': () => t('Nagłówek H1 jest zarezerwowany dla tytułu. W tekście zacznij od H2.'),
  ...accessTexts(t),
  'reading-little': () => t('Za mało tekstu, aby ocenić czytelność.'),
  'sentences-good': () => t('Długość zdań jest w porządku: {share}% ma ponad 20 słów.'), 'sentences-long': () => t('{share}% zdań ma ponad 20 słów. Podziel część z nich.'),
  'paragraphs-good': () => t('Akapity mają dobrą długość.'), 'paragraphs-long': () => t('Za długie akapity: {count}. Podziel je na krótsze niż 150 słów.'),
  'heads-often': () => t('Śródtytuły dobrze dzielą tekst.'), 'heads-rare': () => t('Między śródtytułami jest ponad 300 słów. Dodaj kolejny.'),
  'starts-varied': () => t('Zdania zaczynają się różnie.'), 'starts-same': () => t('Kolejne zdania zaczynają się od tego samego słowa: {count}.'),
  'joins-good': () => t('Zdania łączą się ze sobą: {share}% ma słowa łączące.'), 'joins-few': () => t('Tylko {share}% zdań ma słowa łączące, na przykład „dlatego”, „jednak”, „na przykład”.'),
  'passive-good': () => t('Strona bierna: {share}% zdań. W porządku.'), 'passive-much': () => t('Strona bierna jest w {share}% zdań. Napisz, kto co robi.'),
  'fog-easy': () => t('Tekst jest łatwy: wystarczy {fog} lat nauki.'), 'fog-medium': () => t('Tekst jest średnio trudny: {fog} lat nauki.'), 'fog-hard': () => t('Tekst jest trudny: {fog} lat nauki. Skróć zdania i wybierz prostsze słowa.'),
};
export const describeCheck = ({ id, values = {} }: Check): string => (TEXTS[id]?.() ?? id).replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
