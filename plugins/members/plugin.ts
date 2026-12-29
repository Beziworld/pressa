import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { judge, visitorKey } from '@/core/antispam';
import { rulesOf } from '@/core/closed';
import { csvLine } from '@/core/csv';
import { all, dataDir, get, now, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import type { Plugin, RequestContext } from '@/core/plugins';
import { findPost, meta, permalink, savePost, translationOf, type Post } from '@/core/posts';
import { option } from '@/core/options';
import { sign, siteUrl } from '@/core/render';
import { can, createReset, findUser, saveUser, type User } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { today } from '../shop/catalog';
import { EVERY } from '../shop/custom';
import { isNip } from '../shop/money';
import type { Order } from '../shop/orders';
import { addScreens, taught } from './admin';
import { fileOf, findPaper, finish, lessonState, readKept, savePlace, sendWork, takeQuiz, type Lesson, type Work } from './course';
import {
  accessTo,
  addSeat,
  claimSeats,
  COURSE,
  courseOf,
  endAccess,
  findAccess,
  FREE,
  LESSON,
  openFor,
  PLAN,
  useCode,
  writeFree,
} from './model';
import { accountUrl, buy, changePlan, followOrder, followRefund, renewAccess, tell, usePath, type Person } from './money';
import { accountHtml, boxHtml, coursesHtml, filmHtml, freeNow, plansHtml, wallHtml } from './pages';
import { underTypes } from '../shared/entry';
import { addQuietRoute, LETTER_TABLES } from '../shared/letters';
import { copyCourse, letters, quiet, quietEmail, studentsOf } from './groups';
import css from './members.css?raw';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const TYPES = [PLAN, COURSE, LESSON];

export default {
  slug: 'members',
  name: 'Członkostwa i kursy',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Treści płatne i dla wybranych, plany z odnawianiem, kursy z testami i zaświadczeniami, pliki dla klientów.',
  needs: { mail: true, schedule: true, files: true, accounts: true },
  tables: LETTER_TABLES,
  settings: [
    {
      title: 'Członkostwa',
      fields: [
        { name: 'page', label: 'Strona konta', type: 'post', postType: 'page', help: 'Ma na niej być blok Konto członka.' },
        {
          name: 'free',
          label: 'Darmowe artykuły w miesiącu',
          type: 'number',
          default: 0,
          min: 0,
          max: 100,
          help: 'Tyle wpisów z planu przeczyta każdy bez opłaty. Liczymy je w ciasteczku, tylko gdy ktoś kliknie „Przeczytaj za darmo”.',
        },
        {
          name: 'rate',
          label: 'VAT na fakturze',
          type: 'select',
          default: '23',
          options: labels({ 23: '23%', 8: '8%', 5: '5%', 0: '0%', zw: 'Zwolniony z VAT' }),
        },
      ],
    },
  ],
  register(api) {
    const settings = (): Record<string, any> => api.settings();
    const supports: ('editor' | 'excerpt' | 'thumbnail' | 'revisions' | 'comments')[] = ['editor', 'excerpt', 'thumbnail', 'revisions'];
    api.addType({ name: PLAN, label: t('Plany'), singular: t('Plan'), slug: 'plany', archive: true, supports, taxonomies: [] });
    api.addType({
      name: COURSE,
      label: t('Kursy'),
      singular: t('Kurs'),
      slug: 'kursy',
      archive: true,
      supports,
      taxonomies: ['course_category'],
    });
    api.addTaxonomy({
      name: 'course_category',
      label: t('Kategorie kursów'),
      singular: t('Kategoria kursów'),
      slug: 'kategoria-kursow',
      hierarchical: true,
    });
    api.addType({
      name: LESSON,
      label: t('Lekcje'),
      singular: t('Lekcja'),
      slug: 'lekcje',
      archive: false,
      supports: [...supports, 'comments'],
      taxonomies: [],
    });
    api.addCapability({ name: 'members', label: 'Członkowie', help: 'Dostęp do planów i kursów, kody i pliki dla klientów.' });
    api.addCapability({
      name: 'teach',
      label: 'Prowadzenie kursów',
      help: 'Postępy i zadania uczestników kursów, które ta osoba prowadzi.',
    });
    api.addPostFields(
      'Plan',
      [
        { name: 'mb_price', label: 'Cena brutto (zł)', type: 'text', placeholder: '29', help: 'Pusta: plan darmowy.' },
        { name: 'mb_every', label: 'Odnawia się', type: 'select', default: 'm1', options: { '': 'Nie, płatność jednorazowa', ...EVERY } },
        { name: 'mb_trial', label: 'Okres próbny (dni)', type: 'number', default: 0, min: 0, max: 365 },
        {
          name: 'mb_seats',
          label: 'Liczba osób',
          type: 'number',
          default: 1,
          min: 1,
          max: 10_000,
          help: 'Więcej niż 1: plan dla firmy. Kupujący sam zaprasza pozostałych.',
        },
        { name: 'mb_hidden', label: 'Nie pokazuj na liście planów', type: 'toggle' },
      ],
      { types: [PLAN] },
    );
    api.addPostFields(
      'Kurs',
      [
        { name: 'cs_price', label: 'Cena brutto (zł)', type: 'text', help: 'Pusta: kurs darmowy albo tylko w planach.' },
        { name: 'cs_days', label: 'Dostęp na ile dni', type: 'number', default: 0, min: 0, max: 3650, help: '0: bez końca.' },
        { name: 'cs_plans', label: 'Kurs jest w planach', type: 'relationship', postType: PLAN },
        { name: 'cs_order', label: 'Lekcje po kolei', type: 'toggle', help: 'Następna otworzy się po ukończeniu poprzedniej.' },
        { name: 'cs_paper', label: 'Zaświadczenie po ukończeniu', type: 'toggle' },
        {
          name: 'cs_teacher',
          label: 'Prowadzący',
          type: 'user',
          help: 'Sprawdza zadania. Jego rola musi mieć prawo „Prowadzenie kursów”.',
        },
        { name: 'cs_closed', label: 'Zamknij zapisy', type: 'toggle' },
      ],
      { types: [COURSE] },
    );
    api.addPostFields(
      'Lekcja',
      [
        { name: 'ls_course', label: 'Kurs', type: 'post', postType: COURSE, required: true },
        { name: 'ls_part', label: 'Rozdział', type: 'text' },
        { name: 'ls_order', label: 'Kolejność', type: 'number', default: 10 },
        { name: 'ls_minutes', label: 'Czas (min)', type: 'number', min: 0 },
        { name: 'ls_after', label: 'Otwórz po ilu dniach od zapisu', type: 'number', default: 0, min: 0, max: 3650 },
        { name: 'ls_free', label: 'Darmowa lekcja pokazowa', type: 'toggle' },
        {
          name: 'ls_film',
          label: 'Film',
          type: 'file',
          inner: true,
          help: 'W bibliotece ustaw przy pliku dostęp „Tylko z linku z datą ważności”. Uczestnik dostanie adres, który działa kilka godzin.',
        },
        {
          name: 'ls_quiz',
          label: 'Test',
          type: 'repeater',
          button: 'Dodaj pytanie',
          max: 100,
          inner: true,
          fields: [
            { name: 'text', label: 'Pytanie', type: 'text', required: true },
            {
              name: 'answers',
              label: 'Odpowiedzi',
              type: 'textarea',
              required: true,
              help: 'Każda w osobnej linii. Dobrą zacznij od gwiazdki: * Warszawa',
            },
            { name: 'why', label: 'Wyjaśnienie', type: 'textarea' },
          ],
        },
        { name: 'ls_pass', label: 'Próg zaliczenia testu (%)', type: 'number', default: 70, min: 1, max: 100 },
        { name: 'ls_task', label: 'Zadanie do sprawdzenia przez prowadzącego', type: 'textarea' },
      ],
      { types: [LESSON] },
    );

    const pathOf = async (code: string): Promise<string> => {
      const main = await findPost(option<Record<string, any>>('plugin_members', {}).page);
      const post = main && code !== mainLanguage() ? ((await translationOf(main, code)) ?? main) : main;
      return post?.status === 'publish' ? permalink(post) : '/';
    };
    usePath(pathOf);
    api.addAction('plugin.activated', async (slug) => {
      if (slug !== 'members' || (await findPost(settings().page))) return;
      const post = await savePost({
        type: 'page',
        status: 'publish',
        title: t('Moje konto', {}, mainLanguage()),
        content: '<div class="block-dynamic" data-block="members-account" data-attrs="{}"></div>',
        comments_open: 0,
        meta: { seo_noindex: true },
      });
      await api.saveSettings({ page: post.id });
    });
    api.addBlock({
      name: 'members-account',
      label: 'Konto członka',
      icon: 'user',
      category: 'dynamic',
      description: 'Plany, kursy, pliki i faktury zalogowanej osoby.',
      keywords: 'członek klient strefa',
      fields: [],
      render: () => accountHtml(),
    });
    api.addBlock({
      name: 'members-plans',
      label: 'Plany',
      icon: 'key',
      category: 'dynamic',
      description: 'Plany z cenami obok siebie.',
      keywords: 'cennik abonament członkostwo',
      fields: [],
      render: () => plansHtml(),
    });

    api.addBlock({
      name: 'members-courses',
      label: 'Kursy',
      icon: 'list',
      category: 'dynamic',
      description: 'Kursy z cenami, także z jednej kategorii.',
      keywords: 'kurs szkolenie lekcje nauka',
      fields: [
        { name: 'category', label: 'Kategoria', type: 'term', taxonomy: 'course_category' },
        { name: 'count', label: 'Ile kursów', type: 'number', default: 12, min: 1, max: 48 },
      ],
      render: (attributes) => coursesHtml(Number(attributes.category) || 0, Number(attributes.count) || 12),
    });
    api.addPostAction({
      name: 'copy',
      label: 'Kopiuj z lekcjami',
      types: [COURSE],
      run: async (post, user) =>
        t('Kopia kursu jest szkicem. Skopiowane lekcje: {count}.', { count: (await copyCourse(post, user.id)).lessons }),
    });
    addQuietRoute(api, quietEmail, quiet, {
      text: 'Nie wyślemy Ci więcej wiadomości o planach i kursach. O płatnościach i dostępie nadal będziemy pisać.',
      notice: 'Wiadomości o planach i kursach już nie przyjdą. O płatnościach i dostępie nadal będziemy pisać.',
      button: 'Nie chcę wiadomości',
    });
    api.addRoute('students', async ({ url, user, request }) => {
      const course =
        user && can(user, 'teach') ? (await taught(user)).find((one) => one.id === Number(url.searchParams.get('course'))) : null;
      if (!course) return errorResponse(404, { request });
      const { people, lessons } = await studentsOf(course.id);
      return new Response(
        `\uFEFF${csvLine([t('Imię i nazwisko'), 'E-mail', t('Ukończone lekcje'), t('Wszystkie lekcje'), t('Testy (%)'), t('Ostatnio')])}${people.map((one) => csvLine([one.name, one.email, String(one.done), String(lessons.length), String(one.score ?? ''), one.last?.slice(0, 10) ?? ''])).join('')}`,
        {
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': `attachment; filename="uczestnicy-${course.id}.csv"`,
            'cache-control': 'private, no-store',
          },
        },
      );
    });
    // The rule of a lesson follows its course, so nobody can forget to close one.
    api.addFilter('post.data', async (input, previous) => {
      if ((previous?.type ?? input.type) !== LESSON || (input.meta === undefined && previous)) return input;
      const fields = { ...(previous ? await meta(previous.id) : {}), ...(input.meta ?? {}) };
      return { ...input, closed: fields.ls_free ? '' : `course:${Number(fields.ls_course) || 0}` };
    });
    api.addFilter('access.rules', async (list) => [
      ...list,
      ...(
        await all<Post>(
          "SELECT id, title FROM {posts} WHERE type = ? AND status = 'publish' AND (language = '' OR language = ?) ORDER BY title",
          PLAN,
          mainLanguage(),
        )
      ).map((post) => ({ value: `${PLAN}:${post.id}`, label: t('Plan: {name}', { name: post.title }) })),
    ]);
    api.addFilter('access.open', async (open, post, user) => {
      if (open) return true;
      if (
        settings().free &&
        post.type === 'post' &&
        rulesOf(post.closed).some((rule) => rule.startsWith(`${PLAN}:`)) &&
        freeNow().includes(post.id)
      )
        return true;
      if (!user) return false;
      if (post.type !== LESSON) return !!(await accessTo(user.id, post));
      const main = (await translationOf(post, mainLanguage())) ?? post;
      const { course, access, step } = await lessonState(user.id, main);
      return !!access && ((!!step && !step.wait) || (!!course && courseOf(await meta(course.id)).teacher === user.id));
    });
    api.addFilter('access.wall', (html, post, user) => wallHtml(html, post, user, Number(settings().free) || 0));
    api.addFilter(
      'content',
      async (html, post) => {
        const visit = currentVisit();
        if (
          !post ||
          !TYPES.includes(post.type) ||
          !visit ||
          decodeURI(new URL(siteUrl(await permalink(post))).pathname) !== decodeURI(new URL(siteUrl(visit.url.pathname)).pathname)
        )
          return html;
        return `${post.type === LESSON ? await filmHtml(await meta(((await translationOf(post, mainLanguage())) ?? post).id)) : ''}${html}${await boxHtml(post)}`;
      },
      50,
    );
    api.addFilter('head', (html) => `${html}<style>${css}</style>`);
    api.addFilter('cache.page', (keep, url) => keep && !underTypes(url, ['plany', 'kursy', 'lekcje']));

    const go = (to: string, cookies: string[] = []): Response => {
      const headers = new Headers({ Location: to, 'Cache-Control': 'no-store' });
      for (const cookie of cookies) headers.append('Set-Cookie', cookie);
      return new Response(null, { status: 303, headers });
    };
    const backTo = ({ request, url }: RequestContext): string => {
      const from = request.headers.get('referer') ?? '';
      return URL.canParse(from) && new URL(from).host === url.host ? new URL(from).pathname : '/';
    };
    const codeOf = (error: unknown): string => {
      const text = (error as Error).message;
      return /płatności/.test(text)
        ? 'pay'
        : /kod/i.test(text)
          ? 'code'
          : /miejsca|adres/.test(text)
            ? 'seat'
            : /plik|odpowiedź/i.test(text)
              ? 'file'
              : 'other';
    };
    /** An account for somebody who has none, with a link to set the password. */
    const makeAccount = async (email: string, name: string): Promise<User> => {
      const known = await get<{ id: number }>('SELECT id FROM {users} WHERE LOWER(email) = ?', email);
      if (known) return (await findUser(known.id))!;
      const base = (
        email
          .split('@')[0]
          .toLowerCase()
          .replace(/[^\w.-]/g, '') || 'user'
      )
        .slice(0, 40)
        .padEnd(3, '0');
      let login = base;
      for (let turn = 2; await get('SELECT 1 AS found FROM {users} WHERE LOWER(login) = ?', login); turn++)
        login = `${base}-${turn > 50 ? randomBytes(3).toString('hex') : turn}`;
      const user = (await findUser(
        await saveUser({ login, email, name: name || base, role: 'subscriber', password: `${randomBytes(24).toString('base64url')}aA1!` }),
      ))!;
      const reset = await createReset(email);
      if (reset)
        await tell(
          user,
          'Twoje konto jest gotowe',
          'Ustaw hasło, aby się logować. Link działa godzinę, a potem użyj „Nie pamiętam hasła”. Twój login: {login}',
          { login },
          { label: 'Ustaw hasło', url: siteUrl(`/admin/reset?token=${reset.token}`) },
        );
      return user;
    };
    const tooMany = async (address: string): Promise<boolean> => {
      const ref = visitorKey('members', address);
      if ((await api.records.count('try', { ref, since: new Date(Date.now() - 6e5).toISOString() })) >= 20) return true;
      await api.records.add('try', {}, ref);
      return false;
    };
    const person = (user: User, read: (name: string, most?: number) => string): Person => ({
      user,
      name: read('name') || user.name,
      address: {
        street: read('street'),
        postcode: read('postcode', 20),
        city: read('city'),
        company: read('company'),
        nip: read('nip', 20).replace(/[\s-]/g, ''),
      },
    });
    const reader =
      (form: FormData) =>
      (name: string, most = 200): string => {
        const value = form.get(name);
        return typeof value === 'string' ? value.trim().slice(0, most) : '';
      };
    api.addRoute('buy', async (context) => {
      const { request, user, address } = context;
      if (request.method !== 'POST') return go('/');
      const read = reader(await request.formData());
      const post = await findPost(Number(read('id')));
      if (!post || post.type !== read('kind') || post.status !== 'publish') return errorResponse(404, { request });
      const page = await permalink(post);
      const fail = (problem: string): Response => go(`${page}?problem=${problem}#problem`);
      if (judge('members', read) !== 'human') return fail('slow');
      if (await tooMany(address)) return fail('many');
      if (!/^[\w-]{20,40}$/.test(read('key'))) return fail('other');
      if (read('nip') && !isNip(read('nip').replace(/[\s-]/g, ''))) return fail('data');
      const email = read('email').toLowerCase();
      if (!user && (!read('name') || !EMAIL.test(email))) return fail('data');
      // Whoever knows only the address of somebody must not act in their name.
      if (!user && (await get('SELECT 1 AS found FROM {users} WHERE LOWER(email) = ?', email))) return fail('signin');
      return withLanguage(read('language') || mainLanguage(), true, async () => {
        try {
          return go(
            await buy(
              post.type as 'plan' | 'course',
              post.id,
              person(user ?? (await makeAccount(email, read('name'))), read),
              read('payment'),
              read('key'),
            ),
          );
        } catch (error) {
          return fail(codeOf(error));
        }
      });
    });
    api.addRoute('change', async ({ request, user }) => {
      if (request.method !== 'POST' || !user) return go('/admin/login');
      const read = reader(await request.formData());
      const page = await accountUrl(mainLanguage());
      const access = await findAccess(Number(read('access')));
      if (!access || access.user_id !== user.id) return errorResponse(404, { request });
      try {
        const what = read('do');
        if (what === 'stop' || what === 'go')
          await run(
            'UPDATE {mb_access} SET renew = ?, next_ref = CASE WHEN ? = 1 THEN next_ref ELSE NULL END, updated_at = ? WHERE id = ? AND price > 0',
            Number(what === 'go'),
            Number(what === 'go'),
            now(),
            access.id,
          );
        else if (what === 'plan')
          return go(await changePlan(access, Number(read('plan')), person(user, read), read('payment'), read('key')));
        else if (what === 'seat') {
          await addSeat(access, read('email'));
          const known = await get<{ id: number }>('SELECT id FROM {users} WHERE LOWER(email) = ?', read('email').toLowerCase());
          const guest = known ? (await findUser(known.id))! : await makeAccount(read('email').toLowerCase(), '');
          await claimSeats(guest);
          await tell(guest, 'Masz dostęp: {title}', 'Zaprasza Cię {name}. Zaloguj się i zacznij, kiedy chcesz.', {
            title: access.source,
            name: user.name,
          });
        } else if (what === 'seat-off') await run('DELETE FROM {mb_seats} WHERE id = ? AND access_id = ?', Number(read('seat')), access.id);
        return go(`${page}?said=ok`);
      } catch (error) {
        return go(`${page}?problem=${codeOf(error)}#problem`);
      }
    });
    api.addRoute('code', async (context) => {
      const { request, user, address } = context;
      if (request.method !== 'POST' || !user) return go('/admin/login');
      const back = backTo(context);
      if (await tooMany(address)) return go(`${back}?problem=many#problem`);
      try {
        await useCode(String((await request.formData()).get('code') ?? ''), user.id, today());
        return go(`${back}?said=ok`);
      } catch {
        return go(`${back}?problem=code#problem`);
      }
    });
    api.addRoute('free', async (context) => {
      const { request } = context;
      const post = request.method === 'POST' ? await findPost(Number((await request.formData()).get('post'))) : undefined;
      if (post?.type !== 'post' || post.status !== 'publish' || !post.closed) return go('/');
      const [month, seen, most] = [today().slice(0, 7), freeNow(), Number(settings().free) || 0];
      const page = await permalink(post);
      if (seen.includes(post.id) || seen.length >= most) return go(page);
      return go(page, [
        `${FREE}=${encodeURIComponent(writeFree([...seen, post.id], month, sign))}; Path=/; Max-Age=${32 * 86400}; HttpOnly; SameSite=Lax${siteUrl().startsWith('https:') ? '; Secure' : ''}`,
      ]);
    });

    /** The lesson a form is about, only for those who may open it now. */
    const openLesson = async (user: User | null, id: number): Promise<{ post: Post; lesson: Lesson; course: number } | null> => {
      const post = await findPost(id);
      if (!user || post?.type !== LESSON || post.status !== 'publish') return null;
      const { course, access, step } = await lessonState(user.id, post);
      return course && access && step && !step.wait ? { post, lesson: step.lesson, course: course.id } : null;
    };
    api.addRoute('progress', async ({ request, user }) => {
      const body =
        request.method === 'POST'
          ? ((await request.json().catch(() => null)) as { lesson?: number; done?: boolean; place?: number } | null)
          : null;
      const open = await openLesson(user, Number(body?.lesson));
      const say = (status: number, data: object): Response => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
      if (!open || !user) return say(user ? 403 : 401, {});
      if (Number.isInteger(body?.place) && body!.place! > 0) await savePlace(user.id, open.post, open.course, Math.min(body!.place!, 1e6));
      return say(200, { left: body?.done ? await finish(user.id, open.lesson, open.course) : '' });
    });
    const lessonRoute = (
      name: string,
      work: (open: { post: Post; lesson: Lesson; course: number }, user: User, form: FormData) => Promise<string>,
    ): void =>
      api.addRoute(name, async ({ request, user }) => {
        if (request.method !== 'POST') return go('/');
        const form = await request.formData();
        const open = await openLesson(user, Number(form.get('lesson')));
        if (!open || !user) return errorResponse(404, { request });
        const page = await permalink(open.post);
        try {
          return go(`${page}${await work(open, user, form)}`);
        } catch (error) {
          return go(`${page}?problem=${codeOf(error)}#problem`);
        }
      });
    lessonRoute('done', async (open, user) => ((await finish(user.id, open.lesson, open.course)) ? '?problem=other#problem' : ''));
    lessonRoute(
      'quiz',
      async (open, user, form) =>
        `?score=${
          (
            await takeQuiz(
              user.id,
              open.lesson,
              open.course,
              open.lesson.quiz.map((_, index) => form.getAll(`q${index}`).map(Number)),
            )
          ).score
        }#lesson`,
    );
    lessonRoute('work', async (open, user, form) => {
      const file = form.get('file');
      await sendWork(user.id, open.lesson, open.course, String(form.get('text') ?? ''), file instanceof File ? file : null);
      const course = await findPost(open.course);
      const teacher = course && (await findUser(courseOf(await meta(course.id)).teacher));
      if (teacher)
        await tell(
          teacher,
          'Zadanie do sprawdzenia: {title}',
          '{name} czeka na Twoją odpowiedź.',
          { title: open.post.title, name: user.name },
          { label: 'Sprawdź', url: siteUrl('/admin/x/members/students') },
        );
      return '?said=ok#task';
    });
    api.addRoute('file', async ({ url, user, request }) => {
      const missing = errorResponse(404, { request });
      if (!user) return missing;
      let kept: { name: string; file: string } | null = null;
      if (url.searchParams.has('work')) {
        const work = await get<Work>('SELECT * FROM {mb_works} WHERE id = ?', Number(url.searchParams.get('work')));
        const course = work && (await findPost(work.course_id));
        if (
          work &&
          (work.user_id === user.id ||
            can(user, 'manage_plugins') ||
            (can(user, 'teach') && course && courseOf(await meta(course.id)).teacher === user.id))
        )
          kept = fileOf(work);
      } else {
        const row = await get<{ user_id: number | null; plan_id: number | null; name: string; file: string }>(
          'SELECT * FROM {mb_files} WHERE id = ?',
          Number(url.searchParams.get('id')),
        );
        if (
          row &&
          (row.user_id === user.id ||
            can(user, 'members') ||
            (row.plan_id && (await openFor(user.id)).some((one) => one.kind === PLAN && one.ref === Number(row.plan_id))))
        )
          kept = row;
      }
      const bytes = kept && readKept(kept.file);
      // Always a download, so a file from somebody else can never act as a page of this site.
      return bytes
        ? new Response(new Uint8Array(bytes), {
            headers: {
              'content-type': 'application/octet-stream',
              'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(kept!.name)}`,
              'cache-control': 'private, no-store',
              'x-content-type-options': 'nosniff',
              'content-security-policy': 'sandbox',
            },
          })
        : missing;
    });
    api.addRoute('paper', async ({ url, user, request }) => {
      const paper = await findPaper(url.searchParams.get('code') ?? '');
      if (!paper || !user || (paper.user_id !== user.id && !can(user, 'members'))) return errorResponse(404, { request });
      const course = await findPost(paper.course_id);
      const teacher = course ? await findUser(courseOf(await meta(course.id)).teacher) : null;
      const { paperPdf } = await import('./paper');
      return new Response(new Uint8Array(await paperPdf(paper, teacher?.name ?? '')), {
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': `inline; filename="${paper.code}.pdf"`,
          'cache-control': 'private, no-store',
        },
      });
    });
    // Whoever holds a certificate can show that it is real. Only the code opens it, and nothing can be searched here.
    api.addRoute('check', async ({ url, address }) => {
      const code = (url.searchParams.get('code') ?? '').trim().slice(0, 40);
      const paper = code && !(await tooMany(address)) ? await findPaper(code) : undefined;
      const say = (text: string, values?: Record<string, string>): string => escapeHtml(t(text, values, mainLanguage()));
      const result = paper
        ? `<p><strong>${say('Zaświadczenie jest prawdziwe.')}</strong></p><p>${escapeHtml(paper.name)}<br>${escapeHtml(paper.title)}<br>${escapeHtml(paper.made_on)}</p>`
        : code
          ? `<p><strong>${say('Nie ma takiego zaświadczenia.')}</strong></p>`
          : '';
      return new Response(
        `<!doctype html><html lang="${mainLanguage()}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${say('Sprawdź zaświadczenie')}</title><style>body{max-width:32rem;margin:12vh auto;padding:0 20px;font:17px/1.6 system-ui,sans-serif;color-scheme:light dark}input,button{padding:10px 14px;font:inherit}</style><h1>${say('Sprawdź zaświadczenie')}</h1><form><label>${say('Kod')} <input name="code" value="${escapeHtml(code)}" required></label> <button>${say('Sprawdź')}</button></form>${result}<p><a href="${escapeHtml(siteUrl('/'))}">${escapeHtml(option('site_title'))}</a></p></html>`,
        {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
          },
        },
      );
    });

    const on = (name: string, work: (order: Order) => Promise<void>): void => api.addAction(name as `${string}:${string}`, work);
    on('shop:status', async (order) => {
      await followOrder(order);
      await followRefund(order);
    });
    api.addAction('user.created', (user) => claimSeats(user));
    api.addAction('user.updated', (user) => claimSeats(user));
    api.schedule('letters', 'Wiadomości do członków', () => letters.send()).cron('*/5 * * * *');
    api.addAction('personal.erase', (email) => letters.forget(email));
    api.schedule('renew', 'Odnawianie dostępu', () => renewAccess()).hourlyAt(12);
    api
      .schedule('end', 'Kończenie dostępu po terminie', async () => {
        await api.records.prune('try', new Date(Date.now() - 864e5).toISOString());
        await letters.forget();
        return endAccess();
      })
      .hourlyAt(17);
    addScreens(
      api,
      (email) => makeAccount(email, ''),
      (name) => {
        const file = path.join(dataDir('uploads', 'private', 'members'), name);
        if (/^[\da-f-]{36}\.\w{1,5}$/.test(name) && existsSync(file)) rmSync(file, { force: true });
      },
    );
    api.addFilter('personal.export', async (data, email) => {
      const user = await get<{ id: number }>('SELECT id FROM {users} WHERE LOWER(email) = ?', email);
      return user
        ? {
            ...data,
            access: await all('SELECT kind, source, status, until, created_at FROM {mb_access} WHERE user_id = ?', user.id),
            lessons: await all('SELECT lesson_id, done_at, score, tries FROM {mb_progress} WHERE user_id = ?', user.id),
            works: await all('SELECT text, answer, status, created_at FROM {mb_works} WHERE user_id = ?', user.id),
          }
        : data;
    });
  },
} satisfies Plugin;
