import { allows, canEdit } from './access.ts';
import { all, get, insert, now, run, update } from './db.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { findPost, savePost, type Post } from './posts.ts';
import { siteUrl } from './render.ts';
import { contentTypes } from './types.ts';
import { listUsers, type User } from './users.ts';
import { escapeHtml } from './util.ts';

/** A remark of the editorial team about an entry. Visitors never see it, and answers hang under the first one. */
export interface Note { id: number; post_id: number; parent_id: number | null; user_id: number | null; author: string; content: string; resolved_at: string | null; created_at: string; quote: string | null }

export const listNotes = (postId: number): Promise<Note[]> => all<Note>("SELECT n.id, n.post_id, n.parent_id, n.user_id, COALESCE(u.name, '') AS author, n.content, n.resolved_at, n.created_at, n.quote FROM {editorial_notes} n LEFT JOIN {users} u ON u.id = n.user_id WHERE n.post_id = ? ORDER BY n.id", postId);
const findNote = (id: number): Promise<Note | undefined> => get<Note>('SELECT * FROM {editorial_notes} WHERE id = ?', id);
/** People who may open the entry and can therefore be mentioned. */
export const teamOf = async (post: Post): Promise<User[]> => (await listUsers()).filter((user) => canEdit(user, post));

/** Adds a remark and writes to those it concerns: people mentioned by login, and the author of the remark it answers. */
export async function addNote(post: Post, user: User, text: string, parent: number | null = null, others: number[] = [], quote = ''): Promise<Note[] & { added: number }> {
  const content = text.trim().slice(0, 4000);
  if (!content) throw new Error('Napisz treść uwagi.');
  const above = parent ? await findNote(parent) : undefined;
  if (parent && above?.post_id !== post.id) throw new Error('Nie ma już tej uwagi.');
  const root = above ? (above.parent_id ?? above.id) : null;
  const team = await teamOf(post);
  const logins = new Set([...content.matchAll(/(?:^|[\s(])@([\w.@-]+[\w])/g)].map((match) => match[1].toLowerCase()));
  const mentioned = team.filter((person) => logins.has(person.login.toLowerCase()));
  const everyone = new Set([...mentioned.map((person) => person.id), ...(above?.user_id ? [above.user_id] : []), ...others]);
  everyone.delete(user.id);
  const added = await insert('editorial_notes', { post_id: post.id, parent_id: root, user_id: user.id, content, mentions: `,${[...everyone].join(',')},`, quote: root ? null : quote.replace(/\s+/g, ' ').trim().slice(0, 500) || null, created_at: now() });
  if (root) await update('editorial_notes', root, { resolved_at: null });
  const say = (source: string, values?: Record<string, string>, person?: User): string => t(source, values, person?.language || mainLanguage());
  for (const person of team.filter((item) => everyone.has(item.id))) {
    const url = siteUrl(`/admin/content/${post.type}/${post.id}`);
    sendMail({ to: person.email, subject: say('Uwaga do treści: {title}', { title: post.title }, person), html: `<p>${escapeHtml(say('{author} pisze:', { author: user.name }, person))}</p>${quote && !root ? `<blockquote>${escapeHtml(quote.slice(0, 500))}</blockquote>` : ''}<p>${escapeHtml(content).replace(/\n/g, '<br>')}</p><p><a href="${url}">${url}</a></p>` }).catch((error) => console.error('[mail]', error.message));
  }
  // The new one is named, because several windows of the same person may add at once.
  return Object.assign(await listNotes(post.id), { added });
}
/** Changes whenever a remark comes, goes, or is settled, so that browsers know when to ask for the list. */
export const notesMark = async (postId: number): Promise<string> => Object.values((await get("SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS last, COUNT(resolved_at) AS done FROM {editorial_notes} WHERE post_id = ?", postId))!).join('.');
export async function resolveNote(post: Post, id: number, resolved: boolean): Promise<Note[]> {
  await run('UPDATE {editorial_notes} SET resolved_at = ? WHERE id = ? AND post_id = ? AND parent_id IS NULL', resolved ? now() : null, id, post.id);
  return listNotes(post.id);
}
export async function deleteNote(post: Post, id: number, user: User): Promise<Note[]> {
  const note = await findNote(id);
  if (note?.post_id !== post.id) throw new Error('Nie ma już tej uwagi.');
  if (note.user_id !== user.id && !allows(user, 'others', post.type)) throw new Error('Możesz usunąć tylko własne uwagi.');
  // A thread goes as a whole, so somebody without rights to the others may not take their answers along.
  if (!allows(user, 'others', post.type) && (await get('SELECT 1 AS found FROM {editorial_notes} WHERE parent_id = ? AND (user_id IS NULL OR user_id != ?)', id, user.id))) throw new Error('Ta uwaga ma już odpowiedzi innych osób. Możesz ją oznaczyć jako załatwioną.');
  await run('DELETE FROM {editorial_notes} WHERE id = ?', id);
  return listNotes(post.id);
}
/** Gives an entry back to its author together with what has to change. */
export async function returnPost(post: Post, user: User, text: string): Promise<void> {
  if (!allows(user, 'publish', post.type) || !canEdit(user, post)) throw new Error('Nie masz uprawnień do tej operacji.');
  await addNote(post, user, text, null, post.author_id ? [post.author_id] : []);
  await savePost({ status: 'revise' }, post.id, user.id);
}

export interface Waiting { review: Post[]; revise: Post[]; notes: (Note & { post: Post })[] }
/** What waits for an account: entries to check, own entries given back, and unanswered remarks. */
export async function waitingFor(user: User): Promise<Waiting> {
  const types = contentTypes().filter((type) => allows(user, 'publish', type.name) && allows(user, 'others', type.name)).map((type) => type.name);
  const rows = await all<Note>("SELECT n.id, n.post_id, n.parent_id, n.user_id, COALESCE(u.name, '') AS author, n.content, n.resolved_at, n.created_at, n.quote FROM {editorial_notes} n LEFT JOIN {users} u ON u.id = n.user_id LEFT JOIN {editorial_notes} r ON r.id = n.parent_id WHERE n.mentions LIKE ? AND COALESCE(r.resolved_at, n.resolved_at) IS NULL ORDER BY n.id DESC LIMIT 30", `%,${user.id},%`);
  const seen = new Set<number>();
  const notes: Waiting['notes'] = [];
  for (const row of rows) {
    const thread = row.parent_id ?? row.id;
    if (seen.has(thread)) continue;
    seen.add(thread);
    // An answer of this account means that the remark no longer waits for it.
    const answered = await get('SELECT 1 AS found FROM {editorial_notes} WHERE (id = ? OR parent_id = ?) AND user_id = ? AND id > ?', thread, thread, user.id, row.id);
    const post = answered ? undefined : await findPost(row.post_id);
    if (post && post.status !== 'trash' && canEdit(user, post)) notes.push({ ...row, post });
  }
  return {
    review: types.length ? await all<Post>(`SELECT * FROM {posts} WHERE status = 'pending' AND type IN (${types.map(() => '?').join(', ')}) ORDER BY updated_at LIMIT 20`, ...types) : [],
    revise: await all<Post>("SELECT * FROM {posts} WHERE status = 'revise' AND author_id = ? ORDER BY updated_at DESC LIMIT 20", user.id),
    notes: notes.slice(0, 10),
  };
}
