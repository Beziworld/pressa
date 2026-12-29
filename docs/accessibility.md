# Accessibility

Pressa aims at [WCAG 2.2](https://www.w3.org/TR/WCAG22/) on level AA, in the panel and in the themes that come with it.

## How it is checked

- Every screen of the panel and the pages of the default theme are checked with axe against the rules of WCAG 2.0, 2.1 and 2.2 on levels A and AA, in light and dark, on a computer and a phone.
- Programs find about a third of obstacles. The rest needs people. **A trial with people who use a screen reader every day has not been done yet.**

## What is known to be missing

| Where | What | What to do now |
| --- | --- | --- |
| Block editor | Tried with a keyboard, not yet with NVDA, JAWS or VoiceOver by somebody who uses them | Switch the editor to **Markdown** or **HTML**, which are plain text fields |
| Working together | Marks of other people in a text are not read aloud | Changes are listed in the history of versions |
| Charts | Read as a table under the chart | Open **Show data in a table** |
| Films from YouTube, Vimeo and maps of Google | Depend on those services | Add a transcript in the settings of the block |

Found something else? [Tell us](https://github.com/Beziworld/pressa/issues/new?template=fault.yml). A fault that stops somebody from working with a keyboard or a screen reader stops a release.

## For editors

The panel under the editor has a list **Dostępność** that changes as you type: headings that skip a level, pictures without a description, links that say only "here", tables without a heading, films without subtitles. The same remarks stand beside the blocks they are about. The screen **Widoczność → Dostępność** does the same for the whole site.

Subtitles are files in VTT or SRT. Upload one for each language to the library and choose them in the settings of a film. The same place takes a transcript.

The screen also makes a draft of a statement. The version for public bodies in Poland follows the technical conditions of the Ministry of Digital Affairs, with the identifiers they ask for. Check the current text of those conditions before you publish it.

## What a visitor's system asks for

The panel and the themes follow the wish for less movement, for a dark look and for high contrast set in the system. Escape closes the menu on a phone and submenus, and the place where one was comes back.

## For authors of themes and plugins

- Use the parts of the theme kit: they carry the names and states a screen reader needs.
- Everything that works with a mouse has to work with a keyboard, and the place where one is has to be visible.
- Targets have at least 24 by 24 pixels.
- Write styles with logical properties, such as `margin-inline-start`, because some languages are read from right to left.
- The catalogue marks plugins that have obstacles.
