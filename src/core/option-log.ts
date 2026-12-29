import { all, get, insert, json, now, run, type Row } from './db.ts';
import { addAction } from './hooks.ts';
import { t } from './i18n.ts';
import { DEFAULTS, dropOption, option, setOption } from './options.ts';
import { currentVisit } from './visit.ts';

/** The history of settings: who changed what, with a way back for each change. */
const STATE =
  /_(state|seen|last|at|count|sums|hash|version|told|wanted|mark|marks|cache|hits|run|runs|done|offer|tie|met|server|place)$|^(content_version|update_|updates|vitals|bots_|move_|packages|packaged_themes|before_theme|own_theme_key|plugin_trials|samples|site_started|cloned_at|customize_|prefs_|test_copy|deploy|push_keys|pc_salt|facts_|search_index|schedule|setup_|expiry|integrity|shield_since|when_|backup_|hub_|environment|weight|slow|memory|webhook_inboxes$|restored_at$)/;
/** Settings people choose, and not what the site notes for itself while it works. */
export const isSetting = (name: string): boolean => !STATE.test(name);
const LONGEST = 400_000;
const store = globalThis as unknown as { __pressaOptionLog?: boolean };
export function watchOptions(): void {
  if (store.__pressaOptionLog) return;
  store.__pressaOptionLog = true;
  addAction(
    'option.saved',
    async (name, value, before) => {
      if (!isSetting(name)) return;
      const [was, is] = [before === undefined ? null : JSON.stringify(before), JSON.stringify(value ?? null)];
      // A form that saves what was only assumed before changes nothing.
      if (
        was === is ||
        (before === undefined && is === JSON.stringify((DEFAULTS as Record<string, unknown>)[name] ?? null)) ||
        (was?.length ?? 0) + is.length > LONGEST
      )
        return;
      await insert('option_log', {
        name,
        before_value: was,
        after_value: is,
        user_id: currentVisit()?.user?.id || null,
        created_at: now(),
      });
    },
    5,
    'option-log',
  );
}
export interface OptionChange {
  id: number;
  name: string;
  author: string;
  at: string;
  parts: { path: string; before: string; after: string }[];
  current: boolean;
}
const shown = (value: unknown): string =>
  value === undefined
    ? t('(domyślne)')
    : typeof value === 'string'
      ? value.startsWith('enc:')
        ? '••••••'
        : value
      : value === null
        ? t('(puste)')
        : typeof value === 'boolean'
          ? value
            ? t('tak')
            : t('nie')
          : Array.isArray(value) && value.every((item) => ['string', 'number'].includes(typeof item))
            ? value.join(', ')
            : JSON.stringify(value).replace(/"enc:[^"]*"/g, '"••••••"');
/** The places in which two values differ, down to single fields. */
export function partsOf(before: unknown, after: unknown, path = ''): { path: string; before: string; after: string }[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
  if (plain(before) && plain(after))
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
      partsOf(before[key], after[key], path ? `${path}.${key}` : key),
    );
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length)
    return before.flatMap((item, index) => partsOf(item, after[index], `${path}[${index + 1}]`));
  return [{ path, before: shown(before).slice(0, 300), after: shown(after).slice(0, 300) }];
}
const read = (value: unknown): unknown => (value === null || value === undefined ? undefined : json<unknown>(value as string, null));
export async function optionChanges({ name = '', page = 1, size = 40 }: { name?: string; page?: number; size?: number } = {}): Promise<
  OptionChange[]
> {
  const rows = await all(
    `SELECT l.*, COALESCE(u.name, '') AS author FROM {option_log} l LEFT JOIN {users} u ON u.id = l.user_id ${name ? 'WHERE l.name = ?' : ''} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
    ...(name ? [name] : []),
    size,
    (page - 1) * size,
  );
  return rows.map((row: Row) => ({
    id: Number(row.id),
    name: row.name,
    author: row.author,
    at: row.created_at,
    parts: partsOf(read(row.before_value), read(row.after_value)),
    current: JSON.stringify(option(row.name, null)) === JSON.stringify(read(row.after_value) ?? null),
  }));
}
/** Takes a change back. Fields changed later in the same settings stay as they are now. */
export async function undoOption(id: number): Promise<string> {
  const row = await get('SELECT * FROM {option_log} WHERE id = ?', id);
  if (!row) throw new Error('Nie ma już tego wpisu.');
  const [before, after, now_] = [read(row.before_value), read(row.after_value), option<unknown>(row.name, null)];
  const value = undone(before, after, now_);
  if (value === undefined) await dropOption(row.name);
  else await setOption(row.name, value);
  return row.name;
}
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export function undone(before: unknown, after: unknown, present: unknown): unknown {
  if (!plain(before) || !plain(after) || !plain(present)) return before;
  const result: Record<string, unknown> = { ...present };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    const value =
      plain(before[key]) && plain(after[key]) && plain(present[key]) ? undone(before[key], after[key], present[key]) : before[key];
    if (value === undefined) delete result[key];
    else result[key] = value;
  }
  return result;
}
/** Removes changes older than a year, and those of addresses for messages, which hold data of people from the last message. */
export const pruneOptionLog = async (): Promise<number> =>
  (await run("DELETE FROM {option_log} WHERE created_at < ? OR name = 'webhook_inboxes'", new Date(Date.now() - 365 * 864e5).toISOString()))
    .changes;
/** A setting in words of the panel, as far as its name says it. */
export function nameOfOption(name: string): string {
  if (name.startsWith('plugin_')) return t('Wtyczka: {name}', { name: name.slice(7) });
  if (name.startsWith('theme_')) return t('Motyw: {name}', { name: name.slice(6) });
  if (name.startsWith('strings_')) return t('Teksty: {name}', { name: name.slice(8) });
  return (
    (
      {
        seo: 'SEO',
        roles: t('Role i uprawnienia'),
        active_plugins: t('Włączone wtyczki'),
        menu_locations: t('Miejsca menu'),
        widgets: t('Widgety'),
        content_types: t('Typy treści'),
        taxonomies: t('Taksonomie'),
        theme: t('Motyw'),
      } as Record<string, string>
    )[name] ?? name
  );
}
