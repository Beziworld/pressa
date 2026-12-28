import { run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import type { Plugin } from '@/core/plugins';
import { siteUrl } from '@/core/render';
import { tokenUser } from '@/core/tokens';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import type { Order } from '../shop/orders';
import { addScreens, spanOf, testsOf } from './admin';
import { bringPast, bringSearch, finishJoin, isJoined, searchFor } from './google';
import { assistants, daysIn, nextDay, report, versionFor } from './report';
import { add, closeDays, dayOf, flush, forgetPosts, goal, liveCount, note, type Part } from './store';
import { botName, deviceOf } from './visit';

export default {
  slug: 'stats',
  name: 'Statystyki',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Odwiedziny, źródła, cele i testy A/B liczone na Twoim serwerze, bez ciasteczek i bez wysyłania danych.',
  provides: ['analytics'],
  needs: { mail: true, schedule: true, network: ['oauth2.googleapis.com', 'www.googleapis.com'] },
  settings: [
    {
      title: 'Liczenie',
      help: 'Nie zapisujemy adresów IP ani niczego w przeglądarce. Dwie osoby odróżnia skrót z sekretem, który co dzień wyrzucamy, więc osoba, która wróci jutro, liczy się od nowa.',
      fields: [
        {
          name: 'keep',
          label: 'Ile dni trzymać szczegóły',
          type: 'number',
          default: 90,
          min: 7,
          max: 400,
          help: 'Potem zostają same sumy dni. Ze szczegółów liczymy ścieżki i testy.',
        },
        { name: 'staff', label: 'Licz też osoby, które piszą w panelu', type: 'toggle' },
        { name: 'monthly', label: 'Podsumowanie miesiąca na adres', type: 'email', help: 'Puste: bez podsumowania.' },
      ],
    },
    {
      title: 'Drogi przez witrynę',
      help: 'Zobaczysz, na którym kroku ludzie rezygnują.',
      fields: [
        {
          name: 'funnels',
          label: 'Drogi',
          type: 'repeater',
          button: 'Dodaj drogę',
          max: 6,
          fields: [
            { name: 'name', label: 'Nazwa', type: 'text', required: true, placeholder: 'Zakup' },
            {
              name: 'steps',
              label: 'Kroki, każdy w osobnej linii',
              type: 'textarea',
              required: true,
              placeholder: '/produkt/*\n/koszyk/\n/zamowienie/\ncel: Zakup',
              help: 'Adres strony, z gwiazdką dla dowolnego końca, albo „cel: nazwa”.',
            },
          ],
        },
      ],
    },
    {
      title: 'Testy A/B',
      help: 'Wstaw na stronie blok Test A/B i wpisz tu tę samą nazwę oraz to, do czego ludzie mają dojść.',
      fields: [
        {
          name: 'tests',
          label: 'Testy',
          type: 'repeater',
          button: 'Dodaj test',
          max: 20,
          fields: [
            { name: 'name', label: 'Nazwa testu', type: 'text', required: true },
            { name: 'aim', label: 'Adres albo cel', type: 'text', required: true, placeholder: '/kontakt/' },
          ],
        },
      ],
    },
    {
      title: 'Google Search Console',
      help: 'Pokażemy, po jakich pytaniach ludzie trafiają na stronę. Połączenie włączysz na ekranie Statystyki.',
      fields: [
        {
          name: 'google_id',
          label: 'Client ID',
          type: 'text',
          help: 'W Google Cloud włącz Search Console API, dodaj klienta OAuth i adres powrotu swojej witryny z końcówką /pressa/stats/joined.',
        },
        { name: 'google_secret', label: 'Client Secret', type: 'secret' },
        {
          name: 'google_site',
          label: 'Nazwa witryny w Search Console',
          type: 'text',
          placeholder: 'sc-domain:example.com',
          help: 'Pusta: znajdziemy ją sami.',
        },
      ],
    },
  ],
  options: ['stats_salt', 'stats_google', 'stats_search_months'],
  register(api) {
    api.addCapability({ name: 'stats', label: 'Statystyki', help: 'Odwiedziny całej witryny.' });
    const quietly = (work: Promise<unknown>): void => {
      void work.catch((error) => console.error('[stats]', error.message));
    };
    api.addAction('page.served', (visit) => note(visit));
    api.addAction('post.saved', forgetPosts);
    api.addAction('post.deleted', forgetPosts);
    const on = (name: string, work: (...values: any[]) => void): void => api.addAction(name as `${string}:${string}`, work);
    const inSite = (name: string): string => t(name, {}, mainLanguage());
    on('forms:sent', (form: string) => quietly(goal(`${inSite('Formularz')}: ${form}`, currentVisit())));
    on('shop:order', (order: Order) => {
      if (!order.data.market && !order.data.subscription && !order.data.giving)
        quietly(goal(inSite('Zakup'), currentVisit(), order.currency === 'PLN' ? Number(order.total) : 0));
    });
    on('giving:paid', (gift: { amount: number }) => quietly(goal(inSite('Darowizna'), currentVisit(), gift.amount)));
    on('booking:made', () => quietly(goal(inSite('Rezerwacja'), currentVisit())));
    on('newsletter:joined', () => quietly(goal(inSite('Zapis na newsletter'), currentVisit())));
    api.addAction('comment.created', () => quietly(goal(inSite('Komentarz'), currentVisit())));

    api.addBlock({
      name: 'stats-test',
      label: 'Test A/B',
      icon: 'columns',
      category: 'dynamic',
      description: 'Nagłówek albo przycisk w dwóch wersjach. Każdy widzi jedną z nich.',
      keywords: 'eksperyment porównanie wersji',
      fields: [
        { name: 'test', label: 'Nazwa testu', type: 'text', required: true },
        { name: 'kind', label: 'Co sprawdzasz', type: 'select', default: 'button', options: { heading: 'Nagłówek', button: 'Przycisk' } },
        { name: 'a', label: 'Wersja A', type: 'text', required: true },
        { name: 'b', label: 'Wersja B', type: 'text', required: true },
        { name: 'link', label: 'Adres przycisku', type: 'text', when: { field: 'kind', is: ['button'] } },
      ],
      render: async (attributes) => {
        const visit = currentVisit();
        const name = String(attributes.test ?? '').trim();
        const agent = visit?.request.headers.get('user-agent') ?? '';
        const person = visit && name && !botName(visit.request.headers) ? await versionFor(name, visit.address, agent) : null;
        if (person && !visit!.user) {
          shown.add(visit!.url.pathname);
          add({
            day: dayOf(),
            at: new Date().toISOString(),
            who: person.who,
            kind: 'test',
            path: visit!.url.pathname,
            post_id: null,
            source: '',
            campaign: '',
            device: deviceOf(agent),
            country: '',
            name: name.slice(0, 200),
            value: person.version,
          });
        }
        const text = escapeHtml(t(String((person?.version ? attributes.b : attributes.a) ?? '')));
        const link = String(attributes.link ?? '');
        return attributes.kind === 'heading'
          ? `<h2>${text}</h2>`
          : `<p><a class="button" href="${/^(https?:\/\/|\/|#|mailto:|tel:)/.test(link) ? escapeHtml(link) : '#'}">${text}</a></p>`;
      },
    });
    // A page with a test differs from person to person, so it is made anew each time.
    const shown = new Set<string>();
    api.addFilter('cache.page', async (keep, url) => {
      if (!keep || !testsOf().length) return keep;
      if (shown.has(url.pathname)) return false;
      const slug = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? '');
      const { get } = await import('@/core/db');
      return !(await get(
        `SELECT 1 AS found FROM {posts} WHERE ${slug ? 'slug = ?' : 'id = ?'} AND content LIKE '%data-block="stats-test"%' LIMIT 1`,
        slug || option<number>('front_page', 0) || 0,
      ));
    });

    const mayLook = async (request: Request, user: Parameters<typeof can>[0]): Promise<boolean> =>
      can(user ?? (await tokenUser(request.headers.get('authorization')))?.user ?? null, 'stats');
    api.addRoute('live', async ({ request, user }) =>
      (await mayLook(request, user))
        ? Response.json(await liveCount(), { headers: { 'cache-control': 'no-store' } })
        : errorResponse(404, { request }),
    );
    api.addRoute('data', async ({ request, url, user }) => {
      if (!(await mayLook(request, user))) return errorResponse(404, { request });
      const { from, to } = spanOf(url.searchParams);
      const data = await report(from, to);
      if (url.searchParams.get('as') !== 'csv')
        return Response.json(
          {
            from,
            to,
            people: data.people,
            views: data.views,
            single: data.single,
            days: data.days,
            ...Object.fromEntries(
              (Object.keys(data.parts) as Part[])
                .filter((part) => !['all', 'single'].includes(part))
                .map((part) => [part, data.parts[part].slice(0, 1000)]),
            ),
          },
          { headers: { 'cache-control': 'no-store' } },
        );
      const cell = (value: string | number): string =>
        `"${String(value)
          .replace(/^[=+\-@\t\r](?!\d)/, "'$&")
          .replace(/"/g, '""')}"`;
      const rows = [
        ['part', 'name', 'people', 'views', 'value'],
        ...data.days.map((day) => ['day', day.day, day.people, day.views, '']),
        ...(Object.keys(data.parts) as Part[])
          .filter((part) => part !== 'all')
          .flatMap((part) => data.parts[part].map((row) => [part, row.name, row.people, row.views, row.value ? row.value / 100 : ''])),
      ];
      return new Response(`\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}`, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="stats-${from}-${to}.csv"`,
          'cache-control': 'private, no-store',
        },
      });
    });
    api.addRoute('joined', async ({ url, user, request }) => {
      if (!can(user, 'manage_plugins')) return errorResponse(404, { request });
      try {
        await finishJoin(url.searchParams.get('code') ?? '', url.searchParams.get('state') ?? '');
      } catch (error) {
        return errorResponse(422, { request, title: t((error as Error).message) });
      }
      return new Response(null, { status: 303, headers: { Location: '/admin/x/stats/stats' } });
    });

    api.schedule('close', 'Sumy odwiedzin z poprzednich dni', closeDays).dailyAt('00:20');
    api
      .schedule('search', 'Pytania z Google Search Console', async () => {
        const month = dayOf().slice(0, 7);
        if (Number(dayOf().slice(8)) <= 5) await bringSearch(nextDay(`${month}-01`, -1).slice(0, 7));
        const total = await bringSearch(month);
        return total + (await bringPast());
      })
      .dailyAt('05:15')
      .when(isJoined);
    api
      .schedule('month', 'Podsumowanie miesiąca', () => monthly(String(api.settings().monthly)))
      .monthlyOn(1, '08:00')
      .when(() => !!api.settings().monthly);
    api.addFilter('report.rows', async (rows, { from, to }) => {
      const data = await report(from, to);
      const group = t('Ruch na stronie');
      return [
        ...rows,
        { group, label: t('Osoby'), value: data.people.toLocaleString(language()) },
        { group, label: t('Odsłony'), value: data.views.toLocaleString(language()) },
        ...(data.parts.page[0] ? [{ group, label: t('Najczęściej czytana strona'), value: data.parts.page[0].name }] : []),
        ...data.parts.goal.slice(0, 4).map((goal) => ({ group, label: goal.name, value: goal.views.toLocaleString(language()) })),
      ];
    });
    api.addFilter('seo.search', async (rows, ask) => (isJoined() ? searchFor(ask) : rows));
    const lastDay = (month: string): string =>
      new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
    api.addFilter('seo.visits', async (_, { from, to }) =>
      (await report(`${from}-01`, lastDay(to))).parts.page.map((row) => ({ path: row.name, views: row.views })),
    );
    api.addFilter('seo.assistants', async (_, { from, to }) => assistants(from, to));
    addScreens(api);
    // Nothing here leads to a person, so there is nothing to give or to remove when somebody asks.
    api.addAction('plugin.deactivated', async (slug) => {
      if (slug === 'stats') {
        await flush();
        await run("DELETE FROM {options} WHERE name = 'stats_salt'");
      }
    });
  },
} satisfies Plugin;

/** Numbers of the last month next to the one before, in a message that can be read without opening the panel. */
export async function monthly(to: string): Promise<string> {
  const end = nextDay(`${dayOf().slice(0, 7)}-01`, -1);
  const from = `${end.slice(0, 7)}-01`;
  const before = nextDay(from, -1);
  await closeDays();
  const [now, then] = [await report(from, end), await report(`${before.slice(0, 7)}-01`, before)];
  return withLanguage(mainLanguage(), true, async () => {
    const number = (value: number): string => value.toLocaleString(language());
    // Months differ in length, so they are compared by the day.
    const perDay = (value: number, days: number): number => value / days;
    const change = (a: number, b: number): string => {
      const old = perDay(b, daysIn(`${before.slice(0, 7)}-01`, before));
      return b ? ` (${perDay(a, now.days.length) >= old ? '+' : ''}${Math.round(((perDay(a, now.days.length) - old) / old) * 100)}%)` : '';
    };
    const list = (title: string, rows: { name: string; people: number }[]): string =>
      rows.length
        ? `<h2>${escapeHtml(title)}</h2><ol>${rows
            .slice(0, 5)
            .map((row) => `<li>${escapeHtml(row.name || t('Bezpośrednio lub nieznane'))}: ${number(row.people)}</li>`)
            .join('')}</ol>`
        : '';
    const month = new Date(`${from}T12:00:00Z`).toLocaleDateString(language(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
    await sendMail({
      to,
      subject: t('Statystyki, {month}: {site}', { month, site: option('site_title') }),
      html: `<p>${escapeHtml(t('Osoby'))}: <strong>${number(now.people)}</strong>${change(now.people, then.people)}<br>${escapeHtml(t('Odsłony'))}: <strong>${number(now.views)}</strong>${change(now.views, then.views)}</p>${list(t('Najczęściej czytane'), now.parts.page)}${list(t('Źródła'), now.parts.source)}${list(t('Cele'), now.parts.goal)}<p><a href="${siteUrl(`/admin/x/stats/stats?from=${from}&to=${end}`)}">${escapeHtml(t('Zobacz wszystko'))}</a></p>`,
    });
    return to;
  });
}
