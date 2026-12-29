# Artificial intelligence and bots

Everything here is optional. One switch in **Settings → Artificial intelligence** turns all of it off: translation, proposals, help in writing, `llms.txt` and the access of assistants.

## A model that helps

Choose Claude, OpenAI or **My own model on my server**. Your own model needs only an address and a name, for example `http://127.0.0.1:11434/v1` and `mistral` in Ollama, and then texts never leave your server. Any server that speaks the protocol of OpenAI will do. The monthly limit of characters covers everything below.

- **Translation** of entries and texts of the site. See [languages](languages.md).
- **Titles, descriptions and alternative texts.** See [search engines](seo.md).
- **Rewrite**, on a selected fragment: correct mistakes, shorten, simplify, or change the tone. Links and formatting stay.
- **Writing assistance**, in the panel beside the text: a plan with questions to answer, and a summary for lists.

A model only proposes. Nothing changes until you press a button, and one undo brings your words back.

## A second opinion about comments

**Settings → Discussion → Comments judged by AI** is off until you turn it on. The chosen model then looks at each new or corrected comment that has passed the usual filter, in the background, a moment after it was sent.

- **Only a hint** shows the reason next to the comment in **Comments** and changes nothing.
- **Doubtful ones wait for a person** also hides such a comment until somebody decides. It is visible for the moment before the model answers; to avoid that, require approval of every comment.

The model never deletes, never publishes, never teaches the filter of spam and never goes against a decision of a person. It gets the text of the comment alone: no name, e-mail address or IP address, and e-mail addresses inside the text are taken out. A comment held by the filter is not sent at all. When the service does not answer, or the monthly limit is used up, the usual filter is all there is.

Comments are written by your visitors, so tell them: the draft of the privacy policy has a sentence about it once the option is on. With a model on your own server nothing leaves it.

## Telling readers

The editor has the field **Use of artificial intelligence**: none, helped, or wrote this text. It is set to "helped" when you accept a proposal, and to "wrote" when an assistant adds an entry. You can change it. Readers see one sentence under the text, and search engines get `digitalSourceType` in the structured data. A theme or a plugin can change the sentence with the filter `ai.note`. Whether the law requires such a note for your site is for you to judge.

## Assistants that work on the site

Give the assistant the address `https://example.com/api/mcp`. It opens Pressa in a browser, you sign in, choose what it may do, and it gets a key of its own. No key has to be copied. **People → Keys and applications** takes the access back at any moment. An assistant that cannot sign in this way uses a key from the **Security** screen of the account.

An assistant connected over [MCP](api.md) works within the role of its account. **Bots and AI → What assistants did** lists every change with the account and the time, and takes it back with one button. What a person has changed since then stays. Tools of plugins are listed too, but cannot be taken back from here.

## Pages as Markdown

Every published entry can be read as Markdown, which is several times shorter than the page. Add `?format=markdown` to its address, or send the header `Accept: text/markdown` as assistants do:

```
curl -H "Accept: text/markdown" https://example.com/about/
```

The answer begins with the title, address, language, authors and dates. It holds what a guest sees: nothing from closed entries beyond the open part, no blocks for people who are signed in, and no entries with a password or `noindex`. The switch is the same as for `llms.txt`, in the SEO settings. A network in front of the site that keeps pages by address alone may answer the header with HTML; the address with `?format=markdown` always works.

## Assistants in the browser of a visitor

A browser with an assistant can ask a page what it is able to do. Pressa offers one tool, `search_site`, which searches published entries the way the search field does and returns titles, addresses and excerpts. It reads only, and it sees no more than the visitor. Other browsers do not load the script at all.

This is [WebMCP](https://webmachinelearning.github.io/webmcp/), a draft of a W3C community group and not a standard. Its names still change: in December 2026 the draft says `window.toolManager`, Chrome tests `document.modelContext`, and older versions had `navigator.modelContext`. Pressa supports all three. The switch is in **Settings → Bots**, and turning off assistants or all artificial intelligence turns it off as well.

## Bots that read the site

**Settings → Bots** has separate rules for three kinds of programs. Google, Bing and other ordinary search engines are not affected.

| Kind | Examples |
| --- | --- |
| Search engines of AI | OAI-SearchBot, Claude-SearchBot, PerplexityBot |
| Assistants asked by a person | ChatGPT-User, Claude-User, Perplexity-User |
| Collectors of training data | GPTBot, ClaudeBot, CCBot, Google-Extended |

A kind you turn away gets a rule in `robots.txt` and the answer `403`. For training Pressa also sends the header `TDM-Reservation: 1`, which reserves the rights to text and data mining.

Every bot may ask for a set number of pages a minute, 120 at first. Bots together may use a tenth of the time of the server; past that they get only pages that wait ready. The answer to the rest is `429`. People are never limited, nor are search engines whose address proves who they are.

**Bots and AI → Who is visiting** shows requests, refusals and the time of the server for each bot. Programs are known by the name they give. One that pretends to be a browser counts as a person, and only a firewall in front of the site can stop it.

Behind a proxy or a CDN set `TRUST_PROXY=1`, or every visitor seems to come from one address.
