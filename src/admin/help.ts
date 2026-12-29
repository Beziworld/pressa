import { t } from '@/core/i18n';

/** A short guide to a screen, opened next to it. Every sentence is about what a person can do here and now. */
export interface Help {
  about: string;
  steps: string[];
  /** Screens that go with this one. */ see?: [label: string, url: string][];
}
const HELP: [RegExp, () => Help][] = [
  [
    /^\/admin$/,
    () => ({
      about: t('Kokpit pokazuje, co czeka na Ciebie i w jakim stanie jest witryna.'),
      steps: [
        t('Zacznij od „Czeka na Ciebie”: to komentarze, uwagi i teksty do przejrzenia.'),
        t('Ctrl K otwiera wyszukiwarkę. Możesz też wpisać polecenie, na przykład „dodaj stronę”.'),
        t('Przycisk „Ułóż kokpit” zmienia kolejność części i chowa te, których nie potrzebujesz.'),
      ],
      see: [[t('Ułóż witrynę z kreatorem'), '/admin/start']],
    }),
  ],
  [
    /^\/admin\/content\/[\w-]+$/,
    () => ({
      about: t('Lista wszystkich treści tego rodzaju, także szkiców i zaplanowanych.'),
      steps: [
        t('Kliknij tytuł, żeby otworzyć edytor.'),
        t('Zaznacz kilka pozycji i wybierz pod listą, co z nimi zrobić. Zmiany możesz cofnąć przez dobę.'),
        t('„Dostosuj widok” dodaje filtry i kolumny. Widok zapiszesz pod własną nazwą.'),
        t('Tablica i Kalendarz pozwalają przeciągać treści. To samo zrobisz przyciskiem na karcie.'),
      ],
      see: [[t('Kalendarz'), '/admin/calendar']],
    }),
  ],
  [
    /^\/admin\/content\/[\w-]+\/import$/,
    () => ({
      about: t('Wczytuje wiele treści naraz z arkusza.'),
      steps: [
        t('Zapisz arkusz jako CSV. Pierwszy wiersz to nazwy kolumn.'),
        t('Przypisz kolumny do miejsc. Znane nazwy łączymy sami.'),
        t('„Sprawdź” pokazuje wynik i niczego nie zmienia.'),
        t('Po imporcie możesz przenieść dodane treści do kosza jednym przyciskiem.'),
      ],
    }),
  ],
  [
    /^\/admin\/releases$/,
    () => ({
      about: t('Wydanie zbiera treści, menu i części witryny, które mają się pojawić w tej samej chwili.'),
      steps: [
        t('Dodaj szkice, zmiany opublikowanych treści i menu.'),
        t('Obejrzyj całą witrynę tak, jak będzie wyglądała po wydaniu. Goście jeszcze nic nie widzą.'),
        t('Wydaj teraz albo ustal termin. Gdy coś stoi na przeszkodzie, nie wyjdzie nic.'),
      ],
      see: [[t('Kalendarz'), '/admin/calendar']],
    }),
  ],
  [
    /^\/admin\/calendar$/,
    () => ({
      about: t('Widać tu, co i kiedy ukaże się na stronie.'),
      steps: [
        t('Przeciągnij treść na inny dzień albo użyj przycisku z zegarem.'),
        t('Szkic z datą sam się nie opublikuje. Data mówi tylko, na kiedy ma być gotowy.'),
      ],
    }),
  ],
  [
    /^\/admin\/media(\/\d+)?$/,
    () => ({
      about: t('Tu są wszystkie zdjęcia, dokumenty i filmy witryny.'),
      steps: [
        t('Przeciągnij pliki z komputera na listę, a na telefonie zrób zdjęcie od razu.'),
        t('Kliknij plik, żeby go opisać. Opis czytają osoby niewidome i wyszukiwarki.'),
        t('Plik podmienisz pod tym samym adresem, więc zmieni się wszędzie, gdzie go użyto.'),
        t('Usunięty plik czeka w koszu.'),
      ],
    }),
  ],
  [
    /^\/admin\/comments$/,
    () => ({
      about: t('Komentarze czekające na decyzję i te już opublikowane.'),
      steps: [
        t('Zatwierdź, odpowiedz albo oznacz jako spam. Filtr uczy się na Twoich decyzjach.'),
        t('Komentarze włączysz i wyłączysz dla całej witryny w ustawieniach.'),
      ],
      see: [[t('Ustawienia komentarzy'), '/admin/settings/comments']],
    }),
  ],
  [
    /^\/admin\/approvals$/,
    () => ({
      about: t('Teksty, które czekają na Twoją zgodę przed publikacją.'),
      steps: [t('Otwórz podgląd, przeczytaj i zatwierdź albo zwróć z uwagą.')],
    }),
  ],
  [
    /^\/admin\/themes$/,
    () => ({
      about: t('Motyw decyduje o wyglądzie witryny.'),
      steps: [
        t('„Podgląd” pokazuje motyw na Twoich treściach. Goście nadal widzą obecny.'),
        t('Po zmianie motywu treści, menu i logo zostają.'),
      ],
      see: [
        [t('Dostosuj'), '/admin/customize'],
        [t('Czcionki'), '/admin/fonts'],
      ],
    }),
  ],
  [
    /^\/admin\/customize$/,
    () => ({
      about: t('Zmieniasz kolory, logo i układ, a obok widzisz stronę.'),
      steps: [
        t('Podgląd widzisz tylko Ty, do czasu zapisania.'),
        t('Kliknij element na podglądzie, żeby przejść do jego ustawień.'),
        t('Kod QR otwiera podgląd na telefonie.'),
        t('Poprzedni wygląd przywrócisz z listy wersji.'),
      ],
    }),
  ],
  [
    /^\/admin\/parts$/,
    () => ({
      about: t('Nagłówek, stopka, listy i okna witryny ułożone w edytorze.'),
      steps: [
        t('Dodaj część i ułóż ją z bloków jak zwykłą stronę.'),
        t('W ustawieniach części wskaż, na których stronach ma działać. Wygrywa najdokładniejsza reguła.'),
        t('Bez własnej części działa ta z motywu.'),
      ],
    }),
  ],
  [
    /^\/admin\/menus$/,
    () => ({
      about: t('Menu to odnośniki w nagłówku i stopce.'),
      steps: [
        t('Dodaj pozycję i wskaż stronę, kategorię albo adres.'),
        t('Zagłębienie tworzy menu rozwijane.'),
        t('Zaznacz miejsce, w którym menu ma się pokazać. Bez tego nigdzie go nie widać.'),
      ],
    }),
  ],
  [
    /^\/admin\/widgets$/,
    () => ({ about: t('Małe elementy obok treści albo w stopce.'), steps: [t('Dodaj widget do miejsca, które daje motyw, i zapisz.')] }),
  ],
  [
    /^\/admin\/fonts$/,
    () => ({
      about: t('Czcionki działają z Twojego serwera, więc Google nie widzi gości.'),
      steps: [t('Wgraj plik WOFF2 albo pobierz rodzinę z Google Fonts.'), t('Wybierz ją potem w ekranie Dostosuj.')],
      see: [[t('Dostosuj'), '/admin/customize']],
    }),
  ],
  [
    /^\/admin\/seo\//,
    () => ({
      about: t('Jak witrynę widzą wyszukiwarki.'),
      steps: [
        t('Przegląd wymienia to, co warto poprawić, od najważniejszego.'),
        t('Tytuły i opisy wielu stron zmienisz na jednej liście.'),
        t('„Frazy i ruch” pokazuje treści, które tracą czytelników albo ze sobą konkurują.'),
        t('„Dane strukturalne” sprawdzą, czy Google zrozumie produkt, przepis albo wydarzenie.'),
        t('Gdy zmieniasz albo usuwasz adres, ustaw przekierowanie, żeby stare odnośniki działały.'),
      ],
    }),
  ],
  [
    /^\/admin\/accessibility$/,
    () => ({
      about: t('Przeszkody w tekstach, które zatrzymują osoby niewidome, niesłyszące i używające klawiatury.'),
      steps: [
        t('Sprawdź witrynę, a potem popraw treści od góry listy.'),
        t('W edytorze te same uwagi widać na bieżąco, pod oceną czytelności.'),
        t('Przygotuj szkic oświadczenia i dodaj odnośnik do stopki.'),
      ],
    }),
  ],
  [
    /^\/admin\/(multilingual|beside)/,
    () => ({
      about: t('Tłumaczenia treści i to, czy nadążają za oryginałem.'),
      steps: [
        t('Kliknij stan przy języku, żeby tłumaczyć zdanie po zdaniu obok oryginału.'),
        t('Po zmianie oryginału do przetłumaczenia zostają tylko nowe zdania.'),
        t('Zaznacz treści i pobierz plik XLIFF dla biura tłumaczeń. Gotowy wczytasz na dole.'),
      ],
    }),
  ],
  [
    /^\/admin\/bots$/,
    () => ({
      about: t('Jakie programy czytają witrynę, ile kosztują serwer i co zmienili na niej asystenci.'),
      steps: [
        t('Zacznij od kolumny „Czas serwera”: na górze są boty, które kosztują najwięcej.'),
        t('Których nie wpuszczać i jak często mogą wracać, ustawisz w Ustawieniach, w sekcji Boty.'),
        t('Zmiany asystenta cofniesz w drugiej zakładce. To, co ktoś poprawił później, zostaje.'),
      ],
    }),
  ],
  [
    /^\/admin\/server$/,
    () => ({
      about: t('Miejsce, certyfikat i domena, a także zmiana adresu i przenosiny na inny serwer.'),
      steps: [
        t('Przed zmianą domeny ustaw jej DNS i dodaj ją w panelu hostingu, a potem sprawdź adres tutaj.'),
        t('Kod do przenosin traktuj jak hasło i odwołaj go po przeprowadzce.'),
      ],
    }),
  ],
  [
    /^\/admin\/pulse$/,
    () => ({
      about: t('Czy strona działa równo: błędy, czas odpowiedzi, baza i programy na serwerze.'),
      steps: [
        t('Zajrzyj tu po aktualizacji. Pionowa kreska pokazuje, kiedy zmieniła się wersja.'),
        t('Gdy baza ma niespójności, naprawisz je jednym przyciskiem, a przedtem powstanie kopia.'),
      ],
    }),
  ],
  [
    /^\/admin\/manual/,
    () => ({
      about: t('Podręcznik do tej wersji Pressy. Działa też bez internetu.'),
      steps: [
        t('Szukaj swoimi słowami, na przykład „hasło” albo „kopia”.'),
        t('Rozdział o ekranie, na którym jesteś, znajdziesz w tej pomocy.'),
      ],
    }),
  ],
  [
    /^\/admin\/news$/,
    () => ({
      about: t('Wiadomości od strony i od osób, z którymi pracujesz.'),
      steps: [
        t('Kliknij wiadomość, żeby przejść do sprawy. Zniknie wtedy z licznika.'),
        t('Na dole wybierzesz, co ma też przychodzić e-mailem, od razu albo raz dziennie.'),
      ],
    }),
  ],
  [
    /^\/admin\/copy$/,
    () => ({
      about: t('Miejsce na próby obok prawdziwej strony.'),
      steps: [
        t('Utwórz kopię i zmieniaj w niej, co chcesz. Goście jej nie widzą.'),
        t('Gdy wszystko gra, przenieś zmiany. Zamówienia i zgłoszenia, które przyszły w tym czasie, zostaną.'),
      ],
    }),
  ],
  [
    /^\/admin\/changes$/,
    () => ({
      about: t('Kto zmienił ustawienia, kiedy i na co.'),
      steps: [t('Każdą zmianę cofniesz jednym przyciskiem. Późniejsze zmiany innych pól zostaną.')],
    }),
  ],
  [
    /^\/admin\/docs$/,
    () => ({
      about: t('Teksty, nad którymi pracujesz: robocze i te ze strony.'),
      steps: [
        t('Dokument roboczy widzisz tylko Ty, dopóki go nie udostępnisz.'),
        t('Plik Word albo adres z Dokumentów Google wczytasz razem z obrazami i komentarzami.'),
        t('Gotowy dokument zamienisz we wpis przyciskiem w edytorze.'),
      ],
    }),
  ],
  [
    /^\/admin\/shield$/,
    () => ({
      about: t('Kogo strona nie wpuszcza i dlaczego.'),
      steps: [
        t('Nową zasadę najpierw włącz na próbę: zobaczysz, kogo by zatrzymała.'),
        t('Gdy na próbie pojawią się Twoi ludzie, dopisz ich adresy do zaufanych.'),
        t('Zablokowany właściciel dostaje link na swój e-mail prosto ze strony z blokadą.'),
      ],
    }),
  ],
  [
    /^\/admin\/faults$/,
    () => ({
      about: t('Błędy, o których goście zwykle nie piszą.'),
      steps: [
        t('Zacznij od tych, które powtarzają się najczęściej.'),
        t('Szczegóły skopiuj osobie, która opiekuje się stroną.'),
        t('Po naprawie naciśnij „Załatwione”. Jeśli błąd wróci, znowu go zobaczysz.'),
      ],
    }),
  ],
  [
    /^\/admin\/outbox$/,
    () => ({
      about: t('Co strona wysłała do innych systemów i co jeszcze czeka.'),
      steps: [
        t('Gdy druga strona nie działa, nic nie trzeba robić: ponowimy sami.'),
        t('„Poddaliśmy się” najczęściej oznacza zły klucz. Popraw go we wtyczce i ponów wysyłkę.'),
      ],
    }),
  ],
  [
    /^\/admin\/speed$/,
    () => ({
      about: t('Ile waży każda strona, jak szybko się otwiera i co ją spowalnia.'),
      steps: [
        t('Zacznij od listy „Zacznij od tego”: jest na niej to, co daje największy zysk.'),
        t('Stare zdjęcia odchudzisz w zakładce Obrazy. Oryginały zostają.'),
        t('Gdy goście widzą starą treść, w zakładce Gotowe strony sprawdź inne pamięci po drodze.'),
      ],
      links: [{ label: t('Ustawienia szybkości'), url: '/admin/settings/speed' }],
    }),
  ],
  [
    /^\/admin\/searches$/,
    () => ({
      about: t('Czego goście szukają na Twojej witrynie.'),
      steps: [t('Hasła bez wyników mówią, o czym warto napisać.'), t('Do hasła możesz przypiąć treść, która ma być pierwsza.')],
    }),
  ],
  [
    /^\/admin\/translations$/,
    () => ({
      about: t('Teksty motywu i wtyczek w językach witryny.'),
      steps: [t('Znajdź tekst, wpisz tłumaczenie i zapisz.'), t('Własny tekst wygrywa z tym, który przyszedł z aktualizacją.')],
      see: [[t('Języki witryny'), '/admin/settings/languages']],
    }),
  ],
  [
    /^\/admin\/company$/,
    () => ({
      about: t('Logowanie kontem firmowym i konta, którymi zarządza system firmy.'),
      steps: [
        t('Załóż aplikację w systemie firmowym i przepisz tu jej dane.'),
        t('Sprawdź logowanie w drugiej przeglądarce, zanim wyłączysz hasła.'),
        t('Z SCIM konto wyłączone w firmie traci dostęp od razu, a z OpenID Connect w ciągu minuty.'),
      ],
    }),
  ],
  [
    /^\/admin\/users$/,
    () => ({
      about: t('Konta osób, które mogą się zalogować.'),
      steps: [
        t('Dodaj konto dla każdej osoby zamiast dzielić jedno hasło.'),
        t('Rola decyduje, co wolno. Redaktor zajmuje się treścią, a autor tylko własną.'),
        t('Usuwając konto, wskażesz, kto przejmie treści.'),
      ],
      see: [
        [t('Role i uprawnienia'), '/admin/roles'],
        [t('Pokaż panel'), '/admin/guest'],
      ],
    }),
  ],
  [
    /^\/admin\/users\//,
    () => ({
      about: t('Dane konta, hasło i wygląd panelu.'),
      steps: [
        t('Włącz logowanie dwuskładnikowe. Samo hasło można wykraść.'),
        t('Powiadomienia włączasz osobno na każdym urządzeniu.'),
        t('Kolory, wielkość tekstu i odstępy zmieniają tylko Twój panel.'),
      ],
      see: [[t('Bezpieczeństwo konta'), '/admin/security']],
    }),
  ],
  [
    /^\/admin\/security$/,
    () => ({
      about: t('Kto i skąd jest zalogowany na Twoje konto.'),
      steps: [
        t('Dodaj klucz dostępu: zalogujesz się odciskiem palca albo twarzą.'),
        t('Zapisz kody zapasowe poza komputerem.'),
        t('Zakończ sesje, których nie rozpoznajesz, i zmień hasło.'),
      ],
    }),
  ],
  [
    /^\/admin\/roles/,
    () => ({
      about: t('Role to zestawy uprawnień.'),
      steps: [
        t('Zmień gotową rolę albo utwórz własną.'),
        t('Możesz też schować ekrany, których dana rola nie potrzebuje.'),
        t('Nadasz tylko te uprawnienia, które sam masz.'),
      ],
    }),
  ],
  [
    /^\/admin\/my-menu$/,
    () => ({
      about: t('Kolejność i widoczność ekranów w Twoim menu panelu.'),
      steps: [
        t('Strzałkami przesuń ekran w górę albo w dół.'),
        t('Ukryj to, z czego nie korzystasz. Ukryty ekran dalej działa i znajdziesz go przez Ctrl+K.'),
        t('Ekrany, do których często wracasz, przypnij pinezką obok tytułu.'),
      ],
    }),
  ],
  [
    /^\/admin\/rest$/,
    () => ({
      about: t('Wszystko, o co program może poprosić witrynę przez REST API.'),
      steps: [
        t('Wybierz operację i skopiuj gotowe polecenie.'),
        t('Operacje bez klucza wypróbujesz od razu na tym ekranie.'),
        t('Klucz do pozostałych utworzysz na ekranie „Bezpieczeństwo konta”.'),
      ],
    }),
  ],
  [
    /^\/admin\/keys$/,
    () => ({
      about: t('Wszystkie klucze API i aplikacje, które pracują z witryną w imieniu kont.'),
      steps: [
        t('Sprawdź, kto i kiedy ostatnio używał klucza.'),
        t('Usuń klucze nieużywane, bez terminu i osób, które odeszły.'),
        t('Własny klucz utworzysz na ekranie „Bezpieczeństwo konta”.'),
      ],
    }),
  ],
  [
    /^\/admin\/activity$/,
    () => ({
      about: t('Kto, co i kiedy zrobił w panelu.'),
      steps: [t('Zawęź listę do osoby, słowa albo dni.'), t('Czas przechowywania wpisów ustawisz w części „Przechowywanie danych”.')],
    }),
  ],
  [
    /^\/admin\/plugins$/,
    () => ({
      about: t('Wtyczki dodają funkcje.'),
      steps: [
        t('Włącz tylko to, czego używasz.'),
        t('Gdy coś się psuje, wyłącz wtyczkę tylko dla siebie i sprawdź, czy to ona.'),
        t('Wyłączona wtyczka zachowuje dane. Usuniesz je osobnym przyciskiem.'),
      ],
    }),
  ],
  [
    /^\/admin\/plugins\/install$/,
    () => ({
      about: t('Dodajesz wtyczkę z katalogu albo z pliku.'),
      steps: [
        t('Przeczytaj, czego wtyczka chce. Dostanie tylko to, na co się zgodzisz.'),
        t('Gdy nową wersję podpisał ktoś inny, najpierw zapytaj autora.'),
      ],
    }),
  ],
  [
    /^\/admin\/types$/,
    () => ({
      about: t('Własne rodzaje treści, na przykład oferty albo realizacje.'),
      steps: [t('Dodaj typ i wybierz, co ma: zdjęcie, zajawkę, komentarze.'), t('Potem dodaj mu pola, na przykład cenę i datę.')],
      see: [[t('Pola własne'), '/admin/fields']],
    }),
  ],
  [
    /^\/admin\/fields/,
    () => ({
      about: t('Pola na dane, które powtarzają się w wielu treściach.'),
      steps: [
        t('Utwórz grupę, dodaj pola i wskaż typ treści.'),
        t('Pola możesz filtrować na liście, liczyć ze wzoru i pokazywać na stronie.'),
        t('Nie zmieniaj nazwy technicznej pola, które ma już dane.'),
      ],
      see: [[t('Typy treści'), '/admin/types']],
    }),
  ],
  [
    /^\/admin\/sources$/,
    () => ({
      about: t('Lista z innego programu, która sama się odświeża.'),
      steps: [t('Podaj adres listy w JSON albo CSV.'), t('Wskaż identyfikator i co jest czym.'), t('Ręcznie usunięta treść nie wróci.')],
    }),
  ],
  [
    /^\/admin\/settings\//,
    () => ({
      about: t('Ustawienia całej witryny.'),
      steps: [
        t('Po lewej wybierz dział, zmień i zapisz.'),
        t('Zapisaną zmianę możesz cofnąć od razu albo później w Ostatnich operacjach.'),
        t('Konkretne ustawienie najszybciej znajdziesz przez Ctrl K.'),
      ],
    }),
  ],
  [
    /^\/admin\/mail/,
    () => ({
      about: t('Wiadomości, które wysyła witryna.'),
      steps: [
        t('Wyślij wiadomość próbną. Jeśli nie dojdzie, sprawdź dane dostawcy.'),
        t('Dziennik pokazuje, co wyszło, a co nie i dlaczego.'),
      ],
    }),
  ],
  [
    /^\/admin\/schedule$/,
    () => ({
      about: t('Prace, które witryna wykonuje sama.'),
      steps: [
        t('U góry widać importy i kopie w toku. Możesz je zatrzymać.'),
        t('Zadanie z listy uruchomisz od razu, nie czekając na jego porę.'),
      ],
    }),
  ],
  [
    /^\/admin\/updates$/,
    () => ({
      about: t('Poprawki i nowe wersje Pressy.'),
      steps: [
        t('Poprawki Twojej wersji mogą instalować się same.'),
        t('Nową wersję najpierw sprawdź na kopii.'),
        t('Przed aktualizacją robimy kopię zapasową. Gdy nowa wersja nie wstanie, wraca poprzednia.'),
      ],
    }),
  ],
  [
    /^\/admin\/tools$/,
    () => ({
      about: t('Narzędzia na rzadkie okazje.'),
      steps: [
        t('Tryb awaryjny wyłącza wtyczki i motyw, gdy coś zepsuło witrynę.'),
        t('Porównanie plików pokaże, czy ktoś nie zmienił aplikacji.'),
      ],
    }),
  ],
  [
    /^\/admin\/transfer$/,
    () => ({
      about: t('Przenosi treści i ustawienia między witrynami.'),
      steps: [t('Zapisz paczkę na jednej witrynie i wczytaj na drugiej.'), t('Przed wczytaniem zobaczysz, co się zmieni.')],
    }),
  ],
  [
    /^\/admin\/hub$/,
    () => ({
      about: t('Łączy tę witrynę z centrum, z którego ktoś opiekuje się wieloma.'),
      steps: [t('Kod daj tylko osobie, która ma aktualizować witrynę.'), t('Połączenie zakończysz tu w każdej chwili.')],
    }),
  ],
  [
    /^\/admin\/scripts$/,
    () => ({
      about: t('Skrypty z obcych serwerów, które działają na witrynie.'),
      steps: [t('Zatwierdź te, które znasz. Pozostałych przeglądarka nie uruchomi.')],
    }),
  ],
  [
    /^\/admin\/report$/,
    () => ({
      about: t('Miesięczny raport dla właściciela witryny.'),
      steps: [t('Wybierz miesiąc, przeczytaj i wyślij albo ustaw wysyłanie samo.')],
    }),
  ],
  [
    /^\/admin\/guest$/,
    () => ({
      about: t('Pokazujesz panel komuś bez konta.'),
      steps: [t('Utwórz link i wyślij go. Działa do dnia, który wybierzesz.'), t('Gość niczego nie zapisze i nie zobaczy danych ludzi.')],
    }),
  ],
  [
    /^\/admin\/undo$/,
    () => ({
      about: t('Twoje ostatnie zmiany, które da się cofnąć.'),
      steps: [
        t('Cofnięcie nie rusza tego, co ktoś zmienił później.'),
        t('Wcześniejszą treść wpisu znajdziesz w historii wersji w edytorze.'),
      ],
    }),
  ],
  [
    /^\/admin\/x\/backup\//,
    () => ({
      about: t('Kopie zapasowe witryny.'),
      steps: [
        t('Ustaw, jak często mają powstawać, i drugie miejsce poza serwerem.'),
        t('Z kopii przywrócisz całość albo jeden wpis.'),
        t('Raz w tygodniu sprawdzamy na próbę, czy kopia się otwiera.'),
      ],
    }),
  ],
  [
    /^\/admin\/x\/forms\//,
    () => ({
      about: t('To, co ludzie wysłali przez formularze.'),
      steps: [t('Pobierz zgłoszenia jako arkusz.'), t('W zatrzymanych są wiadomości podobne do spamu. Przepuść te dobre.')],
      see: [[t('Ustawienia formularzy'), '/admin/plugins/forms']],
    }),
  ],
  [
    /^\/admin\/x\/shop\//,
    () => ({
      about: t('Zamówienia, magazyn i dokumenty sklepu.'),
      steps: [
        t('Otwórz zamówienie, żeby zmienić jego stan, wystawić dokument albo nadać paczkę.'),
        t('Kupujący dostaje wiadomość po każdej zmianie stanu.'),
      ],
      see: [[t('Ustawienia sklepu'), '/admin/plugins/shop']],
    }),
  ],
  [
    /^\/admin\/terms\//,
    () => ({
      about: t('Kategorie i tagi porządkują treści.'),
      steps: [
        t('Kategorii daj kilka, a tagów używaj do szczegółów.'),
        t('Usunięcie kategorii nie usuwa treści. Przez dobę możesz ją przywrócić.'),
      ],
    }),
  ],
  [
    /^\/admin\/start$/,
    () => ({
      about: t('Kilka pytań i masz gotowe strony, menu i wygląd.'),
      steps: [t('Nic nie jest na stałe: każdą stronę zmienisz w edytorze.'), t('Miejsca do uzupełnienia zaznaczyliśmy w tekście.')],
    }),
  ],
];
export const helpFor = (path: string): Help =>
  HELP.find(([test]) => test.test(path))?.[1]() ?? {
    about: t('Nie wiesz, gdzie coś jest? Naciśnij Ctrl K i wpisz, czego szukasz.'),
    steps: [t('Możesz szukać treści, ustawień, plików i osób.'), t('Możesz też wpisać polecenie, na przykład „wyłącz komentarze”.')],
  };
