# A site that its owner cannot break

For agencies and everybody who hands a site over to somebody else.

## Locked layout

Switch on "Lock the layout of this page" in the editor, or choose whole kinds of content in Settings, Consent. People without the permission "Changing the layout of locked pages" can then correct texts, pictures and links. They can add another paragraph, point of a list, row of a table or question. Blocks and their look stay as they are.

The server checks it on every save, so the rule holds also for the API and assistants.

## Consent before publication

In Settings, Consent set the steps for a kind of content, for example the editor and then the administrator. A new entry goes live after the last step. Changes of a published entry wait as well, and guests see the previous version until then. A change of the text after a consent starts the way anew. An author cannot agree to their own text.

People whose turn it is get a message and see the screen "To be approved". They can give the text back with a note. Roles with "Publishing without approval" skip the steps; an administrator always does.

## A simpler panel

- A role can have screens left out of its menu. This makes the panel simpler and protects nothing: permissions do that.
- A custom field can be kept for chosen roles. Others see it and cannot change it.
- The panel can have your name, logo and colour.
- A guide with a text and a film can stand at the top of any screen, and a film next to any custom field.

## Scripts

"Every new script requires an administrator’s approval" (Settings, Security) makes browsers refuse scripts from servers nobody has agreed to, also those loaded by another script. What was stopped appears on the screen "Scripts on the site". Code pasted into the plugin "Custom code" waits for consent in the same way, and again after each change.

Switch it on together with somebody who knows which services the site uses: payments, maps and statistics from other servers wait for consent too. Reports come from browsers of guests, so check an address before you agree to it.

## Monthly report

Enter addresses in Settings, Panel and reports. On the second day of a month they get a message with the version, backups, the state of files, new content, comments and, with the plugin Statistics, traffic and goals. A plugin adds its own lines with the filter `report.rows`.
