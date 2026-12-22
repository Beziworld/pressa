# Moving from WordPress

Pressa reads the export file of WordPress. The old site stays as it is, so you can try the move as many times as you like, for example on a [test copy](installation.md).

1. On the old site choose **Tools, Export, All content** and download the file.
2. In Pressa switch on the plugin **Import z WordPressa** and open the **Import** screen.
3. Switch on the plugin **Formularze** when the old site had forms.
4. When the old site had WPForms, Gravity Forms or Fluent Forms, export the forms on the export screen of that plugin and choose those files as well. WordPress leaves them out of its own export, unlike forms of Contact Form 7 and Elementor. You can also add them later with the same export file.
5. Upload the file. Leave the download of files on while the old site still works.
6. Read the report below the form, check who gets the forms, assign the menus to places in the theme and look through the pages.

## What is moved

| From WordPress | In Pressa |
| --- | --- |
| Posts and pages | the same, with dates, passwords, parents and order |
| Block editor and classic editor | blocks you can edit: columns, galleries, covers, buttons, tables, films, sound, social profiles, captions, pictures with text around them |
| Contact Form 7, WPForms, Gravity Forms, Fluent Forms | forms of the **Formularze** plugin, in the same places. A field without a counterpart is listed in the report |
| Forms of Elementor | the same, at the end of their page |
| Categories, tags and custom taxonomies | the same, with their tree |
| Menus | menus of the same names, with nesting |
| Authors | accounts with the Author role when you ask for them, otherwise your account |
| Comments | the same, with answers |
| Media library | files with titles, alternative texts and captions |
| Custom fields | fields with plain values; values serialized by PHP are left out |
| Yoast SEO, Rank Math | phrase, title, description, social texts, canonical address, noindex, main category |
| Old addresses | redirects (301) to the new ones; links inside of texts lead straight to the new address. An address already used here is left alone and listed in the report. Links such as `/?p=42` work while the plugin is on |

Custom content types and taxonomies have to exist in **Content types** before the import. The report names those it did not know, and importing the same file again brings them.

## What is not moved

- Themes, plugins and their data, such as sent forms or shop orders. Short codes of plugins stay in the text and the report lists them.
- Passwords. An author sets a new one with "forgotten password".
- Widgets and settings, because the export file does not hold them.

If a file could not be downloaded, import the same export file again: the picture is put into the entries that wait for it.

## Large sites

Downloads stop after about three minutes, because hostings cut longer requests off. The report then says how many files wait. Upload the same file again and the import continues; content is brought once all files are there.
