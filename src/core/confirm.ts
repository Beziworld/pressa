import { secret } from './fields.ts';
import { addAction } from './hooks.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { isTest, option } from './options.ts';
import { all, now } from './db.ts';
import { permalink, savePost, StaleVersion, type Post } from './posts.ts';
import { siteUrl } from './render.ts';
import { isPublicType } from './types.ts';
import { findUser } from './users.ts';
import { escapeHtml } from './util.ts';

/** Tells the team chat. Slack and programs that follow it, such as Mattermost, take the same message. */
async function tellChat(text: string): Promise<void> {
  const address = secret(option('publish_chat', ''));
  if (!/^https:\/\//.test(address) || isTest()) return;
  const response = await fetch(address, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}
/** Characters with a meaning of their own in messages of Slack. */
const chat = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** An entry that went out by itself was saved for the last time before its date. */
const wentAlone = (post: Post): boolean => !!post.published_at && post.updated_at < post.published_at;
export async function confirmPublication(post: Post): Promise<void> {
  if (!isPublicType(post.type)) return;
  const url = siteUrl(await permalink(post));
  const author = wentAlone(post) && option('publish_mail') ? await findUser(post.editor_id ?? post.author_id) : null;
  if (author) {
    const say = (text: string, values?: Record<string, string>): string => t(text, values, author.language || mainLanguage());
    await sendMail({
      topic: 'content',
      to: author.email,
      subject: say('Opublikowano: {title}', { title: post.title }),
      html: `<p>${escapeHtml(say('Zaplanowana treść jest już na stronie:'))} <a href="${escapeHtml(url)}">${escapeHtml(post.title)}</a></p>`,
    }).catch((error) => console.error('[confirm]', error.message));
  }
  await tellChat(`${chat(t('Opublikowano: {title}', { title: post.title }, mainLanguage()))}\n${url}`).catch((error) =>
    console.error('[confirm]', error.message),
  );
}
const store = globalThis as unknown as { __pressaConfirming?: boolean };
export function watchPublications(): void {
  if (store.__pressaConfirming) return;
  store.__pressaConfirming = true;
  // Whoever publishes does not wait for the mail server and the chat.
  addAction(
    'post.published',
    (post) => {
      void confirmPublication(post).catch((error) => console.error('[confirm]', error));
    },
    200,
    'core',
  );
}

/** Takes entries whose time is over off the site. They become drafts, so nothing is lost. */
export async function withdrawDue(): Promise<number> {
  let done = 0;
  for (const post of await all<Post>(
    "SELECT * FROM {posts} WHERE status = 'publish' AND expires_at IS NOT NULL AND expires_at <= ?",
    now(),
  )) {
    // Somebody may have saved it at this very moment; then the next minute looks again.
    try {
      await savePost({ status: 'draft', expires_at: null }, post.id, undefined, post.version);
    } catch (error) {
      if (error instanceof StaleVersion) continue;
      throw error;
    }
    done++;
    const author = option('publish_mail') ? await findUser(post.editor_id ?? post.author_id) : null;
    if (!author) continue;
    const say = (text: string, values?: Record<string, string>): string => t(text, values, author.language || mainLanguage());
    const url = siteUrl(`/admin/content/${post.type}/${post.id}`);
    await sendMail({
      topic: 'content',
      to: author.email,
      subject: say('Wycofano ze strony: {title}', { title: post.title }),
      html: `<p>${escapeHtml(say('Minęła data wycofania, więc treść jest teraz szkicem:'))} <a href="${url}">${escapeHtml(post.title)}</a></p>`,
    }).catch((error) => console.error('[confirm]', error.message));
  }
  return done;
}
