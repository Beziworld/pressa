# Languages and translations

Choose the main language and additional ones in **Settings → Languages**. Every additional language has its own address prefix, such as `/en/`.

- **Content.** An entry or a term has one version per language. Use **Translate** in the editor to create one. The versions are linked, and the site adds `hreflang` for them.
- **Menus.** A language may have its own menu. Without one, the main menu is used with links to the translated entries.
- **Texts.** **Appearance → Translations** lists the texts of the theme, plugins, menus and settings, and shows what is missing.
- **Panel.** Every account chooses the language of its panel: Polish, English, German, Ukrainian, Czech, French, Spanish or Italian. Native speakers have not reviewed the last five yet; correct a text on the same **Translations** screen, or send a better one to the repository.

## Keeping translations up to date

Each version remembers which state of the original it was made from. **Visibility → Language versions** shows what is ready, what is missing and where the original has changed since.

A click on the state opens the original and the translation side by side, sentence by sentence. After a change of the original only new and changed sentences wait; the others stay as they were. Marks such as `<g0>` stand for bold text and links, and each has to stay in the translation.

**All languages at once.** The tab **All** puts every language of an entry next to the original on one screen. Only languages with a change are saved, and new versions begin as drafts. **Duplicate with languages** copies an entry together with all its versions.

**For a translation agency** choose entries and download a file in XLIFF 1.2. The file that comes back goes in on the same screen. Sentences the original no longer has are counted and left out.

**Missing translations.** In **Settings → Languages** choose a language that stands in for missing entries on lists. Texts of the interface nobody has translated appear in that language, or in English.

## A domain for a language

Instead of `example.com/de/` a language may have `example.de`. Point the domain at the same server and write its address in **Settings → Languages**. Old addresses lead to the new ones, links and data for search engines change by themselves, and each domain has its own site map. The panel stays on the main domain.

## Languages written from right to left

Arabic, Hebrew, Persian and Urdu get pages in the right direction in all themes that come with Pressa.

## Automatic translation

Choose a service in **Settings → Artificial intelligence**: Claude, OpenAI, or any server that speaks the same protocol as OpenAI, for example a local model. The key is encrypted and never leaves in exported settings. Then:

- the editor offers **Translate automatically** next to the languages an entry lacks. The result is always a new draft with the formatting, blocks, fields, images and matching categories of the original;
- the **Translations** screen proposes the missing texts of a page. They are saved only when you accept them.

The **glossary** in the same settings holds names to leave as they are and words to translate always in the same way.

A monthly limit of characters stops the spending, and the settings screen lists every use with its tokens. The permission **Automatic translation** decides who may use it. Texts are sent to the service only when somebody presses the button.

## Files

Interface texts live in `src/lang/{code}.json`. The source language of the code is Polish. A text without a translation is shown in English. All eight languages of the panel are complete. The build puts each language in a file of its own, and a running site reads it when somebody first needs it.

```bash
npm run pressa strings
```

This collects the texts from the code and reports what each catalogue lacks. In themes and plugins wrap texts in `t()`:

```ts
import { t } from '@/core/i18n';
t('Znaleziono {count}', { count: 3 });
```
