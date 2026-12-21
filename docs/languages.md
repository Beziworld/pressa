# Languages and translations

Choose the main language and additional ones in **Settings → Languages**. Every additional language has its own address prefix, such as `/en/`.

- **Content.** An entry or a term has one version per language. Use **Translate** in the editor to create one. The versions are linked, and the site adds `hreflang` for them.
- **Menus.** A language may have its own menu. Without one, the main menu is used with links to the translated entries.
- **Texts.** **Appearance → Translations** lists the texts of the theme, plugins, menus and settings, and shows what is missing.
- **Panel.** Every account chooses the language of its panel.

## Automatic translation

Choose a service in **Settings → AI translation**: Claude, OpenAI, or any server that speaks the same protocol as OpenAI, for example a local model. The key is encrypted and never leaves in exported settings. Then:

- the editor offers **Translate automatically** next to the languages an entry lacks. The result is always a new draft with the formatting, blocks, fields, images and matching categories of the original;
- the **Translations** screen proposes the missing texts of a page. They are saved only when you accept them.

A monthly limit of characters stops the spending, and the settings screen lists every use with its tokens. The permission **Automatic translation** decides who may use it. Texts are sent to the service only when somebody presses the button.

## Files

Interface texts live in `src/lang/{code}.json`. The source language of the code is Polish, and a missing translation falls back to it. English is complete; German covers the public site.

```bash
npm run pressa strings
```

This collects the texts from the code and reports what each catalogue lacks. In themes and plugins wrap texts in `t()`:

```ts
import { t } from '@/core/i18n';
t('Znaleziono {count}', { count: 3 });
```
