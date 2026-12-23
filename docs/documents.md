# Documents and working together

**Content → Documents** collects the texts you work on: working documents, which are not a part of the site, and entries of the site that you may edit or that were shared with you.

## Working documents

A document is private until its author shares it. Even editors do not see it; administrators do. When the text is ready, **To the site → Turn into** makes it a draft of a post or a page, together with its history, remarks and people.

Start from a blank sheet, from one of the ready beginnings, or from your own template: tick a document on the list and choose **Template: turn on or off**. Folders and stars are yours alone.

The editor shows documents as a sheet with a formatting bar at the top, an outline on the left and remarks in the margin. The button with a page switches between this view and the look of the site. It works for posts and pages as well, and the browser remembers the choice.

## Sharing

**Share** in the editor gives a person access to this one entry and nothing else of the panel.

| Role | What it allows |
| --- | --- |
| Reads | Seeing the text and its history |
| Comments | Remarks, answers and tasks |
| Suggests changes | Everything above, and changes that wait for somebody's decision |
| Edits | Everything, except that a published text is changed directly only by people who may publish; others suggest |

- Enter a person or an e-mail address. For an unknown address an administrator makes an account that opens only what was shared.
- Somebody who opens an address without access can ask for it. The author gets a letter and decides in the same window.
- The window shows when each person was last here.
- The role **Reviewer** suggests changes in all entries of the site, without a separate invitation. In your own roles tick **Suggesting only in other people’s content**.

The server checks every change against the role of its sender. A person who may only suggest cannot change the text in any other way, even with a modified browser, and nobody can sign words with the name of another person.

### People without an account

A link works for 1, 7 or 30 days, can have a password and can be switched off. A guest reads the last saved version, or reads and leaves remarks under a name of their own.

## Remarks

Select words and press `Ctrl+Alt+M`. A remark can be a task for a person, get a reaction instead of an answer, and explain a suggestion. Letters about remarks have a button that opens a page for the answer, without signing in. When the plugin **Help centre** reads a mailbox, an ordinary reply to the letter works too.

## Suggestions of assistants

What the AI assistant in the editor writes comes in as a suggestion. Assistants connected through MCP have the tool `suggest_change`: it proposes new words in one place, with a reason, and never changes what visitors see.

## History

**History → Timeline** lists every save, states kept while people write (every ten minutes at most, for 30 days) and versions with a name, which stay for good. There you can:

- compare any two moments,
- see who wrote which words,
- bring back everything or a single part, while later work elsewhere stays,
- make a copy of a chosen moment.

## Word and Google Docs

**Documents → Load** reads `.docx`, Markdown, plain text and HTML. From Word come headings, lists, tables, links, pictures, footnotes, comments with answers, and tracked changes, which become suggestions. For Google Docs paste the address of a document open to anyone with the link, or download it as Word.

The menu of the editor downloads the last saved version as Word, with remarks as comments and suggestions as tracked changes, or as PDF.

## People who use a screen reader

The editor says who joins and what they change. **More → Do not announce other people’s changes** switches it off.

## Limits

One document holds 20 people at once and about 12 MB of changes that are not yet saved. Set the option `live_people_max` for more people. Several servers of one site and a restart in the middle of writing lose nothing.

## Tools for writing

They are in the menu **More** of the editor.

- **Spelling and style** lists common mistakes, wordy phrases, repeated words, missing commas, wrong spaces and quotation marks, and sentences over 30 words, in Polish, English and German. Each hint can be applied with one click or skipped. Single typos are underlined by the browser, in the language of the entry. For a full dictionary and grammar run your own [LanguageTool](https://languagetool.org/) server and enter its address in **Settings → Writing**; the text goes there and nowhere else.
- **Dictate** turns speech into text in Chrome, Edge and Safari. Say "comma", "full stop" or "new paragraph" in the language of the entry. Chrome and Edge send the recording to their makers, and the editor says so before the first use. **Read aloud** reads the selected text, or everything from the cursor on.
- **Shortcuts and symbols** (`Ctrl+/`) lists the shortcuts. Each person can change them; they are kept with the account and work the same on every keyboard layout.
