type Say = (text: string) => string;
/** What each obstacle means for the person who writes. The browser and the server share these texts and bring their own translations. */
export const accessTexts = (t: Say): Record<string, () => string> => ({
  'a11y-good': () => t('Nie widzimy przeszkód w tym tekście.'),
  'a11y-heading-skip': () => t('Nagłówek „{example}” pomija poziom. Zmień go z H{level} na H{wanted}.'),
  'a11y-heading-empty': () => t('Puste nagłówki: {count}. Usuń je.'),
  'a11y-heading-fake': () => t('„{example}” wygląda jak nagłówek, ale nim nie jest. Zmień ten akapit w nagłówek.'),
  'a11y-alt-none': () => t('Obrazy bez opisu: {count}, na przykład {example}. Opisz je, chyba że to tylko ozdoba.'),
  'a11y-alt-file': () => t('Opis obrazu „{example}” to nazwa pliku. Napisz, co na nim widać.'),
  'a11y-alt-long': () => t('Opis obrazu jest dłuższy niż 250 znaków. Przenieś szczegóły do tekstu.'),
  'a11y-link-empty': () => t('Odnośniki bez tekstu: {count}. Czytnik ekranu przeczyta sam adres.'),
  'a11y-link-vague': () => t('Odnośnik „{example}” nie mówi, dokąd prowadzi.'),
  'a11y-link-address': () => t('Zamiast adresu „{example}” napisz, co pod nim jest.'),
  'a11y-link-same': () => t('Kilka odnośników „{example}” prowadzi w różne miejsca. Nazwij je różnie.'),
  'a11y-table-head': () => t('Tabele bez wiersza nagłówka: {count}. Włącz go w ustawieniach tabeli.'),
  'a11y-film-captions': () => t('Filmy bez napisów: {count}. Dodaj plik z napisami w ustawieniach filmu.'),
  'a11y-transcript': () => t('Dodaj transkrypcję do nagrania i sprawdź, czy film ma napisy.'),
  'a11y-capitals': () => t('Zdanie pisane wielkimi literami trudno się czyta: „{example}”.'),
});
