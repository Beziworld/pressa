# Data: fields, lists, imports and views

## Fields that look after themselves

Field groups are on the screen **Custom fields** (plugin **Pola własne**).

A value can stand inside of a sentence: `[pole name="price"]`. Dates are written in the language of the page, and `format="short"`, `medium`, `long` or `full` chooses how. Links, e-mail addresses, files and related entries become links, and `text="See more"` gives a link its own words. Fields meant for editors only and secret ones are never printed.

| Setting | What it does |
| --- | --- |
| Computed field | A formula, for example `round(price * 1.23; 2)` or `sum(items.price)`. It is counted at every save, also from the API and imports |
| The value may appear only once | No other entry of the type can have it. Two people saving at once cannot get past it either |
| Shape of the value | Tax number, postcode, phone, digits, letters, or a mask: `9` is a digit, `A` a letter, `X` either, `*` any rest |
| Condition | A formula that has to be true, for example `end >= start`, with a message of your own |
| Field on the other side | A two-way relation: the author lists books and the book names its author, and a change of one changes the other |
| Place on a map | Latitude, longitude and a description; the address can be looked up |

Formulas know `+ - * / %`, comparisons, `and`, `or`, and the functions `round`, `floor`, `ceil`, `abs`, `min`, `max`, `sum`, `avg`, `count`, `if`, `join`, `lower`, `upper`, `length`, `days`, `today`, `year`, `not`, `empty`. Arguments are separated with a semicolon. A rule holds for fields that are being changed, so older entries can still be edited.

## Types of content

**Content types** in the panel makes types such as offers or projects, and taxonomies for them. Besides names and features, a type has an icon in the menu, an introduction above its list, the order of the list and the number of entries on a page. A type hidden from search keeps its addresses, but stays out of the search of the site, the site map and search engines.

Names can be changed later as well:

- **Technical name.** Entries, terms, fields, permissions, settings, saved views and blocks inside texts move to the new name at once, or nothing changes when a part fails. Change it on its own and leave the label or the address as it was, so that the panel knows it is the same type. Shortcodes, templates of a theme such as `single-offer` and programs that use the API keep the old name, so correct them yourself.
- **Address.** Old addresses lead to the new ones, unless you have switched redirects off in SEO.

The files with settings carry a new name to other copies of the site.

## Releases

**Treść → Wydania** puts out several things at the same moment: drafts, changes to published entries, entries that go off the site, parts of the site and menus. Drafts are added on the screen of the release or with a bulk operation on a list. Changes to a published entry are added in the editor under **Wprowadź zmiany później**, and a changed menu on the screen of menus.

- **A look at the whole site** shows every page as it will be. Only the person who looks sees it, for an hour or until they end it, and nothing is written. New tags appear only after the release.
- **All or nothing.** When one part cannot go out, for example because somebody has changed the same menu, the site stays as it was and the release names the part. A release with a date also sends an e-mail to the person who planned it, and uses their permissions.
- **Undo** brings the site back for 90 days. What somebody has changed since the release stays, and the release waits again with all its changes.

Releases are open to roles that may publish and edit content of others. Types that need approval stay outside of releases until somebody who may approve them puts them there.

## Lists with filters

The block **Lista z filtrami** shows entries of a type as a grid, a list or a table. In its settings choose the filters, the orders and the fields to show. Choices travel in the address, so a narrowed list can be sent to somebody. Fields marked as internal are never offered.

With a place field the block can show a map and find what is near a town. The map asks OpenStreetMap for pictures only after the visitor clicks. Addresses are looked up by your server, one a second, and kept for half a year. To use your own Nominatim, set the option `geo_service`.

## CSV import and export

**Content, Import and export** on the list of a type:

1. Upload a sheet. The encoding and the delimiter are recognised.
2. Say which column is what. Columns with familiar names are joined already.
3. Choose how existing entries are recognised: by number, address, title or a field.
4. **Check** reads the first 200 rows and says what would happen. Nothing changes yet.
5. **Import** works in the background and goes on after a restart. Rows with an error are skipped and listed.

Categories can be written as `Offers > Houses` and are created when missing. Several values are separated with `|`. Pictures are given as addresses and go to the library once. The added entries can be moved to the trash with one button.

The export gives a sheet that can be changed and brought back; `id` recognises the entries.

## Data of other programs

**Data sources** reads a list in JSON or CSV from an address every hour, day or week and keeps entries in step with it. Choose the type, the identifier of an item and what goes where; paths such as `price.net` lead inside of an item. `{page}` in the address reads further pages. A key goes into a header and is kept encrypted. Only changed items are saved, an entry you have put in the trash does not come back, and an empty answer never withdraws anything.

## Views in the panel

The list of entries can be a table, a board or a calendar. **Customise view** adds conditions and columns from fields, and saves the view for you or for the team. On a board, columns come from the status, a choice field or a category. Entries are moved with a mouse or with the button on the card.

A star next to the title of a screen or a view pins it at the top of the menu, for you alone. The calendar shows a month or a week, and **Add on this day** begins an entry with that date. **Quick edit** under a title changes the title, address, date, status and categories without leaving the list.

Operations on many entries: status, author, categories, fields, language, date, template and access, also duplicating them, for the ticked ones or for everything that matches. Bulk changes and moves can be undone for a day; what somebody has changed later stays.

## Forms

Besides its fields, a form can have:

- a **limit of submissions** and a **last day**. Then a text of yours takes the place of the form. The limit is counted from the first submission or from the moment you press **Licz od nowa**; two people cannot take the last place;
- a **page after sending** instead of a message;
- answers **filled in from the address**: `?topic=Quote` fills the field Topic. Consents are never ticked this way;
- a **joining of the newsletter** as a field. The person confirms it with a link, as in the block of the newsletter;
- its own **number of days** after which submissions are removed.

Every submission is new, in progress or done and has a note for the team. The list can be searched and filtered, and the CSV file has both. **Wypełnianie** shows at which step people leave a long form; steps are counted without names and without cookies.

An assistant connected over [MCP](api.md) has the tools `forms_list`, `forms_entries` and `forms_mark_done`. They need the right to submissions, so give such a key only to an assistant that may read data of people.

## Forms that create entries

In the settings of a form choose the type of content to create. Answers go to fields of the same name, and others can be pointed by hand. The entry waits for review unless you decide otherwise, and what a visitor writes is always plain text. The sender can get a message when the entry is published.
