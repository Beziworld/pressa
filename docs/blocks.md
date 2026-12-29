# Blocks

Type `/` in the editor or press **+** to choose a block. All of them are tested with a keyboard, without scripts, on a phone and with an accessibility checker.

## Adding and choosing blocks

A line with **+** stands above and below the block you work on, and between any two blocks under the pointer. It adds the new block right there, also inside groups and columns.

| Keys | What they do |
|---|---|
| Ctrl+Alt+Enter, Ctrl+Alt+Shift+Enter | Choose a new block after or before this one |
| Ctrl+Alt+B | Choose the whole block; press again to choose what it stands in |
| Shift+↑, Shift+↓ on a chosen block | Choose its neighbours too |

A click on the grip chooses the whole block, and Shift+click adds the blocks up to that place. Several chosen blocks can be moved, copied, repeated, grouped and deleted together. On a phone use **Select the next block too** in the menu of the block.

A setting that differs from the start has a dot and the button **Restore**. The same marks are in **Customize**, with a number at every section.

## Remarks beside blocks

A round mark stands beside a block with a fault: a heading that skips a level, a link that says only "here", a picture without a description, a table without a heading, a film without subtitles or a very long paragraph. Click it to read what to change. The button **Remarks** at the bottom of the editor counts the marks and hides them. They are never saved with the text.

## Blocks shown at a time and to some people

**Advanced** in the settings of a block says for whom it is (everybody, people who are signed in, people who are not) and from when until when it is shown, in the time zone of the site. The server leaves a hidden block out, so it is not in the source of the page, in the excerpt, in the search, in feeds or in the map of the site. Pages kept ready are renewed within a minute of the set time.

A condition is about the look of a page. Close paid content with the field **Who can read**, which also guards files and the API.

## In a sentence

The toolbar also has highlighting, superscript, subscript and the language of a passage, which tells a screen reader how to read it. A link can open in a new tab and carry `nofollow` or `sponsored`. In the field of a link you can type words of a title in place of an address.

## Writing

| Block | How to use it |
| --- | --- |
| Table of contents | Lists H2 and H3 headings of the entry. Headings get addresses by themselves |
| Footnotes | The button **Footnote** in the toolbar. An address in the text becomes a link, and the same note used twice keeps one number. The list stands at the end, or where you put the block **Footnotes** |
| Formula | TeX, shown as MathML. In a sentence write it between `\(` and `\)` |
| Code | Choose the language in the settings, and the server colours it |
| Timeline | Every heading is a new point |
| Counters | A number and its caption, added one by one |
| Countdown | A day and an hour of the site. After that moment the block shows its last text, or disappears when there is none. Without scripts it says the date |
| Button | Can have an icon. Its look under the pointer, with the keyboard and when pressed is set for the whole site in **Customize** |

## Tables and charts

A table can have a caption, a header column, joined cells and set widths of columns. Rows and columns are added on either side of the current one.

The settings of a table can let visitors sort it, turn rows into cards on a phone, and draw a chart above it: bars, a line or a pie. The first column holds names and the first row the series. The table stays below the chart, so the numbers are available to everybody. An empty cell breaks a line instead of counting as zero, and a pie joins the smallest parts when there are more than six.

## Pictures

A gallery can be a grid, a mosaic, a carousel, a before-and-after comparison of two pictures, or a row of logos. **Enlarge on click** shows pictures on the whole screen, where arrow keys, buttons and a finger move between them and Esc closes. Pictures of a gallery are replaced and moved in its settings, each with a caption of its own. A film from the library can have a poster, play in a loop and carry subtitles in several languages. A carousel moves with arrow keys, buttons and a finger.

**Points on an image** puts up to 20 numbers on a picture, each with a name, a description and a link. Click the picture in the settings to add a point, or type its place as percentages. One point is open at a time, Esc closes it, and it works without scripts.

## Places

The block **Map** takes a list of places, each with a name, an address or coordinates, a description and a link. Pictures of the map are asked for after the visitor clicks. A list with filters and a map is in [Data](data.md).

## Ready forms of content

Recipe, job offer and review print data for search engines. A job offer disappears from that data when its date passes. A social media post is kept as plain text: X, Bluesky, Mastodon, Reddit and TikTok are asked once by your server, and texts from other services are typed by hand.

## Polls and quizzes

A poll counts one vote from an address and keeps only the answers; who has voted is a mark that is forgotten after a month. Changing the question or the answers begins a new count. With a last day set, only the results stay after it.

Questions and answers of a quiz are fields in its settings, and any number of answers can be marked as right. Programs and older contents keep it as text:

```
How many legs has a spider?
- 6
* 8
> Spiders have four pairs of legs.
```

`*` marks a right answer, several of them make a question with many answers, and `>` begins an explanation.

## Blocks for templates

Besides the title, picture and content, the page of an entry built in **Parts of the site** can hold its categories or tags, the date of the last change, links to the previous and next entry, and buttons for sharing. Sharing uses plain links and loads nothing from other services.

## Shared patterns with their own content

A shared pattern looks the same everywhere, but its texts, buttons and pictures may differ:

1. In the pattern choose a heading, a paragraph, a button or a picture and turn on **Content replaced in each place**. Give the place a name.
2. Insert the pattern in an entry. Its settings have a field for every named place.
3. An empty field shows what stands in the pattern, so a later change of the pattern reaches it.

A new name of a place is a new place: content typed under the old name is no longer shown.
