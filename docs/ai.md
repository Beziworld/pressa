# Artificial intelligence and bots

Everything here is optional. One switch in **Settings → Artificial intelligence** turns all of it off: translation, proposals, help in writing, `llms.txt` and the access of assistants.

## A model that helps

Choose Claude, OpenAI or **My own model on my server**. Your own model needs only an address and a name, for example `http://127.0.0.1:11434/v1` and `mistral` in Ollama, and then texts never leave your server. Any server that speaks the protocol of OpenAI will do. The monthly limit of characters covers everything below.

- **Translation** of entries and texts of the site. See [languages](languages.md).
- **Titles, descriptions and alternative texts.** See [search engines](seo.md).
- **Write differently**, on a selected fragment: correct mistakes, shorten, simplify, or change the tone. Links and formatting stay.
- **Help in writing**, in the panel beside the text: a plan with questions to answer, and a summary for lists.

A model only proposes. Nothing changes until you press a button, and one undo brings your words back.

## Telling readers

The editor has the field **Part of artificial intelligence**: none, helped, or wrote this text. It is set to "helped" when you accept a proposal, and to "wrote" when an assistant adds an entry. You can change it. Readers see one sentence under the text, and search engines get `digitalSourceType` in the structured data. A theme or a plugin can change the sentence with the filter `ai.note`. Whether the law requires such a note for your site is for you to judge.

## Assistants that work on the site

An assistant connected over [MCP](api.md) works within the role of its account. **Bots and AI → What assistants did** lists every change with the account and the time, and takes it back with one button. What a person has changed since then stays. Tools of plugins are listed too, but cannot be taken back from here.

## Bots that read the site

**Settings → Bots** has separate rules for three kinds of programs. Google, Bing and other ordinary search engines are not affected.

| Kind | Examples |
| --- | --- |
| Search engines of AI | OAI-SearchBot, Claude-SearchBot, PerplexityBot |
| Assistants asked by a person | ChatGPT-User, Claude-User, Perplexity-User |
| Collectors of training data | GPTBot, ClaudeBot, CCBot, Google-Extended |

A kind you turn away gets a rule in `robots.txt` and the answer `403`. For training Pressa also sends the header `TDM-Reservation: 1`, which reserves the rights to text and data mining.

Every bot may ask for a set number of pages a minute, 120 at first. Bots together may use a tenth of the time of the server; past that they get only pages that wait ready. The answer to the rest is `429`. People are never limited, nor are search engines whose address proves who they are.

**Bots and AI → Who comes** shows requests, refusals and the time of the server for each bot. Programs are known by the name they give. One that pretends to be a browser counts as a person, and only a firewall in front of the site can stop it.

Behind a proxy or a CDN set `TRUST_PROXY=1`, or every visitor seems to come from one address.
