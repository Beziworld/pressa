# Catalogue of plugins and themes

Every site made with Pressa reads this list. A plugin gets on it by a pull request to `dev`.

## Submit a plugin

1. Publish the file made by `npm run pack` at an `https` address, for example as a file of a GitHub release.
2. Add `catalog/plugins/<slug>.json`:

```json
{
  "url": "https://github.com/me/my-plugin/releases/download/v1.0.0/my-plugin-1.0.0.pressa",
  "key": "39e5 59ec 906d 37e3 091e 128c 23d8 243f"
}
```

`npm run pack` prints the key. For a new version change the address.

Sites wait a few days before they take a new version, three at first, counted from the day this very file came to the list. When a version closes a hole, add its number and nobody waits: `"security": "1.4.2"`. Whoever accepts the pull request checks that this is true.

The check downloads the file, compares its signature with the key, runs the plugin in a closed process and gives marks for security, speed and accessibility. The list shows the marks together with all remarks. A low mark does not keep a plugin out; a signature that does not match does.

## Change of the owner

When a plugin gets a new owner, change `key` and move the old one to `formerKeys` with the link to the place where both sides agreed:

```json
"formerKeys": [{ "key": "39e5 …", "agreed": "https://github.com/me/my-plugin/issues/12" }]
```

Sites do not take the new version until their administrators agree to the new owner.

## Translate a plugin

Add `catalog/translations/<slug>/<language>.json` with texts of the plugin as keys. The author's own files show the full list of keys: copy one from `lang/` of the plugin. Sites get the translations every night, without a new version of the plugin. Texts with HTML are left out.

## Submit a theme

Pack the theme with `npm run pressa theme:pack <folder>` and publish the file at an `https` address. Add `catalog/themes/<slug>.json` with `url` and `key`, the same as for a plugin. The name, description and picture come from the package. How to make one: [Themes installed in the panel](../docs/themes.md#themes-installed-in-the-panel).

A theme with its own templates is a part of a build and cannot be installed this way. For such a theme the file has `name`, `description`, `author` and `homepage`, and the list points to that page.

## Report a bad version

`catalog/bad.json` lists versions nobody should use, because they are harmful or have a serious flaw. The list is part of the signed index:

```json
[{ "slug": "my-plugin", "versions": "<1.4.2", "reason": { "en": "Anybody could read messages from the form.", "pl": "Każdy mógł przeczytać wiadomości z formularza." }, "url": "https://github.com/me/my-plugin/security/advisories/1" }]
```

Add `key` when only the package of one author is meant. Sites with packaged plugins read the list every night. They refuse to install such a version, tell the owner once in the panel and by mail, and show the reason on the Plugins screen. They send nothing about themselves and change nothing without a question.

## Your own catalogue

An agency can keep a list of its own. Put submissions in `catalog/plugins`, run `node scripts/catalog.ts`, publish the folder at any `https` address and enter the address of `index.json` on the screen **Plugins, Add a plugin**. Only the public catalogue needs a signature of Pressa; packages are signed by their authors everywhere.
