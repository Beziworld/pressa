import { createHash } from 'node:crypto';
import { judge, visitorKey } from '@/core/antispam';
import { all, count, get, insert, now, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { isLanguage, mainLanguage, t, withLanguage } from '@/core/i18n';
import { requestOutside } from '@/core/outside';
import type { Plugin, RequestContext } from '@/core/plugins';
import { option } from '@/core/options';
import { findPost, meta, permalink, savePost, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { examine, hasRoom } from '@/core/spam';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { addScreens } from './admin';
import css from './support.css?raw';
import {
  addEntry,
  ARTICLE,
  CHANGE,
  closeOld,
  dropTicket,
  entryOf,
  EXTRA,
  filesFrom,
  findTicket,
  markOf,
  noteCheck,
  noteExtra,
  openTicket,
  pruneSpam,
  readKept,
  servicesOf,
  setClock,
  sweepFiles,
  TABLES,
  ticketBy,
  TOPIC,
  VERSION,
  type Ticket,
} from './model';
import { hasMailbox, readMailbox, tellHeld, tellLate, tellOpened, tellStaff, ticketUrl, usePath } from './mail';
import {
  afterArticle,
  answer,
  askHtml,
  centerHtml,
  changeHtml,
  changesHtml,
  keeperOf,
  statusHtml,
  suggest,
  ticketsHtml,
  topicRows,
  topicsOf,
  treeHtml,
} from './pages';
import { addWatching, tellOutage, tidyWatchers } from './watch';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const go = (to: string): Response => new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store' } });

export default {
  slug: 'support',
  name: 'Baza wiedzy i zgłoszenia',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Artykuły pomocy, zgłoszenia klientów ze strony i ze skrzynki e-mail, stan usług i lista zmian produktu.',
  needs: { mail: true, schedule: true, files: true, network: ['*'] },
  settings: [
    {
      title: 'Zgłoszenia',
      fields: [
        {
          name: 'topics',
          label: 'Czego może dotyczyć zgłoszenie',
          type: 'repeater',
          button: 'Dodaj temat',
          max: 40,
          help: 'Zgłoszenie z tego tematu od razu trafi do wskazanej osoby.',
          fields: [
            { name: 'name', label: 'Temat', type: 'text', required: true },
            { name: 'keeper', label: 'Kto prowadzi', type: 'user' },
          ],
        },
        {
          name: 'page',
          label: 'Strona zgłoszeń',
          type: 'post',
          postType: 'page',
          help: 'Ma na niej być blok Zgłoszenia. Tam prowadzą linki z wiadomości.',
        },
        { name: 'notify', label: 'Powiadomienia dla Ciebie', type: 'email', help: 'Puste: adres administratora.' },
        {
          name: 'close_days',
          label: 'Zamykaj, gdy klient milczy (dni)',
          type: 'number',
          default: 14,
          min: 0,
          max: 365,
          help: '0: nie zamykaj.',
        },
        {
          name: 'ask_rating',
          label: 'Proś o ocenę, gdy zamykasz odpowiedzią',
          type: 'toggle',
          help: 'Link w ostatniej wiadomości zaprosi do oceny. Oceny znajdziesz na ekranie Oceny.',
        },
        {
          name: 'replies',
          label: 'Gotowe odpowiedzi',
          type: 'repeater',
          button: 'Dodaj odpowiedź',
          max: 200,
          help: 'Zmienne: %name%, %number%, %subject%, %author%.',
          fields: [
            { name: 'title', label: 'Nazwa', type: 'text', required: true },
            { name: 'text', label: 'Treść', type: 'textarea', required: true },
          ],
        },
      ],
    },
    {
      title: 'Termin odpowiedzi',
      help: 'Zgłoszenie po terminie trafi na początek pracy, a osoba, która je prowadzi, dostanie wiadomość. Czas liczymy od pierwszej wiadomości bez odpowiedzi.',
      fields: [
        { name: 'answer_hours', label: 'Zwykłe (godziny)', type: 'number', default: 0, min: 0, max: 2000, help: '0: bez terminu.' },
        { name: 'answer_urgent', label: 'Pilne (godziny)', type: 'number', default: 0, min: 0, max: 2000, help: '0: tak jak zwykłe.' },
        { name: 'answer_critical', label: 'Krytyczne (godziny)', type: 'number', default: 0, min: 0, max: 2000, help: '0: tak jak pilne.' },
        { name: 'answer_weekdays', label: 'Nie licz sobót i niedziel', type: 'toggle' },
      ],
    },
    {
      title: 'Skrzynka e-mail',
      help: 'Nieprzeczytane wiadomości z tej skrzynki staną się zgłoszeniami, a odpowiedzi klientów trafią do właściwych. Załóż osobną skrzynkę, bo oznaczamy w niej wiadomości jako przeczytane.',
      fields: [
        { name: 'mailbox', label: 'Adres skrzynki', type: 'email', placeholder: 'pomoc@example.com' },
        { name: 'imap_host', label: 'Serwer IMAP', type: 'text', placeholder: 'imap.example.com' },
        { name: 'imap_port', label: 'Port', type: 'number', default: 993, min: 1, max: 65535 },
        { name: 'imap_user', label: 'Login', type: 'text' },
        {
          name: 'imap_pass',
          label: 'Hasło',
          type: 'secret',
          help: 'Gmail wymaga hasła do aplikacji. Outlook i Microsoft 365 nie przyjmują już haseł, więc ustaw tam przekazywanie na inną skrzynkę.',
        },
        { name: 'imap_folder', label: 'Folder', type: 'text', default: 'INBOX' },
      ],
    },
    {
      title: 'Asystent',
      help: 'Odpowiada tylko na podstawie Twoich artykułów i podaje, z których korzystał. Gdy odpowiedzi w nich nie ma, mówi to wprost. Korzysta z usługi AI z ustawień i z jej miesięcznego limitu.',
      fields: [
        {
          name: 'assistant',
          label: 'Włącz asystenta',
          type: 'toggle',
          help: 'Pytania i artykuły trafią do usługi AI. Napisz o tym w polityce prywatności.',
        },
        { name: 'assistant_day', label: 'Najwięcej pytań na dobę', type: 'number', default: 200, min: 1, max: 100000 },
      ],
    },
    {
      title: 'Stan usług',
      help: 'Podaj adres, a sprawdzimy go co 5 minut. Bez adresu stan zmieniasz sam.',
      fields: [
        {
          name: 'services',
          label: 'Usługi',
          type: 'repeater',
          button: 'Dodaj usługę',
          max: 40,
          fields: [
            { name: 'name', label: 'Nazwa', type: 'text', required: true },
            { name: 'url', label: 'Adres do sprawdzania', type: 'url' },
          ],
        },
        {
          name: 'tell_down',
          label: 'Napisz do mnie, gdy usługa przestanie odpowiadać',
          type: 'toggle',
          default: true,
          help: 'E-mail po dwóch nieudanych sprawdzeniach i drugi, gdy usługa wróci. Komunikator dostanie to samo jako zdarzenie Alarm.',
        },
        {
          name: 'watch',
          label: 'Pozwól prosić o powiadomienia o awariach',
          type: 'toggle',
          help: 'Pod blokiem Stan usług pojawi się pole na e-mail. Adres trzeba potwierdzić.',
        },
        {
          name: 'watch_auto',
          label: 'Pisz do nich także o awariach wykrytych samoczynnie',
          type: 'toggle',
          when: { field: 'watch', is: ['1'] },
        },
      ],
    },
  ],
  tables: TABLES,
  options: ['support_held'],
  register(api) {
    // Topics used to be lines of text, and now each may have a person.
    api.addAction('site.ready', async () => {
      const { topics } = api.settings();
      if (typeof topics === 'string') await api.saveSettings({ topics: topicRows() });
    });
    api.addAction('option.saved', async (name, value: any, before: any) => {
      if (name !== 'plugin_support') return;
      const time = (from: any): string =>
        ['answer_hours', 'answer_urgent', 'answer_critical', 'answer_weekdays'].map((key) => Number(from?.[key]) || 0).join();
      if (time(value) === time(before)) return;
      for (const ticket of await all<Ticket & { waiting_at: string | null }>(
        `SELECT k.*, x.waiting_at FROM {hd_tickets} k ${EXTRA} WHERE k.status IN ('new', 'open') ORDER BY k.id DESC LIMIT 1000`,
      ))
        await setClock(ticket, ticket.waiting_at ?? ticket.updated_at);
    });
    const supports: ('editor' | 'excerpt' | 'revisions')[] = ['editor', 'excerpt', 'revisions'];
    api.addTaxonomy({ name: TOPIC, label: t('Tematy pomocy'), singular: t('Temat pomocy'), slug: 'temat-pomocy', hierarchical: true });
    api.addTaxonomy({
      name: VERSION,
      label: t('Wersje produktu'),
      singular: t('Wersja produktu'),
      slug: 'wersja-produktu',
      hierarchical: false,
    });
    api.addType({
      name: ARTICLE,
      label: t('Artykuły pomocy'),
      singular: t('Artykuł pomocy'),
      slug: 'pomoc',
      archive: true,
      supports,
      taxonomies: [TOPIC, VERSION],
    });
    api.addType({
      name: CHANGE,
      label: t('Zmiany produktu'),
      singular: t('Zmiana produktu'),
      slug: 'zmiany',
      archive: true,
      supports,
      taxonomies: [],
    });
    api.addCapability({ name: 'support', label: 'Obsługa klienta', help: 'Zgłoszenia klientów, oceny artykułów i stan usług.' });
    api.addPostFields(
      'Pomoc',
      [
        {
          name: 'hd_same',
          label: 'Wspólna nazwa wersji',
          type: 'text',
          placeholder: 'instalacja',
          help: 'Ten sam artykuł dla kilku wersji produktu: wpisz w każdym tę samą nazwę i wybierz wersję. Czytelnik przełączy się między nimi.',
        },
      ],
      { types: [ARTICLE] },
    );
    api.addPostFields(
      'Zmiana',
      [
        { name: 'hd_version', label: 'Wersja', type: 'text', placeholder: '2.4' },
        { name: 'hd_new', label: 'Nowe', type: 'textarea', help: 'Każda pozycja w osobnym wierszu.' },
        { name: 'hd_better', label: 'Lepsze', type: 'textarea' },
        { name: 'hd_fixed', label: 'Naprawione', type: 'textarea' },
      ],
      { types: [CHANGE] },
    );
    api.addFilter('head', (html) => `${html}<style>${css}</style>`);
    const pathOf = async (): Promise<string> => {
      const post =
        (await findPost(api.settings().page)) ??
        (await findPost(
          (
            await get(
              `SELECT id FROM {posts} WHERE status = 'publish' AND content LIKE '%data-block="support-tickets"%' ORDER BY id LIMIT 1`,
            )
          )?.id,
        ));
      return post?.status === 'publish' ? permalink(post) : '/';
    };
    usePath(pathOf);
    api.addAction('plugin.activated', async (slug) => {
      if (slug === 'support' && !(await findPost(api.settings().page))) {
        const post = await savePost({
          type: 'page',
          status: 'publish',
          title: t('Napisz do nas', {}, mainLanguage()),
          content: '<div class="block-dynamic" data-block="support-tickets" data-attrs="{}"></div>',
          comments_open: 0,
        });
        await api.saveSettings({ ...api.settings(), page: post.id });
      }
    });
    const own = async (post: { type: string } & Parameters<typeof permalink>[0]): Promise<boolean> => {
      const visit = currentVisit();
      return !!visit && decodeURI(new URL(siteUrl(await permalink(post))).pathname) === decodeURI(visit.url.pathname);
    };
    api.addFilter(
      'content',
      async (html, post) => {
        if (!post || ![ARTICLE, CHANGE].includes(post.type) || post.password || !(await own(post))) return html;
        if (post.type === CHANGE) return `${changeHtml(await meta(post.id))}${html}`;
        return `<div class="hd-page"><div>${html}${await afterArticle(post)}</div>${await treeHtml(post)}</div>`;
      },
      50,
    );
    const shown = new Set<string>();
    const personal = <T>(value: T): T => {
      const visit = currentVisit();
      if (visit) shown.add(visit.url.pathname);
      return value;
    };
    api.addFilter('mail.answers', (box) => (hasMailbox() ? String(api.settings().mailbox ?? '').trim() || box : box));
    api.addFilter('cache.page', async (keep, url) => {
      if (!keep || shown.has(url.pathname) || ['ticket', 'voted', 'hd', 'said', 'problem'].some((name) => url.searchParams.has(name)))
        return false;
      const slug = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? '');
      return (
        !slug ||
        !(await get(
          `SELECT 1 AS found FROM {posts} WHERE slug = ? AND (content LIKE '%data-block="support-tickets"%' OR content LIKE '%data-block="support-ask"%' OR content LIKE '%data-block="support-status"%')`,
          slug,
        ))
      );
    });
    api.addBlock({
      name: 'support-center',
      label: 'Centrum pomocy',
      icon: 'question',
      category: 'dynamic',
      description: 'Wyszukiwarka i drzewo tematów.',
      keywords: 'baza wiedzy faq dokumentacja',
      fields: [],
      render: () => centerHtml(),
    });
    api.addBlock({
      name: 'support-tickets',
      label: 'Zgłoszenia',
      icon: 'inbox',
      category: 'dynamic',
      description: 'Formularz zgłoszenia, a dla klienta także historia rozmowy.',
      keywords: 'kontakt obsługa ticket',
      fields: [],
      render: async (_, post) => personal(await ticketsHtml(post ?? null)),
    });
    api.addBlock({
      name: 'support-ask',
      label: 'Asystent pomocy',
      icon: 'spark',
      category: 'dynamic',
      description: 'Odpowiada na podstawie artykułów i podaje źródło.',
      keywords: 'ai czat pytanie',
      fields: [],
      render: () => personal(askHtml()),
    });
    api.addBlock({
      name: 'support-status',
      label: 'Stan usług',
      icon: 'gauge',
      category: 'dynamic',
      description: 'Co działa, co nie i co robimy.',
      keywords: 'awaria dostępność uptime',
      fields: [],
      render: async (_, post) => personal(await statusHtml(post ?? null)),
    });
    api.addBlock({
      name: 'support-changes',
      label: 'Lista zmian produktu',
      icon: 'list',
      category: 'dynamic',
      description: 'Nowości, ulepszenia i poprawki.',
      keywords: 'changelog wersje aktualizacje',
      fields: [{ name: 'count', label: 'Ile', type: 'number', default: 20, min: 1, max: 200 }],
      render: ({ count: most }) => changesHtml(Number(most) || 20),
    });

    /* Requests from the site */
    const reader =
      (form: FormData) =>
      (name: string, most = 190): string => {
        const value = form.get(name);
        return typeof value === 'string' ? value.trim().slice(0, most) : '';
      };
    const tooMany = async (address: string, purpose: string, most: number, span: number): Promise<boolean> => {
      const visitor = visitorKey(purpose, address);
      if ((await api.records.count('try', { ref: visitor, since: new Date(Date.now() - span).toISOString() })) >= most) return true;
      await api.records.add('try', {}, visitor);
      return false;
    };
    addWatching(api, tooMany);
    api.addRoute('open', async ({ request, address, user }: RequestContext) => {
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const read = reader(form);
      const page = await findPost(Number(read('page')) || 0);
      const place = page?.status === 'publish' ? await permalink(page) : await pathOf();
      const back = (query: string): Response => go(`${place}?${query}#support`);
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      const [subject, text, email] = [read('subject'), read('text', 20_000), read('email').toLowerCase()];
      if (!subject || !text || !EMAIL.test(email)) return back('problem=data');
      if (await tooMany(address, 'support', 8, 36e5)) return back('problem=many');
      const name = read('name') || email.split('@')[0];
      const opinion = await examine({
        purpose: 'form',
        read,
        address,
        agent: request.headers.get('user-agent') ?? '',
        author: name,
        email,
        text: `${subject}\n${text}`,
      });
      if (opinion.state === 'retry') return back('problem=slow');
      if (opinion.state === 'hold' && !(await hasRoom())) return back('said=sent');
      const key = `form:${createHash('sha256')
        .update([email, subject, text, Math.floor(Date.now() / 6e5)].join('|'))
        .digest('hex')
        .slice(0, 40)}`;
      const known = await get('SELECT id FROM {hd_tickets} WHERE make_key = ?', key);
      if (!known) {
        const { ticket, fresh } = await openTicket({
          key,
          subject,
          name,
          email,
          userId: user?.id ?? null,
          topic: read('topic'),
          keeper: await keeperOf(read('topic')),
          language: code,
          origin: 'form',
          spam: opinion.state === 'hold',
          reasons: opinion.reasons,
          text,
          files: await filesFrom(form),
        });
        if (fresh) await tellOpened(ticket);
      }
      // The page never shows the link: whoever typed the address may not be the one who reads its mail.
      return back('said=sent');
    });
    const answerTo =
      (work: (ticket: Ticket, read: ReturnType<typeof reader>, form: FormData) => Promise<string>) =>
      async ({ request, address }: RequestContext): Promise<Response> => {
        const form = request.method === 'POST' ? await request.formData() : new FormData();
        const read = reader(form);
        const ticket = await ticketBy(read('ticket', 120));
        if (!ticket || ticket.status === 'spam') return go('/');
        const page = await findPost(Number(read('page')) || 0);
        const place = page?.status === 'publish' ? await permalink(page) : new URL(await ticketUrl(ticket)).pathname;
        const problem = (await tooMany(address, 'support-reply', 30, 36e5)) ? 'many' : await work(ticket, read, form);
        return go(`${place}?ticket=${markOf(ticket.id)}&${problem ? `problem=${problem}` : 'said=ok'}#support`);
      };
    api.addRoute(
      'reply',
      answerTo(async (ticket, read, form) => {
        const text = read('text', 20_000);
        if (!text) return 'data';
        await addEntry(ticket, { kind: 'customer', author: ticket.name, text, files: await filesFrom(form) });
        await tellStaff((await findTicket(ticket.id))!, t('Odpowiedź klienta: {subject}', { subject: ticket.subject }, mainLanguage()));
        return '';
      }),
    );
    api.addRoute(
      'close',
      answerTo(async (ticket) => {
        await run("UPDATE {hd_tickets} SET status = 'solved', updated_at = ? WHERE id = ?", now(), ticket.id);
        await setClock(ticket, null);
        return '';
      }),
    );
    api.addRoute(
      'rate',
      answerTo(async (ticket, read) => {
        const good = read('good') === '1';
        await run('UPDATE {hd_tickets} SET rating = ? WHERE id = ?', Number(good), ticket.id);
        await noteExtra(ticket.id, { opinion: read('opinion', 1000), rated_at: now() });
        if (!good) await tellStaff(ticket, t('Słaba ocena zgłoszenia: {subject}', { subject: ticket.subject }, mainLanguage()));
        return '';
      }),
    );
    /** Tells people of the staff about each other while they look at the same request. */
    api.addRoute('typing', async ({ request, user }) => {
      if (request.method !== 'POST' || !user || !can(user, 'support')) return errorResponse(404, { request });
      const form = await request.formData();
      const ticket = await findTicket(Number(form.get('ticket')));
      if (!ticket) return errorResponse(404, { request });
      const mine = api.table('typing');
      const who = { ticket: ticket.id, user_id: user.id };
      if (!form.has('writes')) await mine.remove(who);
      else if (!(await mine.count(who))) await mine.insert({ ...who, name: user.name, at: now() });
      else await mine.update(who, { at: now() });
      const others = await mine.find({
        ticket: ticket.id,
        user_id: { '!=': user.id },
        at: { '>': new Date(Date.now() - 30_000).toISOString() },
      });
      const fresh = await count(
        'SELECT COUNT(*) FROM {hd_messages} WHERE ticket_id = ? AND id > ?',
        ticket.id,
        Number(form.get('last')) || 0,
      );
      return Response.json(
        {
          text: [
            others.length ? t('Właśnie odpowiada: {names}.', { names: [...new Set(others.map((one) => one.name))].join(', ') }) : '',
            fresh ? t('W tej rozmowie jest nowa wiadomość. Odśwież stronę, zanim odpiszesz.') : '',
          ]
            .filter(Boolean)
            .join(' '),
        },
        { headers: { 'cache-control': 'private, no-store' } },
      );
    });
    api.addRoute('file', async ({ request, url, user }) => {
      const row = await get('SELECT * FROM {hd_messages} WHERE id = ?', Number(url.searchParams.get('message')));
      const entry = row ? entryOf(row) : null;
      const ticket = await ticketBy(url.searchParams.get('ticket') ?? '');
      const allowed = entry && (can(user, 'support') || (ticket?.id === entry.ticket_id && entry.kind !== 'note'));
      const kept = allowed ? entry.files[Number(url.searchParams.get('at'))] : undefined;
      const bytes = kept ? readKept(kept.file) : null;
      if (!kept || !bytes) return errorResponse(404, { request });
      return new Response(new Uint8Array(bytes), {
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(kept.name)}`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
          'x-robots-tag': 'noindex',
        },
      });
    });

    /* Articles */
    api.addRoute('suggest', async ({ url }) =>
      withLanguage(
        isLanguage(url.searchParams.get('language') ?? '') ? url.searchParams.get('language')! : mainLanguage(),
        true,
        async () =>
          Response.json({ items: await suggest(url.searchParams.get('q') ?? '') }, { headers: { 'cache-control': 'public, max-age=60' } }),
      ),
    );
    api.addRoute('vote', async ({ request, address }) => {
      const form = request.method === 'POST' ? await request.formData() : new FormData();
      const post = await findPost(Number(form.get('post')) || 0);
      if (post?.type !== ARTICLE || post.status !== 'publish' || post.password) return go('/');
      const good = form.get('good') === '1' ? 1 : 0;
      const [visitor, comment] = [
        visitorKey(`vote:${post.id}`, address),
        String(form.get('comment') ?? '')
          .trim()
          .slice(0, 1000),
      ];
      if (!(await tooMany(address, 'support-vote', 40, 36e5))) {
        const add = async (): Promise<number> =>
          (
            await run(
              "UPDATE {hd_votes} SET good = ?, comment = CASE WHEN ? = '' THEN comment ELSE ? END, created_at = ? WHERE post_id = ? AND visitor = ?",
              good,
              comment,
              comment,
              now(),
              post.id,
              visitor,
            )
          ).changes;
        if (!(await add())) await insert('hd_votes', { post_id: post.id, visitor, good, comment, created_at: now() }).catch(add);
      }
      return go(`${await permalink(post)}?voted=${good ? 'yes' : 'no'}#hd-vote`);
    });
    api.addRoute('ask', async ({ request, address }) => {
      const form = request.method === 'POST' ? await request.formData() : new FormData();
      const read = reader(form);
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      return withLanguage(code, true, async () => {
        const say = async (text: string, sources: { title: string; url: string }[] = [], status = 200): Promise<Response> =>
          (request.headers.get('accept') ?? '').includes('json')
            ? Response.json({ text, sources, more: t('Źródła:') }, { status, headers: { 'cache-control': 'no-store' } })
            : new Response(`${text}\n\n${sources.map((source) => `${source.title}: ${siteUrl(source.url)}`).join('\n')}\n`, {
                status,
                headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
              });
        if (!api.settings().assistant || request.method !== 'POST') return errorResponse(404, { request });
        const question = read('question', 500);
        if (judge('support-ask', read) !== 'human')
          return say(t('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.'), [], 422);
        const none = async (): Promise<Response> =>
          say(t('Nie ma o tym w artykułach. Napisz do nas, a odpowiemy.'), [{ title: t('Napisz do nas'), url: await pathOf() }]);
        const today = await count(
          "SELECT COUNT(*) FROM {plugin_records} WHERE plugin = 'support' AND kind = 'asked' AND created_at > ?",
          new Date(Date.now() - 864e5).toISOString(),
        );
        if ((await tooMany(address, 'support-ask', 10, 36e5)) || today >= (Number(api.settings().assistant_day) || 200))
          return say(
            t('Asystent odpoczywa. Zajrzyj do artykułów albo napisz do nas.'),
            [{ title: t('Napisz do nas'), url: await pathOf() }],
            429,
          );
        await api.records.add('asked', {});
        try {
          const found = question.length > 4 ? await answer(question) : null;
          return found ? say(found.text, found.sources) : none();
        } catch (error) {
          console.error('[support]', (error as Error).message);
          return say(
            t('Asystent odpoczywa. Zajrzyj do artykułów albo napisz do nas.'),
            [{ title: t('Napisz do nas'), url: await pathOf() }],
            503,
          );
        }
      });
    });

    api.addRoute('changes', async () => {
      const items = await Promise.all(
        (
          await all<Post>(
            "SELECT * FROM {posts} WHERE type = ? AND status = 'publish' AND password IS NULL ORDER BY published_at DESC LIMIT 30",
            CHANGE,
          )
        ).map(async (post) => {
          const fields = await meta(post.id);
          const url = escapeHtml(siteUrl(await permalink(post)));
          return `<item><title>${escapeHtml([fields.hd_version, post.title].filter(Boolean).join(': '))}</title><link>${url}</link><guid>${url}</guid><pubDate>${new Date(post.published_at ?? post.created_at).toUTCString()}</pubDate><description>${escapeHtml(changeHtml(fields) || post.excerpt)}</description></item>`;
        }),
      );
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${escapeHtml(`${option('site_title')}: ${t('Zmiany produktu')}`)}</title><link>${escapeHtml(siteUrl('/'))}</link><description></description>${items.join('')}</channel></rss>`,
        { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=600' } },
      );
    });

    /* Work in the background */
    api
      .schedule('mailbox', 'Zgłoszenia ze skrzynki e-mail', async () => {
        const done = await readMailbox();
        api.notice(null);
        return done.opened + done.added;
      })
      .everyMinutes(5)
      .when(hasMailbox);
    api
      .schedule('services', 'Sprawdzanie usług', async () => {
        const services = servicesOf().filter((service) => /^https?:\/\//.test(service.url));
        await Promise.all(
          services.map(async (service) => {
            const good = await requestOutside(service.url, {
              signal: AbortSignal.timeout(20_000),
              limit: 5 * 1048576,
              headers: { 'User-Agent': 'Pressa status' },
            }).then(
              (answer_) => answer_.status < 500,
              () => false,
            );
            // One failed question may be a slip of the network, and two in a row are not.
            const { before, after } = await noteCheck(service.name, good);
            if (before < 2 && after >= 2) await tellOutage(api, service.name, true);
            else if (before >= 2 && good) await tellOutage(api, service.name, false);
          }),
        );
        return services.length;
      })
      .everyMinutes(5)
      .when(() => servicesOf().some((service) => service.url));
    api
      .schedule('close', 'Zamykanie zgłoszeń bez odpowiedzi klienta', () => closeOld(Number(api.settings().close_days ?? 14)))
      .dailyAt('04:05');
    api
      .schedule('late', 'Terminy odpowiedzi na zgłoszenia', () => tellLate())
      .everyMinutes(10)
      .when(() => ['answer_hours', 'answer_urgent', 'answer_critical'].some((name) => Number(api.settings()[name]) > 0));
    api.schedule('held', 'Powiadomienie o zatrzymanych zgłoszeniach', () => tellHeld()).dailyAt('08:00');
    api
      .schedule('tidy', 'Porządki w zgłoszeniach', async () => {
        await run('DELETE FROM {x_support_typing} WHERE at < ?', new Date(Date.now() - 36e5).toISOString());
        await tidyWatchers();
        await sweepFiles();
        await api.records.prune('try', new Date(Date.now() - 864e5).toISOString());
        await api.records.prune('asked', new Date(Date.now() - 2 * 864e5).toISOString());
        await run('DELETE FROM {hd_checks} WHERE day < ?', new Date(Date.now() - 100 * 864e5).toISOString().slice(0, 10));
        return pruneSpam();
      })
      .dailyAt('04:10');

    api.addFilter('personal.export', async (data, email) => ({
      ...data,
      outage_notices: await all('SELECT email, confirmed_at, created_at FROM {x_support_watchers} WHERE email = ?', email.toLowerCase()),
      tickets: await Promise.all(
        (await all<Ticket>('SELECT * FROM {hd_tickets} WHERE email = ?', email)).map(async (ticket) => ({
          number: ticket.id,
          subject: ticket.subject,
          name: ticket.name,
          status: ticket.status,
          created_at: ticket.created_at,
          messages: await all(
            "SELECT author, kind, text, created_at FROM {hd_messages} WHERE ticket_id = ? AND kind <> 'note' ORDER BY id",
            ticket.id,
          ),
        })),
      ),
    }));
    api.addAction('personal.erase', async (email, removed) => {
      const rows = await all('SELECT id FROM {hd_tickets} WHERE email = ?', email);
      for (const row of rows) await dropTicket(row.id);
      removed(rows.length + (await run('DELETE FROM {x_support_watchers} WHERE email = ?', email.toLowerCase())).changes);
    });
    api.addStrings(() => [...topicsOf(), ...servicesOf().map((service) => service.name)]);
    addScreens(api);
  },
} satisfies Plugin;
