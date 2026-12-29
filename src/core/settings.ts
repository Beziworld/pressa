import { all } from './db.ts';
import { isLanguage } from './i18n.ts';
import { option, type Options } from './options.ts';
import { isPowerful, roles } from './roles.ts';
import { checkPublicFiles } from './public-files.ts';
import { slugify } from './util.ts';

/** Bounds of numeric settings, used by the forms and by everything that writes settings on its own. */
export const RANGES: Partial<Record<keyof Options, [low: number, high: number]>> = {
  posts_per_page: [1, 100],
  feed_items: [1, 100],
  comments_close_days: [0, 3650],
  comments_per_hour: [0, 1000],
  comments_edit_minutes: [0, 1440],
  comments_hide_after: [0, 1000],
  trash_days: [0, 3650],
  mail_log_days: [1, 365],
  spam_days: [1, 365],
  search_days: [1, 3650],
  missing_days: [1, 3650],
  draft_days: [1, 3650],
  revision_days: [0, 3650],
  bots_limit: [0, 100_000],
  contact_days: [0, 3650],
  activity_days: [1, 3650],
  upload_max_mb: [1, 1024],
  image_space_mb: [0, 1_000_000],
  image_max: [0, 12_000],
  mark_size: [5, 100],
  mark_opacity: [5, 100],
  weight_budget: [0, 100_000],
  store_free: [0, 3650],
  package_wait: [0, 90],
  ai_limit: [0, 100_000_000],
};
const DATES = ['full', 'long', 'medium', 'short'];

/** Brings settings to the form the site can work with, and refuses those it cannot. Only the given ones are checked. */
export async function checkSettings(input: Partial<Options>): Promise<Partial<Options>> {
  const data: Record<string, any> = { ...input };
  for (const [name, [low, high]] of Object.entries(RANGES))
    if (name in data) {
      if (!Number.isInteger(data[name])) throw new Error('Ustawienie ma nieprawidłową wartość.');
      data[name] = Math.min(high, Math.max(low, data[name]));
    }
  checkPublicFiles(data);
  if (data.timezone !== undefined)
    try {
      new Intl.DateTimeFormat('en', { timeZone: data.timezone });
    } catch {
      throw new Error('Nieznana strefa czasowa.');
    }
  if (data.date_format !== undefined && !DATES.includes(data.date_format)) throw new Error('Ustawienie ma nieprawidłową wartość.');
  if (
    data.image_sizes !== undefined &&
    !Object.values(data.image_sizes).every((size) => Number.isInteger(size) && Number(size) >= 50 && Number(size) <= 4000)
  )
    throw new Error('Ustawienie ma nieprawidłową wartość.');
  if (data.permalink !== undefined) {
    data.permalink = `/${String(data.permalink)
      .replace(/[^\w%/.-]/g, '')
      .replace(/^\/+|\/+$/g, '')}/`;
    if (!/%(slug|id)%\/$/.test(data.permalink)) throw new Error('Adres wpisu musi kończyć się znacznikiem %slug% albo %id%.');
  }
  if (data.category_base !== undefined || data.tag_base !== undefined) {
    for (const name of ['category_base', 'tag_base'] as const) data[name] = slugify(data[name] ?? option(name));
    if (!data.category_base || !data.tag_base || data.category_base === data.tag_base)
      throw new Error('Adresy kategorii i tagów muszą być różne.');
  }
  if (data.language !== undefined || data.languages !== undefined) {
    data.language ??= option('language');
    if (!isLanguage(data.language)) throw new Error('Nieznany język.');
    // Languages that content uses stay available, so nothing disappears; the previous main one is among them.
    const used = (await all('SELECT DISTINCT language FROM {posts}')).map((row) => (row.language as string) || option('language'));
    data.languages = [...new Set<string>([...(data.languages ?? option('languages')), ...used])].filter(
      (item) => isLanguage(item) && item !== data.language,
    );
  }
  if (data.front_page && data.front_page === (data.posts_page ?? option('posts_page')))
    throw new Error('Strona główna i strona z wpisami muszą być różne.');
  return data as Partial<Options>;
}
/** New accounts get the default role on their own, so it can never open the management of the site. */
export function checkDefaultRole(): void {
  if (!roles()[option('default_role')] || isPowerful(option('default_role')))
    throw new Error('Rola nowych kont nie istnieje albo pozwala zarządzać witryną.');
}
