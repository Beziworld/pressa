import { all, forLongWork, get, insert, isOutage, json, now, run } from './db.ts';
import { addAction } from './hooks.ts';
import { mainLanguage } from './i18n.ts';
import { option } from './options.ts';
import { mediaUrl } from './media.ts';
import { permalink, type Post } from './posts.ts';
import { siteUrl } from './render.ts';
import { isPublicType } from './types.ts';

/**
 * What has changed on the site, for front ends and programs that follow it. Events are kept in
 * the database for a week, so a program that lost its connection gets what it has missed, and
 * every process of the server gives the same list. Only facts visible to everybody are kept.
 */
export interface SiteEvent {
  id: number;
  name: EventName;
  data: Record<string, unknown>;
  at: string;
}
export const EVENTS = [
  'content.published',
  'content.updated',
  'content.removed',
  'menu.updated',
  'settings.updated',
  'media.replaced',
] as const;
export type EventName = (typeof EVENTS)[number];
const DAYS = 7;

export async function announce(name: EventName, data: Record<string, unknown>): Promise<void> {
  if (option('api_rest')) await insert('api_events', { name, data: JSON.stringify(data), created_at: now() });
}
export async function eventsAfter(id: number, limit = 100): Promise<SiteEvent[]> {
  return (await all('SELECT * FROM {api_events} WHERE id > ? ORDER BY id LIMIT ?', id, limit)).map((row) => ({
    id: row.id,
    name: row.name,
    data: json(row.data, {}),
    at: row.created_at,
  }));
}
export const lastEvent = async (): Promise<number> => Number((await get('SELECT MAX(id) AS id FROM {api_events}'))?.id ?? 0);
export const pruneEvents = async (): Promise<number> =>
  (await run('DELETE FROM {api_events} WHERE created_at < ?', new Date(Date.now() - DAYS * 864e5).toISOString())).changes;

const about = async (post: Post): Promise<Record<string, unknown>> => ({
  id: post.id,
  type: post.type,
  title: post.title,
  slug: post.slug,
  language: post.language || mainLanguage(),
  url: siteUrl(await permalink(post)),
  version: post.version,
});
const watching = globalThis as unknown as { __pressaEvents?: boolean };
/** Settings a front end shows; the rest of them is nobody's business. */
const SHOWN = /^(site_title|tagline|site_logo|site_icon|languages|language|front_page|posts_page|posts_per_page|date_format)$/;
export function watchEvents(): void {
  if (watching.__pressaEvents) return;
  watching.__pressaEvents = true;
  addAction(
    'post.published',
    async (post) => {
      if (isPublicType(post.type)) await announce('content.published', await about(post));
    },
    90,
  );
  addAction(
    'post.saved',
    async (post, previous) => {
      if (previous?.status !== 'publish' || !isPublicType(post.type)) return;
      await announce(
        post.status === 'publish' ? 'content.updated' : 'content.removed',
        post.status === 'publish' ? await about(post) : { id: post.id, type: post.type, slug: previous.slug },
      );
    },
    90,
  );
  addAction(
    'post.trashed',
    async (post) => {
      if (post.status === 'publish' && isPublicType(post.type))
        await announce('content.removed', { id: post.id, type: post.type, slug: post.slug });
    },
    90,
  );
  addAction('menu.saved', (id) => announce('menu.updated', { id }), 90);
  addAction('media.replaced', (media) => announce('media.replaced', { id: media.id, url: siteUrl(mediaUrl(media)) }), 90);
  addAction(
    'option.saved',
    async (name) => {
      if (SHOWN.test(name)) await announce('settings.updated', { name });
    },
    90,
  );
}

/** One look at the database for all open connections of the process, only while there is any. */
type Listener = (events: SiteEvent[]) => void;
const store = globalThis as unknown as { __pressaStreams?: { listeners: Set<Listener>; timer: NodeJS.Timeout | null; last: number } };
const streams = () => (store.__pressaStreams ??= { listeners: new Set(), timer: null, last: 0 });
const MOST = 200;
/** Set while the database is away, because this question is asked every second. */
let lost = false;
async function look(): Promise<void> {
  const state = streams();
  try {
    const fresh = await eventsAfter(state.last);
    if (fresh.length) {
      state.last = fresh.at(-1)!.id;
      for (const listener of state.listeners) listener(fresh);
    }
    lost = false;
  } catch (error) {
    if (!isOutage(error)) console.error('[events]', error);
    else if (!lost) {
      lost = true;
      console.error(`[events] The database does not answer (${(error as Error).message})`);
    }
  }
  state.timer = state.listeners.size ? setTimeout(look, 1000).unref() : null;
}
async function follow(listener: Listener): Promise<() => void> {
  const state = streams();
  if (!state.listeners.size && !state.timer) state.last = await lastEvent();
  state.listeners.add(listener);
  state.timer ??= forLongWork(() => setTimeout(look, 1000).unref());
  return () => void state.listeners.delete(listener);
}

const HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  'X-Accel-Buffering': 'no',
  'Access-Control-Allow-Origin': '*',
};
const line = (event: string, data: unknown, id?: number): string =>
  `${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
/** Keeps a connection open and writes to it until the other side leaves. After an hour it is closed, and a browser connects again by itself. */
export function stream(
  signal: AbortSignal,
  begin: (send: (event: string, data: unknown, id?: number) => void) => Promise<() => void>,
): Response {
  let end = (): void => undefined;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      let open = true;
      let stop: (() => void) | undefined;
      const write = (text: string): void => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          end();
        }
      };
      const beat = setInterval(() => write(': still here\n\n'), 25_000);
      const life = setTimeout(() => end(), 3_600_000);
      end = () => {
        if (!open) return;
        open = false;
        clearInterval(beat);
        clearTimeout(life);
        stop?.();
        try {
          controller.close();
        } catch {
          /* closed by the other side */
        }
      };
      signal.addEventListener('abort', end);
      write('retry: 3000\n\n');
      try {
        stop = await begin((event, data, id) => write(line(event, data, id)));
        if (!open) stop();
      } catch (error) {
        console.error('[events]', error);
        end();
      }
    },
    cancel: () => end(),
  });
  return new Response(body, { headers: HEADERS });
}
export const isFull = (): boolean => streams().listeners.size >= MOST;
/** Events as they happen, beginning after the given one. */
export const eventStream = (signal: AbortSignal, after: number | null, names: string[]): Response =>
  stream(signal, async (send) => {
    const wanted = (event: SiteEvent): boolean => !names.length || names.includes(event.name);
    let last = after ?? (await lastEvent());
    const pass = (events: SiteEvent[]): void => {
      for (const event of events) {
        if (event.id <= last) continue;
        last = event.id;
        if (wanted(event)) send(event.name, { ...event.data, at: event.at }, event.id);
      }
    };
    const stop = await follow(pass);
    if (after !== null) for (let part = await eventsAfter(last); part.length; part = await eventsAfter(last)) pass(part);
    return stop;
  });
