import { all, get } from '@/core/db';
import { trapHtml } from '@/core/antispam';
import { rulesOf } from '@/core/closed';
import { language, mainLanguage, t } from '@/core/i18n';
import { findMedia, timedUrl } from '@/core/media';
import { option } from '@/core/options';
import { findPost, findTerm, permalink, queryPosts, translationOf, type Post } from '@/core/posts';
import { sign, signedEquals } from '@/core/render';
import type { User } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { cookieOf, currentVisit } from '@/core/visit';
import { againButton, repeatable } from '../shop/again';
import { today } from '../shop/catalog';
import { EVERY } from '../shop/custom';
import { INVOICE_KIND, invoiceUrl, type InvoiceKind } from '../shop/invoices';
import { money } from '../shop/money';
import { ORDER_STATUS, type OrderStatus } from '../shop/orders';
import { courseFor, fileOf, isDone, lessonState, lessonsOf, paperFor, stepsOf, WORK_STATUS, worksOf, type Step } from './course';
import {
  about,
  ACCESS_STATUS,
  accessBy,
  COURSE,
  courseOf,
  FREE,
  LESSON,
  newKey,
  openFor,
  PLAN,
  planOf,
  readFree,
  type Access,
  type Plan,
} from './model';
import { waysFor } from './money';

const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
const cash = (cents: number): string => (cents ? escapeHtml(money(cents, 'PLN', language())) : say('bezpłatnie'));
const day = (at: string): string =>
  escapeHtml(new Date(at).toLocaleDateString(language(), { dateStyle: 'long', timeZone: option('timezone') }));
const asked = (name: string): string => currentVisit()?.url.searchParams.get(name) ?? '';
export const PROBLEMS = (): Record<string, string> => ({
  signin: t('Masz już konto z tym adresem. Zaloguj się i spróbuj jeszcze raz.'),
  data: t('Uzupełnij imię i nazwisko oraz poprawny e-mail.'),
  pay: t('Wybierz sposób płatności.'),
  code: t('Ten kod nie działa albo jest już wykorzystany.'),
  seat: t('Nie udało się dodać tej osoby. Sprawdź adres i liczbę miejsc.'),
  slow: t('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.'),
  many: t('Za dużo prób. Spróbuj ponownie za kilka minut.'),
  file: t('Napisz odpowiedź albo dodaj plik. Przyjmujemy dokumenty, obrazy, nagrania i ZIP.'),
  other: t('Nie udało się. Spróbuj jeszcze raz.'),
});
const problemHtml = (): string => {
  const text = PROBLEMS()[asked('problem')];
  return text
    ? `<p class="mb-message" role="alert" id="problem" tabindex="-1">${escapeHtml(text)}</p>`
    : asked('said') === 'ok'
      ? `<p class="mb-message is-ok" role="status">${say('Zapisane.')}</p>`
      : '';
};
const own = async (post: Post): Promise<Post> => (language() === mainLanguage() ? post : ((await translationOf(post, language())) ?? post));
const planPrice = (plan: Plan): string =>
  `${cash(plan.price)}${plan.every && plan.price ? `<small> / ${say(EVERY[plan.every]).toLowerCase()}</small>` : ''}`;

/** Form for buying a plan or a course. Somebody without an account gets one along the way. */
async function buyHtml(kind: 'plan' | 'course', id: number, price: number, trial: number): Promise<string> {
  const user = currentVisit()?.user;
  const ways = price && !trial ? await waysFor(price) : [];
  if (price && !trial && !ways.length) return `<p class="mb-note">${say('Ta witryna nie przyjmuje teraz płatności.')}</p>`;
  const input = (name: string, label: string, more: string): string =>
    `<label>${say(label)}<input name="${name}" maxlength="200" ${more}></label>`;
  const invoices = price > 0 && !!option<Record<string, any>>('plugin_shop', {}).seller_name;
  return `<form class="mb-form" method="post" action="/pressa/members/buy"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${id}"><input type="hidden" name="key" value="${newKey()}"><input type="hidden" name="language" value="${language()}">${user ? '' : `<div class="mb-two">${input('name', 'Imię i nazwisko', 'required autocomplete="name"')}${input('email', 'E-mail', 'type="email" required autocomplete="email"')}</div><p class="mb-note">${say('Założymy Ci konto i wyślemy link do ustawienia hasła.')} <a href="/admin/login">${say('Mam już konto')}</a></p>`}${invoices ? `<details class="block-details"><summary>${say('Dane do faktury')}</summary><div class="block-details-body mb-two">${input('street', 'Ulica i numer', 'autocomplete="street-address"')}${input('postcode', 'Kod pocztowy', 'autocomplete="postal-code"')}${input('city', 'Miejscowość', 'autocomplete="address-level2"')}${input('company', 'Nazwa firmy', 'autocomplete="organization"')}${input('nip', 'NIP', 'inputmode="numeric"')}</div></details>` : ''}${ways.length ? `<fieldset><legend>${say('Płatność')}</legend>${ways.map((way, index) => `<label class="mb-choice"><input type="radio" name="payment" value="${escapeHtml(way.id)}" required${index ? '' : ' checked'}><span>${escapeHtml(way.name)}</span></label>`).join('')}</fieldset>` : ''}${trapHtml('members')}<button>${trial ? say('Zacznij {days} dni za darmo', { days: trial }) : price ? say('Kupuję i płacę {amount}', { amount: money(price, 'PLN', language()) }) : say('Zapisuję się')}</button></form>`;
}
/** Plans side by side. */
export async function plansHtml(only: number[] = []): Promise<string> {
  const { posts } = await queryPosts({ total: false, type: PLAN, perPage: 30, order: 'date', direction: 'asc' });
  const user = currentVisit()?.user;
  const mine = user ? await openFor(user.id) : [];
  const cards = await Promise.all(
    posts.map(async (post) => {
      const { post: main, fields } = await about(post);
      const plan = planOf(fields);
      if (only.length ? !only.includes(main.id) : plan.hidden) return '';
      const has = mine.some((one) => one.kind === PLAN && one.ref === main.id);
      return `<li class="mb-plan"><h3>${escapeHtml(post.title)}</h3><p class="mb-price">${planPrice(plan)}</p>${post.excerpt ? `<p>${escapeHtml(post.excerpt)}</p>` : ''}${plan.seats > 1 ? `<p class="mb-note">${say('Dla {count} osób', { count: plan.seats })}</p>` : ''}${plan.trial && !has ? `<p class="mb-note">${say('Pierwsze {days} dni za darmo, potem {amount}.', { days: plan.trial, amount: money(plan.price, 'PLN', language()) })}</p>` : ''}${has ? `<p><strong>${say('To Twój plan.')}</strong></p>` : `<a class="button" href="${escapeHtml(await permalink(post))}">${say('Wybierz')}</a>`}</li>`;
    }),
  );
  return cards.some(Boolean) ? `<ul class="mb-plans">${cards.join('')}</ul>` : `<p>${say('Nie ma jeszcze żadnego planu.')}</p>`;
}
/** Courses side by side, all of them or those of one category with the categories below it. */
export async function coursesHtml(category: number, count: number): Promise<string> {
  const term = category ? await findTerm(category) : undefined;
  const shown = term && language() !== mainLanguage() ? ((await translationOf(term, language())) ?? term) : term;
  const { posts } = await queryPosts({
    total: false,
    type: COURSE,
    perPage: Math.min(48, Math.max(1, count)),
    ...(shown ? { taxonomy: 'course_category', termSlug: shown.slug } : {}),
  });
  const cards = await Promise.all(
    posts.map(async (post) => {
      const course = courseOf((await about(post)).fields);
      const price = course.price ? cash(course.price) : course.plans.length ? say('w planie') : cash(0);
      return `<li class="mb-plan"><h3><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a></h3>${course.closed ? `<p class="mb-note">${say('Zapisy na ten kurs są zamknięte.')}</p>` : `<p class="mb-price">${price}</p>`}${post.excerpt ? `<p>${escapeHtml(post.excerpt)}</p>` : ''}</li>`;
    }),
  );
  return cards.length ? `<ul class="mb-plans">${cards.join('')}</ul>` : `<p>${say('Nie ma tu jeszcze żadnego kursu.')}</p>`;
}
async function planHtml(post: Post, fields: Record<string, any>): Promise<string> {
  const plan = planOf(fields);
  const user = currentVisit()?.user;
  const mine = user ? (await openFor(user.id)).find((one) => one.kind === PLAN && one.ref === post.id) : undefined;
  const tried =
    user && plan.trial
      ? await get('SELECT 1 AS found FROM {mb_access} WHERE user_id = ? AND kind = ? AND ref = ?', user.id, PLAN, post.id)
      : null;
  const trial = tried ? 0 : plan.trial;
  return `<section class="mb" id="buy">${problemHtml()}<p class="mb-price">${planPrice(plan)}</p>${mine ? `<p><strong>${say('To Twój plan.')}</strong></p>` : `${plan.every && plan.price ? `<p class="mb-note">${say('Dostęp odnawia się sam. Wyłączysz to jednym kliknięciem na swoim koncie.')}</p>` : ''}${await buyHtml('plan', post.id, plan.price, trial)}`}</section>`;
}
const stepHtml = async (step: Step, now: number): Promise<string> => {
  const post = await own(step.lesson.post);
  return `<li${step.lesson.post.id === now ? ' aria-current="page"' : ''}><span class="mb-mark" aria-hidden="true">${step.done ? '✓' : step.wait ? '🔒' : '○'}</span><div>${step.wait ? escapeHtml(post.title) : `<a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a>`}${step.done ? `<span class="visually-hidden">, ${say('ukończona')}</span>` : ''}${step.wait === 'later' ? `<br><small>${say('Otworzy się {day}.', { day: new Date(step.from!).toLocaleDateString(language(), { dateStyle: 'long', timeZone: option('timezone') }) })}</small>` : step.wait === 'before' ? `<br><small>${say('Najpierw ukończ poprzednią.')}</small>` : step.lesson.minutes ? `<br><small>${say('{count} min', { count: step.lesson.minutes })}</small>` : ''}</div></li>`;
};
async function programHtml(steps: Step[], now = 0): Promise<string> {
  const parts = new Map<string, Step[]>();
  for (const step of steps) parts.set(step.lesson.part, [...(parts.get(step.lesson.part) ?? []), step]);
  return (
    await Promise.all(
      [...parts].map(
        async ([name, list]) =>
          `${name ? `<h3>${escapeHtml(t(name))}</h3>` : ''}<ol class="mb-lessons">${(await Promise.all(list.map((step) => stepHtml(step, now)))).join('')}</ol>`,
      ),
    )
  ).join('');
}
const barHtml = (steps: Step[]): string => {
  const done = steps.filter((one) => one.done).length;
  return `<p class="mb-bar"><progress max="${steps.length}" value="${done}" aria-label="${say('Postęp')}"></progress> ${say('Ukończone lekcje: {done} z {all}', { done, all: steps.length })}</p>`;
};
async function courseHtml(post: Post, fields: Record<string, any>): Promise<string> {
  const course = courseOf(fields);
  const user = currentVisit()?.user;
  const access = user ? await accessBy(user.id, [`${COURSE}:${post.id}`]) : null;
  if (user && access) {
    const steps = await stepsOf(user.id, post, access);
    const paper = await paperFor(user, post, steps);
    const next = steps.find((one) => !one.done && !one.wait);
    return `<section class="mb" id="buy">${problemHtml()}${barHtml(steps)}${next ? `<p><a class="button" href="${escapeHtml(await permalink(await own(next.lesson.post)))}">${steps.some((one) => one.done) ? say('Ucz się dalej') : say('Zacznij naukę')}</a></p>` : ''}${paper ? `<p><a class="button ghost" href="/pressa/members/paper?code=${paper.code}">${say('Pobierz zaświadczenie')}</a></p>` : isDone(steps) ? `<p><strong>${say('Kurs ukończony.')}</strong></p>` : ''}<h2>${say('Program')}</h2>${await programHtml(steps)}</section>`;
  }
  const lessons = await lessonsOf(post.id);
  const steps = lessons.map((lesson): Step => ({ lesson, done: false, wait: lesson.free ? '' : 'before' }));
  const list = lessons.length
    ? `<h2>${say('Program')}</h2><ol class="mb-lessons">${(
        await Promise.all(
          steps.map(async (step) => {
            const one = await own(step.lesson.post);
            return `<li><span class="mb-mark" aria-hidden="true">${step.lesson.free ? '○' : '🔒'}</span><div>${step.lesson.free ? `<a href="${escapeHtml(await permalink(one))}">${escapeHtml(one.title)}</a> <small>${say('darmowa')}</small>` : escapeHtml(one.title)}</div></li>`;
          }),
        )
      ).join('')}</ol>`
    : '';
  const buy = course.closed
    ? `<p class="mb-note">${say('Zapisy na ten kurs są zamknięte.')}</p>`
    : course.price || !course.plans.length
      ? `<p class="mb-price">${cash(course.price)}</p>${await buyHtml('course', post.id, course.price, 0)}`
      : '';
  return `<section class="mb" id="buy">${problemHtml()}${buy}${course.plans.length ? `<h2>${say('Kurs jest też w planach')}</h2>${await plansHtml(course.plans)}` : ''}${codeHtml()}${list}</section>`;
}
const codeHtml = (): string =>
  currentVisit()?.user
    ? `<details class="block-details"><summary>${say('Mam kod dostępu')}</summary><div class="block-details-body"><form class="mb-form" method="post" action="/pressa/members/code"><label>${say('Kod')}<input name="code" required maxlength="40" autocomplete="off"></label><button class="ghost">${say('Użyj')}</button></form></div></details>`
    : '';

/** Under a lesson: its film place, test, task and the way on. */
async function lessonHtml(post: Post, user: User): Promise<string> {
  const { course, access, step, steps } = await lessonState(user.id, post);
  if (!course || !access || !step || step.wait) return '';
  const { lesson } = step;
  const shown = await own(course);
  const at = steps.indexOf(step);
  const next = steps[at + 1];
  const works = lesson.task ? await worksOf(user.id, post.id) : [];
  const score = step.progress?.score ?? null;
  const result = asked('score');
  const quiz = lesson.quiz.length
    ? `<section class="mb-quiz"><h2>${say('Sprawdź się')}</h2>${/^\d{1,3}$/.test(result) ? `<p class="mb-message${Number(result) >= lesson.pass ? ' is-ok' : ''}" role="status">${say('Wynik: {score}%.', { score: Number(result) })} ${Number(result) >= lesson.pass ? say('Test zaliczony.') : say('Do zaliczenia potrzeba {pass}%. Możesz spróbować ponownie.', { pass: lesson.pass })}</p>` : score !== null ? `<p class="mb-note">${say('Twój najlepszy wynik: {score}%.', { score })}</p>` : ''}<form class="mb-form" method="post" action="/pressa/members/quiz" data-members-quiz><input type="hidden" name="lesson" value="${post.id}">${lesson.quiz.map((one, index) => `<fieldset><legend>${escapeHtml(t(one.text))}</legend>${one.answers.map((answer, number) => `<label class="mb-choice"><input type="${one.right.length > 1 ? 'checkbox' : 'radio'}" name="q${index}" value="${number}"><span>${escapeHtml(t(answer))}</span></label>`).join('')}${one.right.length > 1 ? `<small>${say('Zaznacz wszystkie dobre odpowiedzi.')}</small>` : ''}<p class="mb-why" data-why="${index}" hidden></p></fieldset>`).join('')}<button>${say('Sprawdź odpowiedzi')}</button></form></section>`
    : '';
  const last = works[0];
  const task = lesson.task
    ? `<section class="mb-task" id="task"><h2>${say('Zadanie')}</h2><p>${escapeHtml(t(lesson.task)).replace(/\n/g, '<br>')}</p>${works
        .map((one) => {
          const file = fileOf(one);
          return `<div class="mb-work"><p><strong>${escapeHtml(WORK_STATUS[one.status])}</strong>, ${day(one.created_at)}</p>${one.text ? `<p>${escapeHtml(one.text).replace(/\n/g, '<br>')}</p>` : ''}${file ? `<p><a href="/pressa/members/file?work=${one.id}">${escapeHtml(file.name)}</a></p>` : ''}${one.answer ? `<blockquote>${escapeHtml(one.answer).replace(/\n/g, '<br>')}</blockquote>` : ''}</div>`;
        })
        .join(
          '',
        )}${!last || last.status === 'again' ? `<form class="mb-form" method="post" action="/pressa/members/work" enctype="multipart/form-data"><input type="hidden" name="lesson" value="${post.id}"><label>${say('Twoja odpowiedź')}<textarea name="text" rows="6" maxlength="50000"></textarea></label><label>${say('Plik')}<input type="file" name="file"></label><button>${say('Wyślij do sprawdzenia')}</button></form>` : ''}</section>`
    : '';
  const plain = !lesson.quiz.length && !lesson.task;
  const done = step.done
    ? `<p><strong>${say('Lekcja ukończona.')}</strong></p>`
    : plain
      ? `<form method="post" action="/pressa/members/done" data-members-done><input type="hidden" name="lesson" value="${post.id}"><button>${say('Ukończone')}</button></form>`
      : '';
  return `<section class="mb" data-plugin="members" data-lesson="${post.id}" data-place="${step.progress?.place ?? 0}">${problemHtml()}${quiz}${task}<div class="mb-next">${done}${next && (step.done || !next.wait) ? `<a class="button${step.done ? '' : ' ghost'}" href="${escapeHtml(await permalink(await own(next.lesson.post)))}">${say('Następna lekcja')}</a>` : ''}<span data-members-state role="status"></span></div><nav aria-label="${say('Program')}"><h2><a href="${escapeHtml(await permalink(shown))}">${escapeHtml(shown.title)}</a></h2>${barHtml(steps)}${await programHtml(steps, post.id)}</nav></section>`;
}
/** What stands under the text of a plan, a course or a lesson. */
export async function boxHtml(shown: Post): Promise<string> {
  const { post, fields } = await about(shown);
  const user = currentVisit()?.user;
  return post.type === PLAN
    ? planHtml(post, fields)
    : post.type === COURSE
      ? courseHtml(post, fields)
      : post.type === LESSON && user
        ? lessonHtml(post, user)
        : '';
}

/** Entries a reader has opened for free this month. */
export const freeNow = (): number[] => {
  const visit = currentVisit();
  return visit ? readFree(decodeURIComponent(cookieOf(visit.request, FREE)), today().slice(0, 7), signedEquals) : [];
};
export const signFree = (text: string): string => sign(text);
/** What people see where a closed entry breaks off. */
export async function wallHtml(html: string, post: Post, user: User | null, freeCount: number): Promise<string> {
  const rules = rulesOf(post.closed);
  if (post.type === LESSON) {
    const course = await courseFor((await about(post)).post);
    if (!course) return html;
    const { step } = user ? await lessonState(user.id, (await about(post)).post) : { step: null };
    const link = escapeHtml(await permalink(await own(course)));
    if (step?.wait)
      return `<aside class="closed-wall"><p><strong>${step.wait === 'later' ? say('Ta lekcja otworzy się {day}.', { day: new Date(step.from!).toLocaleDateString(language(), { dateStyle: 'long', timeZone: option('timezone') }) }) : say('Najpierw ukończ poprzednie lekcje.')}</strong></p><p><a class="button" href="${link}">${say('Program kursu')}</a></p></aside>`;
    return `<aside class="closed-wall"><p><strong>${say('Ta lekcja jest częścią kursu {title}.', { title: course.title })}</strong></p><p><a class="button" href="${link}">${say('Zobacz kurs')}</a>${user ? '' : ` <a href="/admin/login">${say('Zaloguj się')}</a>`}</p></aside>`;
  }
  const plans = rules.filter((rule) => rule.startsWith(`${PLAN}:`)).map((rule) => Number(rule.slice(5)));
  if (!plans.length) return html;
  const used = freeNow();
  const left = freeCount && post.type === 'post' && currentVisit() ? Math.max(0, freeCount - used.length) : 0;
  return `<aside class="closed-wall"><p><strong>${say('Dalszą część przeczytasz z planem.')}</strong></p>${left ? `<form method="post" action="/pressa/members/free"><input type="hidden" name="post" value="${post.id}"><button>${say('Przeczytaj za darmo')}</button> <small>${say('Zostało w tym miesiącu: {count}', { count: left })}</small></form>` : freeCount && used.length ? `<p>${say('Darmowe artykuły na ten miesiąc są już wykorzystane.')}</p>` : ''}${await plansHtml(plans)}${user ? '' : `<p><a href="/admin/login">${say('Mam już konto')}</a></p>`}</aside>`;
}

const accessTitle = async (one: Access): Promise<{ title: string; path: string }> => {
  const post = await findPost(one.ref);
  return post
    ? { title: (await own(post)).title, path: post.status === 'publish' ? await permalink(await own(post)) : '' }
    : { title: one.source, path: '' };
};
/** Everything a member has: plans, courses, files, documents. */
export async function accountHtml(): Promise<string> {
  const user = currentVisit()?.user;
  if (!user)
    return `<div class="mb"><p>${say('Zaloguj się, aby zobaczyć swoje konto.')}</p><p><a class="button" href="/admin/login">${say('Zaloguj się')}</a></p></div>`;
  const rows = await all<Access>(
    "SELECT * FROM {mb_access} WHERE user_id = ? AND (status <> 'ended' OR updated_at > ?) ORDER BY CASE status WHEN 'ended' THEN 1 ELSE 0 END, id DESC LIMIT 100",
    user.id,
    new Date(Date.now() - 400 * 864e5).toISOString(),
  );
  const act = (one: Access, what: string, label: string, more = '', ghost = true): string =>
    `<form method="post" action="/pressa/members/change" class="mb-inline"><input type="hidden" name="access" value="${one.id}">${more}<button name="do" value="${what}"${ghost ? ' class="ghost"' : ''}>${label}</button></form>`;
  const others = (await queryPosts({ total: false, type: PLAN, perPage: 30, order: 'date', direction: 'asc' })).posts;
  const plans = (
    await Promise.all(
      rows.map(async (one) => {
        const { title, path } = await accessTitle(one);
        const live = ['trial', 'active'].includes(one.status);
        const seats =
          one.seats > 1 && live
            ? await all<{ id: number; email: string; user_id: number | null }>(
                'SELECT id, email, user_id FROM {mb_seats} WHERE access_id = ? ORDER BY id',
                one.id,
              )
            : [];
        const next = one.next_ref ? await findPost(one.next_ref) : undefined;
        const choices = (
          await Promise.all(
            others
              .filter((post) => post.id !== one.ref)
              .map(async (post) => {
                const plan = planOf((await about(post)).fields);
                return plan.hidden
                  ? ''
                  : `<option value="${post.id}">${escapeHtml(post.title)}, ${cash(plan.price)}${plan.every ? ` ${say(EVERY[plan.every]).toLowerCase()}` : ''}</option>`;
              }),
          )
        ).join('');
        const ways = choices && live && one.kind === PLAN ? await waysFor(100) : [];
        return `<article class="mb-card"><h3>${path ? `<a href="${escapeHtml(path)}">${escapeHtml(title)}</a>` : escapeHtml(title)}</h3><p><strong>${escapeHtml(ACCESS_STATUS[one.status])}</strong>${one.until && live ? `, ${one.renew ? say('odnowi się {day} za {amount}', { day: new Date(one.until).toLocaleDateString(language(), { dateStyle: 'long', timeZone: option('timezone') }), amount: money(one.price, 'PLN', language()) }) : `${say('ważny do')} ${day(one.until)}`}` : ''}${next ? `<br>${say('Od następnego okresu: {title}', { title: next.title })}` : ''}</p>${live && one.every && one.price ? (one.renew ? act(one, 'stop', say('Zrezygnuj')) : act(one, 'go', say('Włącz odnawianie'), '', false)) : ''}${ways.length ? `<details class="block-details"><summary>${say('Zmień plan')}</summary><div class="block-details-body"><form method="post" action="/pressa/members/change" class="mb-form"><input type="hidden" name="access" value="${one.id}"><input type="hidden" name="key" value="${newKey()}"><label>${say('Nowy plan')}<select name="plan">${choices}</select></label><fieldset><legend>${say('Płatność')}</legend>${ways.map((way, index) => `<label class="mb-choice"><input type="radio" name="payment" value="${escapeHtml(way.id)}"${index ? '' : ' checked'}><span>${escapeHtml(way.name)}</span></label>`).join('')}</fieldset><p class="mb-note">${say('Droższy plan zaczyna się od razu, a niewykorzystaną część obecnego odliczymy. Tańszy zacznie się po tym okresie.')}</p><button name="do" value="plan">${say('Zmień plan')}</button></form></div></details>` : ''}${one.seats > 1 && live ? `<details class="block-details"${seats.length ? '' : ' open'}><summary>${say('Osoby: {used} z {all}', { used: seats.length + 1, all: one.seats })}</summary><div class="block-details-body"><ul>${seats.map((seat) => `<li>${escapeHtml(seat.email)}${seat.user_id ? '' : ` <small>${say('czeka na założenie konta')}</small>`} ${act(one, 'seat-off', say('Usuń'), `<input type="hidden" name="seat" value="${seat.id}">`)}</li>`).join('')}</ul>${seats.length + 1 < one.seats ? act(one, 'seat', say('Dodaj'), `<label>${say('E-mail osoby')}<input type="email" name="email" required></label>`, false) : ''}</div></details>` : ''}</article>`;
      }),
    )
  ).join('');
  const shared = (await openFor(user.id)).filter((one) => one.user_id !== user.id);
  const places = (
    await Promise.all(
      shared.map(async (one) => {
        const { title, path } = await accessTitle(one);
        return `<li>${path ? `<a href="${escapeHtml(path)}">${escapeHtml(title)}</a>` : escapeHtml(title)}, ${say('dostęp od firmy')}</li>`;
      }),
    )
  ).join('');
  const planIds = (await openFor(user.id)).filter((one) => one.kind === PLAN).map((one) => one.ref);
  const courses = (
    await Promise.all(
      (await queryPosts({ total: false, type: COURSE, perPage: 100 })).posts.map(async (post) => {
        const main = (await about(post)).post;
        const access = await accessBy(user.id, [`${COURSE}:${main.id}`]);
        if (!access) return '';
        const steps = await stepsOf(user.id, main, access);
        return `<li><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a>${barHtml(steps)}</li>`;
      }),
    )
  ).join('');
  const files = await all<{ id: number; name: string; created_at: string }>(
    `SELECT id, name, created_at FROM {mb_files} WHERE user_id = ?${planIds.length ? ` OR plan_id IN (${planIds.map(() => '?').join(', ')})` : ''} ORDER BY id DESC LIMIT 300`,
    user.id,
    ...planIds,
  );
  const orders = await all<{ id: number; number: string; status: OrderStatus; total: number; currency: string; created_at: string }>(
    'SELECT id, number, status, total, currency, created_at FROM {shop_orders} WHERE user_id = ? ORDER BY id DESC LIMIT 100',
    user.id,
  );
  const again = await repeatable(orders.map((one) => Number(one.id)));
  const papers = orders.length
    ? await all<{ id: number; order_id: number; kind: InvoiceKind; number: string }>(
        `SELECT id, order_id, kind, number FROM {shop_invoices} WHERE order_id IN (${orders.map(() => '?').join(', ')}) ORDER BY id`,
        ...orders.map((one) => one.id),
      )
    : [];
  const section = (title: string, html: string): string => (html ? `<section><h2>${escapeHtml(title)}</h2>${html}</section>` : '');
  return `<div class="mb" data-plugin="members">${problemHtml()}${section(t('Twój dostęp'), plans + (places ? `<ul>${places}</ul>` : '') || `<p>${say('Nie masz jeszcze żadnego planu.')}</p>${await plansHtml()}`)}${codeHtml()}${section(t('Kursy'), courses ? `<ul class="mb-courses">${courses}</ul>` : '')}${section(t('Pliki dla Ciebie'), files.length ? `<ul>${files.map((one) => `<li><a href="/pressa/members/file?id=${one.id}">${escapeHtml(one.name)}</a> <small>${day(one.created_at)}</small></li>`).join('')}</ul>` : '')}${section(
    t('Zamówienia i dokumenty'),
    orders.length
      ? `<table class="mb-table"><thead><tr><th>${say('Numer')}</th><th>${say('Data')}</th><th>${say('Kwota')}</th><th>${say('Dokumenty')}</th></tr></thead><tbody>${orders
          .map(
            (one) =>
              `<tr><td>${escapeHtml(one.number)}<br><small>${escapeHtml(ORDER_STATUS[one.status])}</small>${again.has(Number(one.id)) ? againButton('id', one.id) : ''}</td><td>${day(one.created_at)}</td><td>${escapeHtml(money(Number(one.total), one.currency, language()))}</td><td>${papers
                .filter((paper) => Number(paper.order_id) === Number(one.id))
                .map(
                  (paper) =>
                    `<a href="${escapeHtml(invoiceUrl(paper.id))}">${escapeHtml(INVOICE_KIND[paper.kind])} ${escapeHtml(paper.number)}</a>`,
                )
                .join('<br>')}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '',
  )}<p><a href="/admin/users/${user.id}">${say('Dane konta i hasło')}</a></p></div>`;
}
/** A film of a lesson, whose address works for a few hours and only for those who take part. */
export async function filmHtml(fields: Record<string, any>): Promise<string> {
  const film = await findMedia(Number(fields.ls_film));
  return film
    ? `<video class="mb-film" controls preload="metadata" playsinline src="${escapeHtml(timedUrl(film, new Date((Math.ceil(Date.now() / 36e5) + 6) * 36e5)))}" data-members-film></video>`
    : '';
}
