import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkWork, grade, lessonsOf, paperFor, quizOf, stepsOf, type Work } from '../plugins/members/course.ts';
import { accessBy, addSeat, endAccess, findAccess, grant, openFor, useCode, type Access } from '../plugins/members/model.ts';
import { copyCourse, letters, peopleIn, quiet, studentsOf, writeTo } from '../plugins/members/groups.ts';
import { after, leftOf, renewAccess } from '../plugins/members/money.ts';
import { numbers } from '../plugins/members/numbers.ts';
import { paperPdf } from '../plugins/members/paper.ts';
import { accountHtml } from '../plugins/members/pages.ts';
import { today } from '../plugins/shop/catalog.ts';
import { findOrder, moveOrder } from '../plugins/shop/orders.ts';
import { mayRead } from '../src/core/closed.ts';
import { all, count, get, insert, now, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { meta, postTerms, saveTerm, savePost, type Post } from '../src/core/posts.ts';
import { contentHtml, sign } from '../src/core/render.ts';
import { entryJson } from '../src/core/service.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
let users = 0;
const person = async (role = 'subscriber', email = `u${++users}@example.com`): Promise<User> =>
  (await findUser(await saveUser({ login: `user${++users}`, email, name: `Osoba ${users}`, role, password: 'something-long-55' })))!;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  for (const name of ['shop', 'members']) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('plugin_members', {});
  await setOption('plugin_shop', { account: '11', transfer: true });
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        sent.push(message);
      },
    }),
    10,
    'test',
  );
  await togglePlugin('shop', true);
  await togglePlugin('members', true);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const plan = (meta: Record<string, unknown> = {}, title = 'Złoty'): Promise<Post> =>
  savePost({ type: 'plan', status: 'publish', title, meta: { mb_price: '30', mb_every: 'm1', ...meta } });
const DAY = 864e5;
let keys = 0;
async function send(
  route: string,
  fields: Record<string, string | string[]>,
  user: User | null = null,
  cookie = '',
): Promise<{ status: number; to: URL; cookie: string; body: string; headers: Headers }> {
  const stamp = String(Date.now() - 60_000);
  const body = new FormData();
  for (const [name, value] of Object.entries({
    stamp,
    check: sign(`members:${stamp}`),
    key: `key-of-the-form-number-${++keys}`,
    ...fields,
  }))
    for (const one of [value].flat()) body.append(name, one);
  const url = new URL(`http://localhost:4321/pressa/members/${route}`);
  const request = new Request(url, { method: 'POST', body, headers: cookie ? { cookie } : {} });
  const visit = { request, url, user, address: '1.1.1.1', sure: false };
  const response = await duringVisit(visit, () => pluginRoute(`members/${route}`)!(visit));
  return {
    status: response.status,
    to: new URL(response.headers.get('location') ?? '/', url),
    cookie: (response.headers.get('set-cookie') ?? '').split(';')[0],
    body: response.status === 303 ? '' : await response.text(),
    headers: response.headers,
  };
}
const pay = async (access: Access): Promise<Access> => {
  const row = (await findAccess(access.id))!;
  await moveOrder((await findOrder(row.last_order_id!))!, 'paid', null);
  return (await findAccess(access.id))!;
};

it('sells a plan to somebody without an account and opens what the plan is for', async () => {
  const gold = await plan();
  const post = await savePost({ type: 'post', status: 'publish', title: 'Płatny', content: '<p>Tajemnica</p>', closed: `plan:${gold.id}` });
  const bought = await send('buy', { kind: 'plan', id: String(gold.id), name: 'Ola', email: 'Ola@example.com', payment: 'transfer' });
  expect(bought.to.searchParams.has('order')).toBe(true);
  const ola = (await findUser((await get('SELECT id FROM {users} WHERE email = ?', 'ola@example.com'))!.id))!;
  expect([ola.role, sent[0].html.includes('/admin/reset?token=')]).toEqual(['subscriber', true]);
  let access = (await findAccess(1))!;
  expect([access.status, await mayRead(post, ola)]).toEqual(['waiting', false]);
  access = await pay(access);
  expect([access.status, access.until!.slice(0, 10), await mayRead(post, ola), await mayRead(post, null)]).toEqual([
    'active',
    after(Date.now(), 'm1').slice(0, 10),
    true,
    false,
  ]);
  expect(await contentHtml(post, null)).toContain('Złoty');
  // Knowing the address of somebody is not enough to act for them.
  expect(
    (
      await send('buy', { kind: 'plan', id: String(gold.id), name: 'X', email: 'ola@example.com', payment: 'transfer' })
    ).to.searchParams.get('problem'),
  ).toBe('signin');
  await run('UPDATE {mb_access} SET until = ?', new Date(Date.now() - 4 * DAY).toISOString());
  expect([await mayRead(post, ola), await endAccess(), (await findAccess(1))!.status]).toEqual([false, 1, 'ended']);
});
it('gives one trial, renews with one order for a period and lets people stop with one click', async () => {
  const gold = await plan({ mb_trial: 14 });
  const ola = await person();
  await send('buy', { kind: 'plan', id: String(gold.id) }, ola);
  let access = (await findAccess(1))!;
  expect([access.status, access.renew, await count('SELECT COUNT(*) FROM {shop_orders}')]).toEqual(['trial', 1, 0]);
  const near = (days: number): Promise<unknown> =>
    run('UPDATE {mb_access} SET until = ?, told_on = ?', new Date(Date.now() + days * DAY).toISOString(), '');
  await near(2);
  await Promise.all([renewAccess(), renewAccess()]);
  expect([
    sent.filter((message) => message.subject.startsWith('Wkrótce odnowienie')).length,
    await count('SELECT COUNT(*) FROM {shop_orders}'),
  ]).toEqual([1, 0]);
  await near(0.5);
  const end = (await findAccess(1))!.until!;
  expect((await Promise.all([renewAccess(), renewAccess()])).reduce((sum, one) => sum + one, 0)).toBe(1);
  expect([await renewAccess(), await count('SELECT COUNT(*) FROM {shop_orders}'), sent.at(-1)!.subject]).toEqual([
    0,
    1,
    'Opłać kolejny okres: Złoty',
  ]);
  access = await pay(access);
  // Paying before the end takes no day away.
  expect([access.status, access.until!.slice(0, 10)]).toEqual(['active', after(Date.parse(end), 'm1').slice(0, 10)]);
  await send('change', { access: '1', do: 'stop' }, ola);
  await near(0.5);
  expect([(await findAccess(1))!.renew, await renewAccess()]).toEqual([0, 0]);
  expect((await send('change', { access: '1', do: 'go' }, await person())).status).toBe(404);
  await run("UPDATE {mb_access} SET status = 'ended'");
  // No second trial.
  expect((await send('buy', { kind: 'plan', id: String(gold.id) }, ola)).to.searchParams.get('problem')).toBe('pay');
});
it('takes the next payment with a kept card', async () => {
  await setOption('plugin_shop', { stripe: true, stripe_key: encrypt('sk_test_1') });
  const [gold, ola] = [await plan(), await person()];
  const calls: string[] = [];
  let keep = '';
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const { pathname } = new URL(input);
    calls.push(`${init.method} ${pathname}`);
    if (pathname.endsWith('/sessions')) {
      keep = (init.body as URLSearchParams).get('payment_intent_data[setup_future_usage]') ?? '';
      return Response.json({ id: 'cs_1', url: 'https://checkout.stripe.com/x' });
    }
    if (pathname.endsWith('/pi_1')) return Response.json({ id: 'pi_1', customer: 'c', payment_method: 'p' });
    return Response.json({ id: 'pi_2', status: 'succeeded', amount: 3000, amount_received: 3000, currency: 'pln' });
  });
  await send('buy', { kind: 'plan', id: String(gold.id), payment: 'stripe' }, ola);
  await run("UPDATE {shop_payments} SET status = 'paid', outside_id = 'pi_1'");
  await pay((await findAccess(1))!);
  await run('UPDATE {mb_access} SET until = ?', new Date(Date.now() + DAY / 2).toISOString());
  await renewAccess();
  const access = (await findAccess(1))!;
  expect([
    keep,
    calls.includes('POST /v1/payment_intents'),
    access.last_order_id,
    Date.parse(access.until!) > Date.now() + 20 * DAY,
  ]).toEqual(['off_session', true, null, true]);
});
it('changes plans fairly: up at once with the rest taken off, down after the period', async () => {
  const [gold, silver, ola] = [await plan({ mb_price: '100' }), await plan({ mb_price: '40' }, 'Srebrny'), await person()];
  await send('buy', { kind: 'plan', id: String(silver.id), payment: 'transfer' }, ola);
  await pay((await findAccess(1))!);
  const half = after(Date.now(), 'm1');
  const length = Date.parse(half) - Date.now();
  await run('UPDATE {mb_access} SET until = ?', new Date(Date.now() + length / 2).toISOString());
  expect(Math.abs(leftOf((await findAccess(1))!) - 2000)).toBeLessThan(120);
  await send('change', { access: '1', do: 'plan', plan: String(gold.id), payment: 'transfer' }, ola);
  const order = (await findOrder((await findAccess(1))!.last_order_id!))!;
  expect([Math.abs(order.total - 8000) < 120, (await findAccess(1))!.ref]).toEqual([true, silver.id]);
  let access = await pay((await findAccess(1))!);
  expect([access.ref, access.price, access.until!.slice(0, 10)]).toEqual([gold.id, 10000, half.slice(0, 10)]);
  await send('change', { access: '1', do: 'plan', plan: String(silver.id), payment: 'transfer' }, ola);
  access = (await findAccess(1))!;
  expect([access.ref, access.next_ref, access.last_order_id]).toEqual([gold.id, silver.id, null]);
  await run('UPDATE {mb_access} SET until = ?', new Date(Date.now() + DAY / 2).toISOString());
  await renewAccess();
  access = await pay((await findAccess(1))!);
  expect([access.ref, access.price, access.next_ref]).toEqual([silver.id, 4000, null]);
  // An unpaid change leaves everything as it was, and money given back closes it.
  await send('change', { access: '1', do: 'plan', plan: String(gold.id), payment: 'transfer' }, ola);
  await moveOrder((await findOrder((await findAccess(1))!.last_order_id!))!, 'cancelled', null);
  expect([(await findAccess(1))!.ref, (await findAccess(1))!.status, (await findAccess(1))!.next_ref]).toEqual([silver.id, 'active', null]);
  await moveOrder((await findOrder((await findAccess(1))!.order_id!))!, 'refunded', null);
  expect((await findAccess(1))!.status).toBe('ended');
});
it('lets a company share its places and no more', async () => {
  const [firm, boss, ann] = [await plan({ mb_seats: 3 }), await person(), await person('subscriber', 'ann@example.com')];
  const post = await savePost({ type: 'post', status: 'publish', title: 'X', content: '<p>x</p>', closed: `plan:${firm.id}` });
  const { access } = await grant('k', boss.id, 'plan', firm.id, { seats: 3 });
  const results = await Promise.allSettled(
    ['ann@example.com', 'bob@example.com', 'eve@example.com', 'dan@example.com'].map((email) => addSeat(access, email)),
  );
  expect([results.filter((one) => one.status === 'fulfilled').length, await count('SELECT COUNT(*) FROM {mb_seats}')]).toEqual([2, 2]);
  await run('DELETE FROM {mb_seats}');
  await send('change', { access: String(access.id), do: 'seat', email: 'ann@example.com' }, boss);
  await send('change', { access: String(access.id), do: 'seat', email: 'new@example.com' }, boss);
  const fresh = (await findUser((await get('SELECT id FROM {users} WHERE email = ?', 'new@example.com'))!.id))!;
  expect([
    await mayRead(post, ann),
    await mayRead(post, fresh),
    (await send('change', { access: String(access.id), do: 'seat', email: 'x@example.com' }, boss)).to.searchParams.get('problem'),
  ]).toEqual([true, true, 'seat']);
  await send(
    'change',
    {
      access: String(access.id),
      do: 'seat-off',
      seat: String((await get('SELECT id FROM {mb_seats} WHERE email = ?', 'ann@example.com'))!.id),
    },
    boss,
  );
  expect(await mayRead(post, ann)).toBe(false);
});
it('opens with codes as many times as they allow', async () => {
  const gold = await plan();
  const id = await insert('mb_codes', {
    code: 'ABCD-1234',
    kind: 'plan',
    ref: gold.id,
    days: 30,
    most: 2,
    used: 0,
    ends_on: '',
    label: '',
    created_at: now(),
  });
  const people = await Promise.all(Array.from({ length: 5 }, () => person()));
  const results = await Promise.allSettled(people.map((one) => useCode(' abcd-1234 ', one.id, today())));
  const lucky = people[results.findIndex((one) => one.status === 'fulfilled')];
  expect([
    results.filter((one) => one.status === 'fulfilled').length,
    (await get('SELECT used FROM {mb_codes} WHERE id = ?', id))!.used,
    (await openFor(lucky.id)).length,
  ]).toEqual([2, 2, 1]);
  await expect(useCode('ABCD-1234', lucky.id, today())).rejects.toThrow('już wykorzystany');
  await run("UPDATE {mb_codes} SET ends_on = '2020-01-01'");
  await expect(useCode('ABCD-1234', people[0].id, today())).rejects.toThrow();
});
it('gives a few articles for free each month and trusts no forged cookie', async () => {
  await setOption('plugin_members', { free: 2 });
  const gold = await plan();
  const posts = await Promise.all(
    [1, 2, 3].map((index) =>
      savePost({ type: 'post', status: 'publish', title: `T${index}`, content: '<p>Tajemnica</p>', closed: `plan:${gold.id}` }),
    ),
  );
  let cookie = '';
  const open = (post: Post, value = cookie): Promise<string> =>
    duringVisit(
      { request: new Request('http://x.pl', { headers: { cookie: value } }), url: new URL('http://x.pl'), user: null, address: '' },
      () => contentHtml(post),
    );
  expect(await open(posts[0])).toContain('Przeczytaj za darmo');
  for (const post of posts) cookie = (await send('free', { post: String(post.id) }, null, cookie)).cookie || cookie;
  expect(await Promise.all(posts.map(async (post) => (await open(post)).includes('Tajemnica')))).toEqual([true, true, false]);
  expect(await open(posts[2])).toContain('już wykorzystane');
  expect(await open(posts[2], cookie.replace(/\.(\d+)/, `.${posts[2].id}`))).not.toContain('Tajemnica');
});

async function school(course: Record<string, unknown> = {}): Promise<{ course: Post; lessons: Post[]; teacher: User }> {
  const teacher = await person('editor');
  const made = await savePost({
    type: 'course',
    status: 'publish',
    title: 'Kurs gotowania',
    meta: { cs_price: '100', cs_order: true, cs_paper: true, cs_teacher: teacher.id, ...course },
  });
  const lesson = (title: string, order: number, meta = {}): Promise<Post> =>
    savePost({
      type: 'lesson',
      status: 'publish',
      title,
      content: `<p>Treść ${title}</p>`,
      meta: { ls_course: made.id, ls_order: order, ...meta },
    });
  return {
    course: made,
    teacher,
    lessons: [
      await lesson('Pierwsza', 1),
      await lesson('Druga', 2, {
        ls_quiz: [
          { text: 'Ile?', answers: '1\n* 2', why: 'Bo tak' },
          { text: 'Które?', answers: '* a\n* b\nc' },
        ],
        ls_pass: 100,
      }),
      await lesson('Trzecia', 3, { ls_task: 'Ugotuj' }),
    ],
  };
}
it('teaches in order, checks tests on the server and tasks by the teacher, and gives a certificate', async () => {
  const { course, lessons, teacher } = await school();
  const ola = await person();
  expect(lessons.map((one) => one.closed)).toEqual(Array(3).fill(`course:${course.id}`));
  expect((await lessonsOf(course.id)).map((one) => one.post.title)).toEqual(['Pierwsza', 'Druga', 'Trzecia']);
  const { access } = await grant('c', ola.id, 'course', course.id);
  const readable = async (): Promise<boolean[]> => Promise.all(lessons.map((one) => mayRead(one, ola)));
  expect([await readable(), await mayRead(lessons[1], teacher), await mayRead(lessons[0], await person())]).toEqual([
    [true, false, false],
    true,
    false,
  ]);
  // Right answers and films never leave through the API, not even to those who learn.
  expect(JSON.stringify(await entryJson({ user: ola } as any, lessons[0], true))).toContain('Treść Pierwsza');
  expect((await send('quiz', { lesson: String(lessons[1].id), q0: '1' }, ola)).status).toBe(404);
  await send('done', { lesson: String(lessons[0].id) }, ola);
  expect(await readable()).toEqual([true, true, false]);
  expect(JSON.stringify(await entryJson({ user: ola } as any, lessons[1], true))).not.toMatch(/ls_quiz|Bo tak/);
  expect((await send('done', { lesson: String(lessons[1].id) }, ola)).to.searchParams.get('problem')).toBe('other');
  expect((await send('quiz', { lesson: String(lessons[1].id), q0: '1', q1: ['0'] }, ola)).to.searchParams.get('score')).toBe('50');
  expect((await send('quiz', { lesson: String(lessons[1].id), q0: '1', q1: ['0', '1'] }, ola)).to.searchParams.get('score')).toBe('100');
  expect(await readable()).toEqual([true, true, true]);
  await send('work', { lesson: String(lessons[2].id), text: 'Zupa' }, ola);
  expect((await send('work', { lesson: String(lessons[2].id), text: 'Druga' }, ola)).to.searchParams.get('problem')).toBeTruthy();
  const work = (): Promise<Work> => get<Work>('SELECT * FROM {mb_works} ORDER BY id DESC') as Promise<Work>;
  await checkWork(await work(), 'again', 'Za słona');
  await expect(checkWork(await work(), 'good', '')).rejects.toThrow('ktoś już');
  await send('work', { lesson: String(lessons[2].id), text: 'Lepsza zupa' }, ola);
  expect(await paperFor(ola, course, await stepsOf(ola.id, course, access))).toBeNull();
  await checkWork(await work(), 'good', 'Pyszna');
  const steps = await stepsOf(ola.id, course, access);
  const [paper, same] = await Promise.all([paperFor(ola, course, steps), paperFor(ola, course, steps)]);
  expect([paper!.name, paper!.code === same!.code, await count('SELECT COUNT(*) FROM {mb_papers}')]).toEqual([ola.name, true, 1]);
  expect((await paperPdf(paper!, teacher.name)).subarray(0, 5).toString()).toBe('%PDF-');
  // A lesson added later takes nothing away from those who have finished.
  await savePost({ type: 'lesson', status: 'publish', title: 'Nowa', meta: { ls_course: course.id, ls_order: 1 } });
  expect(await readable()).toEqual([true, true, true]);
});
it('opens lessons by days, shows a free one to everybody and includes courses in plans', async () => {
  const gold = await plan();
  const { course } = await school({ cs_order: false, cs_plans: [gold.id] });
  const [slow, open] = [
    await savePost({
      type: 'lesson',
      status: 'publish',
      title: 'Za tydzień',
      content: '<p>później</p>',
      meta: { ls_course: course.id, ls_after: 7 },
    }),
    await savePost({
      type: 'lesson',
      status: 'publish',
      title: 'Pokazowa',
      content: '<p>dla wszystkich</p>',
      meta: { ls_course: course.id, ls_free: true },
    }),
  ];
  const ola = await person();
  await grant('p', ola.id, 'plan', gold.id);
  expect([await mayRead(slow, ola), await mayRead(open, null), !!(await accessBy(ola.id, [`course:${course.id}`]))]).toEqual([
    false,
    true,
    true,
  ]);
  expect(await contentHtml(slow, ola)).toMatch(/otworzy się/);
  await run('UPDATE {mb_access} SET created_at = ?', new Date(Date.now() - 8 * DAY).toISOString());
  expect(await mayRead(slow, ola)).toBe(true);
});
it('keeps progress that comes late, twice or out of order', async () => {
  const { course, lessons } = await school();
  const ola = await person();
  await grant('c', ola.id, 'course', course.id);
  const url = new URL('http://localhost:4321/pressa/members/progress');
  const report = async (body: object, user: User | null = ola): Promise<number> =>
    (
      await pluginRoute('members/progress')!({
        request: new Request(url, { method: 'POST', body: JSON.stringify(body) }),
        url,
        user,
        address: '',
        sure: false,
      })
    ).status;
  expect(
    await Promise.all([
      report({ lesson: lessons[0].id, place: 120 }),
      report({ lesson: lessons[0].id, place: 60 }),
      report({ lesson: lessons[0].id, done: true }),
      report({ lesson: lessons[0].id, done: true }),
    ]),
  ).toEqual([200, 200, 200, 200]);
  expect((await all('SELECT place, done_at FROM {mb_progress}')).map((row) => [row.place, !!row.done_at])).toEqual([[120, true]]);
  expect([await report({ lesson: lessons[2].id, done: true }), await report({ lesson: lessons[0].id }, null)]).toEqual([403, 401]);
});
it('gives files only to those they are for', async () => {
  const [ola, eve, gold] = [await person(), await person(), await plan()];
  const { keepFile } = await import('../plugins/members/course.ts');
  const kept = await keepFile(new File(['tajne'], 'umowa "x".pdf'));
  const one = await insert('mb_files', { user_id: ola.id, plan_id: null, ...kept, created_at: now() });
  const shared = await insert('mb_files', { user_id: null, plan_id: gold.id, ...kept, created_at: now() });
  await grant('p', eve.id, 'plan', gold.id);
  const open = async (id: number, user: User | null): Promise<number> => {
    const url = new URL(`http://localhost:4321/pressa/members/file?id=${id}`);
    return (await pluginRoute('members/file')!({ request: new Request(url), url, user, address: '', sure: false })).status;
  };
  expect(await Promise.all([open(one, ola), open(one, eve), open(one, null), open(shared, eve), open(shared, ola)])).toEqual([
    200, 404, 404, 200, 404,
  ]);
  await expect(keepFile(new File(['x'], 'x.html'))).rejects.toThrow('nie pasuje');
  const url = new URL('http://localhost:4321/moje-konto/');
  expect(await duringVisit({ request: new Request(url), url, user: ola, address: '' }, accountHtml)).toContain('umowa');
});
it('counts tests in halves of no question', () => {
  const quiz = quizOf([
    { text: 'A', answers: '* x\ny' },
    { text: 'B', answers: '* x\n* y\nz' },
    { text: 'no right one', answers: 'x\ny' },
  ]);
  expect([quiz.length, grade(quiz, [[0], [0, 1]], 70).score, grade(quiz, [[0], [0, 1, 2]], 50), grade(quiz, [], 1).score]).toEqual([
    2,
    100,
    { score: 50, passed: true, wrong: [{ text: 'B', why: '' }] },
    0,
  ]);
});
it('keeps the name of the plan somebody has until the new one is paid for', async () => {
  const [silver, gold] = [await plan({}, 'Srebrny'), await plan({ mb_price: '90' }, 'Złoty')];
  const ola = await person();
  await send('buy', { kind: 'plan', id: String(silver.id), payment: 'transfer' }, ola);
  await pay((await findAccess(1))!);
  const change = (): Promise<unknown> => send('change', { access: '1', do: 'plan', plan: String(gold.id), payment: 'transfer' }, ola);
  await change();
  expect((await findAccess(1))!.source).toBe('Srebrny');
  await moveOrder((await findOrder((await findAccess(1))!.last_order_id!))!, 'cancelled', null);
  expect(await findAccess(1)).toMatchObject({ source: 'Srebrny', next_ref: null, status: 'active' });
  await change();
  await pay((await findAccess(1))!);
  expect(await findAccess(1)).toMatchObject({ source: 'Złoty', ref: gold.id });
  // A cheaper one waits for the end of the period, and then takes its name as well.
  await send('change', { access: '1', do: 'plan', plan: String(silver.id), payment: 'transfer' }, ola);
  expect((await findAccess(1))!.source).toBe('Złoty');
  await run('UPDATE {mb_access} SET until = ?', new Date(Date.now() + DAY / 2).toISOString());
  await renewAccess();
  await pay((await findAccess(1))!);
  expect(await findAccess(1)).toMatchObject({ source: 'Srebrny', ref: silver.id });
});
it('takes away places a smaller plan does not have, from the newest, and tells about it', async () => {
  const [big, small] = [await plan({ mb_price: '90', mb_seats: 4 }, 'Duży'), await plan({ mb_seats: 2 }, 'Mały')];
  const [boss, ...team] = [await person(), await person(), await person(), await person()];
  await send('buy', { kind: 'plan', id: String(big.id), payment: 'transfer' }, boss);
  const access = await pay((await findAccess(1))!);
  for (const one of team) await addSeat(access, one.email);
  await send('change', { access: '1', do: 'plan', plan: String(small.id), payment: 'transfer' }, boss);
  expect(await count('SELECT COUNT(*) FROM {mb_seats}')).toBe(3);
  await run('UPDATE {mb_access} SET until = ?', new Date(Date.now() + DAY / 2).toISOString());
  await renewAccess();
  sent.length = 0;
  await pay((await findAccess(1))!);
  expect(await all('SELECT email FROM {mb_seats}')).toEqual([{ email: team[0].email }]);
  expect([(await openFor(team[0].id)).length, (await openFor(team[2].id)).length]).toEqual([1, 0]);
  expect(
    sent
      .filter((one) => /Mniej miejsc|Koniec/.test(one.subject))
      .map((one) => one.to)
      .sort(),
  ).toEqual([boss.email, team[1].email, team[2].email].sort());
});
it('moves to a plan that costs nothing instead of closing', async () => {
  const [gold, free] = [await plan(), await plan({ mb_price: '', mb_every: '' }, 'Darmowy')];
  const ola = await person();
  await send('buy', { kind: 'plan', id: String(gold.id), payment: 'transfer' }, ola);
  await pay((await findAccess(1))!);
  await send('change', { access: '1', do: 'plan', plan: String(free.id), payment: 'transfer' }, ola);
  await run('UPDATE {mb_access} SET until = ?', new Date(Date.now() + DAY / 2).toISOString());
  await renewAccess();
  expect(await findAccess(1)).toMatchObject({ ref: free.id, source: 'Darmowy', status: 'active', until: null, renew: 0, next_ref: null });
});

const course = async (lessons = 3, fields: Record<string, unknown> = {}): Promise<{ post: Post; lessons: Post[] }> => {
  const post = await savePost({ type: 'course', status: 'publish', title: 'Ogród', meta: { cs_price: '100', ...fields } });
  const made: Post[] = [];
  for (let index = 1; index <= lessons; index++)
    made.push(
      await savePost({
        type: 'lesson',
        status: 'publish',
        title: `L${index}`,
        meta: { ls_course: post.id, ls_order: index, ls_part: 'A' },
      }),
    );
  return { post, lessons: made };
};
const progress = (user: User, of: number, lesson: number, days: number, done = true): Promise<number> => {
  const at = new Date(Date.now() - days * DAY).toISOString();
  return insert('mb_progress', {
    make_key: `${user.id}:${lesson}`,
    tries: 0,
    place: 0,
    user_id: user.id,
    course_id: of,
    lesson_id: lesson,
    done_at: done ? at : null,
    score: done ? 80 : null,
    updated_at: at,
  });
};
it('counts money, new people and leavers month by month', async () => {
  expect(await numbers()).toMatchObject({ paying: 0, monthly: 0, byThing: [] });
  const [gold, year] = [await plan({ mb_price: '30' }), await plan({ mb_price: '365.25', mb_every: 'y1' }, 'Roczny')];
  const people = await Promise.all([1, 2, 3].map(async () => person()));
  for (const [index, of] of [gold, gold, year].entries()) {
    await send('buy', { kind: 'plan', id: String(of.id), payment: 'transfer' }, people[index]);
    await pay((await findAccess(index + 1))!);
  }
  // Somebody who has never paid and somebody let in for nothing are not customers.
  await send('buy', { kind: 'plan', id: String(gold.id), payment: 'transfer' }, await person());
  await grant('gift', (await person()).id, 'plan', gold.id);
  const at = (back: number): string => {
    const date = new Date(`${today().slice(0, 7)}-10T12:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() - back);
    return date.toISOString();
  };
  await run('UPDATE {mb_access} SET created_at = ?', at(2));
  await run("UPDATE {mb_access} SET status = 'ended', until = ?, updated_at = ? WHERE id = 2", at(1), at(1));
  await run('UPDATE {shop_orders} SET paid_at = ? WHERE paid_at IS NOT NULL', at(2));
  const { months, paying, monthly, byThing } = await numbers();
  const by = Object.fromEntries(months.map((one) => [one.month, one]));
  expect(months).toHaveLength(12);
  expect(by[at(2).slice(0, 7)]).toMatchObject({ income: 3000 + 3000 + 36525, joined: 3, left: 0, start: 0, churn: null });
  expect(by[at(1).slice(0, 7)]).toMatchObject({ income: 0, joined: 0, left: 1, start: 3, churn: 33.3 });
  expect(by[at(0).slice(0, 7)]).toMatchObject({ left: 0, start: 2, churn: 0 });
  expect(paying).toBe(2);
  expect(monthly).toBeGreaterThan(5800);
  expect(monthly).toBeLessThan(6200);
  expect(byThing.map((one) => one.people)).toEqual([1, 1]);
});
it('shows how far people have come and writes only to those who should hear', async () => {
  const { post, lessons } = await course();
  const [done, stuck, fresh, silent] = [await person(), await person(), await person(), await person()];
  for (const one of [done, stuck, fresh, silent]) await grant(`c${one.id}`, one.id, 'course', post.id);
  for (const lesson of lessons) await progress(done, post.id, lesson.id, 1);
  await progress(stuck, post.id, lessons[0].id, 30);
  await progress(stuck, post.id, lessons[1].id, 30, false);
  const table = await studentsOf(post.id);
  expect(table.people.map((one) => [one.id, one.done, one.state]).sort()).toEqual(
    [
      [done.id, 3, 'done'],
      [stuck.id, 1, 'stuck'],
      [fresh.id, 0, 'new'],
      [silent.id, 0, 'new'],
    ].sort(),
  );
  expect(table.lessons.map((one) => one.done)).toEqual([2, 1, 1]);
  await quiet(silent.email);
  const what = `course:${post.id}`;
  expect(await peopleIn({ what, state: 'new' })).toEqual([fresh.email]);
  expect((await peopleIn({ what, state: 'all' })).length).toBe(3);
  await expect(writeTo({ what, state: 'going' }, 'Hej', 'Treść')).rejects.toThrow('Nie ma do kogo');
  sent.length = 0;
  await writeTo({ what, state: 'all' }, 'Nowa lekcja', 'Dzień dobry.\n\n<b>Zobacz</b>');
  // Whoever gives up between the plan and the sending does not get the letter.
  await quiet(fresh.email);
  expect(await letters.send()).toBe(2);
  expect(sent.map((one) => one.to).sort()).toEqual([done.email, stuck.email].sort());
  expect(sent[0].html).toContain('&lt;b&gt;');
  expect(sent[0].headers!['List-Unsubscribe']).toContain('/pressa/members/quiet?of=');
  // The link works from a letter without an account, only for the address it was made for, and only after a press.
  const link = new URL(/href="([^"]+quiet[^"]+)"/.exec(sent[0].html!)![1].replace(/&amp;/g, '&'));
  const call = async (method: string, of = link.searchParams.get('of')!): Promise<number> => {
    const url = new URL(link);
    url.searchParams.set('of', of);
    const response = await pluginRoute('members/quiet')!({
      request: new Request(url, { method }),
      url,
      user: null,
      address: '1.1.1.1',
    } as never);
    return response.status;
  };
  expect(await call('GET')).toBe(200);
  expect((await peopleIn({ what, state: 'all' })).length).toBe(2);
  expect(await call('POST', `x${link.searchParams.get('of')}`)).toBe(404);
  expect(await call('POST')).toBe(200);
  expect((await peopleIn({ what, state: 'all' })).length).toBe(1);
});
it('gives the list of a course only to the person who teaches it', async () => {
  const boss = await person('administrator');
  const { post } = await course(1);
  const ola = await person('subscriber', 'ola@example.com');
  await grant('c', ola.id, 'course', post.id);
  const ask = async (user: User | null): Promise<Response> => {
    const url = new URL(`http://localhost:4321/pressa/members/students?course=${post.id}`);
    return await pluginRoute('members/students')!({ request: new Request(url), url, user, address: '1.1.1.1' } as never);
  };
  expect([(await ask(null)).status, (await ask(ola)).status]).toEqual([404, 404]);
  expect(await (await ask(boss)).text()).toContain('ola@example.com');
});
it('copies a course with its lessons as drafts and keeps categories', async () => {
  const boss = await person('administrator');
  const { post } = await course(2, { cs_level: 'x' });
  const term = await saveTerm({ taxonomy: 'course_category', name: 'Dom' });
  const id = typeof term === 'number' ? term : (term as { id: number }).id;
  const { setTerms } = await import('../src/core/posts.ts');
  await setTerms(post.id, 'course_category', [id]);
  const copy = await copyCourse(post, boss.id);
  expect(copy.lessons).toBe(2);
  const { findPost } = await import('../src/core/posts.ts');
  expect(await findPost(copy.id)).toMatchObject({ status: 'draft', title: 'Ogród (kopia)', author_id: boss.id });
  expect((await postTerms(copy.id, 'course_category')).map((one) => one.name)).toEqual(['Dom']);
  expect((await meta(copy.id)).cs_price).toBe('100');
  expect((await all("SELECT status FROM {posts} WHERE type = 'lesson'")).map((row) => row.status).sort()).toEqual([
    'draft',
    'draft',
    'publish',
    'publish',
  ]);
  await run("UPDATE {posts} SET status = 'publish' WHERE id = ? OR type = 'lesson'", copy.id);
  expect([(await lessonsOf(post.id)).length, (await lessonsOf(copy.id)).length]).toEqual([2, 2]);
});
