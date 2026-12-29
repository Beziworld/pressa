import { openText } from '../when.ts';
import { embedSource } from '../embed.ts';
import { findMedia, mediaUrl } from '../media.ts';
import { siteAddress } from '../options.ts';
import type { Post } from '../posts.ts';
import { plain } from '../util.ts';

export interface Video {
  title: string;
  description: string;
  thumbnail: string;
  /** Address of a file. */ file?: string;
  /** Address of a player of another site. */ player?: string;
}
const absolute = (address: string): string => (address.startsWith('/') ? siteAddress() + address : address);
/** Films in a text, as maps for search engines need them. One without a picture is left out, because it would be refused. */
export async function videosOf(post: Post): Promise<Video[]> {
  const content = openText(post.content);
  if (!/<video|youtu|vimeo/i.test(content)) return [];
  const cover = await findMedia(post.featured_id);
  const image = cover ? absolute(mediaUrl(cover, 'large')) : '';
  const about = post.excerpt || plain(content).slice(0, 300) || post.title;
  const found = new Map<string, Video>();
  for (const [whole, attributes, body] of content.matchAll(
    /<video\b([^>]*)>([\s\S]*?)<\/video>(?:\s*<figcaption[^>]*>[\s\S]*?<\/figcaption>)?/gi,
  )) {
    const file = /\ssrc="([^"]+)"/i.exec(attributes)?.[1] ?? /<source\b[^>]*\ssrc="([^"]+)"/i.exec(body)?.[1];
    if (!file || !/^(\/(?!\/)|https?:)/.test(file)) continue;
    const poster = /\sposter="([^"]+)"/i.exec(attributes)?.[1];
    const title = plain(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i.exec(whole)?.[1] ?? '') || post.title;
    const thumbnail = poster ? absolute(poster) : image;
    if (thumbnail)
      found.set(file, {
        title: title.slice(0, 100),
        description: about.slice(0, 2000),
        thumbnail,
        file: absolute(file.replace(/&amp;/g, '&')),
      });
  }
  for (const [address] of content.matchAll(
    /https:\/\/(?:www\.|m\.|player\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com)\/[^\s"'<\]]+/gi,
  )) {
    const player = embedSource(address);
    const youtube = /embed\/([\w-]{11})$/.exec(player)?.[1];
    const thumbnail = youtube ? `https://i.ytimg.com/vi/${youtube}/hqdefault.jpg` : image;
    if (player && thumbnail && !found.has(player))
      found.set(player, { title: post.title.slice(0, 100), description: about.slice(0, 2000), thumbnail, player });
  }
  return [...found.values()].slice(0, 20);
}
/** The same for structured data of the page. */
export const videoFacts = (video: Video, post: Post): Record<string, unknown> => ({
  '@type': 'VideoObject',
  name: video.title,
  description: video.description,
  thumbnailUrl: [video.thumbnail],
  uploadDate: post.published_at,
  ...(video.file ? { contentUrl: video.file } : { embedUrl: video.player }),
});
