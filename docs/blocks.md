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

## Writing

| Block | How to use it |
| --- | --- |
| Table of contents | Lists H2 and H3 headings of the entry. Headings get addresses by themselves |
| Footnotes | The button **Footnote** in the toolbar. An address in the text becomes a link, and the same note used twice keeps one number. The list stands at the end, or where you put the block **Footnotes** |
| Formula | TeX, shown as MathML. In a sentence write it between `\(` and `\)` |
| Code | Choose the language in the settings, and the server colours it |
| Timeline | Every heading is a new point |
| Counters | A line for each number: `250 | happy clients` |

## Tables and charts

The settings of a table can let visitors sort it, turn rows into cards on a phone, and draw a chart above it: bars, a line or a pie. The first column holds names and the first row the series. The table stays below the chart, so the numbers are available to everybody. An empty cell breaks a line instead of counting as zero, and a pie joins the smallest parts when there are more than six.

## Pictures

A gallery can be a grid, a carousel, a before-and-after comparison of two pictures, or a row of logos. A carousel moves with arrow keys, buttons and a finger.

## Places

The block **Map** takes a line for each place: `name | address or coordinates | description | link`. Pictures of the map are asked for after the visitor clicks. A list with filters and a map is in [Data](data.md).

## Ready forms of content

Recipe, job offer and review print data for search engines. A job offer disappears from that data when its date passes. A social media post is kept as plain text: X, Bluesky, Mastodon, Reddit and TikTok are asked once by your server, and texts from other services are typed by hand.

## Polls and quizzes

A poll counts one vote from an address and keeps only the answers; who has voted is a mark that is forgotten after a month. Changing the question or the answers begins a new count.

A quiz is written as text:

```
How many legs has a spider?
- 6
* 8
> Spiders have four pairs of legs.
```

`*` marks a right answer, several of them make a question with many answers, and `>` begins an explanation.
