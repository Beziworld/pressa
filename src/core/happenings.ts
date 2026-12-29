import { createHmac, randomBytes } from 'node:crypto';
import type { Comment } from './comments.ts';
import { all } from './db.ts';
import { addAction } from './hooks.ts';
import { labels } from './i18n.ts';
import { decrypt, encrypt, isTest, option, setOption } from './options.ts';
import { addChannel, call, Refused, send } from './outbox.ts';
import { asOwner } from './permissions.ts';
import { findPost, permalink, type Post } from './posts.ts';
import { siteUrl } from './render.ts';
import { isPublicType } from './types.ts';
import { can, findUser } from './users.ts';

/** What happens on the site, told in one form to everything that wants to pass it on: webhooks, chats, CRM and applications such as Zapier. */
export const EVENTS = labels({
  'post.published': 'Publikacja treści',
  'post.updated': 'Zmiana opublikowanej treści',
  'post.removed': 'Usunięcie lub ukrycie treści',
  'comment.created': 'Nowy komentarz',
  'form.sent': 'Zgłoszenie z formularza',
  'order.created': 'Nowe zamówienie',
  'order.status': 'Zmiana stanu zamówienia',
  'booking.made': 'Nowa rezerwacja',
  'order.refunded': 'Zwrot pieniędzy za zamówienie',
  'stock.low': 'Kończący się towar',
  'booking.cancelled': 'Odwołana rezerwacja',
  'gift.paid': 'Wpłacona darowizna',
  'newsletter.joined': 'Zapis na newsletter',
  'user.created': 'Nowe konto',
  'alarm.raised': 'Alarm: awaria usługi, kopia zapasowa, spadek odwiedzin',
});
export type EventName = keyof typeof EVENTS;
export type Listener = (event: EventName, data: Record<string, any>) => unknown;
const store = globalThis as unknown as { __pressaListeners?: Map<string, Listener>; __pressaHappenings?: boolean };
const listeners = (): Map<string, Listener> => (store.__pressaListeners ??= new Map());
export const onHappening = (owner: string, run: Listener): void => void listeners().set(owner, run);
export const removeListener = (owner: string): void => void listeners().delete(owner);

export async function tell(event: EventName, data: Record<string, any>): Promise<void> {
  for (const [owner, run] of listeners())
    try {
      await asOwner(owner, () => run(event, data));
    } catch (error) {
      console.error(`[plugin] ${owner}`, error);
    }
  if (isTest()) return;
  for (const hook of subscriptions())
    if (hook.event === event && (await mayListen(hook.user_id)))
      await send('hook', `${event} → ${new URL(hook.url).host}`, {
        id: hook.id,
        url: hook.url,
        secret: hook.secret,
        event,
        data,
        at: new Date().toISOString(),
      });
}
export const describePost = async (post: Post): Promise<Record<string, any>> => ({
  id: post.id,
  type: post.type,
  title: post.title,
  slug: post.slug,
  status: post.status,
  language: post.language,
  url: siteUrl(await permalink(post)),
  published_at: post.published_at,
  updated_at: post.updated_at,
  version: post.version,
});

/** The messages hold data of people, so the account behind a subscription must still be allowed to see them. */
const mayListen = async (userId: number): Promise<boolean> => {
  const user = await findUser(userId);
  return !!user && !user.disabled && can(user, 'manage_options');
};

/* Subscriptions made by applications over the API */
export interface Subscription {
  id: string;
  url: string;
  event: EventName;
  secret: string;
  user_id: number;
  created_at: string;
}
export const subscriptions = (): Subscription[] => option<Subscription[]>('api_hooks', []);
const MOST = 100;
export async function subscribe(url: string, event: string, userId: number): Promise<{ id: string; secret: string }> {
  if (!URL.canParse(url) || new URL(url).protocol !== 'https:') throw new Error('Adres musi zaczynać się od https://.');
  if (!Object.hasOwn(EVENTS, event)) throw new Error('Nie ma takiego zdarzenia.');
  if (subscriptions().length >= MOST) throw new Error('Za dużo powiadomień. Usuń nieużywane.');
  const [id, secret] = [randomBytes(8).toString('hex'), randomBytes(24).toString('base64url')];
  await setOption('api_hooks', [
    ...subscriptions(),
    { id, url, event: event as EventName, secret: encrypt(secret), user_id: userId, created_at: new Date().toISOString() },
  ]);
  return { id, secret };
}
export async function unsubscribe(id: string): Promise<boolean> {
  const left = subscriptions().filter((hook) => hook.id !== id);
  if (left.length === subscriptions().length) return false;
  await setOption('api_hooks', left);
  return true;
}
export const signBody = (body: string, secret: string): string => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

/** Actions of plugins have types of their own, so here they are taken as they come. */
const listen = addAction as unknown as (name: string, run: (...args: any[]) => unknown, priority: number, owner: string) => void;
export function watchHappenings(): void {
  if (store.__pressaHappenings) return;
  store.__pressaHappenings = true;
  // Nobody who saves something waits for other systems.
  const later = (event: EventName, make: () => Promise<Record<string, any>> | Record<string, any>): void => {
    void (async () => tell(event, await make()))().catch((error) => console.error('[outbox]', error));
  };
  addAction(
    'post.published',
    (post) => {
      if (isPublicType(post.type)) later('post.published', () => describePost(post));
    },
    300,
    'core',
  );
  addAction(
    'post.saved',
    (post, previous) => {
      if (previous?.status === 'publish' && isPublicType(post.type))
        later(post.status === 'publish' ? 'post.updated' : 'post.removed', () => describePost(post));
    },
    300,
    'core',
  );
  addAction(
    'post.trashed',
    (post) => {
      if (post.status === 'publish' && isPublicType(post.type)) later('post.removed', () => describePost(post));
    },
    300,
    'core',
  );
  addAction(
    'comment.created',
    (comment: Comment) => {
      if (comment.status !== 'spam')
        later('comment.created', () => ({
          id: comment.id,
          post_id: comment.post_id,
          author: comment.author,
          email: comment.email,
          status: comment.status,
          content: comment.content,
          created_at: comment.created_at,
        }));
    },
    300,
    'core',
  );
  listen(
    'forms:sent',
    (title: string, entry?: { values: { label: string; value: string; type?: string }[]; sender?: string; slug?: string; page?: string }) =>
      later('form.sent', () => ({
        form: title,
        form_id: entry?.slug ?? '',
        page: entry?.page ? siteUrl(entry.page) : '',
        email: entry?.sender ?? '',
        fields: Object.fromEntries((entry?.values ?? []).map((item) => [item.label, item.value])),
        sent_at: new Date().toISOString(),
      })),
    300,
    'core',
  );
  const bought = async (id: number): Promise<Record<string, any>[]> =>
    (
      await all<{ post_id: number | null; sku: string; name: string; quantity: number; price: number }>(
        'SELECT post_id, sku, name, quantity, price FROM {shop_lines} WHERE order_id = ? ORDER BY id',
        id,
      )
    ).map((line) => ({
      id: line.sku || String(line.post_id ?? ''),
      name: line.name,
      quantity: line.quantity,
      price: line.price / 100,
    }));
  const order = async (one: any): Promise<Record<string, any>> => ({
    id: one.id,
    number: one.number,
    status: one.status,
    email: one.email,
    total: one.total / 100,
    currency: one.currency,
    payment: one.payment,
    shipping: one.shipping,
    customer: { name: one.data?.address?.name ?? '', phone: one.data?.phone ?? '', company: one.data?.company ?? '' },
    items: await bought(one.id),
    paid_at: one.paid_at,
    created_at: one.created_at,
  });
  listen(
    'shop:order',
    (one: any) => {
      if (!one.data?.giving) later('order.created', () => order(one));
    },
    300,
    'core',
  );
  listen(
    'shop:status',
    (one: any) => {
      if (one.status === 'refunded' && !one.data?.giving) later('order.refunded', () => order(one));
    },
    300,
    'core',
  );
  // An order given back whole changes its state, which is told above. A part of it leaves the state as it was.
  listen(
    'shop:refund',
    (one: any, back: { amount: number; whole?: boolean }) => {
      if (!back.whole && !one.data?.giving)
        later('order.refunded', async () => ({ ...(await order(one)), partial: true, refunded: back.amount / 100 }));
    },
    300,
    'core',
  );
  // Raised by plugins that watch over something and need a person now.
  listen(
    'site:alarm',
    (one: { source: string; title: string; text: string; url: string }) =>
      later('alarm.raised', () => ({ ...one, at: new Date().toISOString() })),
    300,
    'core',
  );
  listen(
    'shop:low',
    (items: any[]) => {
      for (const one of items) later('stock.low', () => one);
    },
    300,
    'core',
  );
  listen(
    'giving:paid',
    (one: any) =>
      later('gift.paid', () => ({
        id: one.id,
        number: one.receipt,
        amount: one.amount / 100,
        currency: 'PLN',
        name: one.name,
        email: one.email,
        title: one.title,
        message: one.message,
        regular: !!one.plan_id,
        url: one.url,
        paid_on: one.paid_on,
      })),
    300,
    'core',
  );
  listen(
    'shop:status',
    (one: any, before: string) => {
      if (!one.data?.giving) later('order.status', async () => ({ ...(await order(one)), before }));
    },
    300,
    'core',
  );
  const booking = async (one: any): Promise<Record<string, any>> => ({
    id: one.id,
    service: (await findPost(one.post_id))?.title ?? '',
    starts_at: one.start_at,
    people: one.people,
    name: one.name,
    email: one.email,
    phone: one.phone,
    status: one.status,
  });
  listen('booking:made', (one: any) => later('booking.made', () => booking(one)), 300, 'core');
  listen(
    'booking:status',
    (one: any, before: string, reason = '') => {
      if (one.status === 'cancelled') later('booking.cancelled', async () => ({ ...(await booking(one)), before, reason }));
    },
    300,
    'core',
  );
  listen(
    'newsletter:joined',
    (id: number) =>
      later('newsletter.joined', async () => {
        const [person] = await all('SELECT email, name, language, source, confirmed_at FROM {nl_people} WHERE id = ?', id);
        const lists = await all<{ name: string }>(
          'SELECT l.name FROM {nl_links} k JOIN {nl_lists} l ON l.id = k.list_id WHERE k.person_id = ? ORDER BY l.id',
          id,
        );
        return {
          id,
          email: person?.email ?? '',
          name: person?.name ?? '',
          language: person?.language ?? '',
          source: person?.source ?? '',
          lists: lists.map((list) => list.name),
          joined_at: person?.confirmed_at ?? null,
        };
      }),
    300,
    'core',
  );
  addAction(
    'user.created',
    (user) =>
      later('user.created', () => ({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        created_at: user.created_at,
      })),
    300,
    'core',
  );
  addChannel('hook', async ({ id, url, secret, event, data, at }) => {
    // Somebody may have switched the application off while the message was waiting.
    if (!subscriptions().some((hook) => hook.id === id)) return;
    const body = JSON.stringify({ event, site: siteUrl(), sent_at: at, data });
    try {
      await call(url, {
        method: 'POST',
        body,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Pressa',
          'X-Pressa-Event': event,
          'X-Pressa-Signature': signBody(body, decrypt(secret)),
        },
      });
    } catch (error) {
      // The agreed way of an application to say that it no longer listens.
      if (error instanceof Refused && /HTTP 410\b/.test(error.message)) {
        await unsubscribe(id);
        return;
      }
      throw error;
    }
  });
}
