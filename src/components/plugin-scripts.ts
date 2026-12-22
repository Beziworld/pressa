/**
 * Scripts of plugins for visitors. A plugin keeps one in `client.ts` next to `plugin.ts`, and a
 * page downloads it only when it holds an element marked with `data-plugin="slug"`.
 */
const scripts = import.meta.glob('/plugins/*/client.ts');
for (const [file, load] of Object.entries(scripts)) if (document.querySelector(`[data-plugin="${file.split('/')[2]}"]`)) void load();
