import { canEdit } from './access.ts';
import { get } from './db.ts';
import { findDraft, placeOf } from './editing.ts';
import { stream } from './events.ts';
import { mainLanguage } from './i18n.ts';
import { option } from './options.ts';
import { findPost, type Post } from './posts.ts';
import { sign, signedEquals } from './render.ts';
import { entryJson, Refusal, type Access } from './service.ts';
import { findUser, type User } from './users.ts';
import { cleanHtml, forVisitors } from './util.ts';

/**
 * Preview of unsaved work on a site made with another program. The panel opens the address from
 * the settings with a pass: it shows one entry, as its author sees it now, for two hours. The
 * site reads the entry with it and hears about every change, so it can show the words as they
 * are written.
 */
const LIFE = 2 * 3600_000;
export const PASS = /^preview\.(\d+)\.(\d+)\.(\d+)\.([\w-]{43})$/;
export function previewPass(user: User, post: Post): string {
  const value = `${post.id}.${user.id}.${Date.now() + LIFE}`;
  return `preview.${value}.${sign(`headless:${value}`)}`;
}
export function previewAddress(user: User, post: Post): string | null {
  const pattern = String(option('front_preview') ?? '').trim();
  if (!pattern) return null;
  const values: Record<string, string> = {
    id: String(post.id),
    type: post.type,
    slug: post.slug,
    language: post.language || mainLanguage(),
    token: previewPass(user, post),
  };
  return pattern.replace(/\{(id|type|slug|language|token)\}/g, (_, name: string) => encodeURIComponent(values[name]));
}
async function readPass(token: string): Promise<{ user: User; post: Post }> {
  const [, id, person, until, signature] = PASS.exec(token) ?? [];
  if (!id || !signedEquals(`headless:${id}.${person}.${until}`, signature) || Number(until) < Date.now())
    throw new Refusal(401, 'Podgląd wygasł. Otwórz go ponownie z edytora.');
  const [user, post] = [await findUser(Number(person)), await findPost(Number(id))];
  // Asked every time, so a person who loses the right to edit loses the preview as well.
  if (!user || !post || post.status === 'trash' || !canEdit(user, post)) throw new Refusal(403, 'Nie masz uprawnień do tej operacji.');
  return { user, post };
}
const place = (post: Post): string => placeOf(post.type, post, 0, post.language || mainLanguage());
/** The entry with the unsaved work of the person who opened the preview. */
export async function previewEntry(token: string): Promise<Record<string, unknown>> {
  const { user, post } = await readPass(token);
  const draft = await findDraft(user, place(post));
  const form = new Map(draft && draft.version === post.version ? draft.form : []);
  const shown: Post = {
    ...post,
    password: null,
    title: form.get('title')?.trim() || post.title,
    excerpt: form.get('excerpt') ?? post.excerpt,
    content: form.has('content') ? forVisitors(cleanHtml(form.get('content')!)) : post.content,
  };
  const access: Access = { user, writes: false, via: 'REST', address: '' };
  const { source, ...entry } = await entryJson(access, shown, true);
  const fields = { ...(entry.fields as Record<string, unknown>) };
  for (const [name, value] of form) {
    const field = /^fields\[(\w+)\]$/.exec(name)?.[1];
    if (field && field in fields && ['string', 'number'].includes(typeof fields[field]))
      fields[field] = typeof fields[field] === 'number' ? Number(value) : value;
  }
  return { ...entry, fields, unsaved: form.size > 0, changed_at: form.size ? draft!.updated_at : post.updated_at };
}
/** Tells the front end that the entry it shows has changed; the newest text comes along. */
export async function previewStream(token: string, signal: AbortSignal): Promise<Response> {
  const { user, post } = await readPass(token);
  const start = `${place(post)}/`;
  const mark = async (): Promise<string> => {
    const row = await get(
      'SELECT p.version, (SELECT MAX(d.updated_at) FROM {drafts} d WHERE d.user_id = ? AND SUBSTR(d.place, 1, ?) = ?) AS kept FROM {posts} p WHERE p.id = ?',
      user.id,
      start.length,
      start,
      post.id,
    );
    return row ? `${row.version}:${row.kept ?? ''}` : '';
  };
  return stream(signal, async (send) => {
    let seen = '';
    let open = true;
    let timer: NodeJS.Timeout;
    const look = async (): Promise<void> => {
      try {
        const now = await mark();
        if (now !== seen && open) {
          seen = now;
          send('preview', await previewEntry(token));
        }
      } catch (error) {
        if (error instanceof Refusal) {
          send('closed', { error: error.message });
          return;
        }
        console.error('[preview]', error);
      }
      if (open) timer = setTimeout(look, 700);
    };
    await look();
    return () => {
      open = false;
      clearTimeout(timer);
    };
  });
}
