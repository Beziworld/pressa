import { all, get, json } from './db.ts';
import { entryFields } from './entry-fields.ts';
import type { Field } from './fields.ts';
import { t } from './i18n.ts';
import { MEDIA_SORTS, mediaFilter, type Media, type MediaQuery } from './media.ts';
import { option, optionNames } from './options.ts';
import { findPlugin, settingsFields } from './plugins.ts';
import { relink } from './references.ts';
import { seoFieldList } from './seo/settings.ts';
import { findTheme, optionFields } from './themes.ts';
import { blocks } from './transfer.ts';
import { widgetFields } from './widgets.ts';

/** A place that shows a file: an entry, a term, an account or a part of the settings. */
export interface Use {
  label: string;
  url: string;
  detail: string;
}
type Row = Record<string, any>;
const ADDRESS = /\/uploads\/([\w./-]+)/g;
const BATCH = 500;

/**
 * Where files of the library are used. Files are looked for by their address in texts and by
 * their number in declared fields. With `only` the search covers one file.
 */
export async function mediaUses(only?: Media): Promise<Map<number, Use[]>> {
  const ids = new Map(
    (only ? [only] : await all<Pick<Media, 'id' | 'file'>>('SELECT id, file FROM {media}')).map((item) => [item.file, Number(item.id)]),
  );
  const known = new Set(ids.values());
  const found = new Map<number, Use[]>();
  const add = (id: number | undefined, use: Use): void => {
    if (id === undefined || !known.has(id)) return;
    const list = found.get(id) ?? [];
    if (!list.some((item) => item.url === use.url && item.detail === use.detail)) found.set(id, [...list, use]);
  };
  const read = (text: unknown, use: Use): void => {
    for (const [, file] of String(text ?? '').matchAll(ADDRESS)) add(ids.get(file), use);
  };
  const fields = (list: Field[], values: Row, use: Use): Promise<Row> =>
    relink(list, values, (kind, id) => {
      if (kind === 'media') add(id, use);
      return id;
    });

  for (let last = 0; ;) {
    const posts = await all<Row>(
      'SELECT id, type, title, template, featured_id, excerpt, content, working FROM {posts} WHERE id > ? ORDER BY id LIMIT ?',
      last,
      BATCH,
    );
    if (!posts.length) break;
    const metas = new Map<number, Row>();
    for (const row of await all<Row>(
      "SELECT post_id, name, value FROM {post_meta} WHERE post_id > ? AND post_id <= ? AND name NOT IN ('_checklist', '_synced', '_old_slugs')",
      last,
      posts.at(-1)!.id,
    ))
      metas.set(Number(row.post_id), { ...metas.get(Number(row.post_id)), [row.name]: json(row.value, null) });
    for (const post of posts) {
      const place = { label: post.title || t('(bez tytułu)'), url: `/admin/content/${post.type}/${post.id}` };
      const inText = { ...place, detail: t('Treść') };
      add(Number(post.featured_id) || undefined, { ...place, detail: t('Obraz wyróżniający') });
      for (const text of [post.content, post.excerpt, post.working]) read(text, inText);
      if (post.content.includes('data-block')) await blocks(post.content, (list, values) => fields(list, values, inText));
      const meta = metas.get(Number(post.id));
      if (!meta) continue;
      const use = { ...place, detail: t('Pola własne') };
      read(JSON.stringify(meta), use);
      await fields(await entryFields(post.type, Number(post.id), post.template ?? ''), meta, use);
    }
    last = Number(posts.at(-1)!.id);
  }
  // Changes that wait for their day, and texts somebody has not saved yet.
  for (const row of await all<Row>('SELECT p.id, p.type, p.title, c.data FROM {planned_changes} c JOIN {posts} p ON p.id = c.post_id')) {
    const use = { label: row.title || t('(bez tytułu)'), url: `/admin/content/${row.type}/${row.id}`, detail: t('Zaplanowane zmiany') };
    const { input = {} } = json<{ input?: Row }>(row.data, {});
    read(row.data, use);
    add(Number(input.featured_id) || undefined, use);
    if (input.meta) await fields(await entryFields(row.type, Number(row.id), input.template ?? ''), input.meta, use);
  }
  for (const row of await all<Row>('SELECT d.data, p.id, p.type, p.title FROM {drafts} d JOIN {posts} p ON p.id = d.post_id'))
    read(row.data, {
      label: row.title || t('(bez tytułu)'),
      url: `/admin/content/${row.type}/${row.id}`,
      detail: t('Niezapisana kopia robocza'),
    });
  for (const term of await all<Row>('SELECT id, taxonomy, name, description, seo FROM {terms}')) {
    const use = { label: term.name, url: `/admin/terms/${term.taxonomy}?edit=${term.id}`, detail: t('Kategoria lub tag') };
    for (const text of [term.description, term.seo]) read(text, use);
  }
  for (const user of await all<Row>('SELECT id, name, avatar_id, bio FROM {users}'))
    add(Number(user.avatar_id) || undefined, { label: user.name, url: `/admin/users/${user.id}`, detail: t('Zdjęcie konta') });
  for (const menu of await all<Row>('SELECT id, name, items FROM {menus}'))
    read(menu.items, { label: menu.name, url: `/admin/menus?id=${menu.id}`, detail: t('Menu') });

  for (const media of await all<Row>('SELECT id, name, title, dark_id FROM {media} WHERE dark_id IS NOT NULL AND trashed_at IS NULL'))
    add(Number(media.dark_id), { label: media.title || media.name, url: `/admin/media/${media.id}`, detail: t('Wersja na ciemne tło') });

  const settings = (detail: string, label: string, url: string): Use => ({ label, url, detail });
  add(Number(option('site_icon')) || undefined, settings(t('Ustawienia'), t('Ikona witryny'), '/admin/settings/general'));
  await fields(seoFieldList(), option('seo'), settings(t('Ustawienia'), 'SEO', '/admin/seo/settings'));
  for (const list of Object.values(option('widgets')))
    for (const item of list) await fields(widgetFields(item.type), item.settings, settings(t('Wygląd'), t('Widgety'), '/admin/widgets'));
  for (const name of optionNames()) {
    const value = option<any>(name, null);
    const theme = name.startsWith('theme_') ? findTheme(name.slice(6)) : undefined;
    const plugin = name.startsWith('plugin_') ? findPlugin(name.slice(7)) : undefined;
    const use = theme
      ? settings(t('Motyw'), theme.name, `/admin/customize?theme=${theme.slug}`)
      : plugin
        ? settings(t('Wtyczka'), t(plugin.name), `/admin/plugins/${plugin.slug}`)
        : settings(
            t('Ustawienia'),
            name === 'widgets' ? t('Widgety') : name,
            name === 'widgets' ? '/admin/widgets' : '/admin/settings/general',
          );
    read(JSON.stringify(value), use);
    if (theme && value) await fields(optionFields(theme), value, use);
    if (plugin && value) await fields(settingsFields(plugin), value, use);
  }
  return found;
}
export const usesOf = async (media: Media): Promise<Use[]> => (await mediaUses(media)).get(media.id) ?? [];
/** Files outside of the trash that nothing shows. */
export async function unusedMedia(query: MediaQuery = {}): Promise<{
  items: Media[];
  pages: number;
  total: number;
}> {
  const { sort = 'new', page = 1, perPage = 40 } = query;
  const used = await mediaUses();
  const [match, params] = mediaFilter(query);
  const ids = (
    await all<{ id: number }>(`SELECT id FROM {media} WHERE trashed_at IS NULL AND ${match} ORDER BY ${MEDIA_SORTS[sort]}`, ...params)
  )
    .map((row) => Number(row.id))
    .filter((id) => !used.has(id));
  const items = await Promise.all(
    ids.slice((page - 1) * perPage, page * perPage).map((id) => get<Media>('SELECT * FROM {media} WHERE id = ?', id)),
  );
  return { items: items.filter((item) => !!item), pages: Math.ceil(ids.length / perPage), total: ids.length };
}
