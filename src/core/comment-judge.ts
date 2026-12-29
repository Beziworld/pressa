import { judgeComment, isReady, REMARKS, type Remark } from './ai.ts';
import { findComment, setCommentStatus, type Comment } from './comments.ts';
import { all, get, insert, json, now, run } from './db.ts';
import { labels, mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option } from './options.ts';
import { addJob, handleJob } from './queue.ts';
import { siteUrl } from './render.ts';
import { escapeHtml } from './util.ts';

/**
 * A second opinion about comments from the model chosen by the owner. It never deletes, never
 * publishes and never teaches the filter of spam: at most a comment that is visible goes back to
 * those that wait for a person. A comment the rules have held is not sent anywhere.
 */
export interface Judgement {
  kind: Remark;
  reason: string;
}
const KIND = "plugin = 'core' AND kind = 'comment-ai'";
const WORDS: Record<Remark, string> = labels({
  spam: 'Reklama albo spam',
  insult: 'Obraża kogoś',
  hate: 'Nawołuje do nienawiści',
  threat: 'Grozi komuś',
  private: 'Ujawnia czyjeś dane',
  other: 'Wymaga uwagi',
});
export const isJudging = (): boolean => ['hint', 'hold'].includes(option('comments_ai')) && isReady();
const waits = (comment: Comment | undefined): comment is Comment => !!comment && ['approved', 'pending'].includes(comment.status);

/** Puts a comment in the queue, so the person who writes waits for nobody. A failure here never stops a comment. */
export async function judgeLater(comment: Comment): Promise<void> {
  if (!isJudging() || !waits(comment)) return;
  await addJob('comment-ai', t('Ocena komentarza przez AI', {}, mainLanguage()), { id: comment.id }).catch((error) =>
    console.error('[ai]', error.message),
  );
}
export async function judgeNow(id: number): Promise<Judgement | null> {
  const comment = await findComment(id);
  if (!isJudging() || !waits(comment)) return null;
  let found: Judgement | null;
  try {
    // An address in the text would tell who has written it, or somebody else.
    found = await judgeComment(comment.content.replace(/[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g, '[e-mail]'), mainLanguage());
  } catch (error) {
    // The usual rules have already had their say, so without the model everything stays as they left it.
    console.error('[ai]', (error as Error).message);
    return null;
  }
  // The person may have corrected or removed the words in the meantime.
  if ((await findComment(id))?.content !== comment.content) return null;
  await forgetJudgement(id);
  if (!found) return null;
  await insert('plugin_records', { plugin: 'core', kind: 'comment-ai', ref: String(id), data: JSON.stringify(found), created_at: now() });
  if (option('comments_ai') === 'hold') await hold(id, found);
  return found;
}
async function hold(id: number, found: Judgement): Promise<void> {
  // What a person has let through stays where the person has put it.
  const comment = await get<Comment>("SELECT * FROM {comments} WHERE id = ? AND status = 'approved' AND cleared = 0", id);
  if (!comment) return;
  await setCommentStatus(id, 'pending');
  if (!option('comments_notify') || !option('admin_email')) return;
  const say = (text: string, values?: Record<string, string>): string => escapeHtml(t(text, values, mainLanguage()));
  const link = escapeHtml(siteUrl(`/admin/comments?id=${id}`));
  await sendMail({
    topic: 'comments',
    to: option('admin_email'),
    subject: t('Komentarz czeka na Twoją decyzję', {}, mainLanguage()),
    html: `<p>${say('AI radzi sprawdzić ten komentarz: {reason}', { reason: judgementText(found, mainLanguage()) })}</p><p>${say('{author} pisze:', { author: comment.author })}</p><p>${escapeHtml(comment.content)}</p><p><a href="${link}">${say('Zdecyduj w panelu')}</a></p>`,
  }).catch((error) => console.error('[mail]', error.message));
}
export const judgementText = ({ kind, reason }: Judgement, code?: string): string =>
  [t(WORDS[kind], {}, code), reason].filter(Boolean).join('. ');

/** Opinions about the given comments, for the screen where a person decides. */
export async function judgementsOf(ids: number[]): Promise<Map<number, Judgement>> {
  if (!ids.length) return new Map();
  const rows = await all<{ ref: string; data: string }>(
    `SELECT ref, data FROM {plugin_records} WHERE ${KIND} AND ref IN (${ids.map(() => '?').join(', ')}) ORDER BY id`,
    ...ids.map(String),
  );
  return new Map(
    rows
      .map((row): [number, Judgement | null] => [Number(row.ref), json<Judgement | null>(row.data, null)])
      .filter((item): item is [number, Judgement] => !!item[1] && Object.hasOwn(REMARKS, item[1].kind)),
  );
}
export const forgetJudgement = async (id: number): Promise<unknown> =>
  run(`DELETE FROM {plugin_records} WHERE ${KIND} AND ref = ?`, String(id));
/** Opinions are of use only while somebody may still decide. */
export const pruneJudgements = async (): Promise<number> =>
  (await run(`DELETE FROM {plugin_records} WHERE ${KIND} AND created_at < ?`, new Date(Date.now() - 90 * 864e5).toISOString())).changes;

export function watchComments(): void {
  handleJob('comment-ai', async ({ data }) => {
    await judgeNow(Number(data.id));
  });
}
