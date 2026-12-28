import { createHmac, randomBytes } from 'node:crypto';
import type { Comment } from './comments.ts';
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
  'gift.paid': 'Wpłacona darowizna',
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
    (title: string, entry?: { values: { label: string; value: string; type?: string }[]; sender?: string }) =>
      later('form.sent', () => ({
        form: title,
        email: entry?.sender ?? '',
        fields: Object.fromEntries((entry?.values ?? []).map((item) => [item.label, item.value])),
        sent_at: new Date().toISOString(),
      })),
    300,
    'core',
  );
  const order = (one: any): Record<string, any> => ({
    id: one.id,
    number: one.number,
    status: one.status,
    email: one.email,
    total: one.total / 100,
    currency: one.currency,
    payment: one.payment,
    shipping: one.shipping,
    customer: { name: one.data?.address?.name ?? '', phone: one.data?.phone ?? '', company: one.data?.company ?? '' },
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
      if (!one.data?.giving) later('order.status', () => ({ ...order(one), before }));
    },
    300,
    'core',
  );
  listen(
    'booking:made',
    (one: any) =>
      later('booking.made', async () => ({
        id: one.id,
        service: (await findPost(one.post_id))?.title ?? '',
        starts_at: one.start_at,
        people: one.people,
        name: one.name,
        email: one.email,
        phone: one.phone,
        status: one.status,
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
