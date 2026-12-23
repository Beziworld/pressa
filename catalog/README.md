# Plugin catalogue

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

Themes are part of the build, so the list only points to them. Add `catalog/themes/<slug>.json` with `name`, `description`, `author` and `homepage`.

## Your own catalogue

An agency can keep a list of its own. Put submissions in `catalog/plugins`, run `node scripts/catalog.ts`, publish the folder at any `https` address and enter the address of `index.json` on the screen **Plugins, Add a plugin**. Only the public catalogue needs a signature of Pressa; packages are signed by their authors everywhere.
