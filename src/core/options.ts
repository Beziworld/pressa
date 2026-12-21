import { doAction } from './hooks.ts';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { all, dataDir, json, upsert } from './db.ts';
import type { Role } from './roles.ts';
import type { ContentType, Taxonomy } from './types.ts';

export interface WidgetInstance { type: string; settings: Record<string, any> }

export const DEFAULTS = {
  site_title: 'Pressa', tagline: 'Nowa strona na Pressie', admin_email: '', language: 'pl', languages: [] as string[], timezone: 'Europe/Warsaw', date_format: 'long',
  site_icon: null as number | null, front_page: null as number | null, posts_page: null as number | null,
  posts_per_page: 10, feed_items: 10, discourage_search: false,
  permalink: '/%slug%/', category_base: 'kategoria', tag_base: 'tag',
  comments_enabled: true, comments_moderation: true, comments_notify: true, comments_close_days: 0,
  image_sizes: { thumbnail: 320, medium: 768, large: 1280 } as Record<string, number>, upload_max_mb: 25,
  activity_days: 90, site_url: '', api_rest: true, api_graphql: true, api_mcp: true, auto_update: false, maintenance: false, maintenance_text: '', schedule_off: [] as string[],
  roles: {} as Record<string, Role>,
  registration_open: false, default_role: 'subscriber', two_factor_roles: [] as string[],
  theme: 'one', active_plugins: ['fields', 'seo', 'smtp', 'forms', 'redirects', 'limit-login'] as string[],
  menu_locations: {} as Record<string, number>, widgets: {} as Record<string, WidgetInstance[]>,
  content_types: [] as ContentType[], taxonomies: [] as Taxonomy[],
};
export type Options = typeof DEFAULTS;

const store = globalThis as unknown as { __pressaOptions?: Map<string, unknown> };
const cache = (): Map<string, unknown> => (store.__pressaOptions ??= new Map());

/** Reads every option once per request, so several processes see each other's changes. */
export async function loadOptions(): Promise<void> {
  store.__pressaOptions = new Map((await all('SELECT name, value FROM {options}')).map((row) => [row.name as string, json<unknown>(row.value, null)]));
}
export const resetOptions = (): void => { store.__pressaOptions = undefined; };

export function option<K extends keyof Options>(name: K): Options[K];
export function option<T = any>(name: string, fallback: T): T;
export function option(name: string, fallback?: unknown): unknown {
  return cache().has(name) ? cache().get(name) : (fallback ?? (DEFAULTS as Record<string, unknown>)[name]);
}
export async function setOption(name: string, value: unknown): Promise<void> {
  await upsert('options', ['name'], { name, value: JSON.stringify(value ?? null) });
  cache().set(name, value ?? null);
  await doAction('option.saved', name, value);
}

export function encryptionKey(): Buffer {
  let secret = process.env.APP_KEY || '';
  if (!secret) {
    const file = path.join(dataDir(), '.key');
    if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
    secret = readFileSync(file, 'utf8').trim();
  }
  return createHash('sha256').update(secret).digest();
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
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
