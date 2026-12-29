import { createHmac, randomBytes } from 'node:crypto';
import { call, Refused } from '@/core/outbox';

/** One post for social networks: words, the address of the entry and its picture. */
export interface SocialPost {
  text: string;
  url: string;
  title: string;
  about: string;
  image: string;
  language: string;
  /** The same for every attempt, so a repeated one is not published twice where the network can tell. */ mark: string;
}
type Keys = Record<string, string>;
export interface Network {
  name: string;
  limit: number;
  /** What an address counts for in the limit; its real length when missing. */ link?: number;
  fields: { name: string; label: string; secret?: boolean; help?: string; placeholder?: string }[];
  /** The words as they will stand there. */ shape(post: SocialPost): string;
  /** Publishes and returns the address of the post, when the network tells it. */
  send(post: SocialPost, keys: Keys): Promise<string>;
}

const GRAPH = 'https://graph.facebook.com/v26.0';
const LINKEDIN = '202611';
const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});
const form = (values: Record<string, string>): RequestInit => ({ method: 'POST', body: new URLSearchParams(values) });
const letters = (text: string): string[] =>
  [...new Intl.Segmenter('pl', { granularity: 'grapheme' }).segment(text)].map((part) => part.segment);

export const lengthOf = (text: string): number => letters(text).length;
/** Text no longer than the room for it, cut between words. */
export function cut(text: string, room: number): string {
  const all = letters(text.trim());
  return all.length <= room
    ? all.join('')
    : `${all
        .slice(0, Math.max(0, room - 1))
        .join('')
        .replace(/\s+\S*$/, '')}…`;
}
/** Words and the address together, cut in the middle of the words and never in the address. */
export function fit(post: Pick<SocialPost, 'text' | 'url'>, limit: number, link = letters(post.url).length): string {
  const at = post.url ? post.text.indexOf(post.url) : -1;
  if (at < 0) return `${cut(post.text, limit - link - 2)}\n\n${post.url}`.trim();
  const [before, after] = [post.text.slice(0, at), post.text.slice(at + post.url.length)];
  const room = limit - link - lengthOf(before);
  if (lengthOf(after) <= room) return post.text;
  // Words behind the address go first, because the address with words before it still makes sense.
  if (room > 0) return `${before}${post.url}${cut(after, room - 1).replace(/^(?=.)/, ' ')}`.trim();
  return `${cut(before, limit - link - 2)}\n\n${post.url}`;
}
/** Signature of OAuth 1.0a, which X asks for when an application writes as its owner. */
export function oauth(
  method: string,
  url: string,
  keys: { key: string; secret: string; token: string; tokenSecret: string },
  now = Math.floor(Date.now() / 1000),
  nonce = randomBytes(16).toString('hex'),
  params: Record<string, string> = {},
): string {
  const code = (text: string): string =>
    encodeURIComponent(text).replace(/[!'()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`);
  const values: Record<string, string> = {
    oauth_consumer_key: keys.key,
    oauth_nonce: nonce,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(now),
    oauth_token: keys.token,
    oauth_version: '1.0',
  };
  // Parameters of the address and of a form are signed as well; a body in JSON is not.
  const base = Object.entries({ ...values, ...params })
    .map(([name, value]) => [code(name), code(value)])
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
  values.oauth_signature = createHmac('sha1', `${code(keys.secret)}&${code(keys.tokenSecret)}`)
    .update(`${method}&${code(url)}&${code(base)}`)
    .digest('base64');
  return `OAuth ${Object.keys(values)
    .sort()
    .map((name) => `${code(name)}="${code(values[name])}"`)
    .join(', ')}`;
}
const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, process.env.VITEST ? 1 : ms);
  });

/** Address of a published post. It is out already, so trouble here must not publish it again. */
const linkTo = async (url: string, id: unknown, token: string): Promise<string> =>
  id
    ? call(`${url}?${new URLSearchParams({ fields: 'permalink', access_token: token })}`)
        .then((found) => String(found?.permalink ?? ''))
        .catch(() => '')
    : '';

export const NETWORKS: Record<string, Network> = {
  facebook: {
    name: 'Facebook',
    limit: 5000,
    fields: [
      { name: 'facebook_page', label: 'Numer strony na Facebooku' },
      { name: 'facebook_token', label: 'Token strony', secret: true, help: 'Długotrwały token strony z uprawnieniem pages_manage_posts.' },
    ],
    shape: (post) => cut(post.text, 5000),
    send: async (post, keys) => {
      const made = await call(
        `${GRAPH}/${encodeURIComponent(keys.facebook_page)}/feed`,
        form({ message: NETWORKS.facebook.shape(post), link: post.url, access_token: keys.facebook_token }),
      );
      return made?.id ? `https://www.facebook.com/${made.id}` : '';
    },
  },
  instagram: {
    name: 'Instagram',
    limit: 2200,
    fields: [
      {
        name: 'instagram_user',
        label: 'Numer konta na Instagramie',
        help: 'Konto firmowe połączone ze stroną na Facebooku. Wpis musi mieć obraz wyróżniający.',
      },
      { name: 'instagram_token', label: 'Token', secret: true },
    ],
    shape: (post) => fit(post, 2200),
    send: async (post, keys) => {
      if (!post.image) throw new Refused('Instagram wymaga obrazu, a ta treść nie ma obrazu wyróżniającego.');
      const user = encodeURIComponent(keys.instagram_user);
      const made = await call(
        `${GRAPH}/${user}/media`,
        form({ image_url: post.image, caption: fit(post, 2200), access_token: keys.instagram_token }),
      );
      // The network fetches the picture on its own, which takes a moment.
      for (let turn = 0; turn < 10; turn++) {
        const { status_code: state } = await call(
          `${GRAPH}/${made.id}?${new URLSearchParams({ fields: 'status_code', access_token: keys.instagram_token })}`,
        );
        if (state === 'FINISHED') break;
        if (state === 'ERROR') throw new Refused('Instagram nie przyjął obrazu.');
        await wait(3000);
      }
      const done = await call(`${GRAPH}/${user}/media_publish`, form({ creation_id: String(made.id), access_token: keys.instagram_token }));
      return linkTo(`${GRAPH}/${done?.id}`, done?.id, keys.instagram_token);
    },
  },
  threads: {
    name: 'Threads',
    limit: 500,
    fields: [
      { name: 'threads_user', label: 'Numer konta w Threads' },
      { name: 'threads_token', label: 'Token', secret: true },
    ],
    shape: (post) => fit(post, 500),
    send: async (post, keys) => {
      const base = `https://graph.threads.net/v1.0/${encodeURIComponent(keys.threads_user)}`;
      const made = await call(
        `${base}/threads`,
        form({ media_type: 'TEXT', text: fit(post, 500), link_attachment: post.url, access_token: keys.threads_token }),
      );
      const done = await call(`${base}/threads_publish`, form({ creation_id: String(made.id), access_token: keys.threads_token }));
      return linkTo(`https://graph.threads.net/v1.0/${done?.id}`, done?.id, keys.threads_token);
    },
  },
  linkedin: {
    name: 'LinkedIn',
    limit: 3000,
    fields: [
      {
        name: 'linkedin_author',
        label: 'Autor na LinkedIn',
        placeholder: 'urn:li:organization:12345',
        help: 'Strona firmy albo osoba, w tej postaci.',
      },
      { name: 'linkedin_token', label: 'Token', secret: true, help: 'Z uprawnieniem w_organization_social. Wygasa po 60 dniach.' },
    ],
    shape: (post) => cut(post.text, 3000),
    send: async (post, keys) => {
      // Signs with a meaning of their own in the texts of this network.
      const commentary = NETWORKS.linkedin.shape(post).replace(/[\\|{}@[\]()<>#*_~]/g, '\\$&');
      let made = '';
      await call(
        'https://api.linkedin.com/rest/posts',
        json(
          {
            author: keys.linkedin_author,
            commentary,
            visibility: 'PUBLIC',
            distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
            content: {
              article: {
                source: post.url,
                title: post.title.slice(0, 400),
                ...(post.about ? { description: post.about.slice(0, 4000) } : {}),
              },
            },
            lifecycleState: 'PUBLISHED',
            isReshareDisabledByAuthor: false,
          },
          { Authorization: `Bearer ${keys.linkedin_token}`, 'LinkedIn-Version': LINKEDIN, 'X-Restli-Protocol-Version': '2.0.0' },
        ),
        15_000,
        (response) => {
          made = response.headers.get('x-restli-id') ?? '';
        },
      );
      return /^urn:li:\w+:\d+$/.test(made) ? `https://www.linkedin.com/feed/update/${made}` : '';
    },
  },
  x: {
    name: 'X',
    limit: 280,
    link: 23,
    fields: [
      { name: 'x_key', label: 'X: API Key', secret: true },
      { name: 'x_secret', label: 'X: API Key Secret', secret: true },
      { name: 'x_token', label: 'X: Access Token', secret: true, help: 'Aplikacja musi mieć prawo zapisu (Read and write).' },
      { name: 'x_token_secret', label: 'X: Access Token Secret', secret: true },
    ],
    shape: (post) => fit(post, 280, 23),
    send: async (post, keys) => {
      const url = 'https://api.x.com/2/tweets';
      const made = await call(
        url,
        json(
          { text: fit(post, 280, 23) },
          {
            Authorization: oauth('POST', url, {
              key: keys.x_key,
              secret: keys.x_secret,
              token: keys.x_token,
              tokenSecret: keys.x_token_secret,
            }),
          },
        ),
      );
      return made?.data?.id ? `https://x.com/i/web/status/${made.data.id}` : '';
    },
  },
  mastodon: {
    name: 'Mastodon',
    limit: 500,
    link: 23,
    fields: [
      { name: 'mastodon_server', label: 'Serwer Mastodona', placeholder: 'https://mastodon.social' },
      { name: 'mastodon_token', label: 'Token', secret: true, help: 'Preferencje, Tworzenie aplikacji, uprawnienie write:statuses.' },
    ],
    shape: (post) => fit(post, 500, 23),
    send: async (post, keys) => {
      const made = await call(
        `${keys.mastodon_server.replace(/\/+$/, '')}/api/v1/statuses`,
        json(
          { status: fit(post, 500, 23), language: post.language },
          { Authorization: `Bearer ${keys.mastodon_token}`, 'Idempotency-Key': post.mark },
        ),
      );
      return String(made?.url ?? '');
    },
  },
  bluesky: {
    name: 'Bluesky',
    limit: 300,
    fields: [
      { name: 'bluesky_name', label: 'Nazwa na Bluesky', placeholder: 'firma.bsky.social' },
      {
        name: 'bluesky_password',
        label: 'Hasło aplikacji',
        secret: true,
        help: 'Utwórz je w ustawieniach Bluesky, a hasła do konta tu nie podawaj.',
      },
    ],
    // The card carries the address, so the words have the whole limit for themselves.
    shape: (post) => cut(post.text, 300),
    send: async (post, keys) => {
      const base = 'https://bsky.social/xrpc';
      const session = await call(
        `${base}/com.atproto.server.createSession`,
        json({ identifier: keys.bluesky_name, password: keys.bluesky_password }),
      );
      const made = await call(
        `${base}/com.atproto.repo.createRecord`,
        json(
          {
            repo: session.did,
            collection: 'app.bsky.feed.post',
            record: {
              $type: 'app.bsky.feed.post',
              text: NETWORKS.bluesky.shape(post),
              langs: [post.language],
              createdAt: new Date().toISOString(),
              embed: { $type: 'app.bsky.embed.external', external: { uri: post.url, title: post.title, description: post.about } },
            },
          },
          { Authorization: `Bearer ${session.accessJwt}` },
        ),
      );
      const id = /\/([\w-]+)$/.exec(made?.uri ?? '')?.[1];
      return id ? `https://bsky.app/profile/${encodeURIComponent(session.did)}/post/${id}` : '';
    },
  },
  telegram: {
    name: 'Telegram',
    limit: 4000,
    fields: [
      { name: 'telegram_chat', label: 'Kanał w Telegramie', placeholder: '@firma' },
      { name: 'telegram_token', label: 'Token bota', secret: true, help: 'Bot musi być administratorem kanału.' },
    ],
    shape: (post) => fit(post, 4000),
    send: async (post, keys) => {
      const made = await call(
        `https://api.telegram.org/bot${keys.telegram_token}/sendMessage`,
        json({ chat_id: keys.telegram_chat, text: fit(post, 4000) }),
      );
      const id = made?.result?.message_id;
      return id && /^@\w+$/.test(keys.telegram_chat) ? `https://t.me/${keys.telegram_chat.slice(1)}/${id}` : '';
    },
  },
};
