# Sites for one kind of business

The wizard (**Start → Site wizard**) asks what the site is for. It then switches on the plugins that fit, adds pages with their blocks, and puts in a few entries called "Example" that show how the fields are filled in. Everything is ordinary content: change it, or throw it away. The plugins also work without the wizard.

| Kind of site | Plugins | What visitors get |
| --- | --- | --- |
| Restaurant | Restaurant, Bookings | Menu with allergens and diets, orders to take away or with delivery, tables |
| Estate agency | Real estate, People, Bookings | Offers with a map, filters and price per metre, viewings |
| Practice | People, Bookings, Downloads | Specialists, services, visits, information for patients |
| School or nursery | School, Downloads, People | Timetables with changes, weekly menus, documents |
| Public office | Public office, BIP, Downloads | Tenders, notices at the top of pages, the public bulletin |
| Parish | Parish, Bookings and events, Donations | Times of services, intentions for the week, calendar |
| Hotel or guest house | Bookings | Rooms with facilities, seasonal prices, booking |
| Workshop | Bookings, Forms | Quote from a photograph, visits |
| Law firm or office | People, Forms, Downloads | Team, publications, confidential contact |
| Sports club | Sports club, Downloads | Teams, fixtures, results, league table |
| Jobs | Jobs, Forms | Open positions with a form and a CV |
| Company directory | Company directory, Shop | Companies with a map and paid highlights |
| Photographer | Client galleries | Photographs behind a password to choose from |
| Artist | Works, Bookings and events, Downloads | Books and records, tour, press kit |

## Good to know

- **Orders of meals.** Prices come from the menu, never from the form. The kitchen sets how long it needs, how many orders it takes for one time, and where it delivers. Without the plugin Shop people pay on collection; with it they can pay on the site. Orders are kept for half a year. Dishes have extras, serving hours and their own VAT rate; delivery has zones; the kitchen has a screen of its own, which moves every order step by step and can pause new ones. Hours may run past midnight.
- **Highlights in the directory.** A highlighted company is marked as such on the list, because the law asks for paid places to be recognisable. Days are added after the payment, once for each order.
- **Client galleries.** Every gallery has a password, is hidden from search engines, and its files open only from the gallery. Clients choose, add notes and send; you get file names to paste in Lightroom. The steps are on the screen **Wybory klientów**: **Wyślij zaproszenie** sends the client the address and the password; when the choice goes above the number in the price and the plugin Shop is on, the client pays the difference right away; then add the photographs to **Gotowe zdjęcia** and press **Wyślij gotowe zdjęcia**. The finished files stay locked until the difference is paid.
- **Offers of an estate agency.** A question sent with the form under an offer goes also to the e-mail of the person who looks after it (the entry in People). Every change of the price is written down, and from the first change the page shows the history. **Karta oferty (PDF)** gives an offer to print, with pictures, facts, the contact and a QR code.
- **Confidential contact.** In a form switch on **Confidential contact**: the e-mail then says only that something has come, and the content never leaves the panel.
- **Dates.** Jobs close, notices disappear, and tenders change their state by themselves after their day.
- Search engines get structured data for dishes, properties, people, jobs, matches, companies, books and albums.

## Timetables of a school

- **Substitutions** are rows in the timetable of a class: the day, the hour, who takes over, or that the lesson is cancelled. They show above the timetable, in the block **Plan nauczyciela** and in the block **Zastępstwa** for the whole school, and go by themselves after their day.
- The block **Plan nauczyciela** puts the lessons of a teacher together from all classes. Write the name in the same way everywhere.
- **Plany lekcji z pliku** reads the timetables of all classes from one CSV file. The first row holds the names of columns: `klasa`, `dzień`, `od`, `do`, `przedmiot`, `nauczyciel`, `sala` (English and German names work too). You see what will change before anything is saved. Substitutions and notices stay.

## Tables and fixtures of a club

- Choose a league table in a match, and its result counts there. Matches between other teams are typed in the table itself. Points, goals and places are counted from the results.
- **Dodaj terminarz do kalendarza** under a team gives an address for the calendar of a phone, which keeps itself up to date.

## People

The list of people has pages. Switch on its search and visitors find somebody by words, team or language.

## Company directory

- The list has pages, a search and a choice of trade. Highlighted companies come first.
- **The owner changes the data.** Switch it on in the settings of the plugin: after a check, or straight on the site. On the page of the company the owner asks for a link, which goes to the owner's e-mail (or the e-mail of the company) and works for 24 hours. You may also choose an account of the owner in the entry; that person sees the form after signing in. Owners change the name, trade, short description, address, phone, e-mail, website, hours and tax number. The picture and the longer text stay with the editors.
- Changes to check wait on the screen **Zmiany od firm**, next to the present data. A changed address takes the point off the map, so set a new one.
- **Messages.** Switched on, the page of a company has a form instead of its e-mail address. The site sends the message on; like every letter, it stays for a time in the log of mail, so it can be sent again after a failure. One company gets at most 30 messages a day.

## Questions about tenders

Fill in **Pytania do dnia** in a tender. Until that day its page has a form for questions, which arrive by e-mail and on the screen **Pytania do przetargów**. Take out whatever shows who is asking, write the answer and publish. The question and the answer appear on the page of the tender, and the person who asked gets them by e-mail. Nobody outside the panel sees who asked.

## Jobs

Every offer has its country and currency; offers from before stay in Poland and in zlotys. In the block with the list switch on the search, and visitors narrow offers by words, town, kind of contract, remote work and, when there are offers from abroad, country.

## Works

**Autor albo wykonawca** names who made a book, a record or a picture; separate several people with commas. Without it the author is the name of the site. The list can show the works of one author only.

## Intentions

The block **Intencje** shows the present week, and the next one below it as soon as you write it.

## For authors of plugins

`plugins/shared/entry.ts` holds what these plugins have in common, `find.ts` the search and pages of lists, and `public-form.ts` forms for visitors that keep what was typed after a mistake. The filter `seo.graph` adds structured data to the page of an entry.
