import { t } from '@/core/i18n';

/**
 * What to do about an error. The message says what has happened; this adds why, and one link or
 * step that leads out of it. Messages are recognised by their Polish text, which is their key.
 */
export interface Advice {
  why: string;
  to?: string;
  label?: string;
}
const LIST: [RegExp, () => Advice][] = [
  [
    /^Ktoś zapisał tę treść w międzyczasie/,
    () => ({
      why: t('Ty i ta osoba macie otwartą tę samą treść. Twoje zmiany są jeszcze w tym oknie, więc skopiuj je, zanim odświeżysz stronę.'),
    }),
  ],
  [
    /^Podaj hasło, a potem/,
    () => ({ why: t('Ważne zmiany potwierdzasz hasłem raz na 15 minut, żeby nikt nie zrobił ich przy Twoim otwartym komputerze.') }),
  ],
  [
    /^Pliki \..+ są niedozwolone/,
    () => ({ why: t('Biblioteka przyjmuje obrazy, dokumenty, dźwięk i film. Plik innego rodzaju spakuj do ZIP albo zapisz jako PDF.') }),
  ],
  [
    /^Plik przekracza/,
    () => ({
      why: t('Limit ustawia właściciel witryny. Zdjęcie możesz też zmniejszyć przed wgraniem, a film umieścić w serwisie wideo.'),
      to: '/admin/settings/media',
      label: t('Zmień limit'),
    }),
  ],
  [
    /^(Wgrany plik wygasł|Wybierz plik)/,
    () => ({ why: t('Wgrane pliki czekają godzinę, a przeglądarka nie zapamiętuje ich po powrocie do formularza.') }),
  ],
  [
    /uprawnień|^Nie masz prawa|^Brak uprawnień/,
    () => ({ why: t('Decyduje o tym rola Twojego konta. Poproś administratora witryny o zmianę albo o wykonanie tej operacji.') }),
  ],
  [/^Przed publikacją uzupełnij/, () => ({ why: t('Te pola oznaczono jako wymagane. Możesz też zapisać szkic i dokończyć później.') })],
  [/^Zaznacz co najmniej/, () => ({ why: t('Zaznacz pola po lewej stronie listy. Pole w nagłówku zaznacza całą stronę.') })],
  [/^Wybierz operację/, () => ({ why: t('Rozwiń listę „Z zaznaczonymi” pod tabelą i wskaż, co zrobić.') })],
  [
    / już trwa|jeszcze trwa/,
    () => ({
      why: t('Długie prace idą jedna po drugiej, żeby sobie nie przeszkadzały.'),
      to: '/admin/schedule',
      label: t('Zobacz postęp'),
    }),
  ],
  [
    /^Trwa .*kopi|kopi[aię] zapasow/i,
    () => ({
      why: t('Kopie powstają w tle. Gdy zabraknie miejsca na dysku, usuń najstarsze albo wysyłaj je poza serwer.'),
      to: '/admin/x/backup/list',
      label: t('Otwórz kopie'),
    }),
  ],
  [
    /^(Nie udało się pobrać|Wyszukiwarka adresów nie odpowiada|serwer odpowiedział|Nie udało się połączyć)|nie odpowiada/,
    () => ({ why: t('Druga strona nie odpowiedziała na czas albo odmówiła. To zwykle mija samo, więc spróbuj ponownie za kilka minut.') }),
  ],
  [
    /nadawc|SMTP|^Poczta/i,
    () => ({
      why: t('Serwer poczty odrzucił dane logowania albo adres nadawcy. Porównaj je z tymi, które podaje Twój dostawca poczty.'),
      to: '/admin/mail',
      label: t('Sprawdź pocztę'),
    }),
  ],
  [
    /^Obecne hasło|^Hasło .*nieprawidłowe|^To nie jest Twoje hasło/,
    () => ({ why: t('Sprawdź, czy nie jest włączony Caps Lock i czy klawiatura ma dobry układ.') }),
  ],
  [
    /^Ten widok|^Tej operacji|^Nic nie cofnęliśmy/,
    () => ({
      why: t('Cofać można przez dobę i tylko to, czego nikt później nie zmienił.'),
      to: '/admin/undo',
      label: t('Ostatnie operacje'),
    }),
  ],
  [
    /z innego miejsca|Został wysłany z innej witryny/,
    () => ({
      why: t('Adres w przeglądarce różni się od adresu witryny w ustawieniach.'),
      to: '/admin/settings/general',
      label: t('Sprawdź adres witryny'),
    }),
  ],
  [
    /^Coś poszło nie tak|^Nieznana operacja/,
    () => ({
      why: t(
        'To błąd po naszej stronie, a nie Twój. Odśwież stronę i spróbuj jeszcze raz. Gdy wróci, administrator znajdzie opis w dzienniku serwera.',
      ),
    }),
  ],
];
/** Faults of the environment, which come with a code instead of a sentence for people. */
const CODES: [RegExp, () => { text: string } & Advice][] = [
  [
    /^(ENOSPC|ER_RECORD_FILE_FULL|53100)$/,
    () => ({
      text: t('Na serwerze skończyło się miejsce.'),
      why: t('Usuń stare kopie zapasowe i pliki z kosza albo zwiększ miejsce u dostawcy hostingu.'),
      to: '/admin/tools',
      label: t('Zobacz, co zajmuje miejsce'),
    }),
  ],
  [
    /^(EACCES|EPERM|EROFS)$/,
    () => ({
      text: t('Serwer nie pozwala zapisać pliku.'),
      why: t('Folder z danymi musi należeć do konta, na którym działa Pressa. Ustawisz to w panelu hostingu.'),
      to: '/admin/tools',
      label: t('Otwórz narzędzia'),
    }),
  ],
  [
    /^(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNRESET|PROTOCOL_CONNECTION_LOST|57P01)$/,
    () => ({
      text: t('Nie udało się połączyć z serwerem, którego potrzebuje ta operacja.'),
      why: t('Może to być baza danych, poczta albo usługa z zewnątrz. Spróbuj za kilka minut, a gdy to nie minie, napisz do hostingu.'),
    }),
  ],
  [
    /^(ER_LOCK|40P01|40001|SQLITE_BUSY|ER_CHECKREAD)/,
    () => ({ text: t('Ktoś zapisywał to samo w tej samej chwili.'), why: t('Nic nie zginęło. Kliknij jeszcze raz.') }),
  ],
];
export const adviceFor = (message: string): Advice | null => LIST.find(([test]) => test.test(message))?.[1]() ?? null;
/** SQLite tells its faults apart with numbers: 13 is a full disk, 8 a file only for reading, 5 and 6 a busy database. */
const SQLITE: Record<number, string> = { 5: 'SQLITE_BUSY', 6: 'SQLITE_BUSY', 8: 'EACCES', 13: 'ENOSPC' };
export function codeOf(error: unknown): string {
  const { code, errcode } = (error ?? {}) as { code?: unknown; errcode?: unknown };
  return SQLITE[Number(errcode) & 255] ?? (typeof code === 'string' ? code : '');
}
export function faultOf(code: string): ({ text: string } & Advice) | null {
  return CODES.find(([test]) => test.test(code))?.[1]() ?? null;
}
