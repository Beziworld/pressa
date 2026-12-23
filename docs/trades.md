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

- **Orders of meals.** Prices come from the menu, never from the form. The kitchen sets how long it needs, how many orders it takes for one time, and where it delivers. Without the plugin Shop people pay on collection; with it they can pay on the site. Orders are kept for half a year.
- **Highlights in the directory.** A highlighted company is marked as such on the list, because the law asks for paid places to be recognisable. Days are added after the payment, once for each order.
- **Client galleries.** Every gallery has a password, is hidden from search engines, and its files open only from the gallery. Clients choose, add notes and send; you get file names to paste in Lightroom.
- **Confidential contact.** In a form switch on **Confidential contact**: the e-mail then says only that something has come, and the content never leaves the panel.
- **Dates.** Jobs close, notices disappear, and tenders change their state by themselves after their day.
- Search engines get structured data for dishes, properties, people, jobs, matches, companies, books and albums.

## For authors of plugins

`plugins/shared/entry.ts` holds what these plugins have in common. The filter `seo.graph` adds structured data to the page of an entry.
