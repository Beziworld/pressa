import { all, now } from './db.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option } from './options.ts';
import { field, publishDue, savePost, StaleVersion, type Post } from './posts.ts';
import { siteUrl } from './render.ts';
import { findUser } from './users.ts';
import { escapeHtml } from './util.ts';

/** What the team wants to have checked before an entry goes public. */
export interface CheckItem {
  text: string;
  type: string;
  required: boolean;
}
/** The ticked points of an entry, kept with it under this name. */
export const CHECKED = '_checklist';
/** Two points may say the same, one for every type and one for this type, so the type is a part of the mark. */
export const markOf = (item: CheckItem): string => `${item.type}:${item.text.trim()}`;

export const checklistFor = (type: string): CheckItem[] =>
  option('checklist').filter((item) => item.text.trim() && (!item.type || item.type === type));
/** Required points still open. */
export const openPoints = (type: string, ticked: string[]): CheckItem[] =>
  checklistFor(type).filter((item) => item.required && !ticked.includes(markOf(item)));
/** Stops an entry that goes public, now or on its date, as long as a required point is open. One that is public already may be corrected at any time. */
export async function demandChecklist(
  type: string,
  previous: Post | undefined,
  status: string | undefined,
  ticked?: string[],
): Promise<void> {
  if (!['publish', 'future'].includes(status ?? '') || previous?.status === 'publish') return;
  const open = openPoints(type, ticked ?? (previous ? await field<string[]>(CHECKED, previous, []) : []));
  if (open.length) throw new Error(t('Przed publikacją odhacz na liście: {items}.', { items: open.map((item) => item.text).join(', ') }));
}

/** Publishes entries whose date has come. One with an open point, for example a point added later, goes back to the people who check, and its author hears why. */
export async function publishChecked(): Promise<number> {
  if (option('checklist').length)
    for (const post of await all<Post>("SELECT * FROM {posts} WHERE status = 'future' AND published_at <= ?", now())) {
      const open = openPoints(post.type, await field<string[]>(CHECKED, post, []));
      if (!open.length) continue;
      // Somebody may have saved it at this very moment; then the next minute looks again.
      try {
        await savePost({ status: 'pending' }, post.id, post.editor_id ?? undefined, post.version);
      } catch (error) {
        if (error instanceof StaleVersion) continue;
        throw error;
      }
      const author = await findUser(post.editor_id ?? post.author_id);
      if (!author) continue;
      const say = (text: string, values?: Record<string, string>): string => t(text, values, author.language || mainLanguage());
      const url = siteUrl(`/admin/content/${post.type}/${post.id}`);
      await sendMail({
        topic: 'content',
        to: author.email,
        subject: say('Treść nie wyszła o czasie: {title}', { title: post.title }),
        html: `<p>${escapeHtml(say('Przed publikacją odhacz na liście: {items}.', { items: open.map((item) => item.text).join(', ') }))}</p><p><a href="${url}">${url}</a></p>`,
      }).catch((error) => console.error('[checklist]', error));
    }
  return publishDue();
}
