import { allows, canEdit, editable } from './access.ts';
import { all, get, now, run, type Row } from './db.ts';
import { labels, mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { findPost, type Post } from './posts.ts';
import { siteUrl } from './render.ts';
import { allTypes } from './types.ts';
import { findUser, listUsers, type User } from './users.ts';
import { escapeHtml } from './util.ts';

/**
 * Access to a single entry, given to one person beside the permissions of their role. It opens
 * that entry and nothing else of the panel.
 */
export type DocRole = 'read' | 'comment' | 'suggest' | 'edit';
export const DOC_ROLES: Record<DocRole, string> = labels({
  read: 'Czyta',
  comment: 'Komentuje',
  suggest: 'Sugeruje zmiany',
  edit: 'Edytuje',
});
const RANK: DocRole[] = ['read', 'comment', 'suggest', 'edit'];
export const isDocRole = (value: unknown): value is DocRole => RANK.includes(value as DocRole);
export const reaches = (level: DocRole | null, wanted: DocRole): boolean => !!level && RANK.indexOf(level) >= RANK.indexOf(wanted);

/** What an account may do in an entry, or null when it may not even see it here. */
export async function levelOf(user: User | null, post: Post): Promise<DocRole | null> {
  if (!user) return null;
  if (canEdit(user, post)) return 'edit';
  const row = await get("SELECT role FROM {doc_access} WHERE post_id = ? AND user_id = ? AND state = 'given'", post.id, user.id);
  const given = isDocRole(row?.role) ? row.role : null;
  // A text that visitors read is changed only by those who may publish; others propose.
  if (given === 'edit' && ['publish', 'future', 'private'].includes(post.status) && !allows(user, 'publish', post.type)) return 'suggest';
  return !reaches(given, 'suggest') && allows(user, 'suggest', post.type) ? 'suggest' : given;
}
export interface Member {
  id: number;
  name: string;
  email: string;
  role: DocRole;
  state: 'given' | 'asked';
  note: string;
  seen_at: string | null;
}
export const membersOf = (post: Post): Promise<Member[]> =>
  all<Member>(
    'SELECT u.id, u.name, u.email, a.role, a.state, a.note, v.seen_at FROM {doc_access} a JOIN {users} u ON u.id = a.user_id LEFT JOIN {doc_visits} v ON v.post_id = a.post_id AND v.user_id = a.user_id WHERE a.post_id = ? ORDER BY CASE WHEN a.state = ? THEN 0 ELSE 1 END, u.name',
    post.id,
    'asked',
  );
/** Others who have opened the entry thanks to their role. */
export const visitorsOf = (post: Post): Promise<{ name: string; seen_at: string }[]> =>
  all(
    'SELECT u.name, v.seen_at FROM {doc_visits} v JOIN {users} u ON u.id = v.user_id WHERE v.post_id = ? AND NOT EXISTS (SELECT 1 FROM {doc_access} a WHERE a.post_id = v.post_id AND a.user_id = v.user_id) ORDER BY v.seen_at DESC LIMIT 30',
    post.id,
  );

async function put(post: Post, user: number, role: DocRole, state: 'given' | 'asked', note: string, by: number | null): Promise<void> {
  const { changes } = await run(
    'UPDATE {doc_access} SET role = ?, state = ?, note = ?, by_id = ? WHERE post_id = ? AND user_id = ?',
    role,
    state,
    note,
    by,
    post.id,
    user,
  );
  if (!changes)
    await run(
      'INSERT INTO {doc_access} (post_id, user_id, role, state, note, by_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      post.id,
      user,
      role,
      state,
      note,
      by,
      now(),
    );
}
export const docUrl = (post: Pick<Post, 'type' | 'id'>): string => siteUrl(`/admin/content/${post.type}/${post.id}`);
async function tell(person: User, subject: string, lines: string[], url: string): Promise<void> {
  await sendMail({
    topic: 'content',
    to: person.email,
    subject,
    html: `${lines
      .filter(Boolean)
      .map((line) => `<p>${escapeHtml(line)}</p>`)
      .join('')}<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>`,
  }).catch((error) => console.error('[mail]', error.message));
}
const voice =
  (person: User) =>
  (source: string, values: Record<string, string> = {}): string =>
    t(source, values, person.language || mainLanguage());
/** Gives a person access, or changes it. Whoever gives it must be able to edit the entry. */
export async function giveAccess(by: User, post: Post, person: User, role: DocRole, note = ''): Promise<void> {
  if (!canEdit(by, post)) throw new Error('Nie masz uprawnień do tej operacji.');
  if (person.id === by.id) throw new Error('Masz już dostęp do tej treści.');
  const before = await get('SELECT role, state FROM {doc_access} WHERE post_id = ? AND user_id = ?', post.id, person.id);
  await put(post, person.id, role, 'given', '', by.id);
  if (before?.state === 'given') return;
  const say = voice(person);
  await tell(
    person,
    say('Masz dostęp do dokumentu: {title}', { title: post.title }),
    [
      say('{name} udostępnia Ci dokument. Twoja rola: {role}.', {
        name: by.name,
        role: t(DOC_ROLES[role], {}, person.language || mainLanguage()),
      }),
      note.trim().slice(0, 1000),
    ],
    docUrl(post),
  );
}
export async function takeAccess(by: User, post: Post, person: number): Promise<void> {
  if (!canEdit(by, post)) throw new Error('Nie masz uprawnień do tej operacji.');
  await run('DELETE FROM {doc_access} WHERE post_id = ? AND user_id = ?', post.id, person);
  await run('DELETE FROM {live_people} WHERE post_id = ? AND user_id = ?', post.id, person);
}
/** Asks the people in charge of an entry for access to it. */
export async function askAccess(user: User, post: Post, role: DocRole, note: string): Promise<void> {
  if (await levelOf(user, post)) return;
  const before = await get('SELECT state FROM {doc_access} WHERE post_id = ? AND user_id = ?', post.id, user.id);
  await put(post, user.id, role, 'asked', note.trim().slice(0, 240), null);
  // Asking again changes the request but does not send another letter.
  if (before) return;
  const author = await findUser(post.author_id);
  // Somebody without an account cannot answer, so the question goes to whoever runs the site.
  const owner = author?.no_account ? (await listUsers()).find((person) => person.role === 'administrator' && !person.disabled) : author;
  if (owner) {
    const say = voice(owner);
    await tell(
      owner,
      say('{name} prosi o dostęp: {title}', { name: user.name, title: post.title }),
      [
        say('Rola, o którą prosi: {role}.', { role: t(DOC_ROLES[role], {}, owner.language || mainLanguage()) }),
        note.trim().slice(0, 240),
        say('Zdecydujesz w edytorze, w oknie „Udostępnij”.'),
      ],
      docUrl(post),
    );
  }
}

const FRESH = 60_000;
/** Notes that somebody has the entry open. */
export async function noteVisit(user: User, post: number): Promise<void> {
  const row = await get('SELECT seen_at FROM {doc_visits} WHERE post_id = ? AND user_id = ?', post, user.id);
  if (!row)
    await run('INSERT INTO {doc_visits} (post_id, user_id, seen_at, starred) VALUES (?, ?, ?, 0)', post, user.id, now()).catch(
      () => undefined,
    );
  else if (Date.parse(row.seen_at) < Date.now() - FRESH)
    await run('UPDATE {doc_visits} SET seen_at = ? WHERE post_id = ? AND user_id = ?', now(), post, user.id);
}
export async function star(user: User, post: number, on: boolean): Promise<void> {
  await noteVisit(user, post);
  await run('UPDATE {doc_visits} SET starred = ? WHERE post_id = ? AND user_id = ?', Number(on), post, user.id);
}
/** Whether an account has been let in to anything, which gives it a place in the panel. */
export const hasShared = async (user: User): Promise<boolean> =>
  allTypes().some((type) => allows(user, 'suggest', type.name)) ||
  !!(await get("SELECT 1 AS found FROM {doc_access} WHERE user_id = ? AND state = 'given'", user.id));

export type Shelf = 'recent' | 'mine' | 'shared' | 'starred' | 'all';
export interface Doc extends Row {
  id: number;
  type: string;
  title: string;
  status: Post['status'];
  author: string;
  updated_at: string;
  seen_at: string | null;
  starred: number;
  folder_id: number | null;
  role: DocRole | null;
}
/** A condition for all entries an account may open, by its role or because they were shared with it. */
export function reachable(user: User): { sql: string; values: (string | number)[] } {
  const own = editable(user, 'p');
  const suggest = allTypes()
    .filter((type) => allows(user, 'suggest', type.name))
    .map((type) => type.name);
  return {
    sql: `(${own.sql} OR EXISTS (SELECT 1 FROM {doc_access} x WHERE x.post_id = p.id AND x.user_id = ? AND x.state = 'given')${suggest.length ? ` OR p.type IN (${suggest.map(() => '?').join(', ')})` : ''})`,
    values: [...own.values, user.id, ...suggest],
  };
}
export async function listDocs(
  user: User,
  {
    shelf = 'recent',
    search = '',
    folder = 0,
    types = [],
    limit = 60,
    offset = 0,
  }: { shelf?: Shelf; search?: string; folder?: number; types?: string[]; limit?: number; offset?: number } = {},
): Promise<Doc[]> {
  const may = reachable(user);
  const where = [may.sql, "p.status <> 'trash'"];
  const values: (string | number)[] = [user.id, user.id, ...may.values];
  if (types.length) {
    where.push(`p.type IN (${types.map(() => '?').join(', ')})`);
    values.push(...types);
  }
  if (shelf === 'mine') {
    where.push('p.author_id = ?');
    values.push(user.id);
  }
  if (shelf === 'shared') where.push('a.role IS NOT NULL');
  if (shelf === 'starred') where.push('v.starred = 1');
  if (shelf === 'recent' && !search) where.push('v.seen_at IS NOT NULL');
  if (folder) {
    where.push('v.folder_id = ?');
    values.push(folder);
  }
  // Every word has to be there, in the title or in the text.
  for (const word of search.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)) {
    // Some databases change the case of English letters only, so a word with others is also looked for with a capital.
    const forms = /^[\x00-\x7f]*$/.test(word) ? [word] : [word, word[0].toUpperCase() + word.slice(1), word.toUpperCase()];
    where.push(
      `(${forms.map(() => "LOWER(p.title) LIKE ? ESCAPE '!' OR LOWER(p.content) LIKE ? ESCAPE '!' OR p.title LIKE ? ESCAPE '!' OR p.content LIKE ? ESCAPE '!'").join(' OR ')})`,
    );
    for (const form of forms) {
      const like = `%${form.replace(/[!%_]/g, '!$&')}%`;
      values.push(like, like, like, like);
    }
  }
  return all<Doc>(
    `SELECT p.id, p.type, p.title, p.status, p.content, p.updated_at, COALESCE(u.name, '') AS author, v.seen_at, COALESCE(v.starred, 0) AS starred, v.folder_id, a.role FROM {posts} p LEFT JOIN {users} u ON u.id = p.author_id LEFT JOIN {doc_visits} v ON v.post_id = p.id AND v.user_id = ? LEFT JOIN {doc_access} a ON a.post_id = p.id AND a.user_id = ? AND a.state = 'given' WHERE ${where.join(' AND ')} ORDER BY ${shelf === 'recent' && !search ? 'v.seen_at' : 'p.updated_at'} DESC LIMIT ? OFFSET ?`,
    ...values,
    limit,
    offset,
  );
}
/** Requests that wait for a decision of this account. */
export async function askedOf(user: User): Promise<{ post: Post; name: string; role: DocRole; note: string }[]> {
  const rows = await all(
    "SELECT a.post_id, a.role, a.note, u.name FROM {doc_access} a JOIN {users} u ON u.id = a.user_id JOIN {posts} p ON p.id = a.post_id WHERE a.state = 'asked' AND p.author_id = ? ORDER BY a.created_at DESC LIMIT 20",
    user.id,
  );
  return (
    await Promise.all(
      rows.map(async (row) => ({
        post: (await findPost(row.post_id))!,
        name: row.name as string,
        role: row.role as DocRole,
        note: row.note as string,
      })),
    )
  ).filter(({ post }) => post && post.status !== 'trash');
}
