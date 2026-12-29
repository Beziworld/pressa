import { doAction } from './hooks.ts';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { all, dataDir, json, now, run, upsert, withPatience } from './db.ts';
import { secretIn } from './whole-file.ts';
import type { Role } from './roles.ts';
import type { ContentType, Taxonomy } from './types.ts';

export interface WidgetInstance {
  type: string;
  settings: Record<string, any>;
}

export const DEFAULTS = {
  site_title: 'Pressa',
  tagline: 'Nowa strona na Pressie',
  admin_email: '',
  language: 'pl',
  languages: [] as string[],
  language_fallback: '',
  language_domains: {} as Record<string, string>,
  ai_glossary: [] as { term: string; language: string; translation: string }[],
  timezone: 'Europe/Warsaw',
  date_format: 'long',
  site_icon: null as number | null,
  front_page: null as number | null,
  posts_page: null as number | null,
  posts_per_page: 10,
  search_fields: '',
  /** Words that mean the same, one group in a line. */ search_synonyms: '',
  search_filters: '',
  search_suggest: true,
  search_pins: [] as { query: string; post: number | null }[],
  feed_items: 10,
  discourage_search: false,
  permalink: '/%slug%/',
  category_base: 'kategoria',
  tag_base: 'tag',
  /** Whether bases of types from plugins follow the language, as in /product/; `en` gives English ones to languages without their own. */ native_slugs:
    false as boolean | 'en',
  comments_enabled: true,
  comments_moderation: true,
  comments_notify: true,
  comments_close_days: 0,
  comments_per_hour: 10,
  comments_blocked: '',
  spelling_url: '',
  update_return: true,
  /** Whether a model looks at comments: '' for no, `hint` for a remark, `hold` for hiding until a person decides. */ comments_ai: '' as
    '' | 'hint' | 'hold',
  spam_guard: 'auto',
  spam_days: 30,
  spam_akismet: '',
  spam_turnstile_key: '',
  spam_turnstile_secret: '',
  image_sizes: { thumbnail: 320, medium: 768, large: 1280 } as Record<string, number>,
  live_people_max: 20,
  shield_probe: 'block' as 'off' | 'trial' | 'block',
  shield_flood: 'trial' as 'off' | 'trial' | 'block',
  shield_limit: 240,
  shield_minutes: 60,
  shield_banned: '',
  shield_trusted: '',
  shield_since: {} as Record<string, string>,
  upload_max_mb: 25,
  media_store: '',
  store_endpoint: '',
  store_region: '',
  store_bucket: '',
  store_key: '',
  store_secret: '',
  store_folder: 'media',
  store_free: 0,
  strip_place: true,
  image_format: 'auto' as 'auto' | 'webp',
  image_soft: true,
  image_ready: true,
  image_space_mb: 2048,
  image_max: 2560,
  image_look: '',
  mark_image: null as number | null,
  mark_place: 'br',
  mark_size: 20,
  mark_opacity: 60,
  mark_folders: [] as string[],
  frames_later: true,
  weight_budget: 1500,
  quiet_hour: '',
  panel_addresses: '',
  safe_mode: false,
  update_days: ['1', '2', '3', '4', '5'],
  update_hour: 4,
  update_skipped: '',
  device_alerts: true,
  leak_check: false,
  activity_days: 90,
  front_preview: '',
  geo_service: '',
  trash_days: 30,
  mail_log_days: 30,
  search_days: 180,
  missing_days: 30,
  draft_days: 90,
  revision_days: 0,
  contact_days: 0,
  mail_logo: null as number | null,
  mail_footer: '',
  watch_domain: false,
  calm: false,
  sso_only: false,
  scim_domains: '',
  scim_groups: '',
  scim_role: 'subscriber',
  role_rules: [] as import('./users.ts').RoleRule[],
  activity_url: '',
  activity_secret: '',
  comments_members: false,
  comments_edit_minutes: 10,
  comments_hide_after: 3,
  reactions: [] as string[],
  ai_off: false,
  ai_label: true,
  bots_search: true,
  bots_training: true,
  bots_assistants: true,
  bots_limit: 120,
  /** Whether an assistant in the browser of a visitor may search the site. */ web_tools: true,
  ads_txt: '',
  security_contact: '',
  security_expires: '',
  security_policy: '',
  security_thanks: '',
  security_key: '',
  ai_provider: '',
  ai_key: '',
  ai_model: '',
  ai_url: '',
  ai_limit: 200_000,
  environment: 'production' as 'production' | 'test',
  site_url: '',
  api_rest: true,
  api_graphql: true,
  api_mcp: true,
  cache_pages: true,
  /** Whether the web server keeps pages; it works only together with the rules in .htaccess. */ litespeed: false,
  cloudflare: '',
  /** Version of the application that made the kept pages. */ cache_made_by: '',
  cache_exact: true,
  cache_warm: true,
  /** Browsers fetch a ready page when somebody is about to press its link. */ links_ahead: true,
  cache_skip_paths: '',
  cache_skip_cookies: '',
  cache_params: '',
  edge: '',
  edge_zone: '',
  edge_token: '',
  edge_url: '',
  vitals: true,
  auto_update: false,
  update_tests: false,
  update_declined: '',
  publish_mail: true,
  publish_chat: '',
  maintenance: false,
  maintenance_text: '',
  read_only: false,
  read_only_note: '',
  read_only_until: '',
  read_only_over: '',
  schedule_off: [] as string[],
  approvals: [] as { type: string; steps: { role: string }[] }[],
  layout_lock: [] as string[],
  panel_name: '',
  panel_logo: null as number | null,
  panel_color: '',
  panel_help: '',
  guides: [] as { screen: string; title: string; text: string; video: string }[],
  report_to: '',
  report_text: '',
  scripts_guard: false,
  /** Scripts written into a page run only when the site itself has printed them. */
  scripts_own: false,
  /** Packaged plugins run only when the system itself closes them in. */
  packages_closed: false,
  /** Days a new version of a plugin or a theme from a package waits before it is offered. */ package_wait: 3,
  /** The rule is only tried: browsers report what it would stop. */
  scripts_watch: false,
  /** Screens of the panel where a plugin runs scripts of its own. */
  panel_stopped: [] as string[],
  roles: {} as Record<string, Role>,
  seo: {} as Record<string, any>,
  registration_open: false,
  registration_confirm: false,
  default_role: 'subscriber',
  two_factor_roles: [] as string[],
  theme: 'one',
  active_plugins: ['fields', 'smtp', 'forms', 'limit-login', 'backup'] as string[],
  menu_locations: {} as Record<string, number>,
  widgets: {} as Record<string, WidgetInstance[]>,
  checklist: [] as { text: string; type: string; required: boolean }[],
  content_types: [] as ContentType[],
  taxonomies: [] as Taxonomy[],
};
export type Options = typeof DEFAULTS;

const store = globalThis as unknown as { __pressaOptions?: Map<string, unknown> };
const cache = (): Map<string, unknown> => (store.__pressaOptions ??= new Map());

const kindOf = (value: unknown): string =>
  Array.isArray(value) ? 'list' : value === null || value === undefined ? 'nothing' : typeof value;
/**
 * Whether a stored value has the shape the application counts on. One that was damaged, or written
 * by hand, gives way to the initial value, so a single bad row never closes the whole site.
 */
export function isSound(name: string, value: unknown): boolean {
  const known = Object.hasOwn(DEFAULTS, name)
    ? kindOf((DEFAULTS as Record<string, unknown>)[name])
    : /^(plugin|theme|strings)_[\w-]+$/.test(name)
      ? 'settings'
      : '';
  if (known === 'settings') return kindOf(value) === 'object';
  // A value that begins as nothing may become anything, and single values are checked where they are used.
  return !['list', 'object'].includes(known) || kindOf(value) === known;
}
const told = new Set<string>();
/** The list of settings is short, so a database that takes longer has gone silent. */
const PATIENCE = 8000;
/** Reads every option once per request, so several processes see each other's changes. */
export async function loadOptions(): Promise<void> {
  store.__pressaOptions = new Map(
    (await withPatience(PATIENCE, () => all('SELECT name, value FROM {options}'))).flatMap((row): [string, unknown][] => {
      const [name, value] = [row.name as string, json<unknown>(row.value, null)];
      if (isSound(name, value))
        return [[name, name === 'active_plugins' ? (value as unknown[]).filter((item) => typeof item === 'string') : value]];
      if (!told.has(name)) {
        told.add(name);
        console.error(`[options] The setting ${name} is damaged, so its initial value is used`);
      }
      return [];
    }),
  );
}
export const resetOptions = (): void => {
  store.__pressaOptions = undefined;
};

export function option<K extends keyof Options>(name: K): Options[K];
export function option<T = any>(name: string, fallback: T): T;
export function option(name: string, fallback?: unknown): unknown {
  return cache().has(name) ? cache().get(name) : (fallback ?? (DEFAULTS as Record<string, unknown>)[name]);
}
/** Every stored option whose name begins like this. The map of the request is passed along, so a caller can remember what it has worked out from it. */
export const optionMap = (): ReadonlyMap<string, unknown> => cache();
/** Puts a value into the memory of this process alone; other processes read it with their next request. */
export const rememberOption = (name: string, value: unknown): void => {
  if (value === undefined) cache().delete(name);
  else cache().set(name, value);
};
export const optionNames = (): string[] => [...cache().keys()];
export async function setOption(name: string, value: unknown): Promise<void> {
  const before = cache().get(name);
  await upsert('options', ['name'], { name, value: JSON.stringify(value ?? null) });
  cache().set(name, value ?? null);
  await doAction('option.saved', name, value, before);
}
/** Goes back to the value the application begins with. */
export async function dropOption(name: string): Promise<void> {
  const before = cache().get(name);
  await run('DELETE FROM {options} WHERE name = ?', name);
  cache().delete(name);
  await doAction('option.saved', name, null, before);
}

/**
 * Without plugins and with the theme that comes with Pressa, so that the owner can get in and switch off what broke the site.
 * The variable of the server works also when nobody can reach the panel.
 */
export const isSafe = (): boolean => process.env.PRESSA_SAFE === '1' || option('safe_mode');
/** Whether this is a copy for trying things out, which hides from search engines and does not write to customers. */
export const isTest = (): boolean => option('environment') === 'test';
/**
 * Turns this installation into a copy for tests: messages that waited for sending, keys of outside
 * applications stay with the original. `since` is the moment the data was taken from it.
 */
export async function markAsTest(url = '', since = now()): Promise<void> {
  await run('DELETE FROM {mail_log}');
  await run('DELETE FROM {api_tokens}');
  await run('DELETE FROM {share_links}');
  // The panel that looks after the original must not take a copy for it.
  await setOption('hub_tie', '');
  await setOption('environment', 'test');
  await setOption('cloned_at', since);
  if (url) await setOption('site_url', url.replace(/\/+$/, ''));
}
/** Address of the site without a trailing slash. SITE_URL wins over the address saved by the installer. */
export const siteAddress = (): string => (process.env.SITE_URL || option('site_url') || 'http://localhost:4321').replace(/\/+$/, '');

export function encryptionKey(): Buffer {
  return createHash('sha256')
    .update(process.env.APP_KEY || secretIn(path.join(dataDir(), '.key')))
    .digest();
}
/**
 * Key of this installation alone. It is not a part of backups and copies, so whoever has a test
 * copy cannot sign commands for the live site.
 */
export function instanceKey(): Buffer {
  return createHash('sha256')
    .update(secretIn(path.join(dataDir(), '.instance')))
    .digest();
}
export function encrypt(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `enc:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}
/** Returns an empty string when the value was encrypted with another key. */
export function decrypt(value: string): string {
  if (!value?.startsWith('enc:')) return '';
  try {
    const raw = Buffer.from(value.slice(4), 'base64');
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
