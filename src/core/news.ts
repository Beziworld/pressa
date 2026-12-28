import { isWriter } from './access.ts';
import { all, count, get, insert, now, run } from './db.ts';
import { labels, t, withLanguage, isLanguage, mainLanguage } from './i18n.ts';
import { option, setOption } from './options.ts';
import { findPlugin } from './plugins.ts';
import { siteUrl } from './render.ts';
import type { User } from './users.ts';
import { escapeHtml } from './util.ts';
import type { Message } from './mail.ts';

/**
 * One place for everything the site says to people who work on it. Each message waits here,
 * whether or not e-mail works, and each person decides what else happens with it: a letter at
 * once, one letter a day, or nothing more.
 */
export type Way = 'mail' | 'daily' | 'panel';
export interface News {
  id: number;
  user_id: number;
  topic: string;
  title: string;
  body: string;
  url: string;
  way: Way;
  read_at: string | null;
  created_at: string;
}
export const WAYS: Record<Way, string> = labels({ mail: 'Od razu e-mailem', daily: 'Raz dziennie w jednym liście', panel: 'Tylko tutaj' });
/** Kinds of messages everybody has. Plugins speak under their own names. */
export const TOPICS: Record<string, string> = labels({
  content: 'Treści i dokumenty',
  comments: 'Komentarze',
  system: 'Stan strony',
  other: 'Pozostałe wtyczki',
});
export const topicName = (topic: string): string => {
  const plugin = TOPICS[topic] ? null : findPlugin(topic);
  return TOPICS[topic] ? t(TOPICS[topic]) : plugin ? t(plugin.name) : topic;
};
export const waysOf = (user: number): Record<string, Way> => option<Record<string, Way>>(`prefs_news_${user}`, {}) ?? {};
export const wayFor = (user: number, topic: string): Way => {
  const ways = waysOf(user);
  return ways[topic] ?? (TOPICS[topic] ? undefined : ways.other) ?? 'mail';
};
export const saveWays = (user: number, input: Record<string, unknown>): Promise<void> =>
  setOption(
    `prefs_news_${user}`,
    Object.fromEntries(
      Object.entries(input).filter(([topic, way]) => /^[a-z][a-z0-9-]{0,40}$/.test(topic) && Object.hasOwn(WAYS, String(way))),
    ),
  );

const LONGEST = 2000;
const plain = (html: string): string =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|li|h\d|tr|div)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
/** The screen of the panel a message leads to. */
function linkIn(html: string): string {
  const found = [...html.matchAll(/href="([^"]+)"/g)]
    .map((match) => match[1].replace(/&amp;/g, '&'))
    .find((url) => url.startsWith(siteUrl('/admin')));
  return found ? found.slice(siteUrl('').replace(/\/$/, '').length) : '';
}
const topicOf = (url: string): string =>
  /^\/admin\/x\/([a-z0-9-]+)/.exec(url)?.[1] ??
  (/^\/admin\/comments/.test(url) ? 'comments' : /^\/admin\/(content|docs|ask|versions|approvals|beside)/.test(url) ? 'content' : 'system');

/**
 * Puts a message for the team into the list. Answers whether it should also go by e-mail. Letters
 * to customers and those with a way into an account are none of its business.
 */
export async function noteNews(message: Pick<Message, 'to' | 'subject' | 'html' | 'topic' | 'private'>): Promise<boolean> {
  if (message.private) return true;
  const url = linkIn(message.html);
  if (!url && !message.topic) return true;
  const address = message.to.trim().toLowerCase();
  const people = (await all<User>('SELECT * FROM {users} WHERE LOWER(email) = ?', address)).filter(isWriter);
  // The address of the site often belongs to nobody in person, and then its letters are for all administrators.
  const shared = !people.length && address === String(option('admin_email')).toLowerCase();
  if (shared) people.push(...(await all<User>("SELECT * FROM {users} WHERE role = 'administrator'")));
  if (!people.length) return true;
  const topic = message.topic || topicOf(url);
  let mail = shared;
  for (const person of people) {
    const way = wayFor(person.id, topic);
    if (way === 'mail') mail = true;
    await insert('news', {
      user_id: person.id,
      topic,
      title: message.subject.slice(0, 300),
      body: plain(message.html).slice(0, LONGEST),
      url: url.slice(0, 500),
      way: shared && way === 'daily' ? 'panel' : way,
      read_at: null,
      created_at: now(),
    });
  }
  return mail;
}
export const unreadNews = (user: number): Promise<number> =>
  count('SELECT COUNT(*) FROM {news} WHERE user_id = ? AND read_at IS NULL', user);
export async function listNews(
  user: number,
  { topic = '', unread = false, page = 1, size = 30 }: { topic?: string; unread?: boolean; page?: number; size?: number } = {},
): Promise<{ items: News[]; pages: number }> {
  const where = `WHERE user_id = ?${topic ? ' AND topic = ?' : ''}${unread ? ' AND read_at IS NULL' : ''}`;
  const params = [user, ...(topic ? [topic] : [])];
  const total = await count(`SELECT COUNT(*) FROM {news} ${where}`, ...params);
  return {
    items: await all<News>(`SELECT * FROM {news} ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, size, (page - 1) * size),
    pages: Math.max(1, Math.ceil(total / size)),
  };
}
export const topicsOf = async (user: number): Promise<string[]> =>
  (await all<{ topic: string }>('SELECT DISTINCT topic FROM {news} WHERE user_id = ? ORDER BY topic', user)).map((row) => row.topic);
/** Marks one message, or all of them, and gives the address the message leads to. */
export async function readNews(user: number, id?: number): Promise<string> {
  await run(
    `UPDATE {news} SET read_at = ? WHERE user_id = ? AND read_at IS NULL${id ? ' AND id = ?' : ''}`,
    now(),
    user,
    ...(id ? [id] : []),
  );
  return id ? String((await get('SELECT url FROM {news} WHERE id = ? AND user_id = ?', id, user))?.url ?? '') : '';
}
export const unreadAgain = async (user: number, id: number): Promise<void> => {
  await run('UPDATE {news} SET read_at = NULL WHERE id = ? AND user_id = ?', id, user);
};

/** One letter with everything from the last day for people who wanted it this way and have not read it here. */
export async function sendDaily(send: (message: Message) => Promise<unknown>): Promise<number> {
  const rows = await all<News & { email: string; language: string }>(
    "SELECT n.*, u.email, u.language FROM {news} n JOIN {users} u ON u.id = n.user_id WHERE n.way = 'daily' ORDER BY n.topic, n.id",
  );
  const people = Map.groupBy(rows, (row) => row.user_id);
  let letters = 0;
  for (const [user, list] of people) {
    const fresh = list.filter((item) => !item.read_at);
    if (fresh.length) {
      const code = isLanguage(list[0].language) ? list[0].language : mainLanguage();
      await withLanguage(code, true, () =>
        send({
          to: list[0].email,
          topic: '',
          direct: true,
          subject: t('Podsumowanie dnia: {count}', { count: fresh.length }),
          html:
            [...Map.groupBy(fresh, (item) => item.topic)]
              .map(
                ([topic, items]) =>
                  `<h2>${escapeHtml(topicName(topic))}</h2><ul>${items
                    .slice(0, 30)
                    .map((item) => `<li><a href="${escapeHtml(siteUrl(item.url || '/admin/news'))}">${escapeHtml(item.title)}</a></li>`)
                    .join('')}</ul>`,
              )
              .join('') + `<p><a href="${escapeHtml(siteUrl('/admin/news'))}">${escapeHtml(t('Wszystkie wiadomości'))}</a></p>`,
        }),
      );
      letters++;
    }
    // Only now, so a letter that did not get out is tried again the next day.
    await run(
      `UPDATE {news} SET way = 'panel' WHERE user_id = ? AND way = 'daily' AND id <= ?`,
      user,
      Math.max(...list.map((item) => item.id)),
    );
  }
  return letters;
}
export const pruneNews = async (): Promise<number> =>
  (
    await run(
      'DELETE FROM {news} WHERE created_at < ? AND (read_at IS NOT NULL OR created_at < ?)',
      new Date(Date.now() - 30 * 864e5).toISOString(),
      new Date(Date.now() - 180 * 864e5).toISOString(),
    )
  ).changes;
