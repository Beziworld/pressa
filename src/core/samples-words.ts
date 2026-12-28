/** Sample content of a new site, written apart for each language of the panel. */
export interface Sample {
  title: string;
  category: 'guide' | 'craft' | 'growth';
  tags: string[];
  excerpt: string;
  content: string;
}
export interface Words {
  entries: Sample[];
  tagline: string;
  picture: string;
  /** Name and description of a category. */
  guide: [string, string];
  craft: [string, string];
  growth: [string, string];
  contact: [string, string];
  about: string;
  hero: [string, string, string, string];
  columns: [string, string][];
  people: [string, string, string[]];
  asked: string;
  questions: [string, string][];
  last: [string, string, string];
  menus: [string, string];
  feed: string;
  search: string;
  recent: string;
  tags: string;
  categories: string;
}

const pl: Words = {
  entries: [
    {
      title: 'Pierwszy dzień z nową witryną',
      category: 'guide',
      tags: ['start', 'ustawienia'],
      excerpt: 'Nazwa, wygląd, strony i menu. Kolejność, w której najszybciej dojdziesz od pustej instalacji do gotowej strony.',
      content:
        '<p>Witryna już działa, a to jest przykładowy wpis. Możesz go zmienić albo usunąć. Zanim to zrobisz, przeczytaj, w jakiej kolejności najwygodniej ją urządzić.</p><h2>Zacznij od ustawień</h2><p>W <strong>Ustawieniach ogólnych</strong> uzupełnij nazwę, opis i adres e-mail. Nazwa trafia do nagłówka, kart przeglądarki i kanału RSS, a na podany adres przychodzą powiadomienia.</p><h2>Wybierz wygląd</h2><p>Sekcja <strong>Dostosuj</strong> pokazuje stronę obok opcji. Zmiany kolorów, krojów i układu widzisz od razu, a odwiedzający dopiero po zapisaniu.</p><blockquote><p>Podgląd jest prywatny. Możesz spokojnie próbować, także z motywem, który nie jest jeszcze włączony.</p></blockquote><h2>Dodaj strony i menu</h2><ol><li>Utwórz strony, na przykład „O nas” i „Kontakt”.</li><li>Ułóż je w menu i przypisz do miejsca w motywie.</li><li>W ustawieniach czytania zdecyduj, co ma być stroną główną.</li></ol><h2>Sprawdź pocztę</h2><p>Bez poprawnie ustawionej poczty nie dotrą powiadomienia z formularzy ani odzyskiwanie hasła. We wtyczce <strong>SMTP</strong> wpisz dane skrzynki i wyślij wiadomość próbną.</p>',
    },
    {
      title: 'Motywy i wtyczki bez tajemnic',
      category: 'guide',
      tags: ['motywy', 'wtyczki'],
      excerpt: 'Motyw odpowiada za wygląd, wtyczka za funkcje. Dzięki temu rozdziałowi zmiana wyglądu nie kasuje możliwości strony.',
      content:
        "<p>Motyw odpowiada za wygląd, a wtyczka za funkcje. Trzymaj się tego podziału, a zmiana motywu nie zabierze stronie formularzy ani przekierowań.</p><h2>Z czego składa się motyw</h2><p>Motyw to katalog z opisem, stylem i szablonami. System szuka najdokładniejszego szablonu dla danego adresu, a gdy go nie ma, bierze ogólniejszy:</p><table><thead><tr><th>Adres</th><th>Kolejność szablonów</th></tr></thead><tbody><tr><td>Wpis</td><td>single-post, single, singular, index</td></tr><tr><td>Strona</td><td>page-o-nas, page, singular, index</td></tr><tr><td>Kategoria</td><td>category, archive, index</td></tr></tbody></table><h2>Co potrafi wtyczka</h2><p>Wtyczka reaguje na zdarzenia i zmienia wartości, zanim trafią na stronę. Może też dodać własny ekran w panelu, widget, shortcode, typ treści albo zadanie cykliczne.</p><pre><code>api.addFilter('content', (html) =&gt; html + stopka);</code></pre><p>Błąd we wtyczce nie wyłącza witryny. Trafia do dziennika serwera, a reszta działa dalej.</p>",
    },
    {
      title: 'Własne typy treści i pola',
      category: 'guide',
      tags: ['pola', 'treść'],
      excerpt: 'Oferta, realizacje, zespół? Dodaj własny typ treści i opisz go polami, bez pisania kodu.',
      content:
        '<p>Nie wszystko jest wpisem albo stroną. Realizacja ma klienta, rok i galerię, a szkolenie termin i cenę. Takie informacje lepiej trzymać w osobnych polach niż w środku tekstu.</p><h2>Dodaj typ treści</h2><p>W sekcji <strong>Typy treści</strong> podaj nazwę i adres, na przykład „Realizacje” pod <code>/realizacje/</code>. W menu panelu pojawi się nowa pozycja, a na stronie lista z własnym adresem.</p><h2>Opisz go polami</h2><ul><li>teksty, liczby, daty i kolory</li><li>obrazy, galerie i pliki</li><li>powiązania z innymi treściami</li><li>pola powtarzalne i układy sekcji</li></ul><p>Grupa pól pokazuje się tylko tam, gdzie wskażesz: przy wybranym typie, szablonie albo na jednej stronie.</p>',
    },
    {
      title: 'Plan publikacji, który sam się pilnuje',
      category: 'craft',
      tags: ['redakcja', 'treść'],
      excerpt: 'Ustaw datę w przyszłości i zajmij się czymś innym. Wpis opublikuje się sam, a wersje robocze zostaną w historii.',
      content:
        '<p>Regularność łatwiej utrzymać, gdy teksty powstają wcześniej niż termin. Napisz kilka na zapas i rozłóż je w kalendarzu.</p><h2>Planowanie</h2><p>Ustaw datę publikacji w przyszłości i wybierz <strong>Opublikuj</strong>. Wpis dostanie status „Zaplanowany” i pojawi się na stronie o wskazanej porze, w strefie czasowej witryny.</p><h2>Wersje</h2><p>Każdy zapis dokłada wersję do historii. Gdy poprawka okaże się gorsza od oryginału, przywrócisz poprzednią jednym przyciskiem, a bieżąca też zostanie zachowana.</p><h2>Role</h2><p>Współpracownik pisze i przekazuje tekst do przeglądu, autor publikuje własne wpisy, a redaktor zarządza całością.</p>',
    },
    {
      title: 'Teksty, które da się przeczytać do końca',
      category: 'craft',
      tags: ['redakcja'],
      excerpt: 'Krótkie akapity, śródtytuły, które coś mówią, i jedno zdanie na jedną myśl. Lista kontrolna przed publikacją.',
      content:
        '<p>Czytelnik najpierw przegląda tekst, a dopiero potem czyta. Ułatw mu to, a zostanie na dłużej.</p><h2>Przed publikacją sprawdź</h2><ol><li>Czy tytuł mówi, czego można się dowiedzieć?</li><li>Czy śródtytuły czytane osobno streszczają tekst?</li><li>Czy akapit ma jedną myśl?</li><li>Czy zajawka zachęca, zamiast powtarzać tytuł?</li></ol><h2>Obrazy</h2><p>Dodaj opis alternatywny. Usłyszą go osoby korzystające z czytników ekranu, a wyszukiwarki lepiej zrozumieją ilustrację.</p><blockquote><p>Jeśli zdanie da się skreślić bez straty, skreśl je.</p></blockquote>',
    },
    {
      title: 'Obrazy, które nie spowalniają strony',
      category: 'growth',
      tags: ['wydajność', 'media'],
      excerpt: 'Wgrywasz jeden plik, a system przygotowuje mniejsze wersje i podaje przeglądarce tę właściwą.',
      content:
        '<p>Zdjęcie z telefonu waży kilka megabajtów. Na liście wpisów wystarczy ułamek tego rozmiaru.</p><h2>Rozmiary</h2><p>Z wgranego pliku powstają mniejsze wersje w formacie WebP. Przeglądarka dostaje ich listę i wybiera pasującą do ekranu. Szerokości ustawisz w <strong>Ustawieniach mediów</strong>.</p><h2>Ładowanie</h2><p>Obrazy poniżej pierwszego ekranu ładują się dopiero wtedy, gdy czytelnik do nich dojdzie. Główny obraz wpisu ma pierwszeństwo.</p>',
    },
    {
      title: 'Widoczność w wyszukiwarkach od podstaw',
      category: 'growth',
      tags: ['seo', 'ustawienia'],
      excerpt: 'Tytuł, opis, adres i mapa witryny. Cztery rzeczy, które warto ustawić, zanim zaczniesz myśleć o reszcie.',
      content:
        '<p>Zacznij od podstaw. Większość z nich działa od razu, a resztę ustawisz raz.</p><h2>Tytuł i opis</h2><p>Przy każdej treści możesz podać osobny tytuł i opis dla wyszukiwarek. Gdy ich nie wpiszesz, zostaną użyte tytuł i zajawka.</p><h2>Adresy</h2><p>Krótki adres łatwiej zapamiętać i przesłać. Gdy go zmienisz, stary będzie prowadził do nowego.</p><h2>Mapa witryny</h2><p>Plik <code>/sitemap.xml</code> aktualizuje się sam. Zgłoś go w narzędziach dla webmasterów, a nowe treści szybciej trafią do wyników.</p>',
    },
  ],
  tagline: 'Strona, którą prowadzisz po swojemu',
  picture: 'Kompozycja z kolorowych kształtów',
  guide: ['Poradnik', 'Pierwsze kroki z nową witryną, od ustawień po własne pola.'],
  craft: ['Redakcja', 'Jak planować, pisać i poprawiać teksty.'],
  growth: ['Rozwój', 'Szybkość, widoczność i dalsza praca nad stroną.'],
  contact: ['Kontakt', 'Napisz, czego potrzebujesz. Odpowiadamy w dni robocze.'],
  about: 'O nas',
  hero: [
    'Opowiedz tu, co robisz i dla kogo',
    'Ta strona składa się z bloków. Każdy możesz zmienić, przeciągnąć albo usunąć.',
    'Napisz do nas',
    'Zobacz poradnik',
  ],
  columns: [
    ['Co dostaje klient', 'Nazwij rezultat, a nie proces. „Gotowa strona w cztery tygodnie” mówi więcej niż lista technologii.'],
    ['Dlaczego warto zaufać', 'Podaj konkret: realizację, liczbę klientów albo lata pracy w branży.'],
    ['Jak zacząć', 'Opisz pierwszy krok i powiedz, kiedy odpowiesz.'],
  ],
  people: [
    'Pokaż ludzi albo miejsce',
    'Zdjęcie zespołu lub pracowni działa lepiej niż obraz z banku zdjęć. Obok wystarczą dwa akapity o tym, jak pracujecie.',
    ['jedna historia zamiast całej kroniki', 'nazwiska i role', 'zdjęcie zrobione na miejscu'],
  ],
  asked: 'Częste pytania',
  questions: [
    ['Jak dodać kolejny blok?', 'Wybierz plus w lewym górnym rogu edytora albo wpisz ukośnik w pustym akapicie.'],
    ['Skąd wziąć gotowe sekcje?', 'W bibliotece bloków jest zakładka „Wzory”. Wstaw sekcję i podmień treść.'],
  ],
  last: ['Masz pytanie?', 'Zakończ stronę jednym jasnym krokiem.', 'Przejdź do kontaktu'],
  menus: ['Menu główne', 'Menu w stopce'],
  feed: 'Kanał RSS',
  search: 'Szukaj',
  recent: 'Najnowsze',
  tags: 'Tagi',
  categories: 'Kategorie',
};

const en: Words = {
  entries: [
    {
      title: 'The first day with a new site',
      category: 'guide',
      tags: ['start', 'settings'],
      excerpt: 'Name, design, pages and menu. The order that gets you from an empty installation to a finished site fastest.',
      content:
        '<p>Your site is already running, and this is a sample post. You can change it or delete it. Before you do, read in which order it is easiest to set things up.</p><h2>Start with the settings</h2><p>In <strong>General settings</strong> fill in the name, description and email address. The name appears in the header, in browser tabs and in the RSS feed, and notifications go to the address you give.</p><h2>Choose the design</h2><p><strong>Customise</strong> shows the site next to the options. You see changes of colours, typefaces and layout at once, and visitors see them only after you save.</p><blockquote><p>The preview is private. Feel free to experiment, also with a theme that is not active yet.</p></blockquote><h2>Add pages and a menu</h2><ol><li>Create pages such as “About us” and “Contact”.</li><li>Arrange them in a menu and assign it to a place in the theme.</li><li>In the reading settings decide what the home page should be.</li></ol><h2>Check your email</h2><p>Without working email, form notifications and password resets will not arrive. Enter the details of your mailbox in the <strong>SMTP</strong> plugin and send a test message.</p>',
    },
    {
      title: 'Themes and plugins explained',
      category: 'guide',
      tags: ['themes', 'plugins'],
      excerpt: 'A theme handles the look, a plugin handles features. That is why a change of design never removes what your site can do.',
      content:
        "<p>A theme handles the look, and a plugin handles features. Keep to this split, and a new theme will not take away your forms or redirects.</p><h2>What a theme is made of</h2><p>A theme is a folder with a description, styles and templates. The system looks for the most exact template for an address, and takes a more general one when there is none:</p><table><thead><tr><th>Address</th><th>Order of templates</th></tr></thead><tbody><tr><td>Post</td><td>single-post, single, singular, index</td></tr><tr><td>Page</td><td>page-about-us, page, singular, index</td></tr><tr><td>Category</td><td>category, archive, index</td></tr></tbody></table><h2>What a plugin can do</h2><p>A plugin reacts to events and changes values before they reach the page. It can also add a screen to the panel, a widget, a shortcode, a content type or a scheduled task.</p><pre><code>api.addFilter('content', (html) =&gt; html + footer);</code></pre><p>An error in a plugin does not take the site down. It is written to the server log, and everything else keeps working.</p>",
    },
    {
      title: 'Your own content types and fields',
      category: 'guide',
      tags: ['fields', 'content'],
      excerpt: 'Services, projects, team? Add your own content type and describe it with fields, without writing code.',
      content:
        '<p>Not everything is a post or a page. A project has a client, a year and a gallery, and a course has a date and a price. Such details are better kept in separate fields than in the middle of the text.</p><h2>Add a content type</h2><p>Under <strong>Content types</strong> enter a name and an address, for example “Projects” at <code>/projects/</code>. A new item appears in the menu of the panel, and the site gets a list with its own address.</p><h2>Describe it with fields</h2><ul><li>texts, numbers, dates and colours</li><li>images, galleries and files</li><li>links to other content</li><li>repeating fields and section layouts</li></ul><p>A group of fields shows only where you want it: with a chosen type, a template or a single page.</p>',
    },
    {
      title: 'A publishing plan that looks after itself',
      category: 'craft',
      tags: ['editing', 'content'],
      excerpt: 'Set a date in the future and do something else. The post goes live by itself, and earlier versions stay in the history.',
      content:
        '<p>It is easier to publish regularly when texts are written ahead of time. Prepare a few in advance and spread them over the calendar.</p><h2>Scheduling</h2><p>Set a publication date in the future and choose <strong>Publish</strong>. The post gets the status “Scheduled” and appears on the site at that moment, in the time zone of the site.</p><h2>Versions</h2><p>Every save adds a version to the history. If an edit turns out worse than the original, one button brings the earlier version back, and the current one is kept too.</p><h2>Roles</h2><p>A contributor writes and submits a text for review, an author publishes their own posts, and an editor manages everything.</p>',
    },
    {
      title: 'Texts people read to the end',
      category: 'craft',
      tags: ['editing'],
      excerpt: 'Short paragraphs, subheadings that say something, and one sentence for one thought. A checklist before you publish.',
      content:
        '<p>Readers scan a text first and only then read it. Make that easy, and they will stay longer.</p><h2>Check before you publish</h2><ol><li>Does the title say what people will learn?</li><li>Do the subheadings, read on their own, sum up the text?</li><li>Does each paragraph hold one thought?</li><li>Does the excerpt invite people in, instead of repeating the title?</li></ol><h2>Images</h2><p>Add alternative text. People who use screen readers will hear it, and search engines will understand the picture better.</p><blockquote><p>If a sentence can be cut without loss, cut it.</p></blockquote>',
    },
    {
      title: 'Images that do not slow the site down',
      category: 'growth',
      tags: ['performance', 'media'],
      excerpt: 'You upload one file. The system makes smaller versions and gives the browser the right one.',
      content:
        '<p>A photo from a phone weighs several megabytes. A list of posts needs only a fraction of that size.</p><h2>Sizes</h2><p>Smaller versions in WebP are made from the uploaded file. The browser gets a list of them and picks the one that fits the screen. You set the widths in <strong>Media settings</strong>.</p><h2>Loading</h2><p>Images below the first screen load only when the reader gets to them. The main image of a post comes first.</p>',
    },
    {
      title: 'Search visibility from the ground up',
      category: 'growth',
      tags: ['seo', 'settings'],
      excerpt: 'Title, description, address and site map. Four things worth setting before you think about the rest.',
      content:
        '<p>Start with the basics. Most of them work from the first day, and the rest you set once.</p><h2>Title and description</h2><p>Every entry can have its own title and description for search engines. If you leave them empty, the title and the excerpt are used.</p><h2>Addresses</h2><p>A short address is easier to remember and share. When you change it, the old one leads to the new one.</p><h2>Site map</h2><p>The file <code>/sitemap.xml</code> updates itself. Submit it in the webmaster tools of search engines, and new content will reach the results sooner.</p>',
    },
  ],
  tagline: 'A website you run your own way',
  picture: 'Composition of colourful shapes',
  guide: ['Guide', 'First steps with a new site, from settings to your own fields.'],
  craft: ['Editing', 'How to plan, write and improve texts.'],
  growth: ['Growth', 'Speed, visibility and further work on the site.'],
  contact: ['Contact', 'Tell us what you need. We reply on working days.'],
  about: 'About us',
  hero: [
    'Say here what you do and for whom',
    'This page is made of blocks. You can change, move or delete each of them.',
    'Write to us',
    'Read the guide',
  ],
  columns: [
    ['What the client gets', 'Name the result, not the process. “A finished site in four weeks” says more than a list of technologies.'],
    ['Why people can trust you', 'Give facts: a project, the number of clients or your years in the trade.'],
    ['How to start', 'Describe the first step and say when you will reply.'],
  ],
  people: [
    'Show people or a place',
    'A photo of your team or workshop works better than a stock image. Two paragraphs about how you work are enough next to it.',
    ['one story instead of the whole history', 'names and roles', 'a photo taken on the spot'],
  ],
  asked: 'Frequently asked questions',
  questions: [
    ['How do I add another block?', 'Choose the plus in the top left corner of the editor, or type a slash in an empty paragraph.'],
    ['Where do I find ready-made sections?', 'The block library has a “Patterns” tab. Insert a section and replace its content.'],
  ],
  last: ['Do you have a question?', 'End the page with one clear step.', 'Go to the contact page'],
  menus: ['Main menu', 'Footer menu'],
  feed: 'RSS feed',
  search: 'Search',
  recent: 'Latest',
  tags: 'Tags',
  categories: 'Categories',
};

const de: Words = {
  entries: [
    {
      title: 'Der erste Tag mit einer neuen Website',
      category: 'guide',
      tags: ['start', 'einstellungen'],
      excerpt:
        'Name, Design, Seiten und Menü. In dieser Reihenfolge kommen Sie am schnellsten von der leeren Installation zur fertigen Website.',
      content:
        '<p>Ihre Website läuft bereits, und dies ist ein Beispielbeitrag. Sie können ihn ändern oder löschen. Lesen Sie vorher, in welcher Reihenfolge sich die Website am einfachsten einrichten lässt.</p><h2>Beginnen Sie mit den Einstellungen</h2><p>Tragen Sie in den <strong>allgemeinen Einstellungen</strong> Name, Beschreibung und E-Mail-Adresse ein. Der Name erscheint in der Kopfzeile, in Browser-Tabs und im RSS-Feed, Benachrichtigungen gehen an die angegebene Adresse.</p><h2>Wählen Sie das Design</h2><p><strong>Anpassen</strong> zeigt die Website neben den Optionen. Änderungen an Farben, Schriften und Layout sehen Sie sofort, Besucher erst nach dem Speichern.</p><blockquote><p>Die Vorschau ist privat. Probieren Sie in Ruhe aus, auch mit einem Theme, das noch nicht aktiv ist.</p></blockquote><h2>Fügen Sie Seiten und ein Menü hinzu</h2><ol><li>Legen Sie Seiten an, zum Beispiel „Über uns“ und „Kontakt“.</li><li>Ordnen Sie sie in einem Menü und weisen Sie ihm eine Position im Theme zu.</li><li>Entscheiden Sie in den Leseeinstellungen, was die Startseite sein soll.</li></ol><h2>Prüfen Sie den E-Mail-Versand</h2><p>Ohne funktionierende E-Mail kommen weder Formularbenachrichtigungen noch Links zum Zurücksetzen des Passworts an. Tragen Sie die Daten Ihres Postfachs im Plugin <strong>SMTP</strong> ein und senden Sie eine Testnachricht.</p>',
    },
    {
      title: 'Themes und Plugins verständlich erklärt',
      category: 'guide',
      tags: ['themes', 'plugins'],
      excerpt: 'Ein Theme bestimmt das Aussehen, ein Plugin die Funktionen. Deshalb nimmt ein neues Design Ihrer Website nichts weg.',
      content:
        "<p>Ein Theme bestimmt das Aussehen, ein Plugin die Funktionen. Halten Sie sich an diese Trennung, dann verlieren Sie beim Wechsel des Themes weder Formulare noch Weiterleitungen.</p><h2>Woraus ein Theme besteht</h2><p>Ein Theme ist ein Ordner mit Beschreibung, Stilen und Templates. Das System sucht für jede Adresse das genaueste Template und nimmt ein allgemeineres, wenn es keines gibt:</p><table><thead><tr><th>Adresse</th><th>Reihenfolge der Templates</th></tr></thead><tbody><tr><td>Beitrag</td><td>single-post, single, singular, index</td></tr><tr><td>Seite</td><td>page-ueber-uns, page, singular, index</td></tr><tr><td>Kategorie</td><td>category, archive, index</td></tr></tbody></table><h2>Was ein Plugin kann</h2><p>Ein Plugin reagiert auf Ereignisse und ändert Werte, bevor sie auf der Seite erscheinen. Es kann auch eine Ansicht im Panel, ein Widget, einen Shortcode, einen Inhaltstyp oder eine geplante Aufgabe hinzufügen.</p><pre><code>api.addFilter('content', (html) =&gt; html + footer);</code></pre><p>Ein Fehler in einem Plugin legt die Website nicht lahm. Er landet im Serverprotokoll, alles andere läuft weiter.</p>",
    },
    {
      title: 'Eigene Inhaltstypen und Felder',
      category: 'guide',
      tags: ['felder', 'inhalt'],
      excerpt: 'Leistungen, Projekte, Team? Legen Sie einen eigenen Inhaltstyp an und beschreiben Sie ihn mit Feldern, ganz ohne Code.',
      content:
        '<p>Nicht alles ist ein Beitrag oder eine Seite. Ein Projekt hat Kunde, Jahr und Galerie, ein Kurs hat Termin und Preis. Solche Angaben gehören besser in eigene Felder als mitten in den Text.</p><h2>Inhaltstyp anlegen</h2><p>Geben Sie unter <strong>Inhaltstypen</strong> Name und Adresse an, zum Beispiel „Projekte“ unter <code>/projekte/</code>. Im Menü des Panels erscheint ein neuer Eintrag, und die Website erhält eine Liste mit eigener Adresse.</p><h2>Mit Feldern beschreiben</h2><ul><li>Texte, Zahlen, Daten und Farben</li><li>Bilder, Galerien und Dateien</li><li>Verknüpfungen mit anderen Inhalten</li><li>wiederholbare Felder und Abschnittslayouts</li></ul><p>Eine Feldgruppe erscheint nur dort, wo Sie es wünschen: bei einem bestimmten Typ, einem Template oder einer einzelnen Seite.</p>',
    },
    {
      title: 'Ein Redaktionsplan, der von selbst läuft',
      category: 'craft',
      tags: ['redaktion', 'inhalt'],
      excerpt:
        'Legen Sie ein Datum in der Zukunft fest und widmen Sie sich anderem. Der Beitrag erscheint von selbst, frühere Fassungen bleiben im Verlauf.',
      content:
        '<p>Regelmäßig zu veröffentlichen fällt leichter, wenn Texte vor dem Termin entstehen. Schreiben Sie einige auf Vorrat und verteilen Sie sie im Kalender.</p><h2>Planen</h2><p>Legen Sie ein Veröffentlichungsdatum in der Zukunft fest und wählen Sie <strong>Veröffentlichen</strong>. Der Beitrag erhält den Status „Geplant“ und erscheint zur angegebenen Zeit in der Zeitzone der Website.</p><h2>Versionen</h2><p>Jedes Speichern fügt dem Verlauf eine Version hinzu. Ist eine Änderung schlechter als das Original, holen Sie die frühere Fassung mit einem Klick zurück. Auch die aktuelle bleibt erhalten.</p><h2>Rollen</h2><p>Mitarbeitende schreiben und reichen Texte zur Prüfung ein, Autoren veröffentlichen eigene Beiträge, Redakteure verwalten alles.</p>',
    },
    {
      title: 'Texte, die man zu Ende liest',
      category: 'craft',
      tags: ['redaktion'],
      excerpt: 'Kurze Absätze, aussagekräftige Zwischenüberschriften und ein Satz pro Gedanke. Eine Checkliste vor der Veröffentlichung.',
      content:
        '<p>Leser überfliegen einen Text zuerst und lesen erst danach. Machen Sie es ihnen leicht, dann bleiben sie länger.</p><h2>Prüfen Sie vor der Veröffentlichung</h2><ol><li>Sagt der Titel, was man erfährt?</li><li>Fassen die Zwischenüberschriften für sich gelesen den Text zusammen?</li><li>Enthält jeder Absatz einen Gedanken?</li><li>Macht der Auszug neugierig, statt den Titel zu wiederholen?</li></ol><h2>Bilder</h2><p>Fügen Sie einen Alternativtext hinzu. Menschen mit Screenreader hören ihn, und Suchmaschinen verstehen das Bild besser.</p><blockquote><p>Lässt sich ein Satz ohne Verlust streichen, streichen Sie ihn.</p></blockquote>',
    },
    {
      title: 'Bilder, die die Website nicht ausbremsen',
      category: 'growth',
      tags: ['leistung', 'medien'],
      excerpt: 'Sie laden eine Datei hoch. Das System erstellt kleinere Fassungen und gibt dem Browser die passende.',
      content:
        '<p>Ein Handyfoto ist mehrere Megabyte groß. In einer Beitragsliste genügt ein Bruchteil davon.</p><h2>Größen</h2><p>Aus der hochgeladenen Datei entstehen kleinere Fassungen im Format WebP. Der Browser erhält eine Liste und wählt die passende für den Bildschirm. Die Breiten legen Sie in den <strong>Medieneinstellungen</strong> fest.</p><h2>Laden</h2><p>Bilder unterhalb des ersten Bildschirms werden erst geladen, wenn der Leser dort ankommt. Das Hauptbild eines Beitrags hat Vorrang.</p>',
    },
    {
      title: 'Sichtbarkeit in Suchmaschinen von Anfang an',
      category: 'growth',
      tags: ['seo', 'einstellungen'],
      excerpt: 'Titel, Beschreibung, Adresse und Sitemap. Vier Dinge, die Sie einstellen sollten, bevor Sie an den Rest denken.',
      content:
        '<p>Beginnen Sie mit den Grundlagen. Das meiste funktioniert sofort, den Rest stellen Sie einmal ein.</p><h2>Titel und Beschreibung</h2><p>Jeder Inhalt kann einen eigenen Titel und eine Beschreibung für Suchmaschinen haben. Bleiben sie leer, werden Titel und Auszug verwendet.</p><h2>Adressen</h2><p>Eine kurze Adresse lässt sich leichter merken und weitergeben. Ändern Sie sie, führt die alte zur neuen.</p><h2>Sitemap</h2><p>Die Datei <code>/sitemap.xml</code> aktualisiert sich selbst. Melden Sie sie in den Webmaster-Tools der Suchmaschinen an, dann erscheinen neue Inhalte schneller in den Ergebnissen.</p>',
    },
  ],
  tagline: 'Eine Website, die Sie auf Ihre Art führen',
  picture: 'Komposition aus farbigen Formen',
  guide: ['Ratgeber', 'Erste Schritte mit der neuen Website, von den Einstellungen bis zu eigenen Feldern.'],
  craft: ['Redaktion', 'Texte planen, schreiben und verbessern.'],
  growth: ['Wachstum', 'Geschwindigkeit, Sichtbarkeit und die weitere Arbeit an der Website.'],
  contact: ['Kontakt', 'Schreiben Sie uns, was Sie brauchen. Wir antworten an Werktagen.'],
  about: 'Über uns',
  hero: [
    'Erzählen Sie hier, was Sie tun und für wen',
    'Diese Seite besteht aus Blöcken. Jeden können Sie ändern, verschieben oder löschen.',
    'Schreiben Sie uns',
    'Zum Ratgeber',
  ],
  columns: [
    [
      'Was der Kunde bekommt',
      'Nennen Sie das Ergebnis, nicht den Ablauf. „Fertige Website in vier Wochen“ sagt mehr als eine Liste von Technologien.',
    ],
    ['Warum man Ihnen vertrauen kann', 'Nennen Sie Fakten: ein Projekt, die Zahl der Kunden oder Ihre Jahre in der Branche.'],
    ['So geht es los', 'Beschreiben Sie den ersten Schritt und sagen Sie, wann Sie antworten.'],
  ],
  people: [
    'Zeigen Sie Menschen oder einen Ort',
    'Ein Foto vom Team oder der Werkstatt wirkt besser als ein Bild aus einer Datenbank. Daneben genügen zwei Absätze über Ihre Arbeitsweise.',
    ['eine Geschichte statt der ganzen Chronik', 'Namen und Rollen', 'ein Foto von vor Ort'],
  ],
  asked: 'Häufige Fragen',
  questions: [
    [
      'Wie füge ich einen weiteren Block hinzu?',
      'Wählen Sie das Plus oben links im Editor oder tippen Sie einen Schrägstrich in einen leeren Absatz.',
    ],
    [
      'Wo finde ich fertige Abschnitte?',
      'In der Blockbibliothek gibt es den Tab „Vorlagen“. Fügen Sie einen Abschnitt ein und ersetzen Sie den Inhalt.',
    ],
  ],
  last: ['Haben Sie eine Frage?', 'Beenden Sie die Seite mit einem klaren Schritt.', 'Zum Kontakt'],
  menus: ['Hauptmenü', 'Menü in der Fußzeile'],
  feed: 'RSS-Feed',
  search: 'Suche',
  recent: 'Neueste',
  tags: 'Schlagwörter',
  categories: 'Kategorien',
};

const all: Record<string, Words> = { pl, en, de };
/** Samples in a language, or in English when there are none. */
export const wordsIn = (code: string): Words => all[code] ?? en;
