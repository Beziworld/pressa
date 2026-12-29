import { createHash } from 'node:crypto';
import { t } from './i18n.ts';
import { option, setOption } from './options.ts';
import { can, type User } from './users.ts';

/**
 * A message of a plugin to the people who run the site. It is plain text with at most one link,
 * and the link leads to a screen of the same plugin, so the panel never turns into a billboard.
 */
export interface PluginNotice {
  type: 'error' | 'warning' | 'success' | 'info';
  /** Give the text of the source with `{name}` in place of what changes, so that each reader sees it in their own language. */
  text: string;
  /** What stands in place of `{name}`. Marks of HTML and addresses are taken out, and long values are cut. */
  values?: Record<string, string | number>;
  /** `screen` is the slug of an own screen, or `settings`. */
  link?: { screen: string; label: string };
}
export interface ShownNotice {
  plugin: string;
  key: string;
  type: PluginNotice['type'];
  text: string;
  url: string;
  label: string;
}
const TYPES = ['error', 'warning', 'success', 'info'];
const LONGEST = 200;
const LONGEST_VALUE = 160;

const store = globalThis as unknown as { __pressaNotices?: Map<string, PluginNotice> };
const notices = (): Map<string, PluginNotice> => (store.__pressaNotices ??= new Map());
const plain = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && !!value.trim() && value.length <= limit && !/[<>]|https?:\/\/|www\./i.test(value);

/** Values come from outside, for example from the answer of a mail server, and must never stop the plugin. */
const tidy = (values: PluginNotice['values'] = {}): Record<string, string | number> =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => {
      if (typeof value === 'number') return [name, value];
      const text = String(value)
        .replace(/(https?:\/\/|www\.)\S*/gi, '')
        .replace(/[<>\s]+/g, ' ')
        .trim();
      return [name, text.length > LONGEST_VALUE ? `${text.slice(0, LONGEST_VALUE)}...` : text];
    }),
  );

/** Each plugin has one notice at a time; a new one takes the place of the previous one, and null removes it. */
export function setNotice(plugin: string, notice: PluginNotice | null): void {
  if (!notice) {
    notices().delete(plugin);
    return;
  }
  if (!TYPES.includes(notice.type)) throw new Error(`Notice of ${plugin}: the type must be one of ${TYPES.join(', ')}.`);
  if (!plain(notice.text, LONGEST))
    throw new Error(`Notice of ${plugin}: the text must be plain, without HTML and addresses, up to ${LONGEST} characters.`);
  if (notice.link && (!/^[a-z][a-z0-9-]*$/.test(notice.link.screen) || !plain(notice.link.label, 40)))
    throw new Error(`Notice of ${plugin}: the link must name an own screen and have a short plain label.`);
  notices().set(plugin, {
    type: notice.type,
    text: notice.text.trim(),
    ...(notice.values ? { values: tidy(notice.values) } : {}),
    link: notice.link && { screen: notice.link.screen, label: notice.link.label.trim() },
  });
}

const dismissed = (user: User): Record<string, string> => option(`notices_off_${user.id}`, {});
/** Notices for an account that manages plugins, without those it has closed. A changed text counts as a new notice. */
export function noticesFor(user: User): ShownNotice[] {
  if (!can(user, 'manage_plugins')) return [];
  return [...notices()]
    .map(([plugin, { type, text, values, link }]) => ({
      plugin,
      type,
      text: t(text, values),
      key: createHash('sha256')
        .update(`${type}:${text}${values ? JSON.stringify(values) : ''}`)
        .digest('hex')
        .slice(0, 16),
      url: link ? (link.screen === 'settings' ? `/admin/plugins/${plugin}` : `/admin/x/${plugin}/${link.screen}`) : '',
      label: link ? t(link.label) : '',
    }))
    .filter((notice) => dismissed(user)[notice.plugin] !== notice.key);
}
export async function dismissNotice(user: User, plugin: string): Promise<void> {
  const notice = noticesFor(user).find((item) => item.plugin === plugin);
  if (notice) await setOption(`notices_off_${user.id}`, { ...dismissed(user), [plugin]: notice.key });
}
