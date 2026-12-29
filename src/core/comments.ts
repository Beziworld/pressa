import { visitorKey } from './antispam.ts';
import { forgetJudgement, judgeLater } from './comment-judge.ts';
import { labels, mainLanguage, t } from './i18n.ts';
import { all, count, get, insert, now, run, transaction, update } from './db.ts';
import { applyFilters, doAction } from './hooks.ts';
import { sendMail } from './mail.ts';
import { option, setOption } from './options.ts';
import { learn, listed, noteHeld, type Reason } from './spam.ts';
import { findPost, permalink, type Post } from './posts.ts';
import { sign, signedEquals, siteUrl } from './render.ts';
import { contentType } from './types.ts';
import { can, inTurn, type User } from './users.ts';
import { escapeHtml, safeUrl } from './util.ts';

export type CommentStatus = 'approved' | 'pending' | 'spam' | 'trash';
export const COMMENT_STATUS: Record<CommentStatus, string> = labels({
  approved: 'Zatwierdzony',
  pending: 'Oczekuje',
  spam: 'Spam',
  trash: 'W koszu',
});
export interface Comment {
  id: number;
  post_id: number;
  parent_id: number | null;
  user_id: number | null;
  author: string;
  email: string;
  url: string;
  content: string;
  status: CommentStatus;
  created_at: string;
  /** Whether the person wants to hear about answers. */ notify: number;
  edited_at: string | null;
  /** How many readers have complained since the last decision. */ reports: number;
  replies?: Comment[];
}

/** Whether this kind of entry has a discussion at all, even a closed one. */
export const commentsOffered = (post: Post): boolean => !!contentType(post.type)?.supports.includes('comments');
export function commentsOpen(post: Post): boolean {
  const days = option('comments_close_days');
  return (
    option('comments_enabled') &&
    !!contentType(post.type)?.supports.includes('comments') &&
    !!post.comments_open &&
    post.status === 'publish' &&
    !(days > 0 && Date.now() - Date.parse(post.published_at ?? post.created_at) > days * 864e5)
  );
}
export async function commentTree(postId: number): Promise<Comment[]> {
  const list = (await all<Comment>("SELECT * FROM {comments} WHERE post_id = ? AND status = 'approved' ORDER BY id", postId)).map(
    (comment) => ({ ...comment, replies: [] as Comment[] }),
  );
  const byId = new Map(list.map((comment) => [comment.id, comment]));
  return list.filter((comment) => {
    const parent = comment.parent_id ? byId.get(comment.parent_id) : undefined;
    parent?.replies.push(comment);
    return !parent;
  });
}
export const commentCount = (postId: number): Promise<number> =>
  count("SELECT COUNT(*) FROM {comments} WHERE post_id = ? AND status = 'approved'", postId);

export interface CommentInput {
  author: string;
  email: string;
  url: string;
  content: string;
  parent_id: number | null;
  notify?: boolean;
}
export async function addComment(post: Post, input: CommentInput, user: User | null, address = '', held: Reason[] = []): Promise<Comment> {
  if (!commentsOpen(post)) throw new Error('Komentarze są wyłączone.');
  if (!user && option('comments_members')) throw new Error('Zaloguj się, aby skomentować.');
  const author = user?.name ?? input.author.trim().slice(0, 100);
  const email = user?.email ?? input.email.trim().slice(0, 190);
  const content = input.content.trim().slice(0, 5000);
  if (!author || !/^\S+@\S+\.\S+$/.test(email) || content.length < 2) throw new Error('Podaj imię, poprawny e-mail i treść komentarza.');
  const moderator = can(user, 'moderate');
  const visitor = address ? visitorKey('comment', address) : '';
  const links = (content.match(/https?:\/\//g) ?? []).length;
  const reasons = moderator
    ? []
    : [
        ...new Set<Reason>([
          ...held,
          ...(links > 2 ? ['links' as const] : []),
          ...(listed({ author, email, url: input.url, text: content, address }) ? ['blocked' as const] : []),
        ]),
      ];
  const initial: CommentStatus = moderator ? 'approved' : reasons.length ? 'spam' : option('comments_moderation') ? 'pending' : 'approved';
  const status = await applyFilters('comment.status', initial, { author, email, content });
  const parent =
    input.parent_id && (await get('SELECT id FROM {comments} WHERE id = ? AND post_id = ?', input.parent_id, post.id))
      ? input.parent_id
      : null;
  const limit = moderator || !visitor ? 0 : option('comments_per_hour');
  // Comments of one address are stored one after another, so a burst cannot get ahead of the limit.
  const id = await inTurn(`comment:${visitor || Math.random()}`, async () => {
    if (
      limit > 0 &&
      (await count(
        'SELECT COUNT(*) FROM {comments} WHERE visitor = ? AND created_at >= ? AND created_at <= ?',
        visitor,
        new Date(Date.now() - 36e5).toISOString(),
        new Date(Date.now() + 6e4).toISOString(),
      )) >= limit
    )
      throw new Error('Za dużo komentarzy w krótkim czasie. Spróbuj ponownie za godzinę.');
    return insert('comments', {
      post_id: post.id,
      parent_id: parent,
      user_id: user?.id ?? null,
      author,
      email,
      url: safeUrl(input.url).slice(0, 400),
      content,
      status,
      visitor,
      notify: input.notify ? 1 : 0,
      trashed_at: status === 'trash' ? now() : null,
      created_at: now(),
    });
  });
  const comment = (await get<Comment>('SELECT * FROM {comments} WHERE id = ?', id))!;
  if (status === 'spam') await noteHeld(`comment:${id}`, reasons);
  await doAction('comment.created', comment);
  if (!moderator) await judgeLater(comment);
  if (status === 'approved') await tellAnswer(comment);
  if (option('comments_notify') && status !== 'spam' && option('admin_email')) {
    sendMail({
      topic: 'comments',
      to: option('admin_email'),
      subject: t('Nowy komentarz: {title}', { title: post.title }, mainLanguage()),
      html: `<p>${escapeHtml(t('{author} pisze:', { author }, mainLanguage()))}</p><p>${escapeHtml(content)}</p><p><a href="${escapeHtml(siteUrl(`/admin/comments?id=${id}`))}">${escapeHtml(t(status === 'pending' ? 'Zatwierdź albo odrzuć w panelu' : 'Zobacz w panelu', {}, mainLanguage()))}</a></p>`,
    }).catch((error) => console.error('[mail]', error.message));
  }
  return comment;
}
export const findComment = (id: number): Promise<Comment | undefined> => get<Comment>('SELECT * FROM {comments} WHERE id = ?', id);
export async function setCommentStatus(id: number, status: CommentStatus): Promise<void> {
  const comment = await findComment(id);
  if (!comment || comment.status === status) return;
  // A decision of a person settles the complaints, and later ones do not hide the comment again.
  await update('comments', id, {
    status,
    trashed_at: status === 'trash' ? now() : null,
    ...(status === 'approved' ? { reports: 0, cleared: 1 } : {}),
  });
  // Only a decision about spam teaches the filter; the trash may mean anything.
  if (status === 'spam' || status === 'approved')
    await learn(
      `comment:${id}`,
      { author: comment.author, email: comment.email, url: comment.url, text: comment.content },
      status === 'spam',
    );
  await doAction('comment.status', { ...comment, status }, comment.status);
  if (status !== 'approved') return;
  await tellAnswer(comment);
  for (const answer of await all<Comment>(
    "SELECT * FROM {comments} WHERE parent_id = ? AND status = 'approved' AND told = 0 ORDER BY id",
    id,
  ))
    await tellAnswer(answer);
}
/** Lets a complaint go without a change of the status. */
export async function clearReports(id: number): Promise<void> {
  await run('UPDATE {comments} SET reports = 0, cleared = 1 WHERE id = ?', id);
}

/* Messages about answers */
const noticeKey = (id: number): string => `${id}.${sign(`comment-notices:${id}`)}`;
/** Number of the comment a link from a message belongs to, or 0. */
export function readNoticeKey(key: string): number {
  const [id, check = ''] = key.split('.');
  return /^\d{1,15}$/.test(id) && signedEquals(`comment-notices:${id}`, check) ? Number(id) : 0;
}
/** Turns messages on for one comment, or off for every comment written from the same address. */
export async function setNotices(id: number, on: boolean): Promise<boolean> {
  const comment = await findComment(id);
  if (!comment?.email) return false;
  if (on) await run('UPDATE {comments} SET notify = 1 WHERE id = ?', id);
  else await run('UPDATE {comments} SET notify = 0 WHERE LOWER(email) = ?', comment.email.toLowerCase());
  return true;
}
/** Writes to the person whose comment got an answer: once for each answer, and only after it is visible. */
async function tellAnswer(answer: Comment): Promise<void> {
  const parent = answer.parent_id ? await findComment(answer.parent_id) : undefined;
  // Nobody can read the conversation before the first comment is visible, so the message waits for its approval.
  if (parent && !['approved', 'trash'].includes(parent.status)) return;
  // The mark is set first, so two decisions at the same moment send one message.
  if (!(await run('UPDATE {comments} SET told = 1 WHERE id = ? AND told = 0', answer.id)).changes) return;
  if (!parent?.notify || !parent.email || parent.status !== 'approved' || parent.email.toLowerCase() === answer.email.toLowerCase()) return;
  const post = await findPost(answer.post_id);
  if (!post || post.status !== 'publish') return;
  const code = post.language || mainLanguage();
  const say = (text: string, values?: Record<string, string>): string => t(text, values, code);
  const stop = siteUrl(`/pressa/comment?stop=${noticeKey(parent.id)}`);
  sendMail({
    to: parent.email,
    subject: say('Ktoś odpowiedział na Twój komentarz: {title}', { title: post.title }),
    html: `<p>${escapeHtml(say('{author} pisze:', { author: answer.author }))}</p><p style="white-space:pre-line">${escapeHtml(answer.content)}</p><p><a href="${escapeHtml(siteUrl(await permalink(post)))}#komentarz-${answer.id}">${escapeHtml(say('Zobacz rozmowę'))}</a></p><p><small>${escapeHtml(say('Dostajesz tę wiadomość, bo ktoś poprosił o nią przy komentarzu z tym adresem.'))} <a href="${escapeHtml(stop)}">${escapeHtml(say('Nie pisz więcej'))}</a></small></p>`,
    headers: { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  }).catch((error) => console.error('[mail]', error.message));
}

/* A few minutes to correct one's own comment */
export const OWN_COOKIE = 'pressa_comment';
export const ownKey = (id: number): string => `${id}.${sign(`comment-own:${id}`)}`;
/** The comment that this browser or account may still correct, if the time has not run out. */
export async function ownComment(postId: number, cookie: string | undefined, user: User | null, wanted = 0): Promise<Comment | undefined> {
  const minutes = option('comments_edit_minutes');
  if (minutes <= 0) return undefined;
  const [id, check = ''] = (cookie ?? '').split('.');
  const mine = /^\d{1,15}$/.test(id) && signedEquals(`comment-own:${id}`, check) ? Number(id) : 0;
  const since = new Date(Date.now() - minutes * 6e4).toISOString();
  const rows = await all<Comment>(
    "SELECT * FROM {comments} WHERE post_id = ? AND created_at > ? AND status IN ('approved', 'pending') AND (id = ? OR user_id = ?) ORDER BY id DESC",
    postId,
    since,
    mine,
    user?.id ?? 0,
  );
  return wanted ? rows.find((row) => row.id === wanted) : rows[0];
}
/** Puts corrected words in place of the first ones. They pass the same checks as a new comment. */
export async function correctComment(
  comment: Comment,
  text: string,
  user: User | null,
  address = '',
  held: Reason[] = [],
): Promise<Comment> {
  const content = text.trim().slice(0, 5000);
  if (content.length < 2) throw new Error('Napisz treść komentarza.');
  if (content === comment.content) return comment;
  const moderator = can(user, 'moderate');
  const links = (content.match(/https?:\/\//g) ?? []).length;
  const reasons = moderator
    ? []
    : [
        ...new Set<Reason>([
          ...held,
          ...(links > 2 ? ['links' as const] : []),
          ...(listed({ author: comment.author, email: comment.email, url: comment.url, text: content, address })
            ? ['blocked' as const]
            : []),
        ]),
      ];
  const status: CommentStatus = moderator
    ? comment.status
    : reasons.length
      ? 'spam'
      : option('comments_moderation')
        ? 'pending'
        : comment.status;
  await update('comments', comment.id, { content, status, edited_at: now() });
  if (reasons.length) await noteHeld(`comment:${comment.id}`, reasons);
  const fresh = (await findComment(comment.id))!;
  await doAction('comment.status', fresh, comment.status);
  await forgetJudgement(comment.id);
  if (!moderator) await judgeLater(fresh);
  return fresh;
}

/** A complaint of a reader, counted once for each address. Enough of them hide the comment until somebody decides. */
export async function reportComment(id: number, address: string): Promise<boolean> {
  const comment = await get<Comment & { cleared: number }>("SELECT * FROM {comments} WHERE id = ? AND status = 'approved'", id);
  if (!comment) return false;
  const ref = `${id}:${visitorKey('report', address)}`;
  await inTurn(`report:${ref}`, async () => {
    if (await get("SELECT 1 AS found FROM {plugin_records} WHERE plugin = 'core' AND kind = 'report' AND ref = ?", ref)) return;
    await insert('plugin_records', { plugin: 'core', kind: 'report', ref, data: 'null', created_at: now() });
    await run('UPDATE {comments} SET reports = reports + 1 WHERE id = ?', id);
    const total = Number((await get('SELECT reports FROM {comments} WHERE id = ?', id))?.reports);
    const limit = option('comments_hide_after');
    const hide = limit > 0 && total >= limit && !comment.cleared;
    if (hide) await setCommentStatus(id, 'pending');
    if ((total === 1 || hide) && option('comments_notify') && option('admin_email')) {
      const say = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());
      sendMail({
        topic: 'comments',
        to: option('admin_email'),
        subject: hide ? say('Ukryliśmy zgłoszony komentarz') : say('Ktoś zgłosił komentarz'),
        html: `<p>${escapeHtml(say('{author} pisze:', { author: comment.author }))}</p><p>${escapeHtml(comment.content)}</p><p><a href="${escapeHtml(siteUrl(`/admin/comments?id=${id}`))}">${escapeHtml(say('Zdecyduj w panelu'))}</a></p>`,
      }).catch((error) => console.error('[mail]', error.message));
    }
  });
  return true;
}
/** Marks of who has complained are needed only as long as the matter is fresh. */
export const pruneReports = async (): Promise<number> =>
  (
    await run(
      "DELETE FROM {plugin_records} WHERE plugin = 'core' AND kind = 'report' AND created_at < ?",
      new Date(Date.now() - 30 * 864e5).toISOString(),
    )
  ).changes;
/** Answers to a deleted comment move to the one above it. With `trashedBefore` it goes only if it is still in the trash since then. */
export async function deleteComment(id: number, trashedBefore?: string): Promise<boolean> {
  const comment = await findComment(id);
  if (!comment) return false;
  const deleted = await transaction(async () => {
    if (
      trashedBefore &&
      !(await get("SELECT 1 AS found FROM {comments} WHERE id = ? AND status = 'trash' AND trashed_at <= ?", id, trashedBefore))
    )
      return false;
    await run('UPDATE {comments} SET parent_id = ? WHERE parent_id = ?', comment.parent_id, id);
    return (await run('DELETE FROM {comments} WHERE id = ?', id)).changes > 0;
  });
  if (deleted) await forgetJudgement(id);
  if (deleted) await doAction('comment.deleted', comment);
  return deleted;
}
/** Puts the address of an author on the list of those whose comments are held as spam. */
export async function blockAuthor(id: number): Promise<string> {
  const email = (await findComment(id))?.email.trim().toLowerCase();
  if (!email) throw new Error('Ten komentarz nie ma adresu e-mail, więc nie ma czego zablokować.');
  if ((await get<{ role: string }>('SELECT role FROM {users} WHERE LOWER(email) = ?', email))?.role === 'administrator')
    throw new Error('To adres administratora tej witryny.');
  if (!isListed(email)) await setOption('comments_blocked', `${option('comments_blocked').trimEnd()}\n${email}`.trim());
  return email;
}
export const isListed = (email: string): boolean =>
  option('comments_blocked')
    .split('\n')
    .some((line) => line.trim().toLowerCase() === email.trim().toLowerCase());
export async function listComments(
  status: string,
  page = 1,
  perPage = 30,
  { search = '', post = 0, id = 0 }: { search?: string; post?: number; id?: number } = {},
): Promise<{ items: (Comment & { post?: Post })[]; pages: number; total: number }> {
  const known = Object.hasOwn(COMMENT_STATUS, status);
  const where = [
    // A single comment is shown in whatever state it is.
    id
      ? 'id = ?'
      : known
        ? 'status = ?'
        : status === 'reported'
          ? "reports > 0 AND status IN ('approved', 'pending')"
          : "status IN ('approved', 'pending')",
  ];
  const params: (string | number)[] = id ? [id] : known ? [status] : [];
  if (post) {
    where.push('post_id = ?');
    params.push(post);
  }
  const wanted = search.trim().toLowerCase();
  if (wanted) {
    const like = `%${wanted.replace(/[!%_]/g, '!$&')}%`;
    where.push(`(${['author', 'email', 'content'].map((column) => `LOWER(${column}) LIKE ? ESCAPE '!'`).join(' OR ')})`);
    params.push(like, like, like);
  }
  const filter = where.join(' AND ');
  const items = await all<Comment>(
    `SELECT * FROM {comments} WHERE ${filter} ORDER BY id DESC LIMIT ? OFFSET ?`,
    ...params,
    perPage,
    (page - 1) * perPage,
  );
  const total = await count(`SELECT COUNT(*) FROM {comments} WHERE ${filter}`, ...params);
  return {
    items: await Promise.all(items.map(async (comment) => ({ ...comment, post: await findPost(comment.post_id) }))),
    pages: Math.ceil(total / perPage),
    total,
  };
}
