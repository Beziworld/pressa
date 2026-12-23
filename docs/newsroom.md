# Newsroom

The plugin **Redakcja** is for newspapers and portals.

## Front page

Put the block **Strona główna redakcji** on a page and make it the front page of the site. On the screen of the same name build it from parts. In each part some places hold texts you choose, and a rule fills the rest: a kind of content, a section, an order, an age. No text appears twice.

Give an arrangement a future date and it starts by itself. **Zobacz stronę z chwili** shows the front page as it will be then, with texts planned until that moment.

## Urgent news and live reports

**Pilna wiadomość** puts a line on top of every page until the hour you set.

For a report switch on **Relacja na żywo** in an entry, then add notes on the screen **Relacje na żywo**, also from a phone. Open pages ask for news every 20 seconds. While somebody reads further down, new notes wait behind a button. Corrections and removals reach open pages too.

## Texts

- **Nadtytuł** stands over the title. The summary is the lead, and authors of pictures come from the media library.
- **Serie i dossier** join parts. The page of a series is its dossier.
- **Embargo** moves an earlier publication to its hour, also one made over the API. Until then every preview carries a warning.
- **Sprostowania** stay under the text with their dates, and a note leads to them from the top. Search engines get them as well.
- Old texts carry a warning of their age.

## Pay

**Wierszówki** counts signs of everything published in a month: for a page of 1800 signs, for 1000 signs or for a text. Authors may have rates of their own, and one text may have agreed pay. Several authors share it equally. The CSV file is for accounting.

## Print

**Wydanie do druku** makes a PDF of chosen texts in one to three columns, with contents and page numbers.

## Aggregators and archive

- `/pressa/newsroom/feed` gives whole texts with pictures; `?category=sport` limits it to one section.
- `/sitemap-news.xml` for Google News is switched on in **SEO → Settings**.
- The block **Archiwum lat i miesięcy** lists every month. When you bring texts from an old system, keep their dates and add its addresses in **SEO → Redirects**.
