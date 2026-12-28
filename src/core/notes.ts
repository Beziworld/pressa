import { randomBytes, timingSafeEqual } from 'node:crypto';
import { allows, canEdit } from './access.ts';
import { all, get, insert, now, run, update } from './db.ts';
import { levelOf, reaches } from './doc-access.ts';
import { applyFilters } from './hooks.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { findPost, savePost, type Post } from './posts.ts';
import { sign, siteUrl } from './render.ts';
import { contentTypes } from './types.ts';
import { findUser, listUsers, type User } from './users.ts';
import { escapeHtml } from './util.ts';

/** A remark of the editorial team about an entry. Visitors never see it, and answers hang under the first one. */
export interface Note {
  id: number;
  post_id: number;
  parent_id: number | null;
  user_id: number | null;
  author: string;
  content: string;
  resolved_at: string | null;
  created_at: string;
  quote: string | null;
  /** The person who is to do something about it. */ assigned_to: number | null;
  assignee: string;
  /** The suggestion it explains or talks about. */ suggestion: string | null;
  guest: string | null;
}

export const listNotes = (postId: number): Promise<Note[]> =>
  all<Note>(
    "SELECT n.id, n.post_id, n.parent_id, n.user_id, COALESCE(u.name, n.guest, '') AS author, n.content, n.resolved_at, n.created_at, n.quote, n.assigned_to, COALESCE(w.name, '') AS assignee, n.suggestion, n.guest FROM {editorial_notes} n LEFT JOIN {users} u ON u.id = n.user_id LEFT JOIN {users} w ON w.id = n.assigned_to WHERE n.post_id = ? ORDER BY n.id",
    postId,
  );
const findNote = (id: number): Promise<Note | undefined> => get<Note>('SELECT * FROM {editorial_notes} WHERE id = ?', id);
/** People who may open the entry and can therefore be mentioned. */
export async function teamOf(post: Post): Promise<User[]> {
  const invited = new Set(
    (await all("SELECT user_id FROM {doc_access} WHERE post_id = ? AND state = 'given' AND role <> 'read'", post.id)).map((row) =>
      Number(row.user_id),
    ),
  );
  return (await listUsers()).filter((user) => canEdit(user, post) || invited.has(user.id) || allows(user, 'suggest', post.type));
}

interface More {
  others?: number[];
  quote?: string;
  assign?: number | null;
  suggestion?: string;
}
/** Adds a remark and writes to those it concerns: people mentioned by login, whoever is to deal with it, and the author of the remark it answers. */
export async function addNote(
  post: Post,
  user: User | { id: null; name: string },
  text: string,
  parent: number | null = null,
  { others = [], quote = '', assign = null, suggestion = '' }: More = {},
): Promise<Note[] & { added: number }> {
  const content = text.trim().slice(0, 4000);
  if (!content) throw new Error('Napisz treść uwagi.');
  const above = parent ? await findNote(parent) : undefined;
  if (parent && above?.post_id !== post.id) throw new Error('Nie ma już tej uwagi.');
  const root = above ? (above.parent_id ?? above.id) : null;
  const first = root && root !== above?.id ? await findNote(root) : above;
  const team = await teamOf(post);
  const logins = new Set([...content.matchAll(/(?:^|[\s(])@([\w.@-]+[\w])/g)].map((match) => match[1].toLowerCase()));
  const mentioned = team.filter((person) => logins.has(person.login.toLowerCase()));
  const helper = root ? null : (team.find((person) => person.id === assign) ?? null);
  const everyone = new Set([
    ...mentioned.map((person) => person.id),
    ...(above?.user_id ? [above.user_id] : []),
    ...(first?.assigned_to ? [first.assigned_to] : []),
    ...(helper ? [helper.id] : []),
    ...others,
  ]);
  if (user.id) everyone.delete(user.id);
  const added = await insert('editorial_notes', {
    post_id: post.id,
    parent_id: root,
    user_id: user.id,
    guest: user.id ? null : user.name.slice(0, 100),
    content,
    mentions: `,${[...everyone].join(',')},`,
    quote: root ? null : quote.replace(/\s+/g, ' ').trim().slice(0, 500) || null,
    assigned_to: helper?.id ?? null,
    suggestion: /^[a-z0-9]{4,12}$/.test(suggestion) && !root ? suggestion : null,
    created_at: now(),
  });
  if (root) await update('editorial_notes', root, { resolved_at: null });
  for (const person of team.filter((item) => everyone.has(item.id)))
    await tellNote(post, person, {
      id: root ?? added,
      author: user.name,
      content,
      quote: root ? '' : quote,
      task: helper?.id === person.id,
    });
  // The new one is named, because several windows of the same person may add at once.
  return Object.assign(await listNotes(post.id), { added });
}
const markOf = (note: number, person: number): string => sign(`note:${note}:${person}`).slice(0, 24);
/** Writes about a remark. The person can answer from the letter: with the button in it, or by an ordinary reply when the site reads a mailbox. */
async function tellNote(
  post: Post,
  person: User,
  { id, author, content, quote, task }: { id: number; author: string; content: string; quote: string; task: boolean },
): Promise<void> {
  const say = (source: string, values?: Record<string, string>): string => t(source, values, person.language || mainLanguage());
  const url = siteUrl(`/admin/content/${post.type}/${post.id}#note-${id}`);
  const answer = siteUrl(`/pressa/reply/${id}-${person.id}-${markOf(id, person.id)}`);
  const box = await applyFilters('mail.answers', '');
  await sendMail({
    topic: 'content',
    to: person.email,
    subject: task ? say('Zadanie dla Ciebie: {title}', { title: post.title }) : say('Uwaga do treści: {title}', { title: post.title }),
    ...(box ? { replyTo: box } : {}),
    headers: {
      'Message-ID': `<note-${id}-${person.id}-${markOf(id, person.id)}-${randomBytes(6).toString('hex')}@${new URL(siteUrl('/')).hostname}>`,
    },
    html: `<p>${escapeHtml(say('{author} pisze:', { author }))}</p>${quote ? `<blockquote>${escapeHtml(quote.slice(0, 500))}</blockquote>` : ''}<p>${escapeHtml(content).replace(/\n/g, '<br>')}</p><p><a href="${answer}">${escapeHtml(say('Odpowiedz'))}</a> &nbsp; <a href="${url}">${escapeHtml(say('Otwórz dokument'))}</a></p>${box ? `<p><small>${escapeHtml(say('Możesz też po prostu odpisać na tę wiadomość.'))}</small></p>` : ''}`,
  }).catch((error) => console.error('[mail]', error.message));
}
/** The remark and the person behind an address from a letter, or undefined when it is made up or no longer valid. */
export async function noteBehind(key: string): Promise<{ note: Note; post: Post; user: User } | undefined> {
  const [, id, person, mark] = /^(\d{1,12})-(\d{1,12})-([\w-]{24})$/.exec(key) ?? [];
  if (!id || !timingSafeEqual(Buffer.from(mark), Buffer.from(markOf(Number(id), Number(person))))) return undefined;
  const note = await findNote(Number(id));
  const user = await findUser(Number(person));
  const post = note && (await findPost(note.post_id));
  // The address is as good as the access of its owner, so it ends together with it.
  return note &&
    user &&
    !user.disabled &&
    post &&
    post.status !== 'trash' &&
    Date.parse(note.created_at) > Date.now() - 60 * 864e5 &&
    reaches(await levelOf(user, post), 'comment')
    ? { note, post, user }
    : undefined;
}
/** Takes a letter that answers a remark. Returns false for any other letter. */
export async function answerByMail({ from, references, text }: { from: string; references: string; text: string }): Promise<boolean> {
  const [, key] = /<note-(\d{1,12}-\d{1,12}-[\w-]{24})-[0-9a-f]{12}@/.exec(references) ?? [];
  const found = key ? await noteBehind(key) : undefined;
  if (!found || found.user.email.toLowerCase() !== from.trim().toLowerCase()) return false;
  if (text.trim()) await addNote(found.post, found.user, text, found.note.id);
  return true;
}
/** Short answers that need no words. */
export const NOTE_MARKS = ['👍', '✅', '❤️', '👀', '❓'];
export async function markNote(post: Post, id: number, user: User, mark: string): Promise<Note[]> {
  if (!NOTE_MARKS.includes(mark) || (await findNote(id))?.post_id !== post.id) throw new Error('Nie ma już tej uwagi.');
  const { changes } = await run('DELETE FROM {note_marks} WHERE note_id = ? AND user_id = ? AND mark = ?', id, user.id, mark);
  if (!changes) await run('INSERT INTO {note_marks} (note_id, user_id, mark) VALUES (?, ?, ?)', id, user.id, mark).catch(() => undefined);
  return listNotes(post.id);
}
export const marksOf = (postId: number): Promise<{ note_id: number; mark: string; user_id: number; name: string }[]> =>
  all(
    'SELECT m.note_id, m.mark, m.user_id, u.name FROM {note_marks} m JOIN {editorial_notes} n ON n.id = m.note_id JOIN {users} u ON u.id = m.user_id WHERE n.post_id = ? ORDER BY m.mark, u.name',
    postId,
  );
/** Hands a remark over to a person as a task, or takes the task back. */
export async function assignNote(post: Post, id: number, user: User, person: number | null): Promise<Note[]> {
  const note = await findNote(id);
  if (note?.post_id !== post.id || note.parent_id) throw new Error('Nie ma już tej uwagi.');
  const helper = person ? (await teamOf(post)).find((item) => item.id === person) : null;
  if (person && !helper) throw new Error('Ta osoba nie ma dostępu do tej treści.');
  if ((note.assigned_to ?? null) === (helper?.id ?? null)) return listNotes(post.id);
  await update('editorial_notes', id, { assigned_to: helper?.id ?? null, ...(helper ? { resolved_at: null } : {}) });
  if (helper && helper.id !== user.id)
    await tellNote(post, helper, { id, author: user.name, content: note.content, quote: note.quote ?? '', task: true });
  return listNotes(post.id);
}
/** Changes whenever a remark comes, goes, or is settled, so that browsers know when to ask for the list. */
export const notesMark = async (postId: number): Promise<string> =>
  [
    (await get(
      'SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS last, COUNT(resolved_at) AS done, COALESCE(SUM(assigned_to), 0) AS tasks FROM {editorial_notes} WHERE post_id = ?',
      postId,
    ))!,
    (await get(
      'SELECT COUNT(*) AS n, COALESCE(MAX(m.note_id * 7 + m.user_id), 0) AS last FROM {note_marks} m JOIN {editorial_notes} n ON n.id = m.note_id WHERE n.post_id = ?',
      postId,
    ))!,
  ]
    .flatMap((row) => Object.values(row))
    .join('.');
export async function resolveNote(post: Post, id: number, resolved: boolean): Promise<Note[]> {
  await run(
    'UPDATE {editorial_notes} SET resolved_at = ? WHERE id = ? AND post_id = ? AND parent_id IS NULL',
    resolved ? now() : null,
    id,
    post.id,
  );
  return listNotes(post.id);
}
export async function deleteNote(post: Post, id: number, user: User): Promise<Note[]> {
  const note = await findNote(id);
  if (note?.post_id !== post.id) throw new Error('Nie ma już tej uwagi.');
  if (note.user_id !== user.id && !allows(user, 'others', post.type)) throw new Error('Możesz usunąć tylko własne uwagi.');
  // A thread goes as a whole, so somebody without rights to the others may not take their answers along.
  if (
    !allows(user, 'others', post.type) &&
    (await get('SELECT 1 AS found FROM {editorial_notes} WHERE parent_id = ? AND (user_id IS NULL OR user_id != ?)', id, user.id))
  )
    throw new Error('Ta uwaga ma już odpowiedzi innych osób. Możesz ją oznaczyć jako załatwioną.');
  await run('DELETE FROM {editorial_notes} WHERE id = ?', id);
  return listNotes(post.id);
}
/** Gives an entry back to its author together with what has to change. */
export async function returnPost(post: Post, user: User, text: string): Promise<void> {
  if (!allows(user, 'publish', post.type) || !canEdit(user, post)) throw new Error('Nie masz uprawnień do tej operacji.');
  await addNote(post, user, text, null, { others: post.author_id ? [post.author_id] : [] });
  await savePost({ status: 'revise' }, post.id, user.id);
}

export interface Waiting {
  review: Post[];
  revise: Post[];
  notes: (Note & { post: Post })[];
}
/** What waits for an account: entries to check, own entries given back, and unanswered remarks. */
export async function waitingFor(user: User): Promise<Waiting> {
  const types = contentTypes()
    .filter((type) => allows(user, 'publish', type.name) && allows(user, 'others', type.name))
    .map((type) => type.name);
  const rows = await all<Note>(
    "SELECT n.id, n.post_id, n.parent_id, n.user_id, COALESCE(u.name, n.guest, '') AS author, n.content, n.resolved_at, n.created_at, n.quote, n.assigned_to, COALESCE(w.name, '') AS assignee, n.suggestion, n.guest FROM {editorial_notes} n LEFT JOIN {users} u ON u.id = n.user_id LEFT JOIN {users} w ON w.id = n.assigned_to LEFT JOIN {editorial_notes} r ON r.id = n.parent_id WHERE (n.mentions LIKE ? OR n.assigned_to = ?) AND COALESCE(r.resolved_at, n.resolved_at) IS NULL ORDER BY n.id DESC LIMIT 30",
    `%,${user.id},%`,
    user.id,
  );
  const seen = new Set<number>();
  const notes: Waiting['notes'] = [];
  for (const row of rows) {
    const thread = row.parent_id ?? row.id;
    if (seen.has(thread)) continue;
    seen.add(thread);
    // An answer of this account means that the remark no longer waits for it.
    const answered =
      row.assigned_to === user.id
        ? undefined
        : await get(
            'SELECT 1 AS found FROM {editorial_notes} WHERE (id = ? OR parent_id = ?) AND user_id = ? AND id > ?',
            thread,
            thread,
            user.id,
            row.id,
          );
    const post = answered ? undefined : await findPost(row.post_id);
    if (post && post.status !== 'trash' && reaches(await levelOf(user, post), 'comment')) notes.push({ ...row, post });
  }
  return {
    review: types.length
      ? await all<Post>(
          `SELECT * FROM {posts} WHERE status = 'pending' AND type IN (${types.map(() => '?').join(', ')}) ORDER BY updated_at LIMIT 20`,
          ...types,
        )
      : [],
    revise: await all<Post>("SELECT * FROM {posts} WHERE status = 'revise' AND author_id = ? ORDER BY updated_at DESC LIMIT 20", user.id),
    notes: notes.slice(0, 10),
  };
}
