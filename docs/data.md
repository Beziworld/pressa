# Data: fields, lists, imports and views

## Fields that look after themselves

Field groups are on the screen **Custom fields** (plugin **Pola własne**).

| Setting | What it does |
| --- | --- |
| Computed field | A formula, for example `round(price * 1.23; 2)` or `sum(items.price)`. It is counted at every save, also from the API and imports |
| The value may appear only once | No other entry of the type can have it. Two people saving at once cannot get past it either |
| Shape of the value | Tax number, postcode, phone, digits, letters, or a mask: `9` is a digit, `A` a letter, `X` either, `*` any rest |
| Condition | A formula that has to be true, for example `end >= start`, with a message of your own |
| Field on the other side | A two-way relation: the author lists books and the book names its author, and a change of one changes the other |
| Place on a map | Latitude, longitude and a description; the address can be looked up |

Formulas know `+ - * / %`, comparisons, `and`, `or`, and the functions `round`, `floor`, `ceil`, `abs`, `min`, `max`, `sum`, `avg`, `count`, `if`, `join`, `lower`, `upper`, `length`, `days`, `today`, `year`, `not`, `empty`. Arguments are separated with a semicolon. A rule holds for fields that are being changed, so older entries can still be edited.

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

The list of entries can be a table, a board or a calendar. **Adjust the view** adds conditions and columns from fields, and saves the view for you or for the team. On a board, columns come from the status, a choice field or a category. Entries are moved with a mouse or with the button on the card.

Operations on many entries: status, author, categories and fields, for the ticked ones or for everything that matches. Bulk changes and moves can be undone for a day; what somebody has changed later stays.

## Forms that create entries

In the settings of a form choose the type of content to create. Answers go to fields of the same name, and others can be pointed by hand. The entry waits for review unless you decide otherwise, and what a visitor writes is always plain text. The sender can get a message when the entry is published.
