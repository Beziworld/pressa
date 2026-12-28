import { get, insert, json, now, run } from './db.ts';
import { fetchOutside } from './outside.ts';
import { plain } from './util.ts';

/**
 * A post from a social network as plain words. The server asks the network once and keeps the
 * answer, so visitors are never seen by it and the card stays when the post is gone.
 */
export interface SocialPost {
  network: string;
  author: string;
  text: string;
  date: string;
}
const ASK: [RegExp, string, string][] = [
  [/^https:\/\/(?:www\.)?(?:twitter|x)\.com\/\w+\/status\/\d+/, 'X', 'https://publish.twitter.com/oembed?omit_script=1&url='],
  [/^https:\/\/bsky\.app\/profile\/[\w.:-]+\/post\/\w+/, 'Bluesky', 'https://embed.bsky.app/oembed?url='],
  [/^https:\/\/(?:www\.)?reddit\.com\/r\/\w+\/comments\//, 'Reddit', 'https://www.reddit.com/oembed?url='],
  [/^https:\/\/(?:www\.)?tiktok\.com\/@[\w.]+\/video\/\d+/, 'TikTok', 'https://www.tiktok.com/oembed?url='],
];
const NAMES: [RegExp, string][] = [
  [/instagram\.com/, 'Instagram'],
  [/facebook\.com|fb\.watch/, 'Facebook'],
  [/linkedin\.com/, 'LinkedIn'],
  [/threads\.(net|com)/, 'Threads'],
  [/pinterest\./, 'Pinterest'],
  [/youtube\.com|youtu\.be/, 'YouTube'],
];
export const networkOf = (url: string): string =>
  ASK.find(([test]) => test.test(url))?.[1] ??
  (URL.canParse(url)
    ? (NAMES.find(([test]) => test.test(new URL(url).hostname))?.[1] ??
      (/^\/@[\w.@-]+\/\d+/.test(new URL(url).pathname) ? 'Mastodon' : new URL(url).hostname.replace(/^www\./, '')))
    : '');
export async function socialPost(url: string): Promise<SocialPost | null> {
  if (!/^https:\/\//.test(url) || !URL.canParse(url)) return null;
  const key = url.slice(0, 190);
  const known = await get("SELECT id, data, created_at FROM {plugin_records} WHERE plugin = 'core' AND kind = 'social' AND ref = ?", key);
  const value = known ? json<SocialPost | null>(known.data, null) : null;
  // A network that did not answer is asked again after an hour, and an answer stays for good.
  if (known && (value || known.created_at > new Date(Date.now() - 36e5).toISOString())) return value;
  let post: SocialPost | null = null;
  try {
    const mastodon = /^\/@[\w.@-]+\/(\d+)$/.exec(new URL(url).pathname)?.[1];
    if (mastodon) {
      const data = JSON.parse(
        (
          await fetchOutside(`${new URL(url).origin}/api/v1/statuses/${mastodon}`, { limit: 1048576, signal: AbortSignal.timeout(4000) })
        ).body.toString(),
      ) as { content: string; created_at: string; account: { display_name: string; username: string } };
      post = {
        network: 'Mastodon',
        author: data.account.display_name || data.account.username,
        text: plain(data.content.replace(/<br\s*\/?>|<\/p>/g, ' ')),
        date: data.created_at.slice(0, 10),
      };
    } else {
      const [, network, address] = ASK.find(([test]) => test.test(url)) ?? [];
      if (address) {
        const data = JSON.parse(
          (
            await fetchOutside(`${address}${encodeURIComponent(url)}`, { limit: 1048576, signal: AbortSignal.timeout(4000) })
          ).body.toString(),
        ) as { author_name?: string; title?: string; html?: string };
        const inside = /<blockquote[^>]*>([\s\S]*?)<\/blockquote>/.exec(data.html ?? '')?.[1] ?? '';
        const text = plain(/<p[^>]*>([\s\S]*?)<\/p>/.exec(inside)?.[1]?.replace(/<br\s*\/?>/g, ' ') ?? '') || data.title || '';
        post = text ? { network: network!, author: data.author_name ?? '', text: text.slice(0, 1200), date: '' } : null;
      }
    }
  } catch {
    post = null;
  }
  if (known) await run('DELETE FROM {plugin_records} WHERE id = ?', known.id);
  await insert('plugin_records', { plugin: 'core', kind: 'social', ref: key, data: JSON.stringify(post), created_at: now() });
  return post;
}
