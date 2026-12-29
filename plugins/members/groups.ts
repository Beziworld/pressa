import { all, get, insert, now } from '@/core/db';
import { mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { findPost, meta, savePost, postTerms, type Post } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { digest } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { letterQueue, wordsHtml, type Mailing } from '../shared/letters';
import { lessonsOf } from './course';
import { COURSE, courseOf, DAY, GRACE, LESSON, PLAN } from './model';

/** Letters to everybody with a plan or a course, and copies of whole courses. */
export const STATES = ['all', 'new', 'going', 'stuck', 'done'] as const;
export type State = (typeof STATES)[number];
export const readState = (value: unknown): State => STATES.find((one) => one === value) ?? 'all';
/** Days without a finished or opened lesson after which somebody counts as stuck. */
export const STUCK = 14;
export interface Group {
  /** `plan:3`, `course:5`, or empty for everybody with access. */ what: string;
  state: State;
}
export interface Holder {
  id: number;
  name: string;
  email: string;
}
const LIVE = `a.status IN ('trial', 'active') AND (a.until IS NULL OR a.until > ?)`;
/** People who have something open now: their own access or a place in a company; for a course also through its plans. */
export async function holdersOf(what: string): Promise<Holder[]> {
  const [kind, id] = what.split(':');
  const refs: [string, number][] = kind ? [[kind, Number(id)]] : [];
  if (kind === COURSE) {
    const course = await findPost(Number(id));
    if (course) refs.push(...courseOf(await meta(course.id)).plans.map((plan): [string, number] => [PLAN, plan]));
  }
  const where = refs.length ? `AND (${refs.map(() => '(a.kind = ? AND a.ref = ?)').join(' OR ')})` : '';
  const alive = new Date(Date.now() - GRACE * DAY).toISOString();
  const rows = await all<Holder>(
    `SELECT u.id, u.name, u.email FROM {users} u WHERE u.id IN (SELECT a.user_id FROM {mb_access} a WHERE ${LIVE} ${where}) OR u.id IN (SELECT s.user_id FROM {mb_seats} s JOIN {mb_access} a ON a.id = s.access_id WHERE s.user_id IS NOT NULL AND ${LIVE} ${where}) ORDER BY u.name, u.id`,
    alive,
    ...refs.flat(),
    alive,
    ...refs.flat(),
  );
  return rows.map((row) => ({ ...row, id: Number(row.id) }));
}
export interface Student extends Holder {
  done: number;
  /** Average score of tests in percent. */ score: number | null;
  last: string | null;
  state: Exclude<State, 'all'>;
}
/** Everybody in a course with what they have done, from one question to the database however many they are. */
export async function studentsOf(course: number): Promise<{ people: Student[]; lessons: { id: number; title: string; done: number }[] }> {
  const lessons = await lessonsOf(course);
  const known = new Set(lessons.map((one) => one.post.id));
  const people = new Map((await holdersOf(`${COURSE}:${course}`)).map((one) => [one.id, one]));
  const rows = await all<{
    user_id: number;
    lesson_id: number;
    done_at: string | null;
    score: number | null;
    updated_at: string;
    name: string;
    email: string;
  }>(
    'SELECT p.user_id, p.lesson_id, p.done_at, p.score, p.updated_at, u.name, u.email FROM {mb_progress} p JOIN {users} u ON u.id = p.user_id WHERE p.course_id = ?',
    course,
  );
  const by = new Map<number, typeof rows>();
  for (const row of rows) {
    const id = Number(row.user_id);
    if (!people.has(id)) people.set(id, { id, name: row.name, email: row.email });
    by.set(id, [...(by.get(id) ?? []), row]);
  }
  const old = new Date(Date.now() - STUCK * DAY).toISOString();
  return {
    lessons: lessons.map((one) => ({
      id: one.post.id,
      title: one.post.title,
      done: rows.filter((row) => Number(row.lesson_id) === one.post.id && row.done_at).length,
    })),
    people: [...people.values()]
      .map((one): Student => {
        const mine = by.get(one.id) ?? [];
        const done = mine.filter((row) => row.done_at && known.has(Number(row.lesson_id))).length;
        const scores = mine.flatMap((row) => (row.score === null ? [] : [Number(row.score)]));
        const last = mine
          .map((row) => row.updated_at)
          .sort()
          .at(-1);
        return {
          ...one,
          done,
          score: scores.length ? Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length) : null,
          last: last ?? null,
          state: lessons.length && done >= lessons.length ? 'done' : !last ? 'new' : last < old ? 'stuck' : 'going',
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, mainLanguage())),
  };
}
const quietKey = (email: string): string => digest(`members-quiet:${email.toLowerCase()}`).slice(0, 60);
const isQuiet = async (email: string): Promise<boolean> =>
  !!(await get("SELECT 1 AS found FROM {plugin_records} WHERE plugin = 'members' AND kind = 'quiet' AND ref = ?", quietKey(email)));
export async function peopleIn({ what, state }: Group): Promise<string[]> {
  const people =
    state !== 'all' && what.startsWith(`${COURSE}:`)
      ? (await studentsOf(Number(what.split(':')[1]))).people.filter((one) => one.state === state)
      : await holdersOf(what);
  // One question for all, because a group may have thousands of people.
  const silent = new Set((await all("SELECT ref FROM {plugin_records} WHERE plugin = 'members' AND kind = 'quiet'")).map((row) => row.ref));
  return people.map((one) => one.email).filter((email) => !silent.has(quietKey(email)));
}
export const quietEmail = (mark: string): string => {
  const at = mark.lastIndexOf('~');
  return at > 0 && signedEquals(`members-quiet:${mark.slice(0, at)}`, mark.slice(at + 1)) ? mark.slice(0, at) : '';
};
async function write(mailing: Pick<Mailing, 'subject' | 'words'>, email: string): Promise<void> {
  const leave = siteUrl(`/pressa/members/quiet?of=${encodeURIComponent(`${email}~${sign(`members-quiet:${email}`)}`)}`);
  await withLanguage(mainLanguage(), true, () =>
    sendMail({
      to: email,
      subject: mailing.subject,
      html: `${wordsHtml(mailing.words)}<p><small>${escapeHtml(t('Piszemy do Ciebie, bo masz dostęp na stronie: {name}.', { name: option('site_title') }))} <a href="${escapeHtml(leave)}">${escapeHtml(t('Nie chcę więcej wiadomości'))}</a></small></p>`,
      headers: { 'List-Unsubscribe': `<${leave}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', Precedence: 'bulk' },
    }),
  );
}
export const letters = letterQueue<Group>('members', write, async (_, email) => !(await isQuiet(email)));
export async function quiet(email: string): Promise<void> {
  if (!(await isQuiet(email)))
    await insert('plugin_records', { plugin: 'members', kind: 'quiet', ref: quietKey(email), data: '{}', created_at: now() });
  await letters.leave(email);
}
export async function writeTo(group: Group, subject: string, words: string): Promise<number> {
  const people = await peopleIn(group);
  if (!people.length) throw new Error('Nie ma do kogo napisać. Wybierz inną grupę.');
  return letters.start(subject, words, group, people);
}
export const sendTest = (subject: string, words: string, to: string): Promise<void> => write({ subject, words }, to);

/** Makes a draft of a course together with all its lessons. What people have done stays with the original. */
export async function copyCourse(course: Post, author: number): Promise<{ id: number; lessons: number }> {
  const copy = async (post: Post, title: string, more: Record<string, unknown>): Promise<Post> =>
    savePost(
      {
        type: post.type,
        status: 'draft',
        title,
        content: post.content,
        excerpt: post.excerpt,
        featured_id: post.featured_id,
        language: post.language,
        closed: post.closed,
        author_id: author,
        published_at: null,
        comments_open: post.comments_open,
        template: post.template,
        // Names with an underscore hold what happened to the original.
        meta: { ...Object.fromEntries(Object.entries(await meta(post.id)).filter(([name]) => !name.startsWith('_'))), ...more },
        terms: { course_category: (await postTerms(post.id, 'course_category')).map((term) => term.id) },
      },
      undefined,
      author,
    );
  const made = await copy(course, `${course.title} (${t('kopia')})`, {});
  const posts = await all<Post>(
    "SELECT p.* FROM {posts} p JOIN {post_meta} m ON m.post_id = p.id AND m.name = 'ls_course' WHERE p.type = ? AND p.status <> 'trash' AND m.value IN (?, ?) ORDER BY p.id",
    LESSON,
    String(course.id),
    JSON.stringify(String(course.id)),
  );
  for (const post of posts) await copy(post, post.title, { ls_course: made.id });
  return { id: made.id, lessons: posts.length };
}
