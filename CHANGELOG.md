# Changelog

Every version is described in English, Polish and German. The panel shows the part in the language of the account before an update.

## 1.2.0 (in preparation)

### English

- Work on this version has started. The plan is in the roadmap.

### Polski

- Prace nad tą wersją trwają. Plan jest w roadmapie.

### Deutsch

- Die Arbeit an dieser Version hat begonnen. Der Plan steht in der Roadmap.

## 1.1.0 (2026-12-28)

### English

- Includes the fixes of 1.0.1, 1.0.2 and 1.0.3.
- On hosting with LiteSpeed the server itself can hand out finished pages, without starting Pressa. System → Speed turns it on after a trial on the living site, and a change removes only the pages it concerns.
- Cloudflare is set up with one button: Pressa adds its two rules next to yours, tries them on the living site and removes only the pages that a change concerns.
- System → Speed shows every place that keeps finished pages, says which one answers visitors, and clears or checks all of them with one button.
- In the editor a line with a plus stands between blocks and adds a new one right there, also on a phone, with the keyboard and inside groups and columns.
- The chosen block keeps its frame when the pointer goes away. The grip, Ctrl+Alt+B or Shift choose whole blocks, and several can be moved, copied, grouped and deleted together.
- On a phone the bar of the editor shows all its buttons again.
- A site with many entries works faster. With fifty thousand of them the search in the panel answers in 9 ms instead of 313, the dashboard in 8 instead of 98, the site map in 1 instead of 111 and a far page of a list in 5 instead of 33.
- The panel runs only scripts of Pressa. A script smuggled into a screen, for example through a comment or an order, is stopped by the browser.
- An account can be deleted at the request of its owner, and then it goes away again after an older backup is restored. New sites forget email addresses from comments after a year; on others Tools suggests it.
- A password on the screen Backups encrypts every new backup, on this server as well as outside it. Without the password nobody can open such a backup, so write it down somewhere else.
- `pressa-setup.php` installs Pressa on hosting that gives PHP 128 MB of memory. Before, it ended with an empty page there.
- Pressa starts on hosting with `open_basedir`, in folders with letters such as “ż” and without the less important functions of PHP. When a required one is blocked, a page names it instead of staying empty.
- Programs that follow events of the site through the API get them at once, instead of waiting without an answer.
- The package holds a signed list of its components, and every change is tried on Apache with PHP 7.4 to 8.6.
- An address with a hidden backslash no longer reaches the code of the panel before signing in. A damaged form, a huge page number and an unknown author get a clear answer instead of an error of the server.
- A site outlives a break of its database: visitors get kept pages or a short page about a break, and Pressa comes back by itself. Messages, letters and background work wait and go out once.
- A mail server, webhook or another service that never answers no longer holds up pages and tasks.
- A clock of the server that was wrong and has been set right no longer stops scheduled tasks or keeps old pages.
- System → Site health warns when two installations use the same database, and when the server has no program for sending mail.
- Restoring a backup of a large site is many times faster: 5000 entries take 3 seconds instead of 46, and 100 000 take about a minute.
- Installing from the terminal with MySQL or MariaDB ends by itself.

### Polski

- Zawiera poprawki z wersji 1.0.1, 1.0.2 i 1.0.3.
- Na hostingu z LiteSpeed gotowe strony może oddawać sam serwer, bez uruchamiania Pressy. Włączysz to na ekranie System → Szybkość po próbie na żywo, a zmiana usuwa tylko te kopie, których dotyczy.
- Cloudflare ustawisz jednym przyciskiem: Pressa dopisuje dwie reguły obok Twoich, sprawdza je na żywo i po zmianie usuwa tylko strony, których dotyczy.
- Ekran System → Szybkość pokazuje wszystkie miejsca, które trzymają gotowe strony, mówi, które z nich odpowiada odwiedzającym, i jednym przyciskiem czyści albo sprawdza wszystkie.
- W edytorze między blokami stoi linia z plusem, która dodaje blok dokładnie w tym miejscu, także na telefonie, z klawiatury oraz wewnątrz grup i kolumn.
- Wybrany blok zachowuje ramkę po odjechaniu kursorem. Uchwyt, Ctrl+Alt+B albo Shift zaznaczają całe bloki, a kilka naraz można przenosić, kopiować, grupować i usuwać.
- Na telefonie pasek edytora znów pokazuje wszystkie przyciski.
- Witryna z wieloma wpisami działa szybciej. Przy pięćdziesięciu tysiącach wpisów szukanie w panelu odpowiada w 9 ms zamiast 313, kokpit w 8 zamiast 98, mapa witryny w 1 zamiast 111, a daleka strona listy w 5 zamiast 33.
- Panel uruchamia tylko skrypty Pressy. Skrypt przemycony na ekran, na przykład w komentarzu albo zamówieniu, zatrzyma przeglądarka.
- Konto można usunąć na prośbę jego właściciela, a wtedy zniknie ponownie także po przywróceniu starszej kopii. Nowe witryny po roku zapominają adresy e-mail z komentarzy, a na pozostałych proponują to Narzędzia.
- Hasło na ekranie Kopie zapasowe szyfruje każdą nową kopię, na tym serwerze i poza nim. Bez hasła nikt takiej kopii nie otworzy, więc zapisz je w innym miejscu.
- `pressa-setup.php` instaluje Pressę na hostingu, który daje PHP 128 MB pamięci. Wcześniej kończyło się to pustą stroną.
- Pressa rusza na hostingu z `open_basedir`, w katalogach z literami takimi jak „ż” i bez mniej ważnych funkcji PHP. Gdy hosting blokuje funkcję niezbędną, strona podaje jej nazwę, zamiast być pusta.
- Programy, które śledzą zdarzenia witryny przez API, dostają je od razu, zamiast czekać bez odpowiedzi.
- Paczka zawiera podpisaną listę swoich składników, a każda zmiana jest sprawdzana na Apache z PHP od 7.4 do 8.6.
- Adres z ukrytym ukośnikiem wstecznym nie dociera już do kodu panelu przed zalogowaniem. Uszkodzony formularz, ogromny numer strony i nieznany autor dostają jasną odpowiedź zamiast błędu serwera.
- Strona przetrwa przerwę w działaniu bazy: odwiedzający dostają zachowane strony albo krótką informację o przerwie, a Pressa wraca sama. Wiadomości, listy i praca w tle czekają i wychodzą raz.
- Serwer poczty, webhook albo inna usługa, która nie odpowiada, nie wstrzymuje już stron ani zadań.
- Zegar serwera, który się mylił i został poprawiony, nie zatrzymuje już zadań z harmonogramu i nie utrwala starych stron.
- System → Zdrowie strony ostrzega, gdy dwie instalacje korzystają z tej samej bazy i gdy serwer nie ma programu do wysyłania poczty.
- Przywracanie kopii dużej strony jest wielokrotnie szybsze: 5000 wpisów zajmuje 3 sekundy zamiast 46, a 100 tysięcy około minuty.
- Instalacja z terminala z MySQL albo MariaDB kończy się sama.

### Deutsch

- Enthält die Korrekturen aus den Versionen 1.0.1, 1.0.2 und 1.0.3.
- Auf Hosting mit LiteSpeed kann der Server fertige Seiten selbst ausliefern, ohne Pressa zu starten. System → Geschwindigkeit schaltet das nach einer Probe an der laufenden Website ein, und eine Änderung entfernt nur die betroffenen Seiten.
- Cloudflare wird mit einem Knopf eingerichtet: Pressa fügt zwei Regeln neben Ihren hinzu, prüft sie auf der laufenden Website und entfernt nach einer Änderung nur die betroffenen Seiten.
- System → Geschwindigkeit zeigt alle Orte, die fertige Seiten aufbewahren, nennt den, der den Besuchern antwortet, und leert oder prüft alle mit einer Schaltfläche.
- Im Editor steht zwischen Blöcken eine Linie mit einem Plus, die genau dort einen Block einfügt, auch auf dem Telefon, mit der Tastatur und in Gruppen und Spalten.
- Der gewählte Block behält seinen Rahmen, wenn der Zeiger weggeht. Der Griff, Strg+Alt+B oder Umschalt wählen ganze Blöcke, und mehrere lassen sich zusammen verschieben, kopieren, gruppieren und löschen.
- Auf dem Telefon zeigt die Leiste des Editors wieder alle Knöpfe.
- Eine Website mit vielen Einträgen arbeitet schneller. Bei fünfzigtausend antwortet die Suche im Panel in 9 ms statt 313, die Übersicht in 8 statt 98, die Sitemap in 1 statt 111 und eine weit hinten liegende Seite einer Liste in 5 statt 33.
- Das Panel führt nur Skripte von Pressa aus. Ein eingeschleustes Skript, etwa aus einem Kommentar oder einer Bestellung, hält der Browser an.
- Ein Konto lässt sich auf Wunsch der Person löschen und verschwindet dann auch nach dem Einspielen einer älteren Sicherung erneut. Neue Websites vergessen E-Mail-Adressen aus Kommentaren nach einem Jahr, auf anderen schlagen die Werkzeuge es vor.
- Ein Passwort auf der Seite Sicherungen verschlüsselt jede neue Sicherung, auf diesem Server und außerhalb. Ohne das Passwort kann niemand sie öffnen, notieren Sie es also an einem anderen Ort.
- `pressa-setup.php` installiert Pressa auch auf Hosting, das PHP 128 MB Speicher gibt. Vorher endete das mit einer leeren Seite.
- Pressa startet auf Hosting mit `open_basedir`, in Ordnern mit Buchstaben wie „ż“ und ohne die weniger wichtigen Funktionen von PHP. Ist eine notwendige gesperrt, nennt eine Seite ihren Namen, statt leer zu bleiben.
- Programme, die Ereignisse der Website über die API verfolgen, erhalten sie sofort, statt ohne Antwort zu warten.
- Das Paket enthält eine signierte Liste seiner Bestandteile, und jede Änderung wird auf Apache mit PHP 7.4 bis 8.6 erprobt.
- Eine Adresse mit verstecktem Backslash erreicht den Code des Panels nicht mehr vor der Anmeldung. Ein beschädigtes Formular, eine riesige Seitenzahl und ein unbekannter Autor erhalten eine klare Antwort statt eines Serverfehlers.
- Eine Website übersteht einen Ausfall ihrer Datenbank: Besucher erhalten aufbewahrte Seiten oder einen kurzen Hinweis, und Pressa kommt von selbst zurück. Nachrichten, E-Mails und Hintergrundarbeit warten und gehen einmal hinaus.
- Ein Mailserver, Webhook oder anderer Dienst, der nie antwortet, hält Seiten und Aufgaben nicht mehr auf.
- Eine falsch gehende und dann gestellte Uhr des Servers hält geplante Aufgaben nicht mehr an und bewahrt keine alten Seiten.
- System → Systemzustand warnt, wenn zwei Installationen dieselbe Datenbank verwenden und wenn dem Server das Programm zum Versenden von E-Mails fehlt.
- Das Wiederherstellen der Sicherung einer großen Website ist um ein Vielfaches schneller: 5000 Beiträge brauchen 3 statt 46 Sekunden, 100 000 etwa eine Minute.
- Die Installation im Terminal mit MySQL oder MariaDB beendet sich von selbst.

## 1.0.3 (2026-12-28)

### English

- Passwords are five times harder to guess from a stolen database. Each one is saved in the new way at the first sign-in later than two days after the update, and nobody has to change it. To go back to a version before 1.0.3 afterwards, restore the copy made before the update.
- Limit login attempts also counts attempts to one account from many addresses. Devices you have used before, passkeys and a password set anew are not held up.
- When you restore a copy older than the erasure of somebody's data, the data is erased again.
- On hosting without `proc_open`, keys and passwords from the settings no longer show in the list of processes.
- The screen for installing plugins says plainly what the separate process protects against and what it does not.
- An order that lacks a part of its data, for example one added by a script, opens in the panel instead of ending with an error.

### Polski

- Hasła są pięć razy trudniejsze do odgadnięcia z wykradzionej bazy. Każde zapisze się po nowemu przy pierwszym logowaniu po dwóch dniach od aktualizacji i nikt nie musi go zmieniać. Żeby wrócić potem do wersji starszej niż 1.0.3, przywróć kopię sprzed aktualizacji.
- Ochrona logowania liczy też próby na jedno konto z wielu adresów. Nie zatrzymuje znanych urządzeń, kluczy dostępu ani świeżo ustawionego hasła.
- Gdy przywrócisz kopię starszą niż usunięcie czyichś danych, zostaną one usunięte ponownie.
- Na hostingu bez `proc_open` klucze i hasła z ustawień nie są już widoczne na liście procesów.
- Ekran instalowania wtyczek mówi wprost, przed czym chroni osobny proces, a przed czym nie.
- Zamówienie bez części danych, na przykład dodane skryptem, otwiera się w panelu, zamiast kończyć się błędem.

### Deutsch

- Passwörter sind aus einer gestohlenen Datenbank fünfmal schwerer zu erraten. Jedes wird bei der ersten Anmeldung nach zwei Tagen ab dem Update neu gespeichert, niemand muss es ändern. Um danach zu einer Version vor 1.0.3 zurückzukehren, stelle die Kopie von vor dem Update wieder her.
- Der Anmeldeschutz zählt auch Versuche für ein Konto von vielen Adressen. Bekannte Geräte, Passkeys und ein neu gesetztes Passwort werden nicht aufgehalten.
- Wird eine Kopie wiederhergestellt, die älter ist als die Löschung von Daten einer Person, werden die Daten erneut gelöscht.
- Auf Hosting ohne `proc_open` erscheinen Schlüssel und Passwörter aus den Einstellungen nicht mehr in der Prozessliste.
- Die Seite zum Installieren von Plugins sagt klar, wovor der getrennte Prozess schützt und wovor nicht.
- Eine Bestellung, der ein Teil der Daten fehlt, etwa weil ein Skript sie angelegt hat, öffnet sich in der Verwaltung, statt mit einem Fehler zu enden.

## 1.0.2 (2026-12-25)

### English

- Unknown addresses that start with an underscore, such as `/_debug`, answer “not found” instead of an error of the site.

### Polski

- Nieznane adresy zaczynające się od podkreślenia, na przykład `/_debug`, odpowiadają „nie znaleziono” zamiast błędem witryny.

### Deutsch

- Unbekannte Adressen, die mit einem Unterstrich beginnen, etwa `/_debug`, antworten mit „nicht gefunden“ statt mit einem Fehler der Website.

## 1.0.1 (2026-12-24)

### English

- Opening hours in bookings and restaurants accept English and German names of days, such as `mon-fri 9:00-17:00`.
- Many sites on one server: the first visit no longer meets “back in a moment” when the chosen port is briefly taken.

### Polski

- Godziny otwarcia w rezerwacjach i restauracji przyjmują też angielskie i niemieckie nazwy dni, na przykład `mon-fri 9:00-17:00`.
- Wiele witryn na jednym serwerze: pierwszy gość nie zobaczy już „zaraz wróci”, gdy wybrany port jest przez chwilę zajęty.

### Deutsch

- Öffnungszeiten in Buchungen und im Restaurant nehmen auch deutsche und englische Tagesnamen an, zum Beispiel `mo-fr 9:00-17:00`.
- Mehrere Websites auf einem Server: Der erste Besucher sieht keine Wartemeldung mehr, wenn der gewählte Port kurz belegt ist.

## 1.0.0 (2026-12-24)

### English

- 1.0.0 is the first stable version. Plugins and themes made for it will keep working in every later 1.x version.
- **Writing together.** Several people can work on the same entry at once, with comments, suggested edits and approval before publication. This works on ordinary PHP hosting too.
- **The whole site in the editor.** Build the header, footer, lists and templates from blocks. Eight themes, more than a hundred ready-made sections and twenty complete pages are included.
- **Shop.** Variants, stock, invoices, returns, parcels, business customers and online payments. Allegro, Amazon and accounting services connect through plugins.
- **41 plugins in the package.** Bookings, courses, a newsletter, statistics without cookies, donations, a help centre, and ready-made solutions for restaurants, schools, public offices and other organisations.
- **Moving to Pressa.** Import from WordPress, Joomla, Drupal, Ghost, Squarespace and Wix. Pages made with Elementor, Divi and WPBakery become blocks you can edit.
- **Backups that are tested.** Backups every hour, day or week, encrypted storage outside the server, a weekly trial restore, and recovery of a single entry or file.
- **Safer accounts.** Passkeys, company sign-in, rules for each role and a sealed activity log.
- **Safer updates.** Test a new version on a copy first. If the site stops working after an update, the previous version is restored.
- **A new panel.** Light and dark modes, comfortable to use on a phone, with a built-in manual in English, Polish and German.
- **SEO and AI.** Google positions next to each entry, structured data checks and separate rules for AI bots.
- **For developers.** A plugin kit, REST, GraphQL and MCP, clients for JavaScript and PHP, and written compatibility rules.
- Pressa is young. Before you start selling, place a real test order, pay for it and refund it, because external services were tested mostly on stand-ins. Its security has not yet been audited by anyone outside the project.

### Polski

- 1.0.0 to pierwsza wersja stabilna. Wtyczki i motywy przygotowane dla niej będą działać w każdej kolejnej wersji 1.x.
- **Praca w zespole.** Kilka osób może pracować w jednym wpisie naraz, z uwagami, sugestiami zmian i zatwierdzaniem przed publikacją. Działa to także na zwykłym hostingu PHP.
- **Cała strona w edytorze.** Nagłówek, stopkę, listy i szablony złożysz z bloków. W paczce jest osiem motywów, ponad sto gotowych sekcji i dwadzieścia całych stron.
- **Sklep.** Warianty, magazyn, faktury, zwroty, przesyłki, klienci firmowi i płatności internetowe. Allegro, Amazon i programy księgowe podłączysz wtyczkami.
- **41 wtyczek w paczce.** Rezerwacje, kursy, newsletter, statystyki bez ciasteczek, darowizny, centrum pomocy oraz gotowe rozwiązania dla restauracji, szkół, urzędów i innych branż.
- **Przenosiny.** Import z WordPressa, Joomli, Drupala, Ghosta, Squarespace i Wixa. Strony z Elementora, Divi i WPBakery zamieniają się w bloki, które można edytować.
- **Sprawdzone kopie zapasowe.** Kopie co godzinę, dzień lub tydzień, zaszyfrowane i trzymane poza serwerem, cotygodniowe próbne odtworzenie oraz odzyskiwanie pojedynczego wpisu lub pliku.
- **Bezpieczniejsze konta.** Klucze dostępu, logowanie firmowe, zasady dla każdej roli i zapieczętowany dziennik zdarzeń.
- **Bezpieczniejsze aktualizacje.** Nową wersję wypróbujesz na kopii. Jeśli po aktualizacji strona przestanie działać, wróci poprzednia wersja.
- **Nowy panel.** Jasny i ciemny, wygodny na telefonie, z wbudowanym podręcznikiem po polsku, angielsku i niemiecku.
- **SEO i AI.** Pozycje z Google przy każdym wpisie, kontrola danych strukturalnych i osobne zasady dla botów AI.
- **Dla programistów.** Zestaw do tworzenia wtyczek, REST, GraphQL i MCP, klienci dla JavaScriptu i PHP oraz spisane zasady zgodności.
- Pressa jest młoda. Przed startem sprzedaży zrób prawdziwe próbne zamówienie, płatność i zwrot, bo usługi zewnętrzne sprawdzaliśmy głównie na środowiskach zastępczych. Nikt z zewnątrz nie badał jeszcze bezpieczeństwa systemu.

### Deutsch

- 1.0.0 ist die erste stabile Version. Plugins und Themes für diese Version funktionieren in jeder späteren Version 1.x.
- **Gemeinsam schreiben.** Mehrere Personen können gleichzeitig an einem Beitrag arbeiten, mit Anmerkungen, Änderungsvorschlägen und Freigabe vor der Veröffentlichung. Das funktioniert auch auf gewöhnlichem PHP-Hosting.
- **Die ganze Website im Editor.** Kopfzeile, Fußzeile, Listen und Vorlagen bauen Sie aus Blöcken auf. Enthalten sind acht Themes, über hundert fertige Abschnitte und zwanzig komplette Seiten.
- **Shop.** Varianten, Lager, Rechnungen, Rückgaben, Versand, Geschäftskunden und Online-Zahlungen. Allegro, Amazon und Buchhaltungsprogramme binden Sie über Plugins an.
- **41 Plugins im Paket.** Buchungen, Kurse, Newsletter, Statistik ohne Cookies, Spenden, ein Hilfezentrum sowie fertige Lösungen für Restaurants, Schulen, Behörden und andere Branchen.
- **Umzug.** Import aus WordPress, Joomla, Drupal, Ghost, Squarespace und Wix. Seiten aus Elementor, Divi und WPBakery werden zu Blöcken, die Sie bearbeiten können.
- **Geprüfte Sicherungen.** Stündlich, täglich oder wöchentlich, verschlüsselt außerhalb des Servers, mit wöchentlicher Probewiederherstellung. Auch einzelne Beiträge und Dateien lassen sich wiederherstellen.
- **Sicherere Konten.** Passkeys, Firmenanmeldung, Regeln je Rolle und ein versiegeltes Aktivitätsprotokoll.
- **Sicherere Updates.** Eine neue Version testen Sie zuerst auf einer Kopie. Funktioniert die Website nach einem Update nicht mehr, kehrt die vorherige Version zurück.
- **Ein neues Panel.** Hell und dunkel, bequem auf dem Handy, mit eingebautem Handbuch auf Deutsch, Englisch und Polnisch.
- **SEO und KI.** Google-Positionen bei jedem Beitrag, Prüfung strukturierter Daten und eigene Regeln für KI-Bots.
- **Für Entwickler.** Ein Baukasten für Plugins, REST, GraphQL und MCP, Clients für JavaScript und PHP sowie schriftliche Kompatibilitätsregeln.
- Pressa ist jung. Geben Sie vor dem Verkaufsstart eine echte Testbestellung mit Zahlung und Erstattung auf, denn externe Dienste haben wir überwiegend mit Ersatzsystemen getestet. Eine externe Sicherheitsprüfung gab es noch nicht.

### All changes in 1.0.0

#### Writing together

- Several people can write in the same entry at once, with coloured cursors and names. Other people’s words appear after about a second, even on ordinary PHP hosting. Undo reverses only your own changes, and visitors see nothing until someone saves.
- Two people can no longer overwrite each other’s work. You see who else has the entry open, and changes to different parts are merged. If both of you changed the same part, you choose what to keep.
- You can attach a note to selected words. It is shown next to them, moves with them and can be answered on the spot. Visitors never see it.
- Notes can become tasks, receive reactions, explain suggestions and be answered directly from an email. Anything the AI assistant writes waits as a suggestion.
- In Suggest mode, your changes wait for a decision. Added and removed words and blocks are marked with the person and the time, and can be accepted or rejected one by one or all at once. Until then, visitors, feeds and search keep the old text.
- You can keep writing without a connection. Your words are merged with other people’s when you are back online.
- Unsaved work is stored on the server every few seconds, so you can continue on another computer. Only you can see it.
- You can compare two versions of an entry: added and removed words, changed settings and the author of each version.
- A timeline shows snapshots kept while you write, named versions and the author of every word. You can restore a single passage without losing later work.
- You can share a single entry with people who read, comment, suggest or edit. Others can request access, and guests can leave notes through a password-protected link. The server checks every change against the sender’s role.
- An entry shows pictures of the people working on it. You can jump to the place where someone is writing or follow their view. All fields of the entry are shared, not only its text.
- Documents hold working texts that are not on the site yet, with folders, stars, templates and full-text search. The editor shows them as a page with an outline and notes in the margin. A finished document can become a post or a page.
- You can load Word and Google Docs documents with their images, comments and tracked changes, and download documents as Word or PDF.
- You can show a draft to someone without an account through a link that expires after 1, 7 or 30 days. You can turn the link off at any time.
- Changes to a published page can go live at a chosen time. Until then you can open, correct or cancel them, and they are merged with anything others change in the meantime.
- An entry can be withdrawn from the site on a chosen date and become a draft again. The author gets a message when a scheduled entry is published, and Slack or a similar chat app can be notified about every publication.
- A calendar shows what is scheduled, published and withdrawn. You can drag entries to another day or, on a phone, move them with a button.
- New posts and pages can start from a pattern of your choice. Your team can also set a checklist to complete before publishing. Required items apply to the API as well.
- Content can require approval before publication, in several steps. This also applies to changes to published content.
- An entry can have several authors. Authors have full profiles that search engines understand.
- Text pasted from Word, Google Docs and LibreOffice keeps its headings, lists, tables, links and emphasis, and other formatting is removed. Images go to your library. Blocks copied from the WordPress editor become Pressa blocks.
- The editor shows how text flows around an image, lets you move blocks with your finger on a phone, and offers special characters and emoji. Type @ and a title to link to another entry.
- You can find and replace words in the editor (Ctrl+F) and hide everything except the text. Blocks you removed are kept for a week, so you can put them back.
- You can save a block as your own pattern and insert it as a copy or as a shared pattern. Changing a shared pattern changes every place that uses it.
- The editor includes more than a hundred ready-made sections and twenty complete pages.
- Blocks can look different on a tablet and a phone, or be hidden there, and the editor can preview each width. It also warns you when text is hard to read on its background.
- New blocks for everyday writing: table of contents, footnotes with sources, formulas, coloured code, charts drawn from a table, sortable tables that become cards on a phone, a map, tabs, a timeline, counters, a carousel, a before-and-after comparison, logos, recipes, job offers, reviews, polls, quizzes and social media posts as plain cards. Each one works with a keyboard and shows its content without scripts.
- The editor offers spelling and style suggestions in Polish, English and German, dictation, reading aloud and shortcuts you can change.

#### Design

- You set the colours, typefaces, sizes and spacing of the whole site in one place, separately for desktop, tablet and phone. The contrast is calculated for each colour. You can also use dark mode with its own colours and logo, your own fonts, colours from Figma, earlier versions of the appearance, animations that respect the reader’s settings, and a clean print layout.
- You can change the appearance on the live page, and scan a QR code to see it on your phone before saving.
- You can build the whole site in the editor: the header, footer, lists, post page, cards, 404 page, sign-in page and maintenance page. Selected pages can have different layouts. A pop-up window or bar opens at most once, never while someone is typing, and stays closed after it has been dismissed.
- Wide menus can have columns, images and notes.
- There are eight themes: One and Studio, and new ones for a shop, a restaurant, a school, a newspaper, a practice and a stage. Each has its own home page.

#### The panel

- The installer, the sign-in screen and the sample content speak English, Polish or German, following the browser. A new site gets addresses in its own language, such as `/product/`.
- The panel has a new design with light and dark modes. Choose one in the top bar, on the sign-in screen or in your profile, or let the panel follow your system. The browser remembers your choice.
- The dashboard starts with what is waiting for you. It then shows what is scheduled, what was edited recently and the status of the site: the latest backup, the version, search engines and maintenance mode.
- Settings are grouped by purpose, with a short explanation of each section. Plugins are shown as cards with a switch. The menu can be reduced to icons.
- On a phone, tables turn into readable lists with nothing hidden, and the menu slides in from the side. Buttons are large enough for a finger.
- Long forms keep the save button in view and tell you when something has not been saved.
- The panel menu is grouped by purpose: content, appearance, visibility, people, extensions and system. You can collapse groups, and the panel remembers which ones.
- The side menu keeps its scroll position when you go to another screen.
- A wizard builds a new site from a few questions: pages, menu, theme and colours. A tour shows the panel with sample content, which you can remove with one button.
- Every screen has help next to it, and error messages say what happened, why and what to click.
- The panel search (Ctrl+K) runs commands such as “add page” or “turn off comments” and remembers recent screens.
- Bulk changes, settings, menus, widgets, comments, categories and deleted files can be undone for one day.
- You can arrange the dashboard. The panel also offers six colour themes, including a high-contrast one, larger text, and more or less spacing in lists.
- You can install the panel as an app and receive notifications on a phone or computer. A guest link shows the panel to someone without an account, who cannot change anything or see personal data.
- The panel includes a manual in Polish, English and German. It works offline, always describes the installed version and explains what to do when something breaks.
- All messages to the team are in one place, under the bell. Each person chooses what is also sent by email: immediately, once a day or not at all.
- The site owner can receive a monthly report on backups, updates, content and traffic.
- You can hand over a site that its owner cannot break: with locked layouts, fields limited to selected roles, a simpler menu, your own panel name and colour, and video guides.
- The list of entries can show selected fields, filters and saved views, and can turn into a board or a calendar where you drag entries. You can change the author, a category or a field of many entries at once, and undo such changes for one day.
- Settings history shows who changed what, and lets you undo each change.

#### Images and files

- The library shows where each file is used. You can replace a file at the same address, so the new one appears everywhere at once. A list shows unused files, and adding a file that is already in the library points you to the existing one.
- You can crop images, set a focal point that always stays visible, and add the author, licence and source. The editor reminds you about images without a description, and AI can suggest one.
- A file can be open to everyone, only to signed-in users, or only through a link with an expiry date. Large files are sent in parts, and an interrupted upload can resume. SVG images are accepted after all active content has been removed. Every file is checked against its extension, and by ClamAV if it is set up.
- You can keep library files in S3-compatible storage at the same addresses, and free up space on the server after a chosen time.
- The location where a photo was taken is removed from new files, without affecting the image.
- Images are delivered as AVIF or WebP, at a quality chosen for each one, with a blurred outline while they load and an optional watermark. You can compress old photos and restore the originals.
- Videos and maps load only after a click, so YouTube and Google do not know about your visitors.

#### Search, SEO, AI and languages

- Site search puts the best answers first. It finds other word forms, tolerates typing mistakes in Polish, English and German, and can include custom fields. A new screen shows what people searched for but did not find.
- Results appear as people type and can be narrowed down by content type, category, year and selected custom fields. You can pin an entry so that it comes first for a phrase. The panel search (Ctrl+K) uses the same rules and also finds settings, files and people.
- Search also finds entries by the words in the PDF files they link to.
- The SEO screens show Google positions next to each entry, entries that are losing readers or competing with each other, broken links to other sites, and a chart of the links between entries.
- You can add company branches with opening hours and a map, and check structured data with explanations in plain language. There are sitemaps for videos and news, and texts are analysed in eight languages.
- AI bots have separate rules for search, assistants and training. Bots have a request limit that never affects people, and a report shows how much server time each of them uses.
- AI can rewrite a passage, outline a text or summarise it, always as a suggestion. The model can run on your own server.
- Changes made by assistants are listed and can be undone. Texts made with AI can be labelled, and one switch turns off all AI.
- Translations show when the original has changed, and only the new sentences need translating. You can also export a file for a translation agency (XLIFF), use a glossary for automatic translation, give each language its own domain and publish right-to-left pages.
- The editor and a new screen point out barriers for people who use a screen reader or a keyboard. Videos can have captions and transcripts, and a draft accessibility statement is prepared from the results.
- There is a plugin for the Polish Bulletin of Public Information, and every theme can show buttons for high contrast and larger text.

#### Forms, newsletter and visitors

- Forms can show fields depending on earlier answers, run in steps, calculate a price, accept attachments and record consent with its exact text and version. Messages can go to different people depending on an answer, and the sender can receive a confirmation. You can download submissions as a spreadsheet.
- Visitors can save a partly completed form and finish it within 30 days through a private link, which can also be sent by email. A form can ask for a signature, typed and drawn with a finger.
- Forms can be confidential: the content stays in the panel and is never sent by email. Every submission shows the page it was sent from.
- A form can create an entry that waits for approval, and the sender is told when it is on the site.
- The same spam protection covers comments, forms and new accounts. A filter on your server learns from your decisions, browsers solve a small challenge that people do not notice, and protection becomes stricter during an attack. You can see why a message was held and let it through. You can also add Akismet and Cloudflare Turnstile.
- Visitors can ask for an email when someone replies to their comment, edit their own comment for a few minutes and report other comments. Reactions work without cookies.
- The new Visitor consent plugin blocks statistics, marketing code, videos and maps until the visitor agrees. “Reject” looks the same as “I agree”, visitors can change their decision at any time, and a record without personal data is kept. You can create a draft privacy policy based on what the site actually does.
- A scan opens the pages of your site and lists external servers, cookies and anything that runs before consent is given. The draft privacy policy uses the results.
- One screen sets how long each kind of data is kept, such as logs, search lists and contact details from old comments.
- Messages carry the site’s logo, colour and footer. Email can be sent through Brevo, Mailgun, Postmark, Resend, SendGrid, Gmail, Microsoft 365, Mailjet or Amazon SES. All you need is a key or an account.
- The panel tells you when messages from the site are not being sent, and why.
- The Newsletter plugin sends emails written in the editor, at a steady rate or at the time each person usually reads. It includes confirmed sign-up, one-click unsubscribe, lists, a welcome series, a digest of new posts, a comparison of two subject lines, previews of email apps and a text version. Addresses that bounce are removed, and sending stops if there are many of them. Opens and clicks are counted without names.
- The Statistics plugin counts visits on your server, without cookies and without sending data anywhere. It shows sources, campaigns, goals, downloads, paths through the site, live traffic, bots listed separately, A/B tests, notes on the chart, a monthly summary and queries from Google Search Console. There is an export, an API and an import of history from Google Analytics and Matomo.

#### Shop

- The new Shop plugin sells products with variants, downloadable files and services. The basket follows an account from device to device, and the one-page checkout works without an account and without scripts. Delivery is priced by weight, amount and country, and customers can pay by bank transfer or cash on delivery. The last item is never sold twice, unpaid orders release their items automatically, and every reduction shows the lowest price from the last 30 days.
- The shop accepts online payments through Przelewy24, PayU and Stripe: BLIK, instant transfers, cards, Apple Pay and Google Pay. Card details never reach the site, a failed payment can be retried, and you can refund a payment in full or in part from the panel.
- Customers can withdraw from a contract, return goods or make a complaint without an account, on a page linked from every page of the shop. After a second confirmation step, they immediately receive a message with the content and exact time of their request. The panel tracks the 14 days for a reply and returns goods to stock.
- The shop has discount codes with a usage limit, and promotions that apply automatically: a percentage, an amount, free delivery and “buy two, get the third free”.
- The shop issues invoices, corrections and sales confirmations as PDF, manually or automatically, with numbering that has no gaps. Invoices for companies are sent to KSeF with a token or a certificate, wait if KSeF is unavailable, and carry the QR code. The panel keeps the official receipt and provides a monthly file for your accountant.
- Customers choose an InPost locker or an ORLEN Paczka point from a list of the nearest ones or on a map, and see a delivery date that takes holidays into account. The shop dispatches parcels with InPost, DPD, DHL, ORLEN Paczka and Pocztex, prints labels, orders the courier, tracks the parcels and closes the order once they are delivered. An order can be split into several parcels, and prices can depend on size.
- Product lists can be sorted and have filters for attributes, price and stock, with the number of products next to each value. A product page can show items bought together, related products and a video. Visitors can keep a wish list, compare products and leave their email to be notified when a product is back in stock.
- Buyers can write reviews with photos through a link sent for their order. These reviews are marked, and the page explains where reviews come from. The shop creates product files for Google, Meta and Ceneo. You can show a product to signed-in users only.
- You can change many prices at once, with a preview and an undo option, get a list of items to collect from the shelves, check parcels by scanning codes with your phone, and see reports on sales, margin and refunds. Each order status can have its own message, and people who ask for it get one reminder about an unfinished order.
- The shop sells product sets that reduce the stock of every item in them, and made-to-order products that ask for a text or a file at an extra price. It sells and accepts gift cards that can be used for several orders, and gives loyalty points to customers with an account.
- Companies can have their own prices, optionally shown net, a credit limit with a payment term, orders that wait for a colleague’s approval, minimum quantities and quick orders by product code. Customers can request a quote and order from it. The checkout fills in company details from the tax number and the town from the postcode.
- You can transfer a shop from WooCommerce, PrestaShop or Shopify with products, images, variants, stock, customers, orders and redirects from old addresses. If the transfer is interrupted, running it again continues from where it stopped. Customers can keep their old passwords, which are stored securely straight away.
- The shop charges customers in other EU countries their own country’s VAT rate (OSS), sells to EU companies without VAT once VIES confirms their number, and includes both in reports. Stock can be kept in several locations and in batches with expiry dates. What expires first is sold first, and the packing screen shows where to find it.
- The shop sends invoices to Fakturownia, wFirma and Subiekt, works with BaseLinker, and sells on Allegro and Amazon from the same stock.
- Customers can pay in instalments or later through PayU and Przelewy24. They can also order a recurring delivery every week, month or year, and change or end it themselves.
- Payouts from payment providers are compared with orders, and differences are pointed out.
- A paid order is completed even if the server stops at the very moment the money arrives, and is never cancelled as unpaid.

#### Plugins for your industry

- An entry can be open to everyone, to signed-in users, to a role or to a plan. The restricted part is never exposed: not on the page, in the API, in search, in feeds or in cached pages.
- Memberships and courses: plans with a trial period, renewal, fair plan changes, one-click cancellation and places for companies, access codes, and free articles each month. Lessons can open in order or on a schedule, with videos, tests, assignments checked by a teacher and certificates. Members have an account with their files and invoices, and progress survives a lost connection.
- Bookings and events: a calendar of recurring events with tickets, waiting lists, entry codes and a programme; appointments with people, rooms and equipment; and overnight stays. Two people can never book the same time. Deposits, free cancellation, reminders by email and SMS, and Google, Outlook and phone calendars are included.
- Donations: fundraisers with a goal, one-off and regular donations without commission, PDF confirmations, a public financial report, volunteer shifts and membership fees.
- A help centre: articles arranged in a tree and by product version, customer requests from the site and a mailbox, an assistant that answers only from your articles, service status and a product changelog.
- A newsroom: a front page arranged by hand and by rules, with a preview of tomorrow’s version, breaking news, live coverage, series, embargoes, corrections, article fees and a print edition.
- Podcasts for Spotify and Apple with chapters, guests, transcripts and episodes for supporters. The player keeps playing from page to page, plays are counted without tracking, and videos are available in several qualities.
- Ready-made solutions for fourteen kinds of sites: restaurant with takeaway orders, estate agency, practice, school, public office, parish, hotel, workshop, law firm, sports club, jobs, company directory with paid featured listings, photographer with client galleries, and artist. The wizard turns on what is needed and adds examples.

#### Fields, lists and data

- You can build a list of entries with filters, sorting, a table and a map in the editor. It works without scripts and can find entries near a place. Map images are requested only after a click.
- Custom fields can be calculated from others and can require a unique value, a specific format or a rule that depends on other fields. Relations keep both sides in sync. A new field stores a place on a map.
- You can import entries from a CSV file with a preview, column mapping and a test run. The next import can update them, and an import can be undone. You can export the same kind of file. JSON or CSV lists from other programs can become content that refreshes automatically.

#### Moving in and out

- The import shows what will be transferred before it saves anything. It reads WordPress from a file or directly from a live site, and also Joomla, Drupal, Ghost, Squarespace, Wix and any other site.
- Pages made with Elementor, Divi and WPBakery become blocks. ACF fields, content types, Polylang languages, redirects and the settings of four SEO plugins are also transferred.
- The WordPress import also transfers forms from Gravity Forms, Fluent Forms and Elementor.
- After the move, the two sites are compared address by address.
- You can export a whole site to WordPress in one file, with images, menus, comments and SEO settings.
- You can download the published site as plain HTML that works without Pressa.

#### Backups, accounts and protection

- Backups can be sent to S3-compatible storage or to another server over SFTP. They are encrypted with your own password before they leave the server.
- Once a week, the latest backup is restored as a trial, separately from the site. The panel warns you when a backup is missing, much smaller than before or cannot be restored.
- Backups with any number of files can be checked and restored with little memory. Nothing changes on the site until the whole backup has been verified.
- Backups can be made every hour, every 6 hours, daily or weekly. You can set separate limits for the latest ones and for one per day, week and month.
- A quick backup of the database and the affected files is made before an import, before restoring a whole backup and before permanently deleting five or more items at once.
- You can restore a single entry or file from a backup, including one kept outside the server, while the rest of the site stays as it is.
- Incremental backups save only changed files between full backups. An interrupted transfer continues from where it stopped, backups can be protected from deletion for a chosen time (Object Lock), and a single setting can be restored. `npm run pressa backup:drill` rehearses a failure and measures it.
- The Backups plugin is on in new installations. The new command `backup:check` tests any backup.
- A backup with data from several plugins can be restored on SQLite without errors.
- You receive a message about a sign-in from a new device. You can limit the panel to a list of IP addresses. Passwords that are easy to guess are refused, and new passwords can also be checked against known leaks.
- You are asked for your password again before deleting an account, changing roles, plugins, the theme or security settings, importing, exporting personal data or downloading a backup. Once entered, it is valid for 15 minutes.
- You can sign in with a passkey: your fingerprint, face or device PIN instead of a password and a code. A passkey can also confirm sensitive operations.
- Company accounts support sign-in with Google, Microsoft, OpenID Connect and SAML, and accounts managed by the company over SCIM. An account disabled there loses access here within a minute.
- Passwords and sessions have rules for each role. The activity log is sealed, so any tampering is visible, and it can be sent to another system.
- If your version has a known vulnerability, the panel says so on every screen and sends you a message, separately from news about versions. Every day the site also compares its files with the signed list for the release and warns you about replaced, missing or added files.
- Site protection turns away addresses that look for vulnerabilities before the server does any work for them. Every block shows what happened, when, why and how long it lasts, and you can remove it with one click. You can run a new rule in trial mode first to see who it would stop.
- An owner who has blocked themselves can get back in with a link from an email, an empty file on the server or a command.
- Scripts from external servers can be blocked until an administrator approves them.
- Safe mode runs the site without plugins and with the plain theme, so that a broken site can be repaired. You can turn it on in Tools, at /admin/login?safe=1 or from the command line.

#### Updates and test copies

- The Updates screen separates fixes from new versions. Fixes for your version can be installed automatically, while a new version waits for your decision and shows what it changes. You can also stay on your current version.
- You can choose to see pre-release versions, which lead to the finished version.
- You can test a new version on a copy of the site first. The panel opens the main pages in both versions and shows what has changed. Visitors do not notice anything.
- You can return to the version from before an update with one button. Fixes are installed automatically only on the days and at the time you choose.
- If most pages fail after an update, the previous version is restored automatically. A plugin that keeps failing or never finishes is turned off, and a broken theme is replaced with a plain one.
- You can create a test copy in the panel, open it and transfer its changes to the site without a terminal. Customer data in the copy can be masked. Orders, submissions and comments received on the live site in the meantime are kept.
- Changes from a git repository go to the test copy first and, after your approval, to the site.
- Transferring a test copy to the live site replaces content and products, but never orders, accounts or invoices. Product lists stay fast with 50,000 products and 100,000 orders.

#### Speed and servers

- A change refreshes only the pages where it appears. Cached pages survive a restart, and the most visited pages are prepared before anyone asks for them. Cloudflare, Bunny or an address of your own is notified about every change.
- The new Speed screen weighs pages, names what makes them heavy, estimates their emissions and lists slow database queries.
- The site works with 100,000 entries. The sitemap is split into parts.
- The Speed screen shows how much time protection takes.
- There are ready-made configurations for Docker, Coolify, systemd, Nginx and Caddy. Pressa runs in 256 MB of memory.
- One site can run on several servers, with an address that tells a load balancer whether a server is working.
- A single file checks your hosting before installation and then installs Pressa from a signed package. There is also a package for servers without internet access.
- You can move a site to another server with one code. Changing the domain updates the addresses in your content and redirects the old domain.
- When you move a site, it is downloaded from the old server in parts and continues after a lost connection.
- The panel explains errors in plain language and warns you when disk space is low or the certificate or domain is about to expire.
- Site health shows errors, response time and memory for the last week, checks and repairs the database, and provides metrics for Prometheus. Visitors see an error number that you can find in the log.
- New commands: `pressa update`, `pressa upgrade` and `pressa db:check`. You are warned six months before Node.js, PHP or the database lose support.
- Every file over 1.5 MB is sent in parts, in all forms in the panel, whatever the PHP limits. The panel shows the actual limit and who sets it.
- Work that takes longer than 25 seconds continues in the background, and the browser shows its progress.
- Imports and backups run in the background with visible progress, continue after a server restart and are retried after an error. The panel warns you when site tasks do not start on time.
- Scheduled tasks start right at the beginning of the minute.
- Two entries saved at the same moment never get the same address. A form sent twice counts once, and two administrators cannot leave a site without an administrator.
- A damaged setting is replaced with its default value instead of taking the whole site down, and a long database outage no longer leaves open connections behind.
- Files get their name only once they are complete, so a full disk or a power cut never leaves a truncated file.
- One panel can look after many separate installations: it sees their status, makes backups, updates them one by one, stops at the first failure and shares settings. It notifies you by email, Slack and Teams when a site is down.
- Several sites can run from one copy of the application, each with its own database, domain and process. You can create a new site from a template and remove any site with one command.
- `PRESSA_DEMO=1` creates a public demo that sends nothing out and resets itself every hour.

#### For developers

- Plugins can be installed from the panel as signed files, without building the site, even on ordinary hosting. Each one runs in an isolated process and gets only the permissions you agree to. You can return each plugin to its previous version, and a change of author or permissions waits for your approval.
- A plugin catalogue shows ratings for security, speed and accessibility from an automatic test. Community translations arrive without a new version of the plugin. Before a new version of Pressa is installed, the panel lists plugins that do not declare compatibility with it.
- Developers get a kit that sets up a plugin with tests and releases, a guide that takes less than an hour, examples, and a reference generated from the code. Themes can use Tailwind.
- A developer bar shows queries, hooks and the time taken by each part of a page, only to the person who turned it on.
- Sites built with other tools get clients for JavaScript and PHP, events about changes and a live preview of the text as it is written.
- Written compatibility rules for plugins apply in every 1.x version.
- REST, GraphQL and MCP check the version of an entry and refuse a change based on an older one. The MCP tool for changing entries now requires the version.
- In REST, a request repeated with the same `Idempotency-Key` does not create anything twice.
- Messages to other systems wait until they are accepted, so a lost connection loses nothing. Webhooks can also bring data in.
- There are apps for Zapier, Make and n8n, notifications in Slack, Teams, Discord and Telegram, and posts on eight social networks when an entry is published.
- People from forms and orders can be sent to HubSpot, Pipedrive or Livespace. Ad measurement for Google and Meta goes through the server, only after consent. Google reviews and opening hours are available as blocks.
- The Plugins screen points out plugins that do the same thing or have done nothing for two months. You can turn a plugin off only for yourself to find the cause of a problem, while visitors see no change.
- The Plugins screen shows how much data each plugin stores and how much time it takes. You can permanently delete the data of a plugin that is turned off or no longer installed; a backup is made first.

### Wszystkie zmiany w 1.0.0

#### Pisanie i praca w zespole

- Kilka osób może pisać w jednym wpisie naraz, z kolorowymi kursorami i imionami. Słowa innych pojawiają się po około sekundzie, także na zwykłym hostingu PHP. Cofanie dotyczy tylko własnych zmian, a odwiedzający nie widzą nic, dopóki ktoś nie zapisze.
- Dwie osoby nie nadpiszą już sobie pracy. Widać, kto jeszcze ma otwarty wpis, zmiany różnych fragmentów łączą się same, a przy tym samym fragmencie wybierasz, co zostaje.
- Uwaga może dotyczyć zaznaczonych słów. Stoi obok nich, wędruje razem z nimi, można na nią odpowiedzieć na miejscu, a odwiedzający nigdy jej nie widzą.
- Uwagi stają się zadaniami, przyjmują reakcje, uzasadniają sugestie, a odpowiesz na nie prosto z wiadomości. To, co pisze asystent AI, czeka jako sugestia.
- Po włączeniu „Sugeruj” Twoje zmiany czekają na decyzję: dodane i usunięte słowa oraz bloki są oznaczone, z osobą i godziną, i można je przyjąć albo odrzucić pojedynczo lub wszystkie naraz. Do tego czasu odwiedzający, kanały RSS i wyszukiwarka mają stary tekst.
- Bez połączenia można pisać dalej. Po jego powrocie Twoje słowa połączą się z tekstem innych.
- Niezapisana praca trafia co kilka sekund na serwer, więc możesz dokończyć ją na innym komputerze. Widzisz ją tylko Ty.
- Można porównać dwie wersje wpisu: dodane i usunięte słowa, zmienione ustawienia oraz osobę, która zapisała daną wersję.
- Oś czasu ze stanami z czasu pisania, nazwane wersje, autor każdego słowa i powrót jednego fragmentu bez utraty późniejszej pracy.
- Udostępnianie jednej treści osobom, które czytają, komentują, sugerują albo edytują, prośby o dostęp oraz linki z hasłem, pod którymi goście zostawiają uwagi. Serwer ocenia każdą zmianę według roli osoby, która ją wysłała.
- Zdjęcia osób obecnych w dokumencie, przejście do miejsca, w którym piszą, i śledzenie ich widoku. Wspólne są wszystkie pola treści, nie tylko tekst.
- Dokumenty: miejsce na teksty robocze, których nie ma jeszcze na stronie, z folderami, gwiazdkami, szablonami i wyszukiwaniem w treści. Edytor pokazuje je jak kartkę, z konspektem i uwagami na marginesie, a gotowy dokument zamienisz we wpis albo stronę.
- Dokumenty Worda i Google wchodzą razem z obrazami, komentarzami i śledzonymi zmianami, a wychodzą jako Word albo PDF.
- Szkic można pokazać osobie bez konta przez link, który wygasa po 1, 7 albo 30 dniach i który w każdej chwili da się wyłączyć.
- Zmiany opublikowanej strony mogą wejść o wybranej godzinie. Do tego czasu możesz je otworzyć, poprawić albo odwołać, a z późniejszymi zmianami innych osób połączą się same.
- Treść może zniknąć ze strony w wybranym dniu i wrócić do szkiców. Autor dostaje wiadomość, gdy zaplanowana treść wyjdzie, a Slack lub podobny komunikator może wiedzieć o każdej publikacji.
- Kalendarz pokazuje, co jest zaplanowane, opublikowane i wycofywane. Treść przeciągniesz na inny dzień, a na telefonie przeniesiesz przyciskiem.
- Nowe wpisy i strony mogą zaczynać się od wybranego wzoru, a redakcja może ustalić listę rzeczy do sprawdzenia przed publikacją. Wymagane punkty obowiązują także w API.
- Zatwierdzanie przed publikacją w kilku krokach, także zmian w opublikowanych treściach.
- Wpis może mieć kilku autorów, a autorzy mają pełne profile, zrozumiałe dla wyszukiwarek.
- Tekst wklejony z Worda, Dokumentów Google i LibreOffice zachowuje nagłówki, listy, tabele, odnośniki i wyróżnienia, a gubi resztę. Obrazy trafiają do Twojej biblioteki. Bloki skopiowane z edytora WordPressa stają się blokami tutaj.
- Edytor pokazuje, jak tekst opływa obraz, pozwala przesuwać bloki palcem na telefonie, podpowiada znaki specjalne i emoji oraz wstawia odnośnik do treści po wpisaniu @ i jej tytułu.
- Edytor wyszukuje i zamienia słowa (Ctrl+F), przez tydzień pamięta usunięte przez Ciebie bloki, aby dało się je wstawić z powrotem, i potrafi ukryć wszystko poza tekstem.
- Blok można zapisać jako własny wzór. Wstawisz go jako kopię albo jako wspólny: wtedy zmiana wzoru zmienia każde miejsce, w którym go użyto.
- Ponad sto gotowych sekcji i dwadzieścia całych stron w edytorze.
- Bloki mogą wyglądać inaczej na tablecie i telefonie albo się tam nie pojawiać, a edytor pokazuje tekst w tej szerokości. Ostrzega też, gdy tekst słabo widać na jego tle.
- Nowe bloki do codziennego pisania: spis treści, przypisy ze źródłami, wzory, kolorowany kod, wykresy rysowane z tabeli, tabele z sortowaniem, które na telefonie stają się kartami, mapa, zakładki, oś czasu, liczniki, karuzela, porównanie przed i po, logotypy, przepisy, oferty pracy, recenzje, ankiety, quizy i wpisy z mediów społecznościowych jako zwykłe karty. Każdy działa z klawiatury i bez skryptów pokazuje treść.
- Edytor: podpowiedzi pisowni i stylu po polsku, angielsku i niemiecku, dyktowanie, czytanie na głos i skróty, które możesz zmienić.

#### Wygląd

- Wygląd: kolory, kroje, wielkości i odstępy całej witryny w jednym miejscu, osobno dla komputera, tabletu i telefonu, z kontrastem liczonym przy każdym kolorze. Tryb ciemny z osobnymi kolorami i logo, własne czcionki, kolory z Figmy, wcześniejsze wersje wyglądu, ruch zgodny z ustawieniami czytelnika i uporządkowany wydruk.
- Wygląd zmienisz na żywej stronie, a przed zapisaniem obejrzysz go na telefonie po zeskanowaniu kodu QR.
- Cała witryna w edytorze: nagłówek, stopkę, listy, stronę wpisu, karty, stronę 404, logowanie i prace techniczne ułożysz z bloków, także inaczej dla wybranych stron. Okna i paski otwierają się najwyżej raz, nigdy podczas pisania, i po zamknięciu nie wracają.
- Szerokie menu z kolumnami, obrazami i dopiskami.
- Osiem motywów: One i Studio oraz nowe dla sklepu, restauracji, szkoły, gazety, gabinetu i sceny, każdy z własną stroną główną.

#### Panel

- Instalator, ekran logowania i przykładowe treści są po polsku, angielsku lub niemiecku, zgodnie z językiem przeglądarki. Nowa strona dostaje adresy w swoim języku, na przykład `/product/`.
- Panel ma nowy wygląd, z trybem jasnym i ciemnym. Wybierzesz go na górnym pasku, na ekranie logowania albo w profilu, a możesz też zostawić wybór systemowi. Przeglądarka to zapamięta.
- Kokpit zaczyna się od tego, co na Ciebie czeka. Dalej pokazuje plan, ostatnio edytowane treści i stan witryny: najnowszą kopię zapasową, wersję, widoczność w wyszukiwarkach i tryb serwisowy.
- Ustawienia są pogrupowane według przeznaczenia, a każda sekcja mówi jednym zdaniem, do czego służy. Wtyczki to karty z przełącznikiem. Menu da się zwinąć do ikon.
- Na telefonie tabele zmieniają się w czytelne listy i niczego nie ukrywają, a menu wysuwa się z boku. Przyciski są na tyle duże, że łatwo trafić w nie palcem.
- W długich formularzach przycisk zapisu jest zawsze widoczny, a obok niego informacja o niezapisanych zmianach.
- Menu panelu jest pogrupowane według zastosowania: treść, wygląd, widoczność, ludzie, rozbudowa i system. Grupy można zwijać, a panel to zapamięta.
- Menu boczne panelu zostaje w tym samym miejscu, gdy przechodzisz na inny ekran.
- Kreator ułoży nową witrynę z kilku odpowiedzi: strony, menu, motyw i kolory. Samouczek pokazuje panel na przykładowej treści, którą usuniesz jednym przyciskiem.
- Każdy ekran ma obok pomoc, a komunikaty o błędach mówią, co się stało, dlaczego i co kliknąć.
- Wyszukiwarka panelu (Ctrl+K) wykonuje polecenia, na przykład „dodaj stronę” albo „wyłącz komentarze”, i pamięta ostatnie ekrany.
- Zmiany zbiorcze, ustawienia, menu, widgety, komentarze, kategorie i usunięte pliki cofniesz przez dobę.
- Kokpit ułożysz po swojemu, a panel ma sześć zestawów kolorów, w tym wysoki kontrast, większy tekst oraz ciaśniejsze albo luźniejsze listy.
- Panel zainstalujesz jak aplikację i dostaniesz powiadomienia na telefon albo komputer. Link pokaże panel osobie bez konta, która niczego nie zmieni i nie zobaczy danych ludzi.
- Podręcznik po polsku, angielsku i niemiecku w panelu. Działa bez internetu, zawsze dotyczy zainstalowanej wersji i mówi, co zrobić, gdy coś się zepsuje.
- Jedno miejsce na wszystkie wiadomości do zespołu, pod dzwonkiem. Każdy wybiera, co przychodzi e-mailem: od razu, raz dziennie albo wcale.
- Miesięczny raport dla właściciela strony: kopie, aktualizacje, treści i ruch.
- Strona, której właściciel nie zepsuje: zablokowany układ, pola dla wybranych ról, prostsze menu, własna nazwa i kolor panelu, instrukcje z filmami.
- Lista treści w panelu pokazuje wybrane pola, filtry i zapisane widoki, zmienia się też w tablicę albo kalendarz, na których przeciągasz treści. Wielu treściom naraz zmienisz autora, kategorię albo pole, a taką zmianę cofniesz przez dobę.
- Historia ustawień: kto i co zmienił, z cofnięciem każdej zmiany.

#### Obrazy i pliki

- Przy pliku w bibliotece widać, gdzie jest użyty. Można go podmienić pod tym samym adresem, więc nowy pojawia się od razu wszędzie, a osobna lista pokazuje pliki, których nic nie używa. Dodanie pliku, który już jest, wskazuje istniejący.
- Obraz można przyciąć, wskazać punkt, który zostaje w kadrze, i dopisać autora, licencję oraz źródło. Edytor przypomina o obrazach bez opisu, a AI może opis zaproponować.
- Plik może być dostępny dla każdego, tylko dla zalogowanych albo tylko z linku z datą ważności. Duże pliki wysyłają się w częściach i ruszają dalej po przerwie. Rysunki SVG przyjmujemy po usunięciu wszystkiego, co aktywne, a zawartość każdego pliku porównujemy z rozszerzeniem, także przez ClamAV, jeśli go ustawisz.
- Pliki z biblioteki można trzymać w magazynie zgodnym z S3, pod tymi samymi adresami, i po wybranym czasie zwalniać miejsce na serwerze.
- Z nowych zdjęć znika miejsce ich wykonania, a sam obraz pozostaje nietknięty.
- Obrazy wychodzą w AVIF albo WebP, w jakości dobranej do każdego z nich, z rozmytym zarysem na start i ze znakiem wodnym, jeśli chcesz. Stare zdjęcia odchudzisz i w każdej chwili przywrócisz.
- Filmy i mapy czekają na kliknięcie, więc YouTube i Google nie wiedzą o Twoich gościach.

#### Wyszukiwarka, SEO, AI i języki

- Wyszukiwarka w witrynie pokazuje najpierw najtrafniejsze wyniki. Rozumie odmianę słów i wybacza literówkę po polsku, angielsku i niemiecku, a może też szukać w polach własnych. Nowy ekran pokazuje, czego ludzie szukali i nie znaleźli.
- Wyniki można zawęzić do rodzaju, kategorii, roku i wybranych pól własnych, pojawiają się już w trakcie pisania, a wybraną treść można przypiąć do frazy jako pierwszą. Wyszukiwarka panelu (Ctrl+K) działa według tych samych zasad i znajduje też ustawienia, pliki i osoby.
- Wyszukiwarka znajduje treść także po słowach z plików PDF, do których prowadzi.
- SEO pokazuje pozycje z Google przy każdej treści, treści, które tracą czytelników albo ze sobą konkurują, zepsute odnośniki do innych stron i plan linkowania.
- Oddziały firmy z godzinami i mapą, sprawdzanie danych strukturalnych zwykłym językiem, mapy filmów i wiadomości dla wyszukiwarek oraz ocena tekstu w ośmiu językach.
- Boty firm AI mają osobne zasady dla wyszukiwania, asystentów i uczenia modeli. Limit dla botów nie dotyka ludzi, a raport pokazuje, ile każdy z nich kosztuje serwer.
- Model może napisać fragment inaczej, ułożyć plan albo streścić tekst, zawsze jako propozycję. Może działać na Twoim serwerze.
- Zmiany asystentów są na liście i da się je cofnąć. Teksty z pomocą AI można oznaczyć, a całą AI wyłącza jeden przełącznik.
- Tłumaczenia wiedzą, że oryginał się zmienił, i proszą tylko o nowe zdania. Do tego plik dla biura tłumaczeń (XLIFF), słownik pojęć dla automatycznego tłumaczenia, osobne domeny dla języków i strony pisane od prawej do lewej.
- Edytor i nowy ekran wskazują, co utrudnia czytanie osobom z czytnikiem ekranu lub samą klawiaturą. Filmy mają napisy i transkrypcje, a szkic deklaracji dostępności powstaje z tego, co wykryliśmy.
- Wtyczka Biuletynu Informacji Publicznej oraz przyciski wysokiego kontrastu i większego tekstu w każdym motywie.

#### Formularze, newsletter i odwiedzający

- Formularze pokazują pola zależnie od odpowiedzi, działają w krokach, liczą wycenę, przyjmują załączniki i zapisują zgodę z jej dokładną treścią i wersją. Wiadomość może trafić do różnych osób zależnie od odpowiedzi, a wysyłający może dostać potwierdzenie. Zgłoszenia pobierzesz jako arkusz.
- Zaczęty formularz można zapisać i dokończyć w ciągu 30 dni z prywatnego linku, także wysłanego e-mailem. Formularz może prosić o podpis, wpisany i narysowany palcem.
- Formularz może być poufny: treść zostaje w panelu i nie wychodzi e-mailem. Każde zgłoszenie pokazuje stronę, z której przyszło.
- Formularz może utworzyć treść, która czeka na zatwierdzenie, a nadawca dowie się, gdy będzie na stronie.
- Jedna ochrona pilnuje komentarzy, formularzy i zakładania kont. Filtr na Twoim serwerze uczy się na Twoich decyzjach, przeglądarka rozwiązuje małą zagadkę, której ludzie nie widzą, a podczas ataku ochrona sama się zaostrza. Przy zatrzymanej wiadomości widać powód i można ją przepuścić. Możesz dołączyć Akismet i Cloudflare Turnstile.
- Komentujący może poprosić o e-mail, gdy ktoś odpowie, poprawić własne słowa przez kilka minut i zgłosić komentarz. Reakcje działają bez ciasteczek.
- Nowa wtyczka Zgody odwiedzających wstrzymuje statystyki, kod marketingowy, filmy i mapy do czasu zgody. „Odrzuć” wygląda tak samo jak „Zgadzam się”, decyzję można zmienić w każdej chwili, a zapis nie zawiera danych osobowych. Szkic polityki prywatności powstaje na podstawie tego, co witryna naprawdę robi.
- Skaner otwiera strony witryny i pokazuje obce serwery, ciasteczka i to, co działa przed zgodą. Szkic polityki prywatności korzysta z tego wyniku.
- Na jednym ekranie ustawisz, jak długo zostają dane każdego rodzaju, na przykład dzienniki, lista wyszukiwań i adresy z dawnych komentarzy.
- Wiadomości mają logo, kolor i stopkę witryny. Pocztę wyślesz przez Brevo, Mailgun, Postmark, Resend, SendGrid, Gmail, Microsoft 365, Mailjet albo Amazon SES, podając tylko klucz lub konto.
- Panel mówi, kiedy wiadomości z witryny nie wychodzą i dlaczego.
- Newsletter: listy pisane w edytorze, zapis z potwierdzeniem, wypis od razu i z każdego listu, listy odbiorców, powitanie, podsumowanie nowych wpisów, porównanie dwóch tematów, wysyłka w równym tempie i o porze czytania, podgląd w programach pocztowych i wersja tekstowa. Listy, które wracają, zdejmują adres, a gdy jest ich dużo, wstrzymują wysyłkę. Otwarcia i kliknięcia liczymy bez nazwisk.
- Statystyki liczone na serwerze, bez ciasteczek i bez wysyłania danych: odwiedziny, źródła, kampanie, cele, pobrania, drogi przez witrynę, ruch na żywo, boty osobno, testy A/B, notatki na wykresie, podsumowanie miesiąca, pytania z Google Search Console, eksport, API oraz historia z Google Analytics i Matomo.

#### Sklep

- Nowa wtyczka Sklep sprzedaje produkty z wariantami, pliki do pobrania i usługi. Ma koszyk, który idzie za kontem na każde urządzenie, kasę na jednej stronie, także bez konta i bez skryptów, dostawę liczoną z wagi, kwoty i kraju, przelew oraz płatność przy odbiorze. Ostatniej sztuki nikt nie kupi dwa razy, nieopłacone zamówienia same oddają towar, a przy każdej obniżce widać najniższą cenę z 30 dni.
- Sklep przyjmuje płatności online przez Przelewy24, PayU i Stripe: BLIK, szybkie przelewy, karty, Apple Pay i Google Pay. Dane karty nigdy nie trafiają na witrynę, nieudaną płatność można powtórzyć, a całość lub część zwrócić z panelu.
- Klient odstąpi od umowy, zwróci lub zareklamuje towar na stronie, do której link jest w całym sklepie, także bez konta. Potwierdza w drugim kroku i od razu dostaje wiadomość z treścią i dokładną godziną. Panel pilnuje 14 dni na odpowiedź i przyjmuje zwrócony towar na stan.
- Sklep ma kody rabatowe z limitem użyć oraz promocje, które działają same: procent, kwota, dostawa gratis i „kup dwie, trzecia gratis”.
- Sklep wystawia faktury, korekty i potwierdzenia sprzedaży w PDF, ręcznie albo sam, z numerami bez luk. Faktury dla firm trafiają do KSeF z tokenem albo certyfikatem, przeczekują jego przerwy i mają kod QR, a panel przechowuje UPO i daje miesięczne zestawienie dla księgowości.
- Klient wybiera paczkomat InPost albo punkt ORLEN Paczki z listy najbliższych lub na mapie i widzi dzień dostawy liczony ze świętami. Sklep nadaje paczki przez InPost, DPD, DHL, ORLEN Paczkę i Pocztex, drukuje etykiety, zamawia kuriera, śledzi przesyłki i zamyka zamówienie po doręczeniu. Jedno zamówienie można wysłać w kilku paczkach, a cena może zależeć od wymiarów.
- Listy produktów mają filtry z cech, ceny i dostępności, z liczbą produktów przy każdej wartości, oraz sortowanie. Przy produkcie widać rzeczy kupowane razem, powiązane i film, a odwiedzający ma listę życzeń, porównanie i może zostawić e-mail, by dowiedzieć się o powrocie towaru.
- Kupujący piszą opinie ze zdjęciami z linku wysłanego do zamówienia; takie opinie są oznaczone, a strona mówi, skąd są opinie. Sklep przygotowuje pliki produktów dla Google, Meta i Ceneo. Produkt można ukryć przed niezalogowanymi.
- Sklep zmienia wiele cen naraz z podglądem i cofnięciem, układa listę rzeczy do zebrania z półek i sprawdza paczki skanowaniem kodów telefonem oraz pokazuje raporty sprzedaży, marży i zwrotów. Każdy stan zamówienia może mieć własną wiadomość, a kto o to poprosi, dostanie jedno przypomnienie o niedokończonym zamówieniu.
- Sklep sprzedaje zestawy, które zdejmują ze stanu każdy swój składnik, pyta o tekst albo plik przy produktach na zamówienie, także z dopłatą, sprzedaje i przyjmuje karty podarunkowe na kilka zakupów oraz daje klientom z kontem punkty za zakupy.
- Firmy mają własne ceny, także pokazywane netto, limit kupiecki z terminem płatności, zamówienia czekające na zgodę kogoś z firmy, minimalne ilości i szybkie zamawianie po kodach. Klient może poprosić o wycenę i zamówić z oferty. Kasa uzupełnia dane firmy z NIP, a miejscowość z kodu pocztowego.
- Sklep przeniesiesz z WooCommerce, PrestaShop albo Shopify: produkty ze zdjęciami, wariantami i stanami, klientów, zamówienia i przekierowania ze starych adresów; powtórzone przenoszenie zaczyna tam, gdzie się przerwało. Klienci mogą zachować stare hasła, które od razu zapisujemy bezpiecznie.
- Sklep nalicza klientom z innych krajów Unii VAT według stawki ich kraju (OSS), a tamtejszym firmom sprzedaje bez VAT, gdy rejestr VIES potwierdzi ich numer, i zbiera to w raportach. Towar może leżeć w kilku miejscach i partiach z datą ważności; najpierw schodzi to, co najszybciej traci ważność, a pakujący widzi, skąd to wziąć.
- Sklep przekazuje faktury do Fakturowni, wFirmy i Subiekta, współpracuje z BaseLinkerem i sprzedaje na Allegro i Amazon z jednego stanu.
- Klient zapłaci w ratach albo później przez PayU i Przelewy24, a produkt może zamówić cyklicznie, co tydzień, miesiąc lub rok. Sam to zmieni albo zakończy.
- Wypłaty od operatorów płatności porównujemy z zamówieniami i wskazujemy różnice.
- Sklep: opłacone zamówienie zostaje dokończone także wtedy, gdy serwer stanie w chwili wpłaty, i nigdy nie zostanie anulowane jako nieopłacone.

#### Wtyczki dla branż

- Wpis może czytać każdy, zalogowani, wybrana rola albo plan. Zamknięta część nigdy nie wychodzi z witryny: ani na stronie, ani przez API, wyszukiwarkę, kanał RSS czy zapamiętane strony.
- Członkostwa i kursy: plany z okresem próbnym, odnawianiem, uczciwą zmianą i rezygnacją jednym kliknięciem, miejsca dla firm, kody dostępu, darmowe artykuły w miesiącu, lekcje po kolei albo w czasie, filmy, testy, zadania sprawdzane przez prowadzącego, zaświadczenia oraz konto z plikami i fakturami. Postęp przetrwa utratę połączenia.
- Rezerwacje i wydarzenia: kalendarz powtarzanych wydarzeń z biletami, listą rezerwową, kodami na wejście i programem, wizyty z pracownikami, pomieszczeniami i sprzętem oraz noclegi. Dwie osoby nigdy nie dostaną tego samego terminu. Są zaliczki, odwołanie bez kosztów, przypomnienia e-mailem i SMS-em oraz kalendarze Google, Outlook i w telefonie.
- Darowizny: zbiórki z celem, wpłaty jednorazowe i cykliczne bez prowizji, potwierdzenia PDF, publiczne rozliczenie, dyżury wolontariuszy i składki członkowskie.
- Centrum pomocy: artykuły w drzewie i w wersjach, zgłoszenia klientów ze strony i ze skrzynki, asystent, który odpowiada tylko z Twoich artykułów, stan usług i lista zmian produktu.
- Redakcja: strona główna układana ręcznie i według zasad z podglądem na jutro, pilne wiadomości, relacje na żywo, serie, embargo, sprostowania, wierszówki i wydanie do druku.
- Podcasty dla Spotify i Apple z rozdziałami, gośćmi, zapisem rozmowy i odcinkami dla wspierających, odtwarzacz, który gra dalej na kolejnych stronach, odsłuchania liczone bez śledzenia i filmy w kilku jakościach.
- Gotowe rozwiązania dla czternastu rodzajów witryn: restauracja z zamówieniami na wynos, biuro nieruchomości, gabinet, szkoła, urząd, parafia, hotel, warsztat, kancelaria, klub sportowy, oferty pracy, katalog firm z płatnym wyróżnieniem, fotograf z galeriami dla klientów i twórca. Kreator włącza, co trzeba, i dodaje przykłady.

#### Pola, listy i dane

- Listę treści z filtrami, sortowaniem, tabelą i mapą złożysz w edytorze. Działa bez skryptów, znajduje to, co jest w pobliżu, a obrazy mapy pobiera dopiero po kliknięciu.
- Pola własne mogą być obliczane z innych, mieć wartość niepowtarzalną, wymaganą postać albo warunek zależny od innych pól, a relacje zmieniają się po obu stronach naraz. Nowe pole przechowuje miejsce na mapie.
- Treści wczytasz z arkusza CSV z podglądem, wyborem kolumn i próbą, zmienisz je następnym arkuszem albo cofniesz import. Ten sam arkusz możesz też pobrać. Listy z innych programów w JSON albo CSV stają się treścią, która sama się odświeża.

#### Przenosiny

- Import pokazuje, co przejdzie, zanim cokolwiek zapisze. Czyta WordPressa z pliku albo wprost z działającej strony, a także Joomlę, Drupala, Ghosta, Squarespace, Wixa i każdą inną stronę.
- Strony z Elementora, Divi i WPBakery stają się blokami. Przechodzą też pola ACF, typy treści, języki z Polylanga, przekierowania i ustawienia czterech wtyczek SEO.
- Import z WordPressa przenosi też formularze Gravity Forms, Fluent Forms i Elementora.
- Po przeprowadzce porównasz obie strony, adres po adresie.
- Całą witrynę zabierzesz do WordPressa w jednym pliku: z obrazami, menu, komentarzami i ustawieniami wyszukiwarek.
- Opublikowaną witrynę pobierzesz jako zwykły HTML, który działa bez Pressy.

#### Kopie, konta i ochrona

- Kopie zapasowe mogą trafiać do magazynu zgodnego z S3 albo na inny serwer przez SFTP, zaszyfrowane Twoim hasłem, zanim opuszczą serwer.
- Raz w tygodniu Pressa próbuje przywrócić najnowszą kopię, z dala od witryny. Panel ostrzega, gdy kopii brakuje, jest dużo mniejsza niż poprzednia albo nie da się jej przywrócić.
- Kopie z dowolną ilością plików da się sprawdzić i przywrócić przy małej ilości pamięci, a witryna nie zmienia się, dopóki cała kopia nie okaże się dobra.
- Kopie mogą powstawać co godzinę, co 6 godzin, codziennie albo co tydzień, z osobnymi limitami dla najnowszych oraz po jednej z dnia, tygodnia i miesiąca.
- Przed importem, przywróceniem całej kopii i trwałym usunięciem co najmniej pięciu rzeczy naraz powstaje szybka kopia bazy i zagrożonych plików.
- Z kopii, także tej poza serwerem, da się przywrócić jedną treść albo plik, a reszta witryny zostaje bez zmian.
- Kopie zapasowe: między pełnymi tylko zmienione pliki, przerwana wysyłka rusza od miejsca, w którym stanęła, kopie, których przez wybrany czas nikt nie usunie (Object Lock), i przywracanie jednego ustawienia. `npm run pressa backup:drill` ćwiczy awarię i mierzy czas.
- W nowych instalacjach wtyczka Kopie zapasowe działa od początku. Nowe polecenie `backup:check` sprawdza dowolną kopię.
- Kopia zapasowa z danymi kilku wtyczek przywraca się na SQLite bez błędów.
- Wiadomość o logowaniu z nieznanego urządzenia, lista adresów IP wpuszczanych do panelu i odrzucanie haseł łatwych do odgadnięcia. Sprawdzanie nowych haseł w bazie wycieków można włączyć.
- Usunięcie konta, zmiana ról, wtyczek, motywu i ustawień bezpieczeństwa, import, eksport danych osobowych i pobranie kopii wymagają ponownego podania hasła. Podane raz działa przez 15 minut.
- Zalogujesz się kluczem dostępu: palcem, twarzą albo PIN-em urządzenia zamiast hasłem i kodem. Klucz potwierdza też ryzykowne operacje.
- Konta firmowe: logowanie przez Google, Microsoft, OpenID Connect i SAML oraz konta zarządzane przez firmę po SCIM. Konto wyłączone w firmie traci dostęp w ciągu minuty.
- Hasła i sesje mają zasady dla każdej roli. Dziennik zdarzeń jest pieczętowany, więc widać w nim każdą ingerencję, i można go wysyłać do innego systemu.
- Gdy Twoja wersja ma znaną lukę, panel mówi o tym na każdym ekranie i wysyła wiadomość, osobno od nowości o wersjach. Witryna codziennie porównuje też swoje pliki z podpisaną listą wydania i ostrzega o pliku podmienionym, brakującym lub dodanym.
- Ochrona witryny: adresy, które szukają dziur, odpadają, zanim serwer zacznie dla nich pracować. Każda blokada mówi co, kiedy, dlaczego i do kiedy, a zdejmiesz ją jednym kliknięciem. Nową zasadę możesz najpierw włączyć na próbę i zobaczyć, kogo by zatrzymała.
- Właściciel, który sam się zablokował, wraca dzięki linkowi z e-maila, pustemu plikowi na serwerze albo poleceniu.
- Skrypty z obcych serwerów mogą czekać na zgodę administratora.
- Tryb awaryjny uruchamia witrynę bez wtyczek i z prostym motywem, żeby można było ją naprawić. Włączysz go w Narzędziach, pod adresem /admin/login?safe=1 albo z wiersza poleceń.

#### Aktualizacje i kopie testowe

- Ekran Aktualizacje rozdziela poprawki od nowych wersji. Poprawki Twojej wersji mogą instalować się same, a nowa wersja czeka na decyzję i mówi, co zmieni. Możesz też zostać przy obecnej.
- Wersje próbne można włączyć na życzenie, a potem przejść z nich na wersję końcową.
- Nową wersję sprawdzisz najpierw na kopii witryny: panel otworzy najważniejsze strony w obu wersjach i powie, co się zmieniło. Odwiedzający nic nie zauważą.
- Jednym przyciskiem wrócisz do wersji sprzed aktualizacji, a poprawki instalują się same tylko w wybrane dni i o wybranej godzinie.
- Gdy po aktualizacji większość stron nie działa, poprzednia wersja wraca sama. Wtyczka, która wciąż się przewraca albo nigdy nie kończy pracy, zostaje wyłączona, a zepsuty motyw ustępuje prostemu.
- Kopia testowa z panelu: tworzysz ją, otwierasz i przenosisz na stronę bez terminala. Dane klientów można w niej zamaskować, a zamówienia, zgłoszenia i komentarze, które w tym czasie przyszły na stronę, zostają.
- Zmiany z repozytorium Git trafiają najpierw na kopię testową, a po Twojej zgodzie na stronę.
- Wersja testowa przeniesiona na żywą witrynę zastępuje treść i produkty, a nigdy zamówienia, konta ani faktury. Listy produktów są szybkie także przy 50 tysiącach produktów i 100 tysiącach zamówień.

#### Szybkość i serwer

- Zmiana odświeża tylko strony, na których ją widać, kopie stron przetrwają restart, a najczęściej odwiedzane są gotowe, zanim ktoś o nie poprosi. Cloudflare, Bunny albo Twój adres dowie się o każdej zmianie.
- Nowy ekran Szybkość waży strony, wskazuje, co je obciąża, szacuje emisję i pokazuje wolne zapytania do bazy.
- Witryna działa przy 100 tysiącach treści. Mapa dla wyszukiwarek dzieli się na części.
- Ekran Szybkość pokazuje, ile czasu zajmuje ochrona.
- Gotowe konfiguracje dla Dockera, Coolify, systemd, Nginx i Caddy. Pressa mieści się w 256 MB pamięci.
- Jedna witryna może działać na kilku serwerach, a osobny adres mówi, czy serwer działa.
- Jeden plik sprawdza hosting przed instalacją, a potem instaluje Pressę z podpisanej paczki. Jest też paczka dla serwerów bez internetu.
- Strona przenosi się na inny serwer jednym kodem. Zmiana domeny poprawia adresy w treściach i przekierowuje ze starego.
- Przenosiny pobierają stronę ze starego serwera w kawałkach i trwają dalej po zerwaniu połączenia.
- Panel pokazuje błędy zwykłymi słowami i ostrzega o kończącym się miejscu, certyfikacie i domenie.
- Zdrowie strony: błędy, czas odpowiedzi i pamięć z ostatniego tygodnia, sprawdzenie bazy z naprawą i pomiary dla Prometheusa. Odwiedzający widzi numer błędu, który znajdziesz w dzienniku.
- Polecenia `pressa update`, `pressa upgrade` i `pressa db:check`. Ostrzeżenie pół roku przed końcem wsparcia Node.js, PHP albo bazy.
- Każdy plik powyżej 1,5 MB jedzie w częściach, we wszystkich formularzach panelu i niezależnie od limitów PHP. Panel pokazuje prawdziwy limit i to, kto go ustala.
- Praca dłuższa niż 25 sekund toczy się dalej w tle, a przeglądarka pokazuje postęp.
- Importy i kopie działają w tle z widocznym postępem, ruszają dalej po restarcie serwera i ponawiają się po błędzie. Panel ostrzega, gdy zadania witryny nie ruszą o czasie.
- Zadania zaplanowane na godzinę ruszają od razu na początku minuty.
- Dwie treści zapisane w tej samej chwili nigdy nie dostają jednego adresu, formularz wysłany dwa razy liczy się raz, a strona nie zostanie bez administratora.
- Uszkodzone ustawienie ustępuje wartości początkowej, zamiast zamykać całą stronę, a dłuższa przerwa bazy nie zostawia już otwartych połączeń.
- Pliki dostają nazwę dopiero, gdy są całe, więc pełny dysk albo brak prądu nie zostawia uciętych.
- Wiele witryn: jeden panel widzi stan osobnych instalacji, robi kopie, aktualizuje je po kolei z zatrzymaniem po pierwszym błędzie, przekazuje wspólne ustawienia i pisze e-mailem, na Slacka i do Teams, gdy witryna nie działa.
- Kilka witryn z jednej kopii aplikacji, każda z własną bazą, domeną i procesem. Nowa może powstać z wzorcowej, a każdą wyjmiesz jednym poleceniem.
- `PRESSA_DEMO=1` tworzy publiczną wersję demonstracyjną, z której nic nie wychodzi i która co godzinę wraca do początku.

#### Dla programistów

- Wtyczki można instalować z panelu jako podpisane pliki, bez budowania witryny, także na zwykłym hostingu. Taka wtyczka działa we własnym zamkniętym procesie i dostaje tylko to, na co się zgodzisz. Każda ma osobny powrót do poprzedniej wersji, a zmiana autora albo uprawnień czeka na Twoją zgodę.
- Katalog wtyczek pokazuje oceny bezpieczeństwa, szybkości i dostępności z automatycznego testu. Tłumaczenia społeczności przychodzą bez nowej wersji wtyczki. Przed nową wersją Pressy panel wymienia wtyczki, które nie zapowiadają z nią zgodności.
- Programiści dostają zestaw, który zaczyna wtyczkę z testami i wydawaniem, przewodnik na niecałą godzinę, przykłady i opis tworzony z kodu. Motywy mogą używać Tailwinda.
- Pasek programisty pokazuje zapytania, akcje i czas każdego elementu strony, tylko osobie, która go włączyła.
- Witryny zbudowane w innych narzędziach dostają klientów dla JavaScriptu i PHP, zdarzenia o zmianach i podgląd tekstu na żywo, w trakcie pisania.
- Spisane zasady dla wtyczek, które obowiązują w każdej wersji 1.x.
- REST, GraphQL i MCP znają numer wersji wpisu i odrzucają zmianę zaczętą od starszej. Narzędzie MCP do zmiany wpisów wymaga teraz tego numeru.
- REST: zapytanie wysłane ponownie z tym samym `Idempotency-Key` niczego nie tworzy drugi raz.
- Wiadomości do innych systemów czekają, aż ktoś je przyjmie, więc zerwane połączenie niczego nie gubi. Webhooki przyjmują też dane z zewnątrz.
- Aplikacje dla Zapiera, Make i n8n, wiadomości na Slacku, w Teams, na Discordzie i w Telegramie oraz posty w ośmiu serwisach społecznościowych przy publikacji wpisu.
- Osoby z formularzy i zamówień trafiają do HubSpota, Pipedrive albo Livespace. Google i Meta mierzą reklamy przez serwer, dopiero po zgodzie. Opinie i godziny z Google są blokami.
- Ekran Wtyczki wskazuje wtyczki, które robią to samo albo od dwóch miesięcy nic nie zrobiły. Wtyczkę możesz wyłączyć tylko dla siebie i znaleźć przyczynę kłopotu, a odwiedzający nie zobaczą zmian.
- Ekran Wtyczki pokazuje, ile danych trzyma każda wtyczka i ile czasu zajmuje jej praca. Dane wtyczki wyłączonej albo już niezainstalowanej można usunąć na stałe, a wcześniej powstaje kopia.

### Alle Änderungen in 1.0.0

#### Schreiben im Team

- Mehrere Personen können gleichzeitig an einem Beitrag schreiben, mit farbigen Cursorn und Namen. Was andere schreiben, erscheint nach etwa einer Sekunde, auch auf gewöhnlichem PHP-Hosting. Rückgängig machen betrifft nur eigene Änderungen, und Besucher sehen nichts, bevor jemand speichert.
- Zwei Personen überschreiben sich nicht mehr gegenseitig. Sie sehen, wer den Beitrag noch geöffnet hat. Änderungen an verschiedenen Stellen werden automatisch zusammengeführt, bei derselben Stelle wählen Sie, was bleibt.
- Eine Anmerkung kann sich auf markierte Wörter beziehen. Sie steht daneben, wandert mit dem Text mit und lässt sich direkt dort beantworten. Besucher sehen sie nie.
- Anmerkungen können zu Aufgaben werden, Reaktionen erhalten und Vorschläge begründen. Beantworten lassen sie sich direkt aus der Nachricht. Was der KI-Assistent schreibt, erscheint als Vorschlag.
- Im Modus „Vorschlagen“ warten Ihre Änderungen auf eine Entscheidung. Hinzugefügte und entfernte Wörter und Blöcke sind mit Person und Zeit markiert und lassen sich einzeln oder alle zusammen annehmen oder ablehnen. Bis dahin zeigen Website, RSS-Feeds und Suche den alten Text.
- Ohne Verbindung können Sie weiterschreiben. Sobald sie wieder da ist, wird Ihr Text mit dem der anderen zusammengeführt.
- Nicht gespeicherte Arbeit wird alle paar Sekunden auf dem Server gesichert, sodass Sie an einem anderen Computer weitermachen können. Nur Sie sehen sie.
- Zwei Versionen eines Beitrags lassen sich vergleichen: hinzugefügte und entfernte Wörter, geänderte Einstellungen und die Person, die die jeweilige Version gespeichert hat.
- Eine Zeitachse zeigt die Zwischenstände beim Schreiben, benannte Versionen und den Autor jedes Wortes. Eine einzelne Stelle lässt sich wiederherstellen, ohne dass spätere Arbeit verloren geht.
- Einen einzelnen Inhalt können Sie für Personen freigeben, die ihn lesen, kommentieren, bearbeiten oder Änderungen vorschlagen. Dazu kommen Zugriffsanfragen und Links mit Passwort, über die Gäste Anmerkungen hinterlassen. Der Server prüft jede Änderung anhand der Rolle ihres Absenders.
- Im Dokument sehen Sie die Profilbilder der anwesenden Personen. Sie können zu der Stelle springen, an der jemand schreibt, und der Ansicht dieser Person folgen. Gemeinsam bearbeitet werden alle Felder eines Inhalts, nicht nur der Text.
- Dokumente sind ein Ort für Arbeitstexte, die noch nicht auf der Website stehen, mit Ordnern, Sternen, Vorlagen und Volltextsuche. Der Editor zeigt sie als Blatt mit Gliederung und Anmerkungen am Rand. Ein fertiges Dokument wandeln Sie in einen Beitrag oder eine Seite um.
- Dokumente aus Word und Google Docs werden mit Bildern, Kommentaren und nachverfolgten Änderungen importiert und als Word oder PDF exportiert.
- Einen Entwurf können Sie Personen ohne Konto über einen Link zeigen. Er läuft nach 1, 7 oder 30 Tagen ab und lässt sich jederzeit deaktivieren.
- Änderungen an einer veröffentlichten Seite können zu einem gewählten Zeitpunkt übernommen werden. Bis dahin lassen sie sich öffnen, korrigieren oder verwerfen. Mit späteren Änderungen anderer werden sie automatisch zusammengeführt.
- Ein Inhalt kann an einem gewählten Tag von der Website verschwinden und wieder zum Entwurf werden. Autoren erhalten eine Nachricht, wenn ein geplanter Inhalt erscheint, und Slack oder ein ähnlicher Chat kann jede Veröffentlichung melden.
- Ein Kalender zeigt, was geplant und veröffentlicht ist und was abläuft. Inhalte ziehen Sie auf einen anderen Tag, auf dem Handy verschieben Sie sie mit einer Schaltfläche.
- Neue Beiträge und Seiten können mit einer ausgewählten Vorlage beginnen. Das Team kann eine Prüfliste für die Zeit vor der Veröffentlichung festlegen, deren Pflichtpunkte auch für die API gelten.
- Die Freigabe vor der Veröffentlichung kann aus mehreren Schritten bestehen und gilt auch für Änderungen an veröffentlichten Inhalten.
- Ein Beitrag kann mehrere Autoren haben. Autoren haben vollständige Profile, die auch Suchmaschinen verstehen.
- Aus Word, Google Docs und LibreOffice eingefügter Text behält Überschriften, Listen, Tabellen, Links und Hervorhebungen, alles andere wird entfernt. Bilder landen in Ihrer Mediathek. Aus dem WordPress-Editor kopierte Blöcke werden in Pressa ebenfalls zu Blöcken.
- Der Editor zeigt, wie Text ein Bild umfließt, und bietet Sonderzeichen und Emojis an. Auf dem Handy verschieben Sie Blöcke mit dem Finger. Wenn Sie @ und einen Titel eingeben, fügt der Editor einen Link zu diesem Inhalt ein.
- Der Editor kann Wörter suchen und ersetzen (Strg+F) und alles außer dem Text ausblenden. Entfernte Blöcke bewahrt er eine Woche lang auf, damit Sie sie wieder einfügen können.
- Einen Block können Sie als eigene Vorlage speichern und als Kopie oder als gemeinsame Vorlage einfügen. Änderungen an einer gemeinsamen Vorlage wirken sich auf jede Stelle aus, an der sie verwendet wird.
- Der Editor enthält mehr als hundert fertige Abschnitte und zwanzig ganze Seiten.
- Blöcke können auf Tablet und Handy anders aussehen oder dort ausgeblendet werden, und der Editor zeigt den Text in dieser Breite. Er warnt auch, wenn sich Text schlecht vom Hintergrund abhebt.
- Neue Blöcke für das tägliche Schreiben: Inhaltsverzeichnis, Fußnoten mit Quellen, Formeln, farbig hervorgehobener Code, Diagramme aus einer Tabelle, sortierbare Tabellen, die auf dem Handy zu Karten werden, Karte, Reiter, Zeitachse, Zähler, Karussell, Vorher-nachher-Vergleich, Logos, Rezepte, Stellenangebote, Rezensionen, Umfragen, Quiz und Beiträge aus sozialen Medien als einfache Karten. Jeder lässt sich mit der Tastatur bedienen und zeigt seinen Inhalt auch ohne Skripte.
- Der Editor gibt Hinweise zu Rechtschreibung und Stil auf Polnisch, Englisch und Deutsch. Außerdem gibt es Diktieren, Vorlesen und anpassbare Tastenkürzel.

#### Design

- Farben, Schriften, Größen und Abstände der ganzen Website stehen an einem Ort, getrennt für Computer, Tablet und Handy. Bei jeder Farbe wird der Kontrast berechnet. Dazu kommen ein Dunkelmodus mit eigenen Farben und eigenem Logo, eigene Schriften, Farben aus Figma und frühere Versionen des Aussehens. Animationen richten sich nach den Einstellungen der Leser, und der Ausdruck ist übersichtlich.
- Das Aussehen ändern Sie direkt auf der Seite. Vor dem Speichern sehen Sie es per QR-Code auf dem Handy an.
- Die ganze Website entsteht im Editor: Kopfzeile, Fußzeile, Listen, Beitragsseite, Karten, 404-Seite, Anmeldung und Wartungsseite bauen Sie aus Blöcken auf, auf Wunsch anders für ausgewählte Seiten. Fenster und Leisten öffnen sich höchstens einmal und nie, während jemand schreibt. Nach dem Schließen bleiben sie geschlossen.
- Breite Menüs mit Spalten, Bildern und Zusatztexten.
- Acht Themes: One und Studio sowie neue für Laden, Restaurant, Schule, Zeitung, Praxis und Bühne, jedes mit eigener Startseite.

#### Das Panel

- Installation, Anmeldung und Beispielinhalte gibt es auf Deutsch, Englisch und Polnisch, passend zur Sprache des Browsers. Eine neue Website erhält Adressen in ihrer Sprache, zum Beispiel `/veranstaltungen/`.
- Das Panel hat ein neues Aussehen mit hellem und dunklem Modus. Sie wählen ihn in der oberen Leiste, auf der Anmeldeseite oder im Profil oder überlassen die Wahl Ihrem System. Der Browser merkt sich die Einstellung.
- Das Dashboard beginnt mit dem, was auf Sie wartet. Danach zeigt es geplante und zuletzt bearbeitete Inhalte sowie den Zustand der Website: neueste Sicherung, Version, Sichtbarkeit in Suchmaschinen und Wartungsmodus.
- Die Einstellungen sind nach Zweck gruppiert, und jeder Bereich erklärt in einem Satz, wofür er da ist. Plugins erscheinen als Karten mit einem Schalter. Das Menü lässt sich auf Symbole verkleinern.
- Auf dem Handy werden Tabellen zu übersichtlichen Listen, in denen nichts fehlt. Das Menü öffnet sich von der Seite, und die Schaltflächen sind groß genug für die Bedienung mit dem Finger.
- In langen Formularen bleibt die Schaltfläche zum Speichern sichtbar. Daneben steht, ob es nicht gespeicherte Änderungen gibt.
- Das Menü des Panels ist nach Zweck gruppiert: Inhalt, Aussehen, Sichtbarkeit, Personen, Erweiterungen und System. Gruppen lassen sich einklappen, und das Panel merkt sich das.
- Das Seitenmenü des Panels bleibt an seiner Position, wenn Sie die Ansicht wechseln.
- Ein Assistent stellt aus wenigen Antworten eine neue Website zusammen: Seiten, Menü, Theme und Farben. Ein Rundgang zeigt das Panel anhand von Beispielinhalten, die Sie mit einer Schaltfläche löschen.
- Zu jeder Ansicht gibt es eine Hilfe, und Fehlermeldungen erklären, was passiert ist, warum und worauf Sie klicken sollten.
- Die Suche des Panels (Strg+K) führt auch Befehle aus, etwa „Seite hinzufügen“ oder „Kommentare deaktivieren“, und merkt sich die zuletzt geöffneten Ansichten.
- Massenbearbeitungen, Einstellungen, Menüs, Widgets, Kommentare, Kategorien und gelöschte Dateien lassen sich einen Tag lang rückgängig machen.
- Das Dashboard ordnen Sie nach Ihren Wünschen an. Für das Panel gibt es sechs Farbschemata, darunter eines mit hohem Kontrast, größeren Text und engere oder weitere Listen.
- Das Panel lässt sich wie eine App installieren und sendet Benachrichtigungen an Handy oder Computer. Über einen Link zeigen Sie es Personen ohne Konto, die nichts ändern können und keine personenbezogenen Daten sehen.
- Das Panel enthält ein Handbuch auf Polnisch, Englisch und Deutsch. Es funktioniert ohne Internet, beschreibt immer die installierte Version und erklärt, was bei einer Störung zu tun ist.
- Alle Nachrichten an das Team stehen an einem Ort, unter der Glocke. Jede Person wählt, was sie per E-Mail erhält: sofort, einmal am Tag oder gar nicht.
- Ein Monatsbericht informiert die Eigentümer der Website über Sicherungen, Updates, Inhalte und Besuche.
- Eigentümer können ihre Website nicht versehentlich beschädigen: Es gibt gesperrte Layouts, Felder für ausgewählte Rollen, ein einfacheres Menü, einen eigenen Namen und eine eigene Farbe für das Panel sowie Anleitungen mit Videos.
- Die Inhaltsliste im Panel zeigt ausgewählte Felder, Filter und gespeicherte Ansichten. Als Board oder Kalender lassen sich Inhalte darin ziehen und ablegen. Autor, Kategorie oder ein Feld ändern Sie für viele Inhalte auf einmal, und das lässt sich einen Tag lang rückgängig machen.
- Der Verlauf der Einstellungen zeigt, wer was geändert hat. Jede Änderung lässt sich rückgängig machen.

#### Bilder und Dateien

- Bei jeder Datei der Mediathek steht, wo sie verwendet wird. Sie lässt sich unter derselben Adresse ersetzen, sodass die neue sofort überall erscheint. Eine eigene Liste zeigt ungenutzte Dateien. Wer eine bereits vorhandene Datei hinzufügt, wird auf sie hingewiesen.
- Bilder können Sie zuschneiden und mit einem Punkt versehen, der immer sichtbar bleibt, dazu mit Urheber, Lizenz und Quelle. Der Editor erinnert an Bilder ohne Beschreibung, und die KI kann eine vorschlagen.
- Eine Datei ist für alle, nur für Angemeldete oder nur über einen Link mit Ablaufdatum zugänglich. Große Dateien werden in Teilen hochgeladen und nach einer Unterbrechung fortgesetzt. SVG-Grafiken werden angenommen, nachdem alle aktiven Inhalte entfernt sind. Bei jeder Datei wird geprüft, ob der Inhalt zur Endung passt, auf Wunsch auch mit ClamAV.
- Dateien der Mediathek können unter denselben Adressen in einem S3-kompatiblen Speicher liegen. Nach einer gewählten Zeit geben sie den Platz auf dem Server frei.
- Aus neuen Fotos wird der Aufnahmeort entfernt, das Bild selbst bleibt unverändert.
- Bilder werden als AVIF oder WebP in einer für jedes Bild gewählten Qualität ausgeliefert, zuerst als unscharfer Umriss und auf Wunsch mit Wasserzeichen. Alte Fotos können Sie verkleinern und jederzeit wiederherstellen.
- Videos und Karten werden erst nach einem Klick geladen. YouTube und Google erfahren also nichts von Ihren Besuchern.

#### Suche, SEO, KI und Sprachen

- Die Suche der Website zeigt die besten Treffer zuerst. Sie erkennt andere Wortformen, verzeiht Tippfehler auf Polnisch, Englisch und Deutsch und kann auch eigene Felder durchsuchen. Eine neue Ansicht zeigt, was gesucht und nicht gefunden wurde.
- Ergebnisse erscheinen schon beim Tippen und lassen sich nach Art, Kategorie, Jahr und ausgewählten eigenen Feldern eingrenzen. Zu einem Suchbegriff können Sie einen Inhalt an die erste Stelle anheften. Die Suche im Panel (Strg+K) folgt denselben Regeln und findet auch Einstellungen, Dateien und Personen.
- Die Suche findet Inhalte auch über den Text der PDF-Dateien, auf die sie verweisen.
- SEO zeigt Google-Positionen bei jedem Inhalt, Inhalte, die Leser verlieren oder miteinander konkurrieren, defekte Links zu anderen Seiten und einen Plan für interne Links.
- Neu sind Standorte einer Firma mit Öffnungszeiten und Karte, eine verständliche Prüfung strukturierter Daten, Sitemaps für Videos und Nachrichten sowie Textanalyse in acht Sprachen.
- Für Bots von KI-Firmen gibt es getrennte Regeln für Suche, Assistenten und Training. Das Limit für Bots betrifft nie Menschen, und ein Bericht zeigt, was jeder Bot den Server kostet.
- Ein KI-Modell kann eine Stelle umschreiben, eine Gliederung erstellen oder einen Text zusammenfassen, immer als Vorschlag. Es kann auf Ihrem eigenen Server laufen.
- Änderungen von Assistenten stehen in einer Liste und lassen sich rückgängig machen. Mithilfe von KI erstellte Texte können Sie kennzeichnen, und ein Schalter deaktiviert die gesamte KI.
- Übersetzungen erkennen, dass sich ihr Original geändert hat, und verlangen nur die neuen Sätze. Dazu kommen eine Datei für Übersetzungsbüros (XLIFF), ein Glossar für die automatische Übersetzung, eigene Domains für Sprachen und Seiten mit Schrift von rechts nach links.
- Der Editor und eine neue Ansicht zeigen, was Menschen behindert, die einen Screenreader oder nur die Tastatur nutzen. Videos haben Untertitel und Transkripte. Aus den gefundenen Mängeln entsteht ein Entwurf der Erklärung zur Barrierefreiheit.
- Ein Plugin unterstützt das polnische Bulletin der öffentlichen Information. In jedem Theme gibt es Schaltflächen für hohen Kontrast und größeren Text.

#### Formulare, Newsletter und Besucher

- Formulare zeigen Felder je nach Antwort, laufen in Schritten ab, berechnen einen Preis und nehmen Anhänge an. Einwilligungen werden mit genauem Text und Version gespeichert. Nachrichten können je nach Antwort an verschiedene Personen gehen, und Absender können eine Bestätigung erhalten. Einsendungen laden Sie als Tabelle herunter.
- Ein begonnenes Formular lässt sich speichern und innerhalb von 30 Tagen über einen privaten Link fertig ausfüllen, der auch per E-Mail gesendet werden kann. Ein Formular kann eine Unterschrift verlangen, getippt und mit dem Finger gezeichnet.
- Formulare können vertraulich sein: Der Inhalt bleibt im Panel und wird nie per E-Mail gesendet. Jede Einsendung zeigt die Seite, von der sie kam.
- Ein Formular kann einen Inhalt erstellen, der auf Freigabe wartet. Der Absender wird benachrichtigt, sobald der Inhalt online ist.
- Ein gemeinsamer Schutz überwacht Kommentare, Formulare und neue Konten. Ein Filter auf Ihrem Server lernt aus Ihren Entscheidungen, und Browser lösen ein kleines Rätsel, das niemand bemerkt. Bei einem Angriff wird der Schutz automatisch strenger. Bei zurückgehaltenen Nachrichten sehen Sie den Grund und können sie freigeben. Akismet und Cloudflare Turnstile lassen sich hinzufügen.
- Wer kommentiert, kann sich bei Antworten per E-Mail benachrichtigen lassen, den eigenen Kommentar einige Minuten lang korrigieren und Kommentare melden. Reaktionen funktionieren ohne Cookies.
- Das neue Plugin „Einwilligungen“ hält Statistik, Marketing-Code, Videos und Karten zurück, bis Besucher zustimmen. „Ablehnen“ sieht genauso aus wie „Zustimmen“, die Entscheidung lässt sich jederzeit ändern, und das Protokoll enthält keine personenbezogenen Daten. Ein Entwurf der Datenschutzerklärung entsteht aus dem, was die Website wirklich tut.
- Eine Prüfung öffnet die Seiten der Website und zeigt fremde Server, Cookies und alles, was vor einer Einwilligung läuft. Der Entwurf der Datenschutzerklärung nutzt das Ergebnis.
- In einer Ansicht legen Sie fest, wie lange jede Art von Daten aufbewahrt wird, etwa Protokolle, Suchanfragen und Adressen aus alten Kommentaren.
- Nachrichten tragen Logo, Farbe und Fußzeile der Website. E-Mails werden über Brevo, Mailgun, Postmark, Resend, SendGrid, Gmail, Microsoft 365, Mailjet oder Amazon SES versendet. Dafür genügt ein Schlüssel oder ein Konto.
- Das Panel meldet, wenn Nachrichten der Website nicht versendet werden, und nennt den Grund.
- Newsletter: Ausgaben schreiben Sie im Editor. Die Anmeldung wird bestätigt, die Abmeldung gilt sofort und ist aus jeder Ausgabe möglich. Dazu kommen Empfängerlisten, Begrüßung, eine Übersicht neuer Beiträge, der Vergleich zweier Betreffzeilen, Versand in gleichmäßigem Tempo und zur Lesezeit, eine Vorschau für E-Mail-Programme und eine Textversion. Bei Rückläufern wird die Adresse entfernt, bei vielen Rückläufern der Versand pausiert. Öffnungen und Klicks werden ohne Namen gezählt.
- Statistik auf dem eigenen Server, ohne Cookies und ohne Datenversand: Besuche, Quellen, Kampagnen, Ziele, Downloads, Wege durch die Website, aktuelle Besucher, Bots getrennt, A/B-Tests, Notizen im Diagramm, Monatsübersicht, Suchanfragen aus der Google Search Console, Export, API sowie der Verlauf aus Google Analytics und Matomo.

#### Shop

- Das neue Plugin „Shop“ verkauft Produkte mit Varianten, Dateien zum Herunterladen und Dienstleistungen. Der Warenkorb folgt dem Konto auf jedes Gerät. Die Kasse steht auf einer Seite und funktioniert auch ohne Konto und ohne Skripte. Der Versand richtet sich nach Gewicht, Betrag und Land, bezahlt wird per Überweisung oder Nachnahme. Das letzte Stück wird nie doppelt verkauft, und unbezahlte Bestellungen geben ihre Ware automatisch frei. Neben jeder Ermäßigung steht der niedrigste Preis der letzten 30 Tage.
- Der Shop nimmt Online-Zahlungen über Przelewy24, PayU und Stripe an: BLIK, Sofortüberweisungen, Karten, Apple Pay und Google Pay. Kartendaten erreichen die Website nie. Eine fehlgeschlagene Zahlung lässt sich wiederholen, und ganze oder teilweise Erstattungen nehmen Sie im Panel vor.
- Kunden können einen Vertrag widerrufen, Ware zurückgeben oder reklamieren, auch ohne Konto. Die Seite dafür ist im ganzen Shop verlinkt. Sie bestätigen in einem zweiten Schritt und erhalten sofort eine Nachricht mit Inhalt und genauer Uhrzeit. Das Panel überwacht die Antwortfrist von 14 Tagen und nimmt zurückgegebene Ware in den Bestand auf.
- Der Shop hat Rabattcodes mit begrenzter Nutzung und Aktionen, die automatisch gelten: Prozent, Betrag, kostenloser Versand und „zwei kaufen, das dritte gratis“.
- Der Shop stellt Rechnungen, Korrekturen und Verkaufsbestätigungen als PDF aus, von Hand oder automatisch, mit lückenlosen Nummern. Rechnungen für Firmen werden mit Token oder Zertifikat an KSeF gesendet, überbrücken dessen Ausfälle und tragen den QR-Code. Das Panel bewahrt die amtliche Bestätigung (UPO) auf und erstellt eine Monatsübersicht für die Buchhaltung.
- Kunden wählen einen InPost-Paketautomaten oder einen Abholpunkt von ORLEN Paczka aus der Liste der nächstgelegenen oder auf einer Karte. Sie sehen den Liefertag, bei dem Feiertage berücksichtigt sind. Der Shop versendet Pakete über InPost, DPD, DHL, ORLEN Paczka und Pocztex, druckt Etiketten, bestellt den Kurier, verfolgt die Sendungen und schließt die Bestellung nach der Zustellung ab. Eine Bestellung lässt sich in mehreren Paketen versenden, und der Preis kann von den Maßen abhängen.
- Produktlisten haben eine Sortierung und Filter nach Merkmalen, Preis und Verfügbarkeit, mit der Anzahl der Produkte bei jedem Wert. Beim Produkt stehen häufig zusammen gekaufte und ähnliche Produkte sowie ein Video. Besucher haben eine Wunschliste und einen Vergleich und können ihre E-Mail-Adresse hinterlassen, um zu erfahren, wann ein Produkt wieder verfügbar ist.
- Käufer schreiben Bewertungen mit Bildern über einen Link zu ihrer Bestellung. Diese sind gekennzeichnet, und die Seite erklärt, woher die Bewertungen stammen. Der Shop erstellt Produktdateien für Google, Meta und Ceneo. Produkte können Sie vor nicht angemeldeten Besuchern verbergen.
- Der Shop ändert viele Preise auf einmal, mit Vorschau und der Möglichkeit, die Änderung rückgängig zu machen. Er stellt zusammen, was aus den Regalen zu holen ist, und prüft Pakete durch Scannen mit dem Handy. Berichte zeigen Umsatz, Marge und Erstattungen. Jeder Bestellstatus kann eine eigene Nachricht haben, und wer es wünscht, wird einmal an eine nicht abgeschlossene Bestellung erinnert.
- Der Shop verkauft Sets, die den Bestand jedes enthaltenen Produkts verringern. Bei Maßanfertigungen fragt er nach Text oder Datei, auch mit Aufpreis. Er verkauft und akzeptiert Geschenkkarten, die für mehrere Einkäufe gelten, und gibt Kunden mit Konto Punkte für Einkäufe.
- Firmen haben eigene Preise, auch netto angezeigt, ein Kreditlimit mit Zahlungsziel, Bestellungen mit Freigabe durch jemanden aus der Firma, Mindestmengen und Schnellbestellung nach Artikelnummer. Kunden können ein Angebot anfordern und daraus bestellen. Die Kasse ergänzt Firmendaten aus der Steuernummer und den Ort aus der Postleitzahl.
- Ein Shop lässt sich aus WooCommerce, PrestaShop oder Shopify umziehen: Produkte mit Bildern, Varianten und Beständen, Kunden, Bestellungen und Weiterleitungen alter Adressen. Ein erneuter Umzug setzt dort fort, wo der vorige abgebrochen ist. Kunden können ihre alten Passwörter behalten, die sofort sicher gespeichert werden.
- Der Shop berechnet Kunden in anderen EU-Ländern den Umsatzsteuersatz ihres Landes (OSS). An dortige Firmen verkauft er ohne Umsatzsteuer, sobald VIES ihre Nummer bestätigt. Beides fasst er in Berichten zusammen. Ware kann an mehreren Orten und in Chargen mit Ablaufdatum liegen. Was zuerst abläuft, wird zuerst verkauft, und beim Verpacken sehen Sie, wo die Ware liegt.
- Der Shop übergibt Rechnungen an Fakturownia, wFirma und Subiekt, arbeitet mit BaseLinker zusammen und verkauft auf Allegro und Amazon aus einem gemeinsamen Bestand.
- Kunden zahlen über PayU und Przelewy24 in Raten oder später. Ein Produkt können sie wöchentlich, monatlich oder jährlich bestellen und das selbst ändern oder beenden.
- Auszahlungen der Zahlungsanbieter werden mit den Bestellungen verglichen und Abweichungen angezeigt.
- Eine bezahlte Bestellung wird auch dann abgeschlossen, wenn der Server genau beim Zahlungseingang ausfällt, und nie als unbezahlt storniert.

#### Plugins für Branchen

- Beiträge können für alle, für Angemeldete, für eine Rolle oder für einen Plan zugänglich sein. Der geschlossene Teil verlässt die Website nie: weder auf der Seite noch über API, Suche, RSS-Feeds oder zwischengespeicherte Seiten.
- Mitgliedschaften und Kurse: Pläne mit Testphase, Verlängerung, fairem Wechsel und Kündigung mit einem Klick, Plätze für Firmen, Zugangscodes und kostenlose Artikel pro Monat. Kurse bieten Lektionen der Reihe nach oder nach Zeitplan, Videos, Tests, von der Kursleitung geprüfte Aufgaben und Zertifikate. Im Konto stehen Dateien und Rechnungen. Der Fortschritt bleibt bei Verbindungsabbrüchen erhalten.
- Buchungen und Veranstaltungen: ein Kalender mit wiederkehrenden Veranstaltungen, Tickets, Warteliste, Einlasscodes und Programm, Termine mit Mitarbeitern, Räumen und Geräten sowie Übernachtungen. Derselbe Termin wird nie doppelt vergeben. Dazu kommen Anzahlungen, kostenlose Absage, Erinnerungen per E-Mail und SMS sowie Kalender von Google, Outlook und auf dem Handy.
- Spenden: Sammlungen mit Ziel, einmalige und regelmäßige Spenden ohne Provision, Bestätigungen als PDF, öffentliche Abrechnung, Einsätze für Freiwillige und Mitgliedsbeiträge.
- Hilfezentrum: Artikel im Themenbaum und in mehreren Versionen, Kundenanfragen von der Website und aus einem Postfach, ein Assistent, der nur anhand Ihrer Artikel antwortet, Status der Dienste und Produktänderungen.
- Redaktion: eine Startseite, die von Hand und nach Regeln zusammengestellt wird, mit Vorschau auf morgen, dazu Eilmeldungen, Liveticker, Serien, Sperrfristen, Korrekturen, Zeilenhonorare und Druckausgabe.
- Podcasts für Spotify und Apple mit Kapiteln, Gästen, Transkripten und Folgen für Unterstützer. Der Player spielt auf der nächsten Seite weiter, Wiedergaben werden ohne Tracking gezählt, und Videos gibt es in mehreren Qualitäten.
- Fertige Lösungen für vierzehn Arten von Websites: Restaurant mit Bestellungen zum Mitnehmen, Immobilienbüro, Praxis, Schule, Behörde, Pfarrei, Hotel, Werkstatt, Kanzlei, Sportverein, Stellenangebote, Firmenverzeichnis mit bezahlter Hervorhebung, Fotograf mit Kundengalerien und Künstler. Der Assistent aktiviert, was nötig ist, und fügt Beispiele hinzu.

#### Felder, Listen und Daten

- Eine Liste von Inhalten mit Filtern, Sortierung, Tabelle und Karte erstellen Sie im Editor. Sie funktioniert ohne Skripte und findet Orte in der Nähe. Kartenbilder werden erst nach einem Klick geladen.
- Eigene Felder können aus anderen berechnet werden, einen einmaligen Wert oder eine vorgeschriebene Form verlangen oder von anderen Feldern abhängen. Beziehungen ändern sich auf beiden Seiten gleichzeitig. Ein neues Feld speichert einen Ort auf der Karte.
- Inhalte importieren Sie aus einer CSV-Tabelle mit Vorschau, Spaltenauswahl und Probelauf. Mit der nächsten Tabelle ändern Sie sie, oder Sie machen den Import rückgängig. Dieselbe Tabelle lässt sich auch exportieren. Listen anderer Programme in JSON oder CSV werden zu Inhalten, die sich automatisch aktualisieren.

#### Umzug

- Der Import zeigt, was übernommen wird, bevor er etwas speichert. Er liest WordPress aus einer Datei oder direkt von einer laufenden Website, dazu Joomla, Drupal, Ghost, Squarespace, Wix und jede andere Website.
- Seiten aus Elementor, Divi und WPBakery werden zu Blöcken. Übernommen werden auch ACF-Felder, Inhaltstypen, Polylang-Sprachen, Weiterleitungen und die Einstellungen von vier SEO-Plugins.
- Der Import aus WordPress übernimmt auch Formulare von Gravity Forms, Fluent Forms und Elementor.
- Nach dem Umzug vergleichen Sie beide Websites Adresse für Adresse.
- Eine ganze Website lässt sich mit einer Datei zu WordPress umziehen, mit Bildern, Menüs, Kommentaren und Einstellungen für Suchmaschinen.
- Die veröffentlichte Website können Sie als einfaches HTML herunterladen, das ohne Pressa funktioniert.

#### Sicherungen, Konten und Schutz

- Sicherungen können an einen S3-kompatiblen Speicher oder über SFTP an einen anderen Server gesendet werden. Sie werden mit Ihrem eigenen Passwort verschlüsselt, bevor sie den Server verlassen.
- Einmal pro Woche wird die neueste Sicherung getrennt von der Website probeweise wiederhergestellt. Das Panel warnt, wenn eine Sicherung fehlt, viel kleiner ist als die vorige oder sich nicht wiederherstellen lässt.
- Sicherungen mit beliebig vielen Dateien lassen sich mit wenig Arbeitsspeicher prüfen und wiederherstellen. An der Website ändert sich nichts, bevor die ganze Sicherung erfolgreich geprüft ist.
- Sicherungen können stündlich, alle 6 Stunden, täglich oder wöchentlich entstehen, mit eigenen Limits für die neuesten und für je eine pro Tag, Woche und Monat.
- Vor einem Import, vor dem Wiederherstellen einer ganzen Sicherung und vor dem endgültigen Löschen von mindestens fünf Elementen auf einmal entsteht eine schnelle Sicherung der Datenbank und der betroffenen Dateien.
- Aus einer Sicherung, auch außerhalb des Servers, lässt sich ein einzelner Inhalt oder eine Datei wiederherstellen. Der Rest der Website bleibt unverändert.
- Zwischen vollständigen Sicherungen werden nur geänderte Dateien gespeichert, und eine abgebrochene Übertragung wird an derselben Stelle fortgesetzt. Sicherungen lassen sich für eine gewählte Zeit vor dem Löschen schützen (Object Lock), und auch eine einzelne Einstellung ist wiederherstellbar. `npm run pressa backup:drill` übt den Ausfall und misst die Zeit.
- Das Plugin „Sicherungen“ ist in neuen Installationen von Anfang an aktiv. Der neue Befehl `backup:check` prüft jede Sicherung.
- Eine Sicherung mit Daten mehrerer Plugins wird unter SQLite fehlerfrei wiederhergestellt.
- Eine Nachricht informiert über Anmeldungen von einem unbekannten Gerät. Sie können den Zugang zum Panel auf eine Liste von IP-Adressen beschränken, und leicht zu erratende Passwörter werden abgelehnt. Die Prüfung neuer Passwörter gegen bekannte Datenlecks lässt sich aktivieren.
- Das Löschen eines Kontos, Änderungen an Rollen, Plugins, Theme und Sicherheitseinstellungen, Importe, der Export personenbezogener Daten und das Herunterladen einer Sicherung verlangen erneut Ihr Passwort. Einmal eingegeben, gilt es 15 Minuten.
- Mit einem Passkey melden Sie sich per Fingerabdruck, Gesicht oder PIN des Geräts an statt mit Passwort und Code. Er bestätigt auch riskante Vorgänge.
- Firmenkonten: Anmeldung über Google, Microsoft, OpenID Connect und SAML sowie Konten, die die Firma über SCIM verwaltet. Ein dort deaktiviertes Konto verliert innerhalb einer Minute den Zugang.
- Für Passwörter und Sitzungen gelten Regeln je Rolle. Das Aktivitätsprotokoll ist versiegelt, sodass Manipulationen auffallen, und lässt sich an ein anderes System senden.
- Hat Ihre Version eine bekannte Sicherheitslücke, zeigt das Panel das in jeder Ansicht an und sendet eine Nachricht, getrennt von Neuigkeiten über Versionen. Die Website vergleicht außerdem täglich ihre Dateien mit der signierten Liste der Veröffentlichung und warnt vor ersetzten, fehlenden oder hinzugefügten Dateien.
- Adressen, die nach Sicherheitslücken suchen, werden abgewiesen, bevor der Server für sie arbeitet. Jede Sperre nennt Anlass, Zeitpunkt, Grund und Ende und lässt sich mit einem Klick aufheben. Eine neue Regel kann zuerst im Probelauf zeigen, wen sie aufhalten würde.
- Wer sich selbst ausgesperrt hat, erhält über einen Link per E-Mail, eine leere Datei auf dem Server oder einen Befehl wieder Zugang.
- Skripte von fremden Servern können auf die Zustimmung eines Administrators warten.
- Der abgesicherte Modus startet die Website ohne Plugins und mit dem einfachen Theme, damit sie repariert werden kann. Sie aktivieren ihn unter „Werkzeuge“, über die Adresse /admin/login?safe=1 oder über die Befehlszeile.

#### Updates und Testkopien

- Die Ansicht „Updates“ trennt Korrekturen von neuen Versionen. Korrekturen Ihrer Version können automatisch installiert werden. Eine neue Version wartet auf Ihre Entscheidung und nennt ihre Änderungen. Sie können auch bei der aktuellen bleiben.
- Testversionen lassen sich auf Wunsch aktivieren. Von dort wechseln Sie später zur endgültigen Version.
- Eine neue Version prüfen Sie zuerst auf einer Kopie der Website. Das Panel öffnet die wichtigsten Seiten in beiden Versionen und zeigt, was sich geändert hat. Besucher merken nichts davon.
- Mit einer Schaltfläche kehren Sie zur Version vor dem Update zurück. Korrekturen werden nur an den Tagen und zu der Uhrzeit automatisch installiert, die Sie wählen.
- Funktionieren nach einem Update die meisten Seiten nicht, kehrt die vorige Version automatisch zurück. Ein Plugin, das wiederholt abstürzt oder nie fertig wird, wird deaktiviert, und ein defektes Theme wird durch ein einfaches ersetzt.
- Eine Testkopie erstellen und öffnen Sie im Panel und übernehmen sie von dort auf die Website, ohne Terminal. Kundendaten lassen sich darin maskieren. Bestellungen, Einsendungen und Kommentare, die inzwischen auf der Website eingegangen sind, bleiben erhalten.
- Änderungen aus einem Git-Repository gelangen zuerst auf die Testkopie und nach Ihrer Freigabe auf die Website.
- Eine Testkopie ersetzt beim Übernehmen auf die Live-Website Inhalte und Produkte, aber nie Bestellungen, Konten oder Rechnungen. Produktlisten bleiben auch bei 50.000 Produkten und 100.000 Bestellungen schnell.

#### Geschwindigkeit und Server

- Eine Änderung erneuert nur die Seiten, auf denen sie zu sehen ist. Seitenkopien bleiben bei einem Neustart erhalten, und die meistbesuchten Seiten sind schon vor dem nächsten Aufruf fertig. Cloudflare, Bunny oder Ihre eigene Adresse wird über jede Änderung informiert.
- Die neue Ansicht „Geschwindigkeit“ misst die Größe der Seiten, nennt deren Ursachen, schätzt die Emission und zeigt langsame Datenbankabfragen.
- Die Website funktioniert auch mit 100.000 Inhalten. Die Sitemap für Suchmaschinen wird in Teile aufgeteilt.
- Die Ansicht „Geschwindigkeit“ zeigt, wie viel Zeit der Schutz kostet.
- Fertige Konfigurationen gibt es für Docker, Coolify, systemd, Nginx und Caddy. Pressa kommt mit 256 MB Arbeitsspeicher aus.
- Eine Website kann auf mehreren Servern laufen. Eine eigene Adresse meldet dem Load Balancer, ob ein Server arbeitet.
- Eine einzige Datei prüft das Hosting vor der Installation und installiert Pressa dann aus einem signierten Paket. Für Server ohne Internet gibt es ein eigenes Paket.
- Eine Website zieht mit einem Code auf einen anderen Server um. Ein Domainwechsel korrigiert Adressen in Inhalten und leitet von der alten Domain weiter.
- Ein Umzug überträgt die Website in Teilen vom alten Server und wird nach einem Verbindungsabbruch fortgesetzt.
- Das Panel beschreibt Fehler in einfachen Worten und warnt, wenn Speicherplatz knapp wird oder Zertifikat und Domain bald ablaufen.
- Der Systemzustand zeigt Fehler, Antwortzeit und Arbeitsspeicher der letzten Woche, prüft und repariert die Datenbank und liefert Messwerte für Prometheus. Besucher sehen eine Fehlernummer, die Sie im Fehlerprotokoll wiederfinden.
- Neu sind die Befehle `pressa update`, `pressa upgrade` und `pressa db:check`. Ein halbes Jahr, bevor der Support für Node.js, PHP oder die Datenbank endet, erscheint eine Warnung.
- Jede Datei über 1,5 MB wird in Teilen gesendet, in allen Formularen des Panels und unabhängig von den PHP-Limits. Das Panel zeigt das tatsächliche Limit und wer es festlegt.
- Vorgänge, die länger als 25 Sekunden dauern, laufen im Hintergrund weiter, und der Browser zeigt den Fortschritt.
- Importe und Sicherungen laufen im Hintergrund mit sichtbarem Fortschritt, werden nach einem Neustart des Servers fortgesetzt und nach Fehlern wiederholt. Das Panel warnt, wenn Aufgaben der Website nicht pünktlich starten.
- Für eine bestimmte Uhrzeit geplante Aufgaben starten gleich zu Beginn der Minute.
- Zwei im selben Moment gespeicherte Inhalte erhalten nie dieselbe Adresse, ein doppelt gesendetes Formular zählt einmal, und eine Website bleibt nie ohne Administrator.
- Eine beschädigte Einstellung wird durch ihren Standardwert ersetzt, statt die ganze Website lahmzulegen. Eine längere Unterbrechung der Datenbank hinterlässt keine offenen Verbindungen mehr.
- Dateien erhalten ihren Namen erst, wenn sie vollständig sind. Eine volle Festplatte oder ein Stromausfall hinterlässt deshalb keine abgeschnittenen Dateien.
- Viele Websites: Ein Panel sieht den Zustand getrennter Installationen, erstellt Sicherungen und aktualisiert die Websites nacheinander, mit Halt beim ersten Fehler. Es überträgt gemeinsame Einstellungen und meldet Ausfälle per E-Mail, Slack und Teams.
- Mehrere Websites können aus einer Kopie der Anwendung laufen, jede mit eigener Datenbank, eigener Domain und eigenem Prozess. Eine neue kann nach dem Muster einer anderen entstehen, und jede lässt sich mit einem Befehl herauslösen.
- `PRESSA_DEMO=1` macht aus einer Installation eine öffentliche Demoversion, die nichts nach außen sendet und stündlich auf den Anfangszustand zurückgesetzt wird.

#### Für Entwickler

- Plugins lassen sich als signierte Dateien im Panel installieren, ohne die Website neu zu bauen, auch auf gewöhnlichem Hosting. Ein solches Plugin läuft in einem eigenen abgeschlossenen Prozess und erhält nur, was Sie erlauben. Jedes lässt sich einzeln auf die vorige Version zurücksetzen. Ein neuer Autor oder neue Berechtigungen warten auf Ihre Zustimmung.
- Ein Katalog zeigt Noten für Sicherheit, Geschwindigkeit und Barrierefreiheit aus einem automatischen Test. Übersetzungen der Community kommen ohne neue Version eines Plugins an. Vor einer neuen Version von Pressa nennt das Panel Plugins, die keine Kompatibilität damit angeben.
- Entwickler erhalten einen Baukasten, der ein Plugin mit Tests und Veröffentlichung anlegt, eine Anleitung für weniger als eine Stunde, Beispiele und eine aus dem Code erzeugte Referenz. Themes können Tailwind nutzen.
- Eine Entwicklerleiste zeigt Abfragen, Hooks und die Zeit jedes Teils einer Seite. Sie ist nur für die Person sichtbar, die sie aktiviert hat.
- Für Websites aus anderen Werkzeugen gibt es Clients für JavaScript und PHP, Ereignisse über Änderungen und eine Live-Vorschau beim Schreiben.
- Schriftliche Regeln für Plugins gelten in jeder Version 1.x.
- REST, GraphQL und MCP kennen die Versionsnummer eines Beitrags und lehnen eine Änderung ab, die von einer älteren Version ausgeht. Das MCP-Werkzeug zum Ändern von Beiträgen verlangt diese Nummer jetzt.
- REST: Eine Anfrage, die mit demselben `Idempotency-Key` erneut gesendet wird, legt nichts doppelt an.
- Nachrichten an andere Systeme warten, bis sie angenommen werden. So geht bei einer gestörten Verbindung nichts verloren. Webhooks nehmen auch Daten von außen entgegen.
- Es gibt Anwendungen für Zapier, Make und n8n, Neuigkeiten in Slack, Teams, Discord und Telegram sowie Posts in acht sozialen Netzwerken beim Veröffentlichen eines Beitrags.
- Personen aus Formularen und Bestellungen werden an HubSpot, Pipedrive oder Livespace übergeben. Google und Meta messen Anzeigen über den Server, erst nach einer Einwilligung. Google-Bewertungen und Öffnungszeiten gibt es als Blöcke.
- Die Ansicht „Plugins“ weist auf Plugins hin, die dasselbe tun oder seit zwei Monaten nichts getan haben. Um die Ursache eines Problems zu finden, können Sie ein Plugin nur für sich deaktivieren. Besucher merken nichts davon.
- Die Ansicht „Plugins“ zeigt, wie viele Daten jedes Plugin speichert und wie viel Zeit es braucht. Daten eines deaktivierten oder nicht mehr installierten Plugins lassen sich endgültig löschen. Vorher entsteht eine Sicherung.

## 0.7.0 (2026-12-22)

### English

- New blocks: sound, social profiles, a list of pages, a monthly archive and the latest comments.
- A picture can stand to the left or right with text flowing around it.
- Forms made with Contact Form 7 and WPForms move from WordPress together with the pages that use them.
- A form can ask to choose several options at once.
- Pictures aligned left or right in WordPress keep their place, and sound, social icons and lists of pages become blocks.
- Lists of categories and tags show at most 20 items, those with the most posts. You can change the number in the widget or block.
- The library accepts M4A recordings.
- Fixed: a click in the editor no longer counts as an unsaved change.

### Polski

- Nowe bloki: dźwięk, profile społecznościowe, lista stron, archiwum miesięczne i ostatnie komentarze.
- Obraz może stać z lewej lub prawej strony, a tekst go opływa.
- Formularze z Contact Form 7 i WPForms przechodzą z WordPressa razem ze stronami, na których są użyte.
- W formularzu można poprosić o wybór kilku opcji naraz.
- Obrazy wyrównane w WordPressie do lewej lub prawej zostają na swoim miejscu, a dźwięk, ikony społecznościowe i listy stron stają się blokami.
- Listy kategorii i tagów pokazują najwyżej 20 pozycji, te z największą liczbą wpisów. Liczbę zmienisz w widgecie albo bloku.
- Biblioteka przyjmuje nagrania M4A.
- Poprawka: kliknięcie w edytorze nie jest już liczone jako niezapisana zmiana.

### Deutsch

- Neue Blöcke: Audio, soziale Profile, Seitenliste, Monatsarchiv und letzte Kommentare.
- Ein Bild kann links oder rechts stehen und wird vom Text umflossen.
- Formulare aus Contact Form 7 und WPForms ziehen zusammen mit den Seiten um, auf denen sie verwendet werden.
- Ein Formular kann nach mehreren Optionen auf einmal fragen.
- In WordPress links oder rechts ausgerichtete Bilder behalten ihren Platz, und Audio, Social-Icons und Seitenlisten werden zu Blöcken.
- Listen von Kategorien und Schlagwörtern zeigen höchstens 20 Einträge, die mit den meisten Beiträgen. Die Zahl lässt sich im Widget oder Block ändern.
- Die Mediathek nimmt M4A-Aufnahmen an.
- Behoben: Ein Klick im Editor gilt nicht mehr als ungespeicherte Änderung.

## 0.6.0 (2026-12-22)

### English

- Moving from WordPress brings much more: menus, authors, the tree of categories, alternative texts and captions, and settings of Yoast SEO and Rank Math.
- Texts from WordPress become blocks you can edit: columns, galleries, covers, buttons, tables, films. Galleries and captions of the classic editor are moved too.
- Old WordPress addresses are redirected to the new ones, and links between entries are corrected.
- A large import can be continued: upload the same file again and it goes on from where it stopped.
- The report after an import says what was moved and what needs your attention.
- Before an update the panel shows what is new, in your language.
- Pictures of a gallery can have captions.
- Fixed: an entry with the Search block could not be saved.

### Polski

- Przenosiny z WordPressa obejmują znacznie więcej: menu, autorów, drzewo kategorii, opisy i podpisy obrazów oraz ustawienia Yoast SEO i Rank Math.
- Treści z WordPressa stają się blokami, które można edytować: kolumny, galerie, okładki, przyciski, tabele, filmy. Przechodzą też galerie i podpisy ze starego edytora.
- Stare adresy z WordPressa prowadzą do nowych, a linki między wpisami są poprawiane.
- Duży import można dokończyć: wgraj ten sam plik ponownie, a ruszy od miejsca, w którym stanął.
- Raport po imporcie mówi, co przeniesiono, a co wymaga Twojej uwagi.
- Przed aktualizacją panel pokazuje, co nowego, w Twoim języku.
- Obrazy w galerii mogą mieć podpisy.
- Poprawka: wpisu z blokiem Wyszukiwarka nie dało się zapisać.

### Deutsch

- Der Umzug von WordPress übernimmt deutlich mehr: Menüs, Autoren, den Kategorienbaum, Alternativtexte und Bildunterschriften sowie Einstellungen von Yoast SEO und Rank Math.
- Texte aus WordPress werden zu bearbeitbaren Blöcken: Spalten, Galerien, Cover, Buttons, Tabellen, Filme. Auch Galerien und Bildunterschriften des klassischen Editors werden übernommen.
- Alte WordPress-Adressen führen zu den neuen, und Links zwischen Beiträgen werden angepasst.
- Ein großer Import lässt sich fortsetzen: Lade dieselbe Datei erneut hoch, und er geht dort weiter, wo er stehen blieb.
- Der Bericht nach dem Import zeigt, was übernommen wurde und was du prüfen solltest.
- Vor einem Update zeigt das Panel die Neuigkeiten in deiner Sprache.
- Bilder in einer Galerie können Bildunterschriften haben.
- Behoben: Ein Beitrag mit dem Block Suche ließ sich nicht speichern.

## 0.5.1 (2026-12-22)

### English

- Lists are several times faster on sites with thousands of entries.
- Redirects never send a browser in circles, including imported ones.
- A backup from an older version also brings back SEO settings and redirects.
- Two people editing search texts at once no longer overwrite each other.

### Polski

- Listy są kilka razy szybsze na witrynach z tysiącami wpisów.
- Przekierowania nigdy nie zapętlają przeglądarki, także te z importu.
- Kopia zapasowa ze starszej wersji przywraca też ustawienia SEO i przekierowania.
- Dwie osoby edytujące naraz teksty dla wyszukiwarek nie nadpisują już swoich zmian.

### Deutsch

- Listen sind auf Websites mit Tausenden Beiträgen um ein Vielfaches schneller.
- Weiterleitungen führen nie im Kreis, auch importierte nicht.
- Ein Backup aus einer älteren Version stellt auch SEO-Einstellungen und Weiterleitungen wieder her.
- Zwei Personen, die gleichzeitig Suchtexte bearbeiten, überschreiben sich nicht mehr.

## 0.5.0 (2026-12-22)

### English

- SEO in the core, test copies of a site, settings as files, automatic translation, editorial remarks, cached pages, a mail log, media folders, a trash, spam protection and a complete German panel.

### Polski

- SEO w rdzeniu, kopie testowe witryny, ustawienia w plikach, automatyczne tłumaczenie, uwagi redakcyjne, pamięć stron, dziennik poczty, foldery mediów, kosz, ochrona przed spamem i pełny panel po niemiecku.

### Deutsch

- SEO im Kern, Testkopien der Website, Einstellungen als Dateien, automatische Übersetzung, redaktionelle Anmerkungen, Seiten-Cache, E-Mail-Protokoll, Medienordner, Papierkorb, Spamschutz und ein vollständiges deutsches Panel.
