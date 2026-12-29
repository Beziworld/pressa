import { all, get, insert, now, run } from '@/core/db';
import { labels, mainLanguage, t } from '@/core/i18n';
import type { PluginApi } from '@/core/plugins';
import { findPost, formatDate, type Post } from '@/core/posts';
import { can, findUser, type User } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { today } from '../shop/catalog';
import { EVERY, type Every } from '../shop/custom';
import { money } from '../shop/money';
import { mailingsHtml } from '../shared/letters';
import { checkWork, fileOf, keepFile, WORK_STATUS, type Work } from './course';
import { letters, readState, sendTest, STATES, studentsOf, writeTo, type Group, type State } from './groups';
import { numbersScreen } from './numbers';
import {
  ACCESS_STATUS,
  addSeat,
  cleanCode,
  COURSE,
  courseOf,
  findAccess,
  grant,
  makeCode,
  newKey,
  PLAN,
  about,
  type Access,
  type AccessStatus,
  type Code,
} from './model';
import { tell } from './money';

const e = escapeHtml;
const STATE_NAMES: Record<State, string> = labels({
  all: 'Wszyscy',
  new: 'Nie zaczęli',
  going: 'W trakcie',
  stuck: 'Utknęli',
  done: 'Ukończyli',
});
const when = (at: string | null): string => (at ? formatDate(at, { dateStyle: 'medium' }) : '-');
const things = (type: string): Promise<Post[]> =>
  all<Post>(
    "SELECT * FROM {posts} WHERE type = ? AND status <> 'trash' AND (language = '' OR language = ?) ORDER BY title",
    type,
    mainLanguage(),
  );
async function choices(id: string, chosen = ''): Promise<string> {
  const groups = await Promise.all(
    [
      [PLAN, t('Plany')],
      [COURSE, t('Kursy')],
    ].map(async ([type, label]) => ({ type, label, posts: await things(type) })),
  );
  return `<select id="${id}" name="what" required>${groups
    .filter((group) => group.posts.length)
    .map(
      (group) =>
        `<optgroup label="${group.label}">${group.posts.map((post) => `<option value="${group.type}:${post.id}"${chosen === `${group.type}:${post.id}` ? ' selected' : ''}>${e(post.title)}</option>`).join('')}</optgroup>`,
    )
    .join('')}</select>`;
}
const field = (id: string, label: string, name: string, more = '', value = ''): string =>
  `<div><label class="label" for="${id}">${label}</label><input id="${id}" name="${name}" value="${e(value)}" ${more}></div>`;
const act = (action: string, id: number, label: string, more = '', look = ''): string =>
  `<form method="post" class="inline"><input type="hidden" name="_action" value="${action}"><input type="hidden" name="id" value="${id}">${more}<button${look}>${label}</button></form>`;

async function membersScreen(params: URLSearchParams): Promise<string> {
  const status = (Object.keys(ACCESS_STATUS) as AccessStatus[]).find((one) => one === params.get('status'));
  const search = (params.get('q') ?? '').trim().toLowerCase();
  const where = [
    status ? 'a.status = ?' : "a.status IN ('trial', 'active')",
    ...(search ? ['(LOWER(u.name) LIKE ? OR LOWER(u.email) LIKE ?)'] : []),
  ];
  const rows = await all<Access & { name: string; email: string; title: string | null; used: number }>(
    `SELECT a.*, u.name, u.email, p.title, (SELECT COUNT(*) FROM {mb_seats} s WHERE s.access_id = a.id) AS used FROM {mb_access} a JOIN {users} u ON u.id = a.user_id LEFT JOIN {posts} p ON p.id = a.ref WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT 300`,
    ...(status ? [status] : []),
    ...(search ? [`%${search}%`, `%${search}%`] : []),
  );
  const tabs = `<nav class="tabs"><a href="?"${status ? '' : ' aria-current="page"'}>${t('Z dostępem')}</a>${(['trial', 'waiting', 'ended'] as const).map((one) => `<a href="?status=${one}"${status === one ? ' aria-current="page"' : ''}>${e(ACCESS_STATUS[one])}</a>`).join('')}</nav>`;
  const list = rows.length
    ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kto')}</th><th>${t('Do czego')}</th><th>${t('Stan')}</th><th>${t('Do kiedy')}</th><th>${t('Osoby')}</th><th></th></tr></thead><tbody>${rows.map((row) => `<tr><td>${e(row.name)}<br><small class="muted">${e(row.email)}</small></td><td>${e(row.title ?? row.source)}${row.price ? `<br><small class="muted">${e(money(row.price))}${row.every in EVERY ? ` ${e(t(EVERY[row.every as Every]).toLowerCase())}` : ''}</small>` : row.source ? `<br><small class="muted">${e(row.source)}</small>` : ''}</td><td>${e(ACCESS_STATUS[row.status])}</td><td>${row.until ? when(row.until) : t('bez końca')}${row.renew ? `<br><small class="muted">${t('odnawia się')}</small>` : ''}</td><td class="num">${row.seats > 1 ? `${Number(row.used) + 1} / ${row.seats}` : '1'}</td><td>${['trial', 'active'].includes(row.status) ? `${act('longer', row.id, t('Przedłuż'), `<input type="date" name="until" value="${row.until ? row.until.slice(0, 10) : ''}" aria-label="${t('Do kiedy')}">`)}${act('end', row.id, t('Zakończ'), '', ' class="danger"')}` : ''}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="panel empty">${t('Nikogo tu nie ma.')}</div>`;
  return `${tabs}<form method="get" class="inline"><input type="search" name="q" value="${e(search)}" placeholder="${t('Nazwisko lub e-mail')}" aria-label="${t('Szukaj')}"><button>${t('Pokaż')}</button></form>${list}
    <form method="post" class="panel"><h2>${t('Daj dostęp')}</h2><input type="hidden" name="key" value="${newKey()}"><div class="fields"><div><label class="label" for="g_emails">${t('E-maile, każdy w osobnej linii')}</label><textarea id="g_emails" name="emails" rows="4" required></textarea></div><div><label class="label" for="g_what">${t('Do czego')}</label>${await choices('g_what')}</div>${field('g_until', t('Do kiedy (puste: bez końca)'), 'until', 'type="date"')}</div><div class="form-foot"><button name="_action" value="give" class="primary">${t('Daj dostęp')}</button></div></form>`;
}
async function codesScreen(): Promise<string> {
  const rows = await all<Code & { title: string | null }>(
    'SELECT c.*, p.title FROM {mb_codes} c LEFT JOIN {posts} p ON p.id = c.ref ORDER BY c.id DESC LIMIT 500',
  );
  return `${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kod')}</th><th>${t('Do czego')}</th><th>${t('Użycia')}</th><th>${t('Ważny do')}</th><th></th></tr></thead><tbody>${rows.map((row) => `<tr><td><code>${e(row.code)}</code>${row.label ? `<br><small class="muted">${e(row.label)}</small>` : ''}</td><td>${e(row.title ?? '')}${row.days ? `<br><small class="muted">${t('dni: {count}', { count: row.days })}</small>` : ''}</td><td class="num">${row.used}${row.most ? ` / ${row.most}` : ''}</td><td>${e(row.ends_on || t('bez końca'))}</td><td>${act('drop', row.id, t('Usuń'), '', ' class="danger"')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma jeszcze żadnych kodów.')}</div>`}
    <form method="post" class="panel"><h2>${t('Nowe kody')}</h2><div class="fields"><div><label class="label" for="c_what">${t('Do czego')}</label>${await choices('c_what')}</div>${field('c_count', t('Ile kodów'), 'count', 'type="number" min="1" max="500" required', '1')}${field('c_most', t('Ile razy każdy zadziała (0: bez limitu)'), 'most', 'type="number" min="0" required', '1')}${field('c_days', t('Na ile dni daje dostęp (0: bez końca)'), 'days', 'type="number" min="0" required', '0')}${field('c_ends', t('Kod ważny do'), 'ends', 'type="date"')}${field('c_own', t('Własna treść kodu'), 'own', 'maxlength="40"')}${field('c_label', t('Opis dla Ciebie'), 'label', 'maxlength="200"')}</div><div class="form-foot"><button name="_action" value="make" class="primary">${t('Utwórz')}</button></div></form>`;
}
/** Courses a teacher answers for; whoever manages plugins sees all of them. */
export async function taught(user: User): Promise<Post[]> {
  const courses = await things(COURSE);
  return can(user, 'manage_plugins')
    ? courses
    : (await Promise.all(courses.map(async (post) => (courseOf((await about(post)).fields).teacher === user.id ? post : null)))).filter(
        (post): post is Post => !!post,
      );
}
async function studentsScreen(params: URLSearchParams, user: User): Promise<string> {
  const courses = await taught(user);
  if (!courses.length) return `<div class="panel empty">${t('Nie prowadzisz jeszcze żadnego kursu.')}</div>`;
  const course = courses.find((one) => one.id === Number(params.get('course')));
  const pick = `<form method="get" class="inline"><select name="course" aria-label="${t('Kurs')}"><option value="">${t('Wszystkie kursy')}</option>${courses.map((one) => `<option value="${one.id}"${one.id === course?.id ? ' selected' : ''}>${e(one.title)}</option>`).join('')}</select><button>${t('Pokaż')}</button></form>`;
  const ids = (course ? [course] : courses).map((one) => one.id);
  const works = await all<Work & { name: string; lesson: string | null; course: string | null }>(
    `SELECT w.*, u.name, l.title AS lesson, c.title AS course FROM {mb_works} w JOIN {users} u ON u.id = w.user_id LEFT JOIN {posts} l ON l.id = w.lesson_id LEFT JOIN {posts} c ON c.id = w.course_id WHERE w.course_id IN (${ids.map(() => '?').join(', ')}) AND w.status = 'new' ORDER BY w.id LIMIT 100`,
    ...ids,
  );
  const queue = `<h2>${t('Zadania do sprawdzenia')}</h2>${
    works.length
      ? works
          .map((work) => {
            const file = fileOf(work);
            return `<form method="post" class="panel"><input type="hidden" name="id" value="${work.id}"><h3>${e(work.name)}: ${e(work.lesson ?? '')}</h3><p class="muted">${e(work.course ?? '')}, ${when(work.created_at)}</p>${work.text ? `<p>${e(work.text).replace(/\n/g, '<br>')}</p>` : ''}${file ? `<p><a href="/pressa/members/file?work=${work.id}">${e(file.name)}</a></p>` : ''}<div><label class="label" for="w_${work.id}">${t('Komentarz dla uczestnika')}</label><textarea id="w_${work.id}" name="answer" rows="3"></textarea></div><div class="form-foot"><button name="_action" value="good" class="primary">${t('Zalicz')}</button><button name="_action" value="again">${t('Do poprawy')}</button></div></form>`;
          })
          .join('')
      : `<div class="panel empty">${t('Wszystko sprawdzone.')}</div>`
  }`;
  if (!course) return `${pick}${queue}`;
  const { people, lessons } = await studentsOf(course.id);
  const state = readState(params.get('state'));
  const search = (params.get('q') ?? '').trim().toLowerCase();
  const shown = people.filter(
    (one) => (state === 'all' || one.state === state) && (!search || `${one.name} ${one.email}`.toLowerCase().includes(search)),
  );
  const link = (to: State): string => e(`?${new URLSearchParams({ course: String(course.id), ...(to === 'all' ? {} : { state: to }) })}`);
  const count = (one: State): number => (one === 'all' ? people.length : people.filter((person) => person.state === one).length);
  const rows = shown
    .slice(0, 500)
    .map(
      (one) =>
        `<tr><td>${e(one.name)}<br><small class="muted">${e(one.email)}</small></td><td><progress max="${Math.max(1, lessons.length)}" value="${one.done}"></progress> ${one.done} / ${lessons.length}</td><td class="num">${one.score === null ? '-' : `${one.score}%`}</td><td>${when(one.last)}<br><small class="muted">${e(STATE_NAMES[one.state])}</small></td></tr>`,
    );
  return `${pick}${queue}<h2>${t('Uczestnicy')}</h2>${
    people.length
      ? `<nav class="tabs">${STATES.map((one) => `<a href="${link(one)}"${one === state ? ' aria-current="page"' : ''}>${e(STATE_NAMES[one])} (${count(one)})</a>`).join('')}</nav><form method="get" class="inline"><input type="hidden" name="course" value="${course.id}">${state === 'all' ? '' : `<input type="hidden" name="state" value="${state}">`}<input type="search" name="q" value="${e(search)}" placeholder="${t('Nazwisko lub e-mail')}" aria-label="${t('Szukaj')}"><button>${t('Pokaż')}</button> <a class="button" href="/pressa/members/students?course=${course.id}">${t('Pobierz CSV')}</a></form>${
          rows.length
            ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kto')}</th><th>${t('Lekcje')}</th><th>${t('Testy')}</th><th>${t('Ostatnio')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`
            : `<div class="panel empty">${t('Nikogo tu nie ma.')}</div>`
        }<h2>${t('Lekcje')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Lekcja')}</th><th>${t('Ukończyło')}</th></tr></thead><tbody>${lessons.map((one) => `<tr><td>${e(one.title)}</td><td class="num">${one.done} / ${people.length}<div class="progress" aria-hidden="true"><i style="width:${Math.min(100, Math.round((one.done / people.length) * 100))}%"></i></div></td></tr>`).join('')}</tbody></table></div>
        <form method="post" class="panel"><h2>${t('Napisz do uczestników')}</h2><input type="hidden" name="what" value="${COURSE}:${course.id}">${messageFields()}<div class="form-foot"><button name="_action" value="test">${t('Wyślij próbnie do mnie')}</button><button class="primary" name="_action" value="write" data-confirm-text="${t('Wysłać wiadomość do wybranych osób?')}">${t('Wyślij')}</button></div></form>`
      : `<div class="panel empty">${t('Nikt jeszcze nie zaczął tego kursu.')}</div>`
  }`;
}
const messageFields = (): string =>
  `<div class="fields"><div><label class="label" for="l_state">${t('Do kogo')}</label><select id="l_state" name="state">${STATES.map((one) => `<option value="${one}">${e(STATE_NAMES[one])}</option>`).join('')}</select></div>${field('l_subject', t('Temat'), 'subject', 'required maxlength="150"')}<div><label class="label" for="l_words">${t('Treść')}</label><textarea id="l_words" name="words" rows="8" required maxlength="20000"></textarea></div></div><p class="muted">${t('Pisz o planie albo kursie. Pusta linia zaczyna nowy akapit, a pod treścią dodamy odnośnik do rezygnacji z wiadomości.')}</p>`;
async function lettersScreen(): Promise<string> {
  return `<form method="post" class="panel"><h2>${t('Nowa wiadomość')}</h2><div class="fields"><div><label class="label" for="l_what">${t('Kto ma dostęp do')}</label>${(await choices('l_what')).replace(' required>', `><option value="">${t('Czegokolwiek')}</option>`)}</div></div>${messageFields()}<p class="muted">${t('Wybór „Nie zaczęli”, „W trakcie”, „Utknęli” i „Ukończyli” działa przy kursie.')}</p><div class="form-foot"><button name="_action" value="test">${t('Wyślij próbnie do mnie')}</button><button class="primary" name="_action" value="write" data-confirm-text="${t('Wysłać wiadomość do wybranych osób?')}">${t('Wyślij')}</button></div></form>${mailingsHtml(await letters.list())}`;
}
async function filesScreen(): Promise<string> {
  const rows = await all<{ id: number; name: string; bytes: number; created_at: string; who: string | null; plan: string | null }>(
    'SELECT f.id, f.name, f.bytes, f.created_at, u.name AS who, p.title AS plan FROM {mb_files} f LEFT JOIN {users} u ON u.id = f.user_id LEFT JOIN {posts} p ON p.id = f.plan_id ORDER BY f.id DESC LIMIT 500',
  );
  const plans = await things(PLAN);
  return `<form method="post" enctype="multipart/form-data" class="panel"><h2>${t('Udostępnij plik')}</h2><p class="muted">${t('Plik zobaczy na swoim koncie jedna osoba albo wszyscy z planem.')}</p><div class="fields"><div><label class="label" for="f_file">${t('Plik')}</label><input type="file" id="f_file" name="file" required></div>${field('f_email', t('E-mail osoby'), 'email', 'type="email"')}<div><label class="label" for="f_plan">${t('albo plan')}</label><select id="f_plan" name="plan"><option value="">-</option>${plans.map((post) => `<option value="${post.id}">${e(post.title)}</option>`).join('')}</select></div></div><label class="check"><input type="checkbox" name="mail" value="1" checked> ${t('Powiadom e-mailem')}</label><div class="form-foot"><button name="_action" value="share" class="primary">${t('Udostępnij')}</button></div></form>
    ${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Plik')}</th><th>${t('Dla kogo')}</th><th>${t('Data')}</th><th></th></tr></thead><tbody>${rows.map((row) => `<tr><td><a href="/pressa/members/file?id=${row.id}">${e(row.name)}</a><br><small class="muted">${Math.max(1, Math.round(Number(row.bytes) / 1024))} kB</small></td><td>${e(row.who ?? row.plan ?? '')}</td><td>${when(row.created_at)}</td><td>${act('remove', row.id, t('Usuń'), '', ' class="danger"')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma jeszcze żadnych plików.')}</div>`}`;
}
export function addScreens(api: PluginApi, invite: (email: string) => Promise<User>, dropFile: (name: string) => void): void {
  const read = (form: FormData, name: string, most = 200): string =>
    String(form.get(name) ?? '')
      .trim()
      .slice(0, most);
  const what = async (form: FormData): Promise<{ kind: 'plan' | 'course'; ref: number; title: string }> => {
    const [kind, id] = read(form, 'what').split(':');
    const post = await findPost(Number(id));
    if ((kind !== PLAN && kind !== COURSE) || post?.type !== kind) throw new Error('Wybierz plan albo kurs.');
    return { kind, ref: post.id, title: post.title };
  };
  const untilOf = (day: string): string | null => {
    if (!day) return null;
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || day < today()) throw new Error('Podaj dzień w przyszłości.');
    return new Date(Date.parse(`${day}T23:59:59Z`)).toISOString();
  };
  const mayCheck = async (work: Work, user: User): Promise<boolean> => (await taught(user)).some((course) => course.id === work.course_id);
  const check =
    (status: 'good' | 'again') =>
    async (form: FormData, { user }: { user: User }): Promise<string> => {
      const work = await get<Work>('SELECT * FROM {mb_works} WHERE id = ?', Number(form.get('id')));
      if (!work || !(await mayCheck(work, user))) throw new Error('Nie ma takiego zadania.');
      const answer = read(form, 'answer', 10_000);
      if (status === 'again' && !answer) throw new Error('Napisz, co poprawić.');
      await checkWork(work, status, answer);
      const [person, lesson] = [await findUser(work.user_id), await findPost(work.lesson_id)];
      if (person && lesson && status === 'good')
        await tell(person, 'Zadanie zaliczone: {title}', 'Prowadzący sprawdził Twoje zadanie. Możesz iść dalej.', { title: lesson.title });
      if (person && lesson && status === 'again')
        await tell(person, 'Zadanie do poprawy: {title}', 'Prowadzący napisał, co poprawić. Zobacz to w lekcji.', { title: lesson.title });
      return WORK_STATUS[status];
    };
  const groupOf = async (form: FormData): Promise<Group> => {
    const group = { what: read(form, 'what'), state: readState(form.get('state')) };
    if (group.what) await what(form);
    if (group.state !== 'all' && !group.what.startsWith(`${COURSE}:`))
      throw new Error('Postępy ma tylko kurs. Wybierz kurs albo wszystkich.');
    return group;
  };
  const writeGroup = async (group: Group, form: FormData): Promise<string> => {
    const count = await writeTo(group, read(form, 'subject', 150), read(form, 'words', 20_000));
    return t('Wiadomość wyjdzie w ciągu kilku minut. Odbiorcy: {count}.', { count });
  };
  const test = async (form: FormData, { user }: { user: User }): Promise<string> => {
    const [subject, words] = [read(form, 'subject', 150), read(form, 'words', 20_000)];
    if (!subject || !words) throw new Error('Wpisz temat i treść.');
    await sendTest(subject, words, user.email);
    return 'Próbna wiadomość wysłana na Twój adres.';
  };
  api.addScreen({
    slug: 'members',
    label: 'Członkowie',
    icon: 'users',
    capability: 'members',
    group: 'people',
    render: ({ params }) => membersScreen(params),
    actions: {
      give: async (form) => {
        const { kind, ref, title } = await what(form);
        const until = untilOf(read(form, 'until', 10));
        const emails = [
          ...new Set(
            read(form, 'emails', 100_000)
              .toLowerCase()
              .split(/[\s,;]+/)
              .filter(Boolean),
          ),
        ];
        const wrong = emails.filter((one) => !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(one));
        if (!emails.length || wrong.length || emails.length > 1000)
          throw new Error(
            wrong.length ? t('To nie są adresy e-mail: {list}', { list: wrong.slice(0, 5).join(', ') }) : t('Podaj od 1 do 1000 adresów.'),
          );
        let given = 0;
        for (const email of emails) {
          const user = await invite(email);
          if ((await grant(`hand:${read(form, 'key', 40)}:${user.id}`, user.id, kind, ref, { until, source: t('Nadany ręcznie') })).fresh) {
            given++;
            await tell(user, 'Masz dostęp: {title}', 'Zaloguj się i zacznij, kiedy chcesz.', { title });
          }
        }
        return t('Dostęp dostały osoby: {count}.', { count: given });
      },
      longer: async (form) => {
        const until = untilOf(read(form, 'until', 10));
        await run('UPDATE {mb_access} SET until = ?, updated_at = ? WHERE id = ?', until, now(), Number(form.get('id')));
        return 'Dostęp zmieniony.';
      },
      end: async (form) => {
        await run(
          "UPDATE {mb_access} SET status = 'ended', renew = 0, until = ?, updated_at = ? WHERE id = ?",
          now(),
          now(),
          Number(form.get('id')),
        );
        return 'Dostęp zakończony.';
      },
      seat: async (form) => {
        const access = await findAccess(Number(form.get('id')));
        if (!access) throw new Error('Nie ma takiego dostępu.');
        await addSeat(access, read(form, 'email'));
        return 'Zapisane.';
      },
    },
  });
  api.addScreen({
    slug: 'students',
    label: 'Uczestnicy kursów',
    icon: 'user',
    capability: 'teach',
    group: 'people',
    render: ({ params, user }) => studentsScreen(params, user),
    actions: {
      good: check('good'),
      again: check('again'),
      test,
      write: async (form, { user }) => {
        const group = await groupOf(form);
        if (!(await taught(user)).some((course) => `${COURSE}:${course.id}` === group.what))
          throw new Error('Wybierz kurs, który prowadzisz.');
        return writeGroup(group, form);
      },
    },
  });
  api.addScreen({
    slug: 'letters',
    label: 'Wiadomości do członków',
    icon: 'mail',
    capability: 'members',
    group: 'people',
    render: () => lettersScreen(),
    actions: {
      test,
      write: async (form) => writeGroup(await groupOf(form), form),
      stop: async (form) => {
        await letters.stop(Number(form.get('id')));
        return 'Wysyłanie zatrzymane.';
      },
    },
  });
  api.addScreen({
    slug: 'numbers',
    label: 'Przychody i odejścia',
    icon: 'gauge',
    capability: 'members',
    group: 'people',
    render: () => numbersScreen(),
  });
  api.addScreen({
    slug: 'codes',
    label: 'Kody dostępu',
    icon: 'key',
    capability: 'members',
    group: 'people',
    render: () => codesScreen(),
    actions: {
      make: async (form) => {
        const { kind, ref } = await what(form);
        const number = (name: string, most: number): number => Math.min(most, Math.max(0, Math.trunc(Number(form.get(name))) || 0));
        const own = cleanCode(form.get('own'));
        if (own && own.length < 4) throw new Error('Kod musi mieć co najmniej 4 znaki.');
        const codes = own ? [own] : Array.from({ length: Math.max(1, number('count', 500)) }, makeCode);
        for (const code of codes) {
          if (await get('SELECT 1 AS found FROM {mb_codes} WHERE code = ?', code)) throw new Error('Taki kod już jest.');
          await insert('mb_codes', {
            code,
            kind,
            ref,
            days: number('days', 3650),
            most: number('most', 1e6),
            used: 0,
            ends_on: /^\d{4}-\d\d-\d\d$/.test(read(form, 'ends')) ? read(form, 'ends') : '',
            label: read(form, 'label'),
            created_at: now(),
          });
        }
        return t('Utworzone kody: {count}.', { count: codes.length });
      },
      drop: async (form) => {
        await run('DELETE FROM {mb_codes} WHERE id = ?', Number(form.get('id')));
        return 'Kod usunięty. Kto już go użył, zachowuje dostęp.';
      },
    },
  });
  api.addScreen({
    slug: 'files',
    label: 'Pliki dla klientów',
    icon: 'folder',
    capability: 'members',
    group: 'people',
    render: () => filesScreen(),
    actions: {
      share: async (form) => {
        const [email, plan, file] = [read(form, 'email').toLowerCase(), Number(form.get('plan')) || null, form.get('file')];
        if (!(file instanceof File) || !!email === !!plan) throw new Error('Wybierz plik oraz jedną osobę albo plan.');
        const user = email ? await get<{ id: number }>('SELECT id FROM {users} WHERE LOWER(email) = ?', email) : null;
        if (email && !user) throw new Error('Nie ma konta z tym adresem. Najpierw daj tej osobie dostęp.');
        const kept = await keepFile(file, 200);
        await insert('mb_files', {
          user_id: user?.id ?? null,
          plan_id: plan,
          name: kept.name,
          file: kept.file,
          bytes: kept.bytes,
          created_at: now(),
        });
        const people = form.has('mail')
          ? user
            ? [user.id]
            : (
                await all<{ user_id: number }>(
                  "SELECT DISTINCT user_id FROM {mb_access} WHERE kind = 'plan' AND ref = ? AND status IN ('trial', 'active')",
                  plan!,
                )
              ).map((row) => row.user_id)
          : [];
        for (const id of people) {
          const person = await findUser(id);
          if (person) await tell(person, 'Nowy plik dla Ciebie: {name}', 'Czeka na Twoim koncie.', { name: kept.name });
        }
        return 'Plik udostępniony.';
      },
      remove: async (form) => {
        const row = await get<{ file: string }>('SELECT file FROM {mb_files} WHERE id = ?', Number(form.get('id')));
        await run('DELETE FROM {mb_files} WHERE id = ?', Number(form.get('id')));
        if (row) dropFile(row.file);
        return 'Plik usunięty.';
      },
    },
  });
}
