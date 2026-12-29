import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { judge, visitorKey } from '@/core/antispam';
import { all, get, now, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { isLanguage, labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { findMedia, mediaUrl } from '@/core/media';
import { option } from '@/core/options';
import type { Plugin } from '@/core/plugins';
import { findPost, permalink, savePost, translationOf } from '@/core/posts';
import { JobStop, MORE } from '@/core/queue';
import { signedEquals, siteUrl } from '@/core/render';
import { sureAddress } from '@/core/sure';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { addScreens } from './admin';
import { deliver, digest, digestLists, findIssue, follow, hit, LEFT, readHit, takeReport, TYPE, usePath, welcome } from './issues';
import { consentText, formHtml, plainPage, settingsHtml } from './pages';
import { listNames, noteLists } from './lists';
import {
  confirm,
  EMAIL,
  findPerson,
  importRows,
  leave,
  lists,
  listsOf,
  markOf,
  peopleRows,
  readMark,
  setLists,
  signUp,
  STATUS,
  type Person,
  type Status,
} from './people';
import { readReports } from './reports';
import css from './newsletter.css?raw';

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
export default {
  slug: 'newsletter',
  name: 'Newsletter',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Listy do czytelników pisane w edytorze, z zapisem po potwierdzeniu i wypisem jednym kliknięciem.',
  needs: { mail: true, schedule: true, files: true },
  options: ['newsletter_lists'],
  settings: [
    {
      title: 'Listy',
      fields: [
        {
          name: 'address',
          label: 'Kto wysyła',
          type: 'textarea',
          help: 'Nazwa i adres firmy lub osoby. Stoi na dole każdego listu, bo wymaga tego prawo.',
        },
        { name: 'reply', label: 'Adres do odpowiedzi', type: 'email' },
        {
          name: 'consent',
          label: 'Treść zgody',
          type: 'textarea',
          placeholder: 'Chcę dostawać newsletter na podany adres. Wypiszę się w każdej chwili.',
          help: 'Zapisujemy ją przy każdej osobie, słowo w słowo, z datą.',
        },
        {
          name: 'page',
          label: 'Strona ustawień odbiorcy',
          type: 'post',
          postType: 'page',
          help: 'Ma na niej być blok Ustawienia newslettera.',
        },
        {
          name: 'stats',
          label: 'Licz otwarcia i kliknięcia',
          type: 'toggle',
          default: true,
          help: 'Liczymy sumy, bez nazwisk. Po nazwisku tylko u osób, które się na to zgodzą w swoich ustawieniach.',
        },
        {
          name: 'utm',
          label: 'Oznaczaj linki do tej strony (UTM)',
          type: 'toggle',
          default: true,
          help: 'Statystyki i Google Analytics pokażą wtedy, ile osób przyszło z którego listu.',
        },
        { name: 'notify', label: 'Powiadomienia dla Ciebie', type: 'email', help: 'Puste: adres administratora.' },
      ],
    },
    {
      title: 'Materiał za zapis',
      help: 'Osoba dostanie plik po potwierdzeniu zapisu: na stronie i w osobnej wiadomości. Kto już jest na liście, dostanie samą wiadomość.',
      fields: [
        {
          name: 'gifts',
          label: 'Pliki',
          type: 'repeater',
          button: 'Dodaj plik',
          max: 30,
          fields: [
            {
              name: 'list',
              label: 'Za zapis na listę',
              type: 'select',
              required: true,
              get options() {
                return listNames();
              },
            },
            { name: 'title', label: 'Nazwa', type: 'text', required: true, placeholder: 'Poradnik w PDF' },
            { name: 'file', label: 'Plik', type: 'file', required: true },
          ],
        },
      ],
    },
    {
      title: 'Tempo i bezpieczeństwo',
      help: 'Listy idą przez usługę z wtyczki Poczta SMTP. Sprawdź u niej, ile wiadomości na godzinę przyjmuje.',
      fields: [
        { name: 'hourly', label: 'Najwięcej listów na godzinę', type: 'number', default: 300, min: 1, max: 100_000 },
        { name: 'most_back', label: 'Wstrzymaj, gdy wraca więcej niż (%)', type: 'number', default: 5, min: 1, max: 50 },
      ],
    },
    {
      title: 'Podsumowanie nowych treści',
      fields: [
        {
          name: 'digest',
          label: 'Wysyłaj samo',
          type: 'select',
          default: '',
          options: labels({ '': 'Nie', day: 'Co dzień', week: 'Co tydzień', month: 'Co miesiąc' }),
          help: 'Tylko gdy pojawiło się coś nowego.',
        },
        {
          name: 'digest_day',
          label: 'Dzień tygodnia',
          type: 'select',
          default: '1',
          options: labels({ 1: 'Poniedziałek', 2: 'Wtorek', 3: 'Środa', 4: 'Czwartek', 5: 'Piątek', 6: 'Sobota', 0: 'Niedziela' }),
          when: { field: 'digest', is: ['week'] },
        },
        { name: 'digest_time', label: 'Godzina', type: 'time', default: '09:00', when: { field: 'digest', is: ['day', 'week', 'month'] } },
        {
          name: 'digest_lists',
          label: 'Do kogo',
          type: 'checkbox',
          get options() {
            return listNames();
          },
          help: 'Bez wyboru: pierwsza lista.',
          when: { field: 'digest', is: ['day', 'week', 'month'] },
        },
        {
          name: 'digest_best',
          label: 'Do każdego o porze, w której czyta',
          type: 'toggle',
          help: 'Dotyczy osób, które zgodziły się na liczenie po nazwisku. Reszta dostanie list o wybranej godzinie.',
          when: { field: 'digest', is: ['day', 'week', 'month'] },
        },
        {
          name: 'digest_title',
          label: 'Temat',
          type: 'text',
          help: 'Pusty: tytuł najnowszego wpisu.',
          when: { field: 'digest', is: ['day', 'week', 'month'] },
        },
      ],
    },
  ],
  register(api) {
    const settings = (): Record<string, any> => api.settings();
    api.addAction('site.ready', async () => {
      await noteLists();
      // Lists of the summary used to be numbers in one line.
      const { digest_lists: written } = settings();
      if (typeof written !== 'string') return;
      const known = listNames();
      await api.saveSettings({
        digest_lists: digestLists(written)
          .map(String)
          .filter((id) => id in known),
      });
    });
    api.addType({
      name: TYPE,
      label: t('Listy'),
      singular: t('List'),
      slug: 'listy',
      archive: true,
      supports: ['editor', 'excerpt', 'revisions'],
      taxonomies: [],
    });
    api.addCapability({ name: 'newsletter', label: 'Newsletter', help: 'Wysyłanie listów i dane odbiorców.' });
    const pathOf = async (code: string): Promise<string> => {
      const main = await findPost(option<Record<string, any>>('plugin_newsletter', {}).page);
      const post = main && code !== mainLanguage() ? ((await translationOf(main, code)) ?? main) : main;
      return post?.status === 'publish' ? permalink(post) : '/';
    };
    usePath(pathOf);
    api.addAction('plugin.activated', async (slug) => {
      if (slug !== 'newsletter') return;
      if (!(await get('SELECT 1 AS found FROM {nl_lists} LIMIT 1'))) {
        const { insert } = await import('@/core/db');
        await insert('nl_lists', { name: t('Newsletter', {}, mainLanguage()), about: '', open: 1, created_at: now() });
      }
      await noteLists();
      if (await findPost(settings().page)) return;
      const post = await savePost({
        type: 'page',
        status: 'publish',
        title: t('Newsletter', {}, mainLanguage()),
        content: '<div class="block-dynamic" data-block="newsletter-settings" data-attrs="{}"></div>',
        comments_open: 0,
      });
      await api.saveSettings({ page: post.id });
    });
    api.addBlock({
      name: 'newsletter-form',
      label: 'Zapis na newsletter',
      icon: 'mail',
      category: 'dynamic',
      description: 'Formularz z potwierdzeniem przez e-mail.',
      keywords: 'subskrypcja mailing',
      fields: [
        { name: 'title', label: 'Nagłówek', type: 'text' },
        { name: 'text', label: 'Zachęta', type: 'textarea' },
        { name: 'button', label: 'Przycisk', type: 'text', placeholder: 'Zapisz się' },
        { name: 'name', label: 'Pytaj o imię', type: 'toggle' },
        {
          name: 'lists',
          label: 'Na które listy',
          type: 'checkbox',
          get options() {
            return listNames();
          },
          help: 'Bez wyboru: wszystkie, na które można się zapisać.',
        },
      ],
      render: (attributes) => formHtml(attributes),
    });
    api.addBlock({
      name: 'newsletter-settings',
      label: 'Ustawienia newslettera',
      icon: 'sliders',
      category: 'dynamic',
      description: 'Strona, na której odbiorca wybierze listy albo się wypisze.',
      keywords: 'wypis preferencje',
      fields: [],
      render: () => settingsHtml(),
    });
    api.addFilter('head', (html) => `${html}<style>${css}</style>`);

    const go = (to: string): Response =>
      new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    const hourNow = (): number =>
      Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: option('timezone') })) % 24;
    const ask = async (person: Person): Promise<void> => {
      const link = siteUrl(`/pressa/newsletter/confirm?p=${markOf(person.id)}`);
      await withLanguage(person.language || mainLanguage(), true, () =>
        sendMail({
          to: person.email,
          private: true,
          subject: t('Potwierdź zapis: {site}', { site: option('site_title') }),
          html: `<p>${escapeHtml(t('Ktoś wpisał ten adres w formularzu newslettera. Jeśli to Ty, potwierdź zapis. Jeśli nie, zignoruj tę wiadomość, a nic więcej nie wyślemy.'))}</p><p><a href="${escapeHtml(link)}">${escapeHtml(t('Potwierdzam zapis'))}</a></p>`,
        }),
      );
    };
    /** Files promised for joining these lists. */
    const giftsOf = async (ids: number[]): Promise<{ title: string; url: string }[]> => {
      const rows = (Array.isArray(settings().gifts) ? settings().gifts : []).filter((row: any) => ids.includes(Number(row.list)));
      const files = await Promise.all(rows.map(async (row: any) => ({ title: t(String(row.title)), file: await findMedia(row.file) })));
      return files.flatMap(({ title, file }) => (file ? [{ title, url: siteUrl(mediaUrl(file)) }] : []));
    };
    const sendGifts = async (person: Person, ids: number[]): Promise<void> => {
      await withLanguage(person.language || mainLanguage(), true, async () => {
        const gifts = await giftsOf(ids);
        if (gifts.length)
          await sendMail({
            to: person.email,
            private: true,
            subject: t('Twój plik: {title}', { title: gifts.map((one) => one.title).join(', ') }),
            html: `<p>${escapeHtml(t('Dziękujemy za zapis. Oto obiecany materiał.'))}</p>${gifts.map((one) => `<p><a href="${escapeHtml(one.url)}">${escapeHtml(one.title)}</a></p>`).join('')}`,
          });
      });
    };
    api.addRoute('join', async ({ request, address }) => {
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const read = (name: string, most = 200): string => {
        const value = form.get(name);
        return typeof value === 'string' ? value.trim().slice(0, most) : '';
      };
      const from = request.headers.get('referer') ?? '';
      const back =
        URL.canParse(from) && new URL(from).host === new URL(request.url).host ? new URL(from).pathname : await pathOf(mainLanguage());
      const say = (code: string): Response => go(`${back}?list=${code}#newsletter`);
      if (judge('newsletter', read) !== 'human') return say('slow');
      const ref = visitorKey('newsletter', address);
      if ((await api.records.count('try', { ref, since: new Date(Date.now() - 6e5).toISOString() })) >= 10) return say('many');
      await api.records.add('try', {}, ref);
      if (!EMAIL.test(read('email')) || !read('agree')) return say('wrong');
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      const open = new Set((await all<{ id: number }>('SELECT id FROM {nl_lists} WHERE open = 1')).map((row) => Number(row.id)));
      const wanted = form
        .getAll('lists')
        .map(Number)
        .filter((id) => open.has(id));
      if (!wanted.length) return say('wrong');
      const { person, ask: due } = await signUp({
        email: read('email'),
        name: read('name'),
        lists: wanted,
        language: code,
        source: back,
        consent: await withLanguage(code, true, async () => consentText()),
      });
      // The answer is the same for everybody, so nobody learns whether an address is on the list.
      // Files for somebody who is there already go only to their own box, so the page still says nothing.
      if (due) void ask(person).catch((error) => console.error('[newsletter]', error.message));
      else if (person.status === 'active') {
        const ref = `${person.id}:${new Date().toISOString().slice(0, 10)}`;
        if (!(await api.records.count('gift', { ref }))) {
          await api.records.add('gift', {}, ref);
          void sendGifts(person, wanted).catch((error) => console.error('[newsletter]', error.message));
        }
      }
      return say('sent');
    });
    /** A sign-up that came with another form. It is confirmed by a link, like every other. */
    api.addAction(
      'newsletter:wish',
      async (wish: { email: string; name?: string; list?: number; language: string; source: string; consent: string }) => {
        const known = (await lists()).map((one) => Number(one.id));
        const list = known.includes(Number(wish.list)) ? Number(wish.list) : known[0];
        if (!list || !wish.consent || !EMAIL.test(wish.email)) return;
        const { person, ask: due } = await signUp({ ...wish, name: wish.name ?? '', lists: [list] });
        if (due) void ask(person).catch((error) => console.error('[newsletter]', error.message));
      },
    );
    /** Signs a person out and notes for the letter that did it, once for each person. */
    const leaveAfter = async (person: Person, letter: string): Promise<void> => {
      await leave(person.id);
      const mark = readHit(letter);
      if (person.status === 'active' && mark?.link === LEFT && (await findIssue(mark.issue))) await hit(mark);
    };
    /** A page that changes something only after its form is sent; see `plainPage`. */
    const twoSteps = (
      name: string,
      first: (person: Person | undefined, mark: string, letter: string) => Response,
      second: (person: Person | undefined, mark: string, letter: string) => Promise<Response>,
    ): void =>
      api.addRoute(
        name,
        async ({ request, url }) => {
          const mark =
            url.searchParams.get('p') ??
            (request.method === 'POST'
              ? String(
                  (
                    await request
                      .clone()
                      .formData()
                      .catch(() => new FormData())
                  ).get('p') ?? '',
                )
              : '');
          const id = readMark(mark);
          if (!id) return plainPage(t('Ten link nie działa'), t('Sprawdź, czy skopiowano go w całości.'), null, [], 404);
          const person = await findPerson(id);
          const letter = url.searchParams.get('i') ?? '';
          return withLanguage(person?.language || mainLanguage(), true, async () =>
            request.method === 'POST' ? second(person, mark, letter) : first(person, mark, letter),
          );
        },
        { foreign: true },
      );
    twoSteps(
      'confirm',
      (_, mark) =>
        plainPage(t('Potwierdź zapis'), t('Jeszcze chwila.'), {
          action: '/pressa/newsletter/confirm',
          mark,
          button: t('Potwierdzam zapis'),
        }),
      async (person, mark) => {
        if (!person) return plainPage(t('Ten link nie działa'), t('Zapisz się jeszcze raz.'), null, [], 404);
        const mine = await listsOf(person.id);
        if (await confirm(person.id, hourNow())) {
          await welcome(person.id, mine);
          await api.doAction('newsletter:joined', person.id);
          void sendGifts(person, mine).catch((error) => console.error('[newsletter]', error.message));
        }
        return plainPage(
          t('Zapis potwierdzony'),
          t('Dziękujemy. Pierwszy list przyjdzie na adres {email}.', { email: person.email }),
          null,
          [
            ...(await giftsOf(mine)).map((one) => ({ url: one.url, label: t('Pobierz: {title}', { title: one.title }) })),
            { url: siteUrl(`${await pathOf(person.language)}?newsletter=${mark}`), label: t('Zmień, co dostaję') },
          ],
        );
      },
    );
    // Mail programs send a request here by themselves when somebody presses their own button for leaving.
    twoSteps(
      'leave',
      (_, mark, letter) =>
        plainPage(t('Wypisujemy Cię'), t('Jeszcze chwila.'), {
          action: `/pressa/newsletter/leave?i=${encodeURIComponent(letter)}`,
          mark,
          button: t('Wypisz mnie'),
        }),
      async (person, mark, letter) => {
        if (person) await leaveAfter(person, letter);
        return plainPage(
          t('Nie wyślemy więcej listów'),
          t('Wypis działa od razu.'),
          null,
          person
            ? [{ url: siteUrl(`${await pathOf(person.language)}?newsletter=${mark}`), label: t('To pomyłka, zapisz mnie ponownie') }]
            : [],
        );
      },
    );
    api.addRoute('settings', async ({ request }) => {
      const form = request.method === 'POST' ? await request.formData() : new FormData();
      const mark = String(form.get('p') ?? '');
      const person = await findPerson(readMark(mark));
      if (!person) return go(await pathOf(mainLanguage()));
      const what = form.get('do');
      if (what === 'leave') await leaveAfter(person, String(form.get('i') ?? ''));
      else if (what === 'back') {
        if (person.status !== 'bounced' && (await confirm(person.id, hourNow())))
          await run(
            'UPDATE {nl_people} SET consent = ? WHERE id = ?',
            JSON.stringify({ text: t('Zapisz mnie ponownie'), at: now() }),
            person.id,
          );
      } else {
        await setLists(person.id, form.getAll('lists').map(Number));
        await run(
          'UPDATE {nl_people} SET name = ?, track = ? WHERE id = ?',
          String(form.get('name') ?? '')
            .trim()
            .slice(0, 200),
          Number(form.has('track')),
          person.id,
        );
        if (!form.has('track')) await run('UPDATE {nl_sends} SET opened_at = NULL, clicked_at = NULL WHERE person_id = ?', person.id);
      }
      return go(`${await pathOf(person.language)}?newsletter=${encodeURIComponent(mark)}&list=saved`);
    });
    api.addRoute('go', async ({ url, request }) => {
      const mark = readHit(url.searchParams.get('l') ?? '');
      const issue = mark && mark.link >= 0 ? await findIssue(mark.issue) : null;
      const to = issue?.links[mark!.link];
      if (!to) return errorResponse(404, { request });
      if (request.method === 'GET')
        void hit(mark!, url.searchParams.get('s') ?? '').catch((error) => console.error('[newsletter]', error.message));
      return new Response(null, {
        status: 302,
        headers: { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' },
      });
    });
    api.addRoute('open', async ({ url }) => {
      const mark = readHit(url.searchParams.get('l') ?? '');
      if (mark?.link === -1 && (await findIssue(mark.issue)))
        void hit(mark, url.searchParams.get('s') ?? '').catch((error) => console.error('[newsletter]', error.message));
      return new Response(new Uint8Array(PIXEL), { headers: { 'content-type': 'image/gif', 'cache-control': 'no-store, private' } });
    });
    /** Reports of mail services about letters that came back. The secret stands in the address, because each service signs in a way of its own. */
    api.addRoute(
      'reports',
      async ({ request, url }) => {
        if (request.method !== 'POST' || !signedEquals('newsletter-reports', url.searchParams.get('key') ?? ''))
          return errorResponse(404, { request });
        const text = (await request.text()).slice(0, 2_000_000);
        let data: any;
        try {
          data = JSON.parse(text);
        } catch {
          data = Object.fromEntries(new URLSearchParams(text));
        }
        // Amazon asks first whether the address is right, and answers only from its own servers.
        if (data?.Type === 'SubscriptionConfirmation' && /^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com\//.test(data.SubscribeURL ?? '')) {
          console.warn(`[newsletter] ${t('Potwierdź powiadomienia Amazon SES: {url}', { url: data.SubscribeURL }, mainLanguage())}`);
          await api.records.add('ses', { url: data.SubscribeURL });
          return new Response('OK');
        }
        if (data?.Type === 'Notification') {
          try {
            data = JSON.parse(data.Message);
          } catch {
            return new Response('OK');
          }
        }
        for (const report of readReports(data)) await takeReport(report.email, report.kind);
        return new Response('OK');
      },
      { foreign: true },
    );
    api.addRoute('export', async ({ url, user, request, sure }) => {
      if (!can(user, 'newsletter')) return errorResponse(404, { request });
      if (!sure)
        return new Response(null, {
          status: 302,
          headers: { Location: sureAddress(url.pathname + url.search), 'Cache-Control': 'private, no-store' },
        });
      const [status, list] = [url.searchParams.get('status') ?? 'active', Number(url.searchParams.get('list')) || 0];
      const rows = await all<Person>(
        `SELECT * FROM {nl_people} WHERE status = ?${list ? ' AND id IN (SELECT person_id FROM {nl_links} WHERE list_id = ?)' : ''} ORDER BY id`,
        status,
        ...(list ? [list] : []),
      );
      // A cell that begins like a formula would be run by a spreadsheet.
      const cell = (value: string): string => `"${(/^[=+\-@\t]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
      const head = ['Email', t('Imię'), t('Stan'), t('Zapis'), t('Potwierdzenie')];
      return new Response(
        `\uFEFF${[head, ...rows.map((row) => [row.email, row.name, STATUS[row.status as Status], row.created_at, row.confirmed_at ?? ''])].map((row) => row.map(cell).join(',')).join('\r\n')}`,
        {
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="newsletter.csv"',
            'cache-control': 'private, no-store',
          },
        },
      );
    });

    api.schedule('send', 'Wysyłanie newslettera', () => deliver()).everyMinute();
    const clock = (): [number, number] => {
      const [hour, minute] = String(settings().digest_time || '09:00')
        .split(':')
        .map(Number);
      return [hour || 0, minute || 0];
    };
    api
      .schedule('digest', 'Podsumowanie nowych treści', () => digest(settings().digest))
      .follow(() => {
        const [hour, minute] = clock();
        const { digest: period, digest_day: day } = settings();
        return period === 'month'
          ? `${minute} ${hour} 1 * *`
          : period === 'week'
            ? `${minute} ${hour} * * ${Number(day) || 0}`
            : `${minute} ${hour} * * *`;
      })
      .when(() => !!settings().digest);
    api
      .schedule('tidy', 'Porządki w newsletterze', async () => {
        await api.records.prune('try', new Date(Date.now() - 864e5).toISOString());
        await api.records.prune('gift', new Date(Date.now() - 2 * 864e5).toISOString());
        // Whoever has not confirmed in a month did not want it, so nothing about them stays.
        return (
          await run(
            "DELETE FROM {nl_people} WHERE status = 'pending' AND left_at IS NULL AND created_at < ? AND (asked_at IS NULL OR asked_at < ?)",
            new Date(Date.now() - 30 * 864e5).toISOString(),
            new Date(Date.now() - 30 * 864e5).toISOString(),
          )
        ).changes;
      })
      .dailyAt('03:10');
    api.onEvent((event, data) => follow(event, data));
    /** A long list takes minutes, so it is read in parts, and a restart of the server does not lose its place. */
    api.handleJob('import', async ({ data, state, until, report }) => {
      const file = path.join(api.dataDir('import'), path.basename(String(data.file)));
      if (!existsSync(file)) throw new JobStop('Nie ma już pliku. Wczytaj go jeszcze raz.');
      const rows = peopleRows(await readFile(file, 'utf8'));
      const sum = (state.sum ??= { added: 0, updated: 0, skipped: 0, wrong: 0 });
      for (state.at ??= 0; state.at < rows.length;) {
        const part = await importRows(rows.slice(state.at, state.at + 200), data.options);
        for (const name of Object.keys(part) as (keyof typeof part)[]) sum[name] += part[name];
        state.at = Math.min(rows.length, state.at + 200);
        await report(state.at, rows.length);
        if (Date.now() > until && state.at < rows.length) return MORE;
      }
      await rm(file, { force: true });
      return t('Dodane: {added}. Zmienione: {updated}. Pominięte, bo się wypisały: {skipped}. Błędne adresy: {wrong}.', sum);
    });
    addScreens(api);
    api.addFilter('personal.export', async (data, email) => ({
      ...data,
      newsletter: await all(
        'SELECT email, name, status, track, source, consent, confirmed_at, left_at, created_at FROM {nl_people} WHERE LOWER(email) = ?',
        email,
      ),
    }));
    api.addAction('personal.erase', async (email, removed) => {
      removed((await run('DELETE FROM {nl_people} WHERE LOWER(email) = ?', email)).changes);
    });
  },
} satisfies Plugin;
