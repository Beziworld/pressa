# Moving from WordPress and other systems

The old site stays as it is, so you can try the move as many times as you like, for example on a [test copy](installation.md). Switch on the plugin **Import z innych systemów** and open **System → Import**.

1. Choose where the content comes from and give the file or the address.
2. Look at the preview. It says what will come, what will not, and saves nothing.
3. Start the import. It runs in the background, and you can close the page.
4. Read the report, assign the menus to places in the theme and look through the pages.
5. While the old site still works, press **Porównaj**. Every old address is opened next to its new page, and texts, pictures and redirects are compared.

| From | How |
| --- | --- |
| WordPress, a file | **Tools, Export, All content** on the old site |
| WordPress, a working site | its address. Without a password you get what visitors see. With an application password from your profile there, also drafts, menus and the blocks of texts |
| Squarespace | **Settings, Import & Export, Export** gives a file in the format of WordPress |
| Ghost | **Settings, Export** gives a JSON file. Add the address of the site, because the file does not hold it |
| Joomla 4 and newer | the address and the API token from your profile there. The plugins of Web Services for content have to be on |
| Drupal 8 and newer | the address. The module JSON:API, a part of Drupal, has to be on |
| Wix and any other site | the address. Pages of its site map are opened the way visitors see them, at most 300, and only the main text with pictures is kept. Move only pages you have the right to |

## Files that may come with a WordPress export

Add them in the second field; Pressa recognises what each of them is.

- Forms from WPForms, Gravity Forms and Fluent Forms, exported on the screens of those plugins. WordPress leaves them out of its own export, unlike forms of Contact Form 7 and Elementor.
- Groups of fields from Advanced Custom Fields (**ACF, Tools, Export**), when they are not in the export already.
- Redirects from Redirection (JSON or CSV) and Yoast SEO Premium (CSV). Regular expressions are kept only when they mean "everything that begins with this address".

## What is moved

| From WordPress | In Pressa |
| --- | --- |
| Posts and pages | the same, with dates, passwords, parents and order |
| Block editor and classic editor | blocks you can edit: columns, galleries, covers, buttons, tables, films, sound, social profiles, captions, pictures with text around them |
| Contact Form 7, WPForms, Gravity Forms, Fluent Forms | forms of the **Formularze** plugin, in the same places. A field without a counterpart is listed in the report |
| Pages made with Elementor, Divi 4 and WPBakery | blocks you can edit: columns, headings, texts, pictures, buttons, folded answers, tables of prices, films. Colours and spacing come from the theme. A widget without a counterpart leaves its words and is listed |
| Forms of Elementor | the same, in their places |
| Custom content types and taxonomies | made with the names and addresses of the old site, unless you switch that off |
| Advanced Custom Fields | groups with their definitions, and values: rows, flexible content, galleries, relations, links, dates and places |
| Languages of Polylang | linked language versions; missing languages are added. WPML leaves its connections out of the export, so read a working site instead |
| Categories, tags and custom taxonomies | the same, with their tree |
| Menus | menus of the same names, with nesting |
| Authors | accounts with the Author role when you ask for them, otherwise your account |
| Comments | the same, with answers |
| Media library | files with titles, alternative texts and captions |
| Custom fields | fields with plain values; values serialized by PHP are left out |
| Yoast SEO, Rank Math, All in One SEO, SEOPress | phrase, title, description, social texts, canonical address, noindex, main category |
| Old addresses | redirects (301) to the new ones; links inside of texts lead straight to the new address. An address already used here is left alone and listed in the report. Links such as `/?p=42` work while the plugin is on |

## What is not moved

- Themes, plugins and their data, such as sent forms or shop orders. Short codes of plugins stay in the text and the report lists them.
- Passwords. An author sets a new one with "forgotten password".
- Widgets and settings, because the export file does not hold them.

If a file could not be downloaded, import the same export file again: the picture is put into the entries that wait for it.

## Large sites

Downloads stop after about three minutes, because hostings cut longer requests off. The report then says how many files wait. Upload the same file again and the import continues; content is brought once all files are there.
