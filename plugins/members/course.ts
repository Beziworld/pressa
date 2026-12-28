import { writeWholeSync } from '@/core/whole-file';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { all, dataDir, get, insert, json, now, run } from '@/core/db';
import { labels } from '@/core/i18n';
import { findPost, meta, type Post } from '@/core/posts';
import { today } from '../shop/catalog';
import { accessBy, COURSE, courseOf, DAY, LESSON, type Access } from './model';

export interface Question {
  text: string;
  answers: string[];
  right: number[];
  why: string;
}
export interface Lesson {
  post: Post;
  part: string;
  order: number;
  after: number;
  free: boolean;
  quiz: Question[];
  pass: number;
  task: string;
  minutes: number;
}
const number = (value: unknown, fallback = 0): number =>
  Number.isFinite(Number(value)) && value !== '' && value !== null ? Number(value) : fallback;
/** Questions of a test. Right answers begin with a star and never leave the server before the test is over. */
export const quizOf = (rows: unknown): Question[] =>
  (Array.isArray(rows) ? rows : [])
    .filter((row: any) => String(row?.text ?? '').trim())
    .map((row: any): Question => {
      const lines = String(row.answers ?? '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 12);
      return {
        text: String(row.text).trim(),
        answers: lines.map((line) => line.replace(/^\*\s*/, '')),
        right: lines.flatMap((line, index) => (line.startsWith('*') ? [index] : [])),
        why: String(row.why ?? '').trim(),
      };
    })
    .filter((one) => one.answers.length > 1 && one.right.length > 0);
export const lessonOf = (post: Post, fields: Record<string, any>): Lesson => ({
  post,
  part: String(fields.ls_part ?? '').trim(),
  order: number(fields.ls_order),
  after: Math.max(0, number(fields.ls_after)),
  free: !!fields.ls_free,
  quiz: quizOf(fields.ls_quiz),
  pass: Math.min(100, Math.max(1, number(fields.ls_pass, 70))),
  task: String(fields.ls_task ?? '').trim(),
  minutes: Math.max(0, number(fields.ls_minutes)),
});
/** Lessons of a course in the order in which they are learned. */
export async function lessonsOf(course: number): Promise<Lesson[]> {
  const posts = await all<Post>(
    "SELECT p.* FROM {posts} p JOIN {post_meta} m ON m.post_id = p.id AND m.name = 'ls_course' WHERE p.type = ? AND p.status = 'publish' AND m.value IN (?, ?)",
    LESSON,
    String(course),
    JSON.stringify(String(course)),
  );
  const lessons = await Promise.all(posts.map(async (post) => lessonOf(post, await meta(post.id))));
  return lessons.sort((a, b) => a.order - b.order || a.post.id - b.post.id);
}
export interface Progress {
  id: number;
  user_id: number;
  lesson_id: number;
  course_id: number;
  done_at: string | null;
  score: number | null;
  tries: number;
  place: number;
  updated_at: string;
}
export const progressOf = async (user: number, course: number): Promise<Map<number, Progress>> =>
  new Map(
    (await all<Progress>('SELECT * FROM {mb_progress} WHERE user_id = ? AND course_id = ?', user, course)).map((row) => [
      Number(row.lesson_id),
      row,
    ]),
  );
export type WorkStatus = 'new' | 'good' | 'again';
export const WORK_STATUS: Record<WorkStatus, string> = labels({ new: 'Czeka na sprawdzenie', good: 'Zaliczone', again: 'Do poprawy' });
export interface Work {
  id: number;
  user_id: number;
  lesson_id: number;
  course_id: number;
  text: string;
  file: string;
  status: WorkStatus;
  answer: string;
  created_at: string;
  checked_at: string | null;
}
export const worksOf = (user: number, lesson: number): Promise<Work[]> =>
  all<Work>('SELECT * FROM {mb_works} WHERE user_id = ? AND lesson_id = ? ORDER BY id DESC', user, lesson);

export interface Step {
  lesson: Lesson;
  done: boolean;
  /** Why it cannot be opened yet. */ wait: '' | 'before' | 'later';
  from?: string;
  progress?: Progress;
}
/** Where a person is in a course: what is done, what is open and what opens when. */
export async function stepsOf(user: number, course: Post, access: Access | null): Promise<Step[]> {
  const about = courseOf(await meta(course.id));
  const [lessons, progress] = [await lessonsOf(course.id), await progressOf(user, course.id)];
  let before = true;
  return lessons.map((lesson) => {
    const mine = progress.get(lesson.post.id);
    const done = !!mine?.done_at;
    const opens = access && lesson.after ? new Date(Date.parse(access.created_at) + lesson.after * DAY).toISOString() : '';
    // What was done once stays open, also when the order of lessons changes later.
    const wait = done || lesson.free ? '' : about.inOrder && !before ? 'before' : opens > now() ? 'later' : '';
    before = before && done;
    return { lesson, done, wait, ...(wait === 'later' ? { from: opens } : {}), progress: mine };
  });
}
export async function courseFor(lesson: Post): Promise<Post | null> {
  return (await findPost(Number((await meta(lesson.id)).ls_course))) ?? null;
}
/** Whether a person may open a lesson now, and if not, why. */
export async function lessonState(
  user: number,
  lesson: Post,
): Promise<{ course: Post | null; access: Access | null; step: Step | null; steps: Step[] }> {
  const course = await courseFor(lesson);
  const access = course ? await accessBy(user, [`${COURSE}:${course.id}`]) : null;
  if (!course || !access) return { course, access, step: null, steps: [] };
  const steps = await stepsOf(user, course, access);
  return { course, access, steps, step: steps.find((one) => one.lesson.post.id === lesson.id) ?? null };
}

async function note(user: number, lesson: number, course: number): Promise<void> {
  const key = `${user}:${lesson}`;
  if (!(await get('SELECT 1 AS found FROM {mb_progress} WHERE make_key = ?', key)))
    await insert('mb_progress', {
      make_key: key,
      user_id: user,
      lesson_id: lesson,
      course_id: course,
      done_at: null,
      score: null,
      tries: 0,
      place: 0,
      updated_at: now(),
    }).catch(() => undefined);
}
/** Remembers how far a film was watched. Reports may come late and out of order, so the place only goes on. */
export async function savePlace(user: number, lesson: Post, course: number, seconds: number): Promise<void> {
  await note(user, lesson.id, course);
  await run(
    'UPDATE {mb_progress} SET place = ?, updated_at = ? WHERE make_key = ? AND place < ?',
    seconds,
    now(),
    `${user}:${lesson.id}`,
    seconds,
  );
}
/** What still stands between a person and the end of a lesson. */
export async function missing(user: number, lesson: Lesson, score: number | null): Promise<'' | 'quiz' | 'task'> {
  if (lesson.quiz.length && (score ?? -1) < lesson.pass) return 'quiz';
  if (lesson.task && !(await worksOf(user, lesson.post.id)).some((one) => one.status === 'good')) return 'task';
  return '';
}
export async function finish(user: number, lesson: Lesson, course: number): Promise<'' | 'quiz' | 'task'> {
  await note(user, lesson.post.id, course);
  const row = (await get<Progress>('SELECT * FROM {mb_progress} WHERE make_key = ?', `${user}:${lesson.post.id}`))!;
  const left = await missing(user, lesson, row.score);
  if (!left) await run('UPDATE {mb_progress} SET done_at = COALESCE(done_at, ?), updated_at = ? WHERE id = ?', now(), now(), row.id);
  return left;
}
export interface Result {
  score: number;
  passed: boolean;
  wrong: { text: string; why: string }[];
}
export function grade(quiz: Question[], answers: number[][], pass: number): Result {
  const same = (a: number[], b: number[]): boolean => a.length === b.length && a.every((one) => b.includes(one));
  const wrong = quiz.filter((one, index) => !same([...new Set(answers[index] ?? [])], one.right));
  const score = quiz.length ? Math.floor(((quiz.length - wrong.length) * 100) / quiz.length) : 100;
  return { score, passed: score >= pass, wrong: wrong.map(({ text, why }) => ({ text, why })) };
}
/** Counts a test. The best result stays. */
export async function takeQuiz(user: number, lesson: Lesson, course: number, answers: number[][]): Promise<Result> {
  await note(user, lesson.post.id, course);
  const result = grade(lesson.quiz, answers, lesson.pass);
  await run(
    'UPDATE {mb_progress} SET score = CASE WHEN score IS NULL OR score < ? THEN ? ELSE score END, tries = tries + 1, updated_at = ? WHERE make_key = ?',
    result.score,
    result.score,
    now(),
    `${user}:${lesson.post.id}`,
  );
  if (result.passed) await finish(user, lesson, course);
  return result;
}

const KINDS = /\.(pdf|docx?|odt|xlsx?|ods|pptx?|odp|txt|md|zip|jpe?g|png|webp|mp3|m4a|mp4)$/i;
const folder = (): string => {
  const place = dataDir('uploads', 'private', 'members');
  if (!existsSync(place)) mkdirSync(place, { recursive: true, mode: 0o700 });
  return place;
};
/** Keeps a file where the web server never looks, under a name nobody can guess. */
export async function keepFile(file: File, most = 25): Promise<{ name: string; file: string; bytes: number }> {
  if (!KINDS.test(file.name) || file.size > most * 1048576 || !file.size)
    throw new Error('Ten plik nie pasuje. Dodaj dokument, obraz, nagranie albo ZIP.');
  const name = `${randomUUID()}${path.extname(file.name).toLowerCase()}`;
  writeWholeSync(path.join(folder(), name), Buffer.from(await file.arrayBuffer()), 0o600);
  return { name: file.name.replace(/[\\/\u0000-\u001f"]/g, '_').slice(-150), file: name, bytes: file.size };
}
export const readKept = (name: string): Buffer | null =>
  /^[\da-f-]{36}\.\w{1,5}$/.test(name) && existsSync(path.join(folder(), name)) ? readFileSync(path.join(folder(), name)) : null;
export async function sendWork(user: number, lesson: Lesson, course: number, text: string, file: File | null): Promise<void> {
  const [last] = await worksOf(user, lesson.post.id);
  if (last && last.status !== 'again')
    throw new Error(last.status === 'good' ? 'To zadanie jest już zaliczone.' : 'Poprzednia odpowiedź czeka na sprawdzenie.');
  if (!text.trim() && !file?.size) throw new Error('Napisz odpowiedź albo dodaj plik.');
  const kept = file?.size ? await keepFile(file) : null;
  await insert('mb_works', {
    user_id: user,
    lesson_id: lesson.post.id,
    course_id: course,
    text: text.trim().slice(0, 50_000),
    file: kept ? JSON.stringify(kept) : '',
    status: 'new',
    answer: '',
    created_at: now(),
    checked_at: null,
  });
}
export const fileOf = (work: Work): { name: string; file: string } | null => json(work.file || null, null);
/** The teacher says whether a task is done well. */
export async function checkWork(work: Work, status: 'good' | 'again', answer: string): Promise<void> {
  if (
    !(
      await run(
        "UPDATE {mb_works} SET status = ?, answer = ?, checked_at = ? WHERE id = ? AND status = 'new'",
        status,
        answer.trim().slice(0, 10_000),
        now(),
        work.id,
      )
    ).changes
  )
    throw new Error('To zadanie ktoś już sprawdził.');
  const lesson = await findPost(work.lesson_id);
  if (status === 'good' && lesson) await finish(work.user_id, lessonOf(lesson, await meta(lesson.id)), work.course_id);
}

export interface Paper {
  id: number;
  user_id: number;
  course_id: number;
  code: string;
  name: string;
  title: string;
  made_on: string;
}
export const isDone = (steps: Step[]): boolean => steps.length > 0 && steps.every((one) => one.done);
/** A certificate for a finished course, once for a person. It stays true also when lessons are added later. */
export async function paperFor(user: { id: number; name: string }, course: Post, steps: Step[]): Promise<Paper | null> {
  const key = `${user.id}:${course.id}`;
  const known = await get<Paper>('SELECT * FROM {mb_papers} WHERE make_key = ?', key);
  if (known || !courseOf(await meta(course.id)).paper || !isDone(steps)) return known ?? null;
  await insert('mb_papers', {
    make_key: key,
    user_id: user.id,
    course_id: course.id,
    code: randomBytes(9)
      .toString('base64url')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, 'X'),
    name: user.name,
    title: course.title,
    made_on: today(),
  }).catch(() => undefined);
  return (await get<Paper>('SELECT * FROM {mb_papers} WHERE make_key = ?', key)) ?? null;
}
export const findPaper = (code: string): Promise<Paper | undefined> =>
  get<Paper>('SELECT * FROM {mb_papers} WHERE code = ?', code.toUpperCase());
