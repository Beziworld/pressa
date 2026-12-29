import { createHash } from 'node:crypto';
import { judge, visitorKey } from '@/core/antispam';
import { csvLine } from '@/core/csv';
import { all, get, insert, now, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { isLanguage, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import type { Plugin, RequestContext } from '@/core/plugins';
import { formatDate, meta, permalink } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { today } from '../shop/catalog';
import { EVERY, type Every } from '../shop/custom';
import { isNip, toCents } from '../shop/money';
import type { Order } from '../shop/orders';
import { addScreens } from './admin';
import { underTypes } from '../shared/entry';
import css from './giving.css?raw';
import {
  askShifts,
  CAMPAIGN,
  confirmShifts,
  findGift,
  findMember,
  findPlan,
  giftOf,
  markOf,
  minutesOf,
  owes,
  readMark,
  sumsOf,
  type Gift,
  type Helper,
  type Honour,
  type Member,
  type Shift,
  type Signup,
} from './model';
import {
  changePlan,
  follow,
  give,
  leastOf,
  MOST,
  payAgain,
  planUrl,
  renewPlans,
  sendCards,
  sendYears,
  titleOf,
  type PlanWish,
} from './money';
import {
  campaignHtml,
  answerHtml,
  donorsHtml,
  formHtml,
  listHtml,
  memberHtml,
  postOf,
  progressHtml,
  reportHtml,
  shiftsHtml,
  taxHtml,
} from './pages';
import { dropStatements } from './bank';
import { addQuietRoute, LETTER_TABLES } from '../shared/letters';
import { letters, quiet } from './mailing';
import { giftPaper, helperPaper, yearPaper } from './paper';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const go = (to: string): Response => new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store' } });
const pdf = (body: Buffer, name: string): Response =>
  new Response(new Uint8Array(body), {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${name}.pdf"`,
      'cache-control': 'private, no-store',
      'x-robots-tag': 'noindex',
    },
  });

export default {
  slug: 'giving',
  name: 'Darowizny',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Zbiórki, wpłaty jednorazowe i cykliczne bez prowizji, potwierdzenia, wolontariat, składki i rozliczenie. Płatności przyjmuje wtyczka Sklep.',
  needs: { mail: true, schedule: true },
  tables: LETTER_TABLES,
  settings: [
    {
      title: 'Organizacja',
      help: 'Te dane trafią na potwierdzenia. Bez nazwy potwierdzeń nie wystawiamy.',
      fields: [
        { name: 'name', label: 'Pełna nazwa', type: 'text' },
        { name: 'address', label: 'Adres', type: 'textarea' },
        { name: 'krs', label: 'Numer KRS', type: 'text', placeholder: '0000123456', pattern: '9999999999' },
        { name: 'nip', label: 'NIP', type: 'text' },
        { name: 'regon', label: 'REGON', type: 'text' },
        { name: 'bank', label: 'Rachunek bankowy', type: 'text' },
        { name: 'opp', label: 'Mamy status organizacji pożytku publicznego', type: 'toggle' },
        { name: 'signer', label: 'Kto podpisuje', type: 'text', placeholder: 'Anna Nowak, prezeska' },
      ],
    },
    {
      title: 'Wpłaty',
      fields: [
        { name: 'amounts', label: 'Proponowane kwoty (zł)', type: 'text', default: '20, 50, 100, 200' },
        { name: 'least', label: 'Najmniejsza wpłata (zł)', type: 'text', default: '5' },
        { name: 'regular', label: 'Przyjmuj cykliczne wpłaty', type: 'toggle', default: true },
        {
          name: 'every',
          label: 'Jak często',
          type: 'checkbox',
          options: EVERY,
          default: ['m1', 'y1'],
          when: { field: 'regular', is: ['1'] },
        },
        { name: 'thanks', label: 'Podziękowanie', type: 'textarea', help: 'Pójdzie w wiadomości po wpłacie. Zbiórka może mieć własne.' },
        { name: 'yearly', label: 'W styczniu wysyłaj zestawienie wpłat z poprzedniego roku', type: 'toggle', default: true },
      ],
    },
    {
      title: 'Dane osobowe',
      fields: [
        { name: 'privacy', label: 'Informacja pod formularzem', type: 'textarea', help: 'Kto przetwarza dane, po co i jak długo.' },
        {
          name: 'contact',
          label: 'Zgoda na kontakt',
          type: 'textarea',
          placeholder: 'Chcę dostawać wiadomości o tym, co robicie.',
          help: 'Pusta: nie pytamy.',
        },
        {
          name: 'years',
          label: 'Po ilu latach usuwać nazwiska',
          type: 'number',
          default: 6,
          min: 1,
          max: 50,
          help: 'Kwoty zostają. Dokumenty księgowe trzyma się co najmniej 5 lat.',
        },
      ],
    },
    {
      title: 'Członkowie',
      fields: [
        { name: 'join', label: 'Przyjmuj deklaracje przez stronę', type: 'toggle' },
        { name: 'notify', label: 'Powiadomienia dla Ciebie', type: 'email', help: 'Puste: adres administratora.' },
      ],
    },
  ],
  register(api) {
    api.addType({
      name: CAMPAIGN,
      label: t('Zbiórki'),
      singular: t('Zbiórka'),
      slug: 'zbiorki',
      archive: true,
      supports: ['editor', 'excerpt', 'thumbnail', 'revisions'],
      taxonomies: [],
    });
    api.addCapability({
      name: 'giving',
      label: 'Darowizny',
      help: 'Wpłaty, dane darczyńców, wolontariusze, składki i rozliczenie zbiórek.',
    });
    api.addPostFields(
      'Zbiórka',
      [
        { name: 'gv_goal', label: 'Cel (zł)', type: 'text', help: 'Pusty: zbieramy bez celu.' },
        { name: 'gv_until', label: 'Zbieramy do', type: 'date', help: 'Pusta data: bez końca.' },
        { name: 'gv_stop', label: 'Zakończ, gdy uzbieramy całość', type: 'toggle' },
        { name: 'gv_start', label: 'Zebrane wcześniej (zł)', type: 'text' },
        { name: 'gv_amounts', label: 'Proponowane kwoty (zł)', type: 'text', help: 'Puste: z ustawień.' },
        { name: 'gv_least', label: 'Najmniejsza wpłata (zł)', type: 'text', help: 'Pusta: z ustawień.' },
        { name: 'gv_thanks', label: 'Podziękowanie', type: 'textarea', help: 'Puste: z ustawień.' },
        {
          name: 'gv_number',
          label: 'Numer zbiórki publicznej',
          type: 'text',
          help: 'Potrzebny, gdy zbierasz też gotówkę w miejscach publicznych.',
        },
        { name: 'gv_donors', label: 'Pokaż, kto pomógł', type: 'toggle', default: true, help: 'Tylko osoby, które się na to zgodziły.' },
        { name: 'gv_report', label: 'Pokaż rozliczenie', type: 'toggle' },
      ],
      { types: [CAMPAIGN] },
    );
    api.addFilter('head', (html) => `${html}<style>${css}</style>`);
    api.addFilter(
      'content',
      async (html, post) => {
        const visit = currentVisit();
        if (
          post?.type !== CAMPAIGN ||
          !visit ||
          post.password ||
          decodeURI(new URL(siteUrl(await permalink(post))).pathname) !== decodeURI(visit.url.pathname)
        )
          return html;
        return `${html}${await campaignHtml(post)}`;
      },
      50,
    );
    // The sum changes without a change of the text, and forms have marks that grow old, so pages with them are made anew.
    const shown = new Set<string>();
    const personal = <T>(value: T): T => {
      const visit = currentVisit();
      if (visit) shown.add(visit.url.pathname);
      return value;
    };
    api.addFilter('cache.page', async (keep, url) => {
      if (!keep || shown.has(url.pathname) || underTypes(url, ['zbiorki'])) return false;
      const slug = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? '');
      const front = option<number>('front_page', 0);
      return !(await get(
        `SELECT 1 AS found FROM {posts} WHERE ${slug ? 'slug = ?' : 'id = ?'} AND content LIKE '%data-block="giving-%'`,
        slug || front || 0,
      ));
    });

    const which = { name: 'campaign', label: 'Zbiórka', type: 'post' as const, postType: CAMPAIGN, help: 'Pusta: cele statutowe.' };
    api.addBlock({
      name: 'giving-form',
      label: 'Formularz wpłaty',
      icon: 'star',
      category: 'dynamic',
      description: 'Wpłata na zbiórkę albo na cele statutowe.',
      keywords: 'darowizna wsparcie pomoc fundacja',
      fields: [which],
      render: async ({ campaign }, post) => {
        const found = await postOf(campaign);
        const answer = await answerHtml();
        return personal(
          `<section class="gv" id="giving">${found ? await progressHtml(found, await meta(found.id)) : ''}${answer || (await formHtml(found, post ?? null))}</section>`,
        );
      },
    });
    api.addBlock({
      name: 'giving-list',
      label: 'Zbiórki',
      icon: 'grid',
      category: 'dynamic',
      description: 'Karty zbiórek z paskiem postępu.',
      keywords: 'darowizny lista cele',
      fields: [{ name: 'count', label: 'Ile', type: 'number', default: 6, min: 1, max: 60 }],
      render: async ({ count }) => personal(await listHtml(Number(count) || 6)),
    });
    api.addBlock({
      name: 'giving-donors',
      label: 'Kto pomógł',
      icon: 'users',
      category: 'dynamic',
      description: 'Osoby, które zgodziły się na pokazanie imienia.',
      keywords: 'darczyńcy podziękowania',
      fields: [which, { name: 'count', label: 'Ile', type: 'number', default: 12, min: 1, max: 100 }],
      render: async ({ campaign, count }) => personal(await donorsHtml(Number(campaign) || null, Number(count) || 12)),
    });
    api.addBlock({
      name: 'giving-report',
      label: 'Rozliczenie',
      icon: 'gauge',
      category: 'dynamic',
      description: 'Ile wpłynęło i na co poszło. Dane bierzemy z panelu.',
      keywords: 'sprawozdanie wydatki przejrzystość',
      fields: [which, { name: 'year', label: 'Rok', type: 'text', placeholder: '2026', help: 'Pusty: od początku.' }],
      render: async ({ campaign, year }) =>
        personal(await reportHtml(Number(campaign) || null, /^\d{4}$/.test(String(year ?? '')) ? String(year) : '')),
    });
    api.addBlock({
      name: 'giving-tax',
      label: '1,5% podatku',
      icon: 'percent',
      category: 'dynamic',
      description: 'Numer KRS i krótka instrukcja.',
      keywords: 'krs opp pit podatek',
      fields: [{ name: 'aim', label: 'Cel szczegółowy', type: 'text' }],
      render: ({ aim }) => taxHtml(String(aim ?? '')),
    });
    api.addBlock({
      name: 'giving-shifts',
      label: 'Dyżury wolontariuszy',
      icon: 'calendar',
      category: 'dynamic',
      description: 'Lista dyżurów z zapisami.',
      keywords: 'wolontariat pomoc zapisy',
      fields: [which],
      render: async ({ campaign }, post) => personal(await shiftsHtml(post ?? null, Number(campaign) || null)),
    });
    api.addBlock({
      name: 'giving-member',
      label: 'Składki członkowskie',
      icon: 'user',
      category: 'dynamic',
      description: 'Tu członek sprawdzi i zapłaci składkę.',
      keywords: 'stowarzyszenie członkostwo deklaracja',
      fields: [],
      render: async (_, post) => personal(await memberHtml(post ?? null)),
    });

    /* Forms */
    const reader =
      (form: FormData) =>
      (name: string, most = 200): string => {
        const value = form.get(name);
        return typeof value === 'string' ? value.trim().slice(0, most) : '';
      };
    /** What every form needs: a person, not too many attempts, the page to come back to and its language. */
    async function opened(
      context: RequestContext,
      purpose: string,
      work: (read: ReturnType<typeof reader>, form: FormData, back: (query: string) => Response) => Promise<Response>,
    ): Promise<Response> {
      if (context.request.method !== 'POST') return go('/');
      const form = await context.request.formData();
      const read = reader(form);
      const page = await postOf(read('page', 12));
      const place = page ? await permalink(page) : '/';
      const back = (query: string): Response => go(`${place}?${query}#giving`);
      return withLanguage(isLanguage(read('language')) ? read('language') : mainLanguage(), true, async () => {
        const name = { giving: 'give', 'giving-help': 'help', 'giving-member': 'member', 'giving-fee': 'member' }[purpose];
        if (judge(purpose, read) !== 'human') return back(`problem=${name}-slow`);
        const visitor = visitorKey('giving', context.address);
        if ((await api.records.count('try', { ref: visitor, since: new Date(Date.now() - 6e5).toISOString() })) >= 15)
          return back(`problem=${name}-many`);
        await api.records.add('try', {}, visitor);
        return work(read, form, back);
      });
    }
    /** One wish for one press of the button, also when somebody presses it twice. */
    const keyOf = (...parts: (string | number)[]): string =>
      createHash('sha256')
        .update([...parts, Math.floor(Date.now() / 12e4)].join('|'))
        .digest('hex')
        .slice(0, 40);
    api.addRoute('give', (context) =>
      opened(context, 'giving', async (read, _, back) => {
        const [name, email] = [read('name'), read('email').toLowerCase()];
        const nip = read('nip').replace(/[\s-]/g, '');
        if (!name || !EMAIL.test(email) || (nip && !isNip(nip))) return back('problem=give-data');
        const post = Number(read('post')) ? await postOf(read('post')) : null;
        if (Number(read('post')) && post?.type !== CAMPAIGN) return errorResponse(404, { request: context.request });
        const fields = post ? await meta(post.id) : {};
        if (post && (await sumsOf(post.id, fields)).ended) return back('problem=give-over');
        // An amount somebody has written wins over a chosen one.
        const amount = toCents(read('own', 14) || read('amount', 14)) ?? 0;
        if (amount < leastOf(fields) || amount > MOST) return back('problem=give-amount');
        const kind = read('honour', 10);
        const to = read('honour_to').toLowerCase();
        if (['name', 'memory'].includes(kind) && (!read('honour_who') || (to && !EMAIL.test(to)))) return back('problem=give-honour');
        const honour: Honour | undefined =
          kind === 'name' || kind === 'memory'
            ? {
                kind,
                who: read('honour_who'),
                to,
                text: read('honour_text', 500).replace(/https?:\/\/\S+|www\.\S+/gi, ''),
                day: /^\d{4}-\d\d-\d\d$/.test(read('honour_day')) ? read('honour_day') : '',
              }
            : undefined;
        const every = Object.hasOwn(EVERY, read('every', 5)) && api.settings().regular !== false ? (read('every', 5) as Every) : '';
        try {
          return go(
            await give({
              key: keyOf(visitorKey('giving', context.address), email, amount, post?.id ?? 0, every, honour?.who ?? ''),
              post: post?.id ?? null,
              amount,
              way: read('payment', 60),
              every,
              name,
              email,
              shown: read('show') ? name : '',
              message: read('message'),
              data: {
                language: isLanguage(read('language')) ? read('language') : mainLanguage(),
                street: read('street'),
                postcode: read('postcode', 20),
                city: read('city'),
                nip,
                ...(honour ? { honour } : {}),
                contact: !!read('contact'),
                page: Number(read('page')) || post?.id || 0,
              },
            }),
          );
        } catch (error) {
          console.error('[giving]', (error as Error).message);
          return back(`problem=give-${/płatności/.test((error as Error).message) ? 'pay' : 'other'}`);
        }
      }),
    );
    api.addRoute('pay', async ({ request }) => {
      const gift =
        request.method === 'POST' ? await findGift(Number(readMark('gift', String((await request.formData()).get('gift') ?? '')))) : null;
      if (!gift) return go('/');
      try {
        return go(await payAgain(gift));
      } catch {
        return go(`${siteUrl('/')}?gift=${markOf('gift', gift.id)}`);
      }
    });
    api.addRoute('plan', async ({ request }) => {
      const form = request.method === 'POST' ? await request.formData() : new FormData();
      const plan = await findPlan(Number(readMark('plan', String(form.get('plan') ?? ''))));
      if (!plan) return go('/');
      const url = (await planUrl(plan)).replace(/#.*$/, '');
      const wish = (['pause', 'resume', 'end', 'amount'] as PlanWish[]).find((one) => one === form.get('wish'));
      try {
        if (wish) await changePlan(plan, wish, toCents(String(form.get('amount') ?? '')) ?? 0);
        return go(`${url}&said=plan-saved#giving`);
      } catch {
        return go(`${url}&problem=plan-amount#giving`);
      }
    });
    api.addRoute('paper', async ({ request, url }) => {
      const gift = await findGift(Number(readMark('gift', url.searchParams.get('gift') ?? '')));
      if (gift?.status !== 'paid' || !api.settings().name) return errorResponse(404, { request });
      return withLanguage(mainLanguage(), true, async () =>
        pdf(await giftPaper(gift, await titleOf(gift)), `darowizna-${gift.receipt!.replace('/', '-')}`),
      );
    });
    api.addRoute('year', async ({ request, url }) => {
      const [year, email = ''] = readMark('year', url.searchParams.get('of') ?? '').split('|');
      const gifts = email
        ? (
            await all(
              "SELECT * FROM {gv_gifts} WHERE status = 'paid' AND kind = 'gift' AND email = ? AND year = ? ORDER BY paid_on, id",
              email,
              Number(year),
            )
          ).map(giftOf)
        : [];
      if (!gifts.length || !api.settings().name) return errorResponse(404, { request });
      return withLanguage(mainLanguage(), true, async () =>
        pdf(
          await yearPaper(
            gifts,
            new Map(await Promise.all(gifts.map(async (gift): Promise<[number, string]> => [gift.id, await titleOf(gift)]))),
            year,
          ),
          `darowizny-${year}`,
        ),
      );
    });
    addQuietRoute(api, (mark) => readMark('quiet', mark), quiet, {
      text: 'Cofniesz zgodę na wiadomości o tym, co robimy. Potwierdzenia wpłat nadal będą przychodzić.',
      notice: 'Zgoda na wiadomości jest cofnięta. Potwierdzenia wpłat nadal będą przychodzić.',
      button: 'Cofnij zgodę',
    });
    api.addRoute('csv', async ({ request, url, user }) => {
      if (!can(user, 'giving')) return errorResponse(404, { request });
      const asked = url.searchParams.get('year') ?? '';
      const year = asked === 'all' || /^\d{4}$/.test(asked) ? asked : today().slice(0, 4);
      const gifts = (
        year === 'all'
          ? await all('SELECT * FROM {gv_gifts} WHERE year IS NOT NULL ORDER BY year, number')
          : await all('SELECT * FROM {gv_gifts} WHERE year = ? ORDER BY number', Number(year))
      ).map(giftOf);
      const titles = new Map<number, string>();
      for (const gift of gifts)
        if (!titles.has(gift.post_id ?? 0) || gift.kind === 'fee')
          titles.set(gift.kind === 'fee' ? -1 : (gift.post_id ?? 0), await titleOf(gift));
      const line = async (gift: Gift): Promise<string> =>
        csvLine([
          gift.receipt ?? '',
          gift.paid_on ?? '',
          gift.status,
          (gift.amount / 100).toFixed(2).replace('.', ','),
          titles.get(gift.kind === 'fee' ? -1 : (gift.post_id ?? 0)) ?? '',
          gift.name,
          gift.email,
          gift.data.street,
          gift.data.postcode,
          gift.data.city,
          gift.data.nip,
          gift.way,
        ]);
      return new Response(
        `\uFEFF${csvLine([t('Numer'), t('Data'), t('Stan'), t('Kwota'), t('Na co'), t('Imię i nazwisko'), 'E-mail', t('Ulica i numer'), t('Kod pocztowy'), t('Miejscowość'), 'NIP', t('Sposób wpłaty')])}${(await Promise.all(gifts.map(line))).join('')}`,
        {
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': `attachment; filename="wplaty-${year}.csv"`,
            'cache-control': 'private, no-store',
          },
        },
      );
    });

    /* Volunteers */
    const helperUrl = async (helper: Pick<Helper, 'id'>, page: string): Promise<string> =>
      `${siteUrl(page)}?helper=${markOf('helper', helper.id)}#giving`;
    const write = (to: string, subject: string, html: string): Promise<unknown> =>
      sendMail({ to, subject, html }).catch((error) => console.error('[giving]', error.message));
    const link = (url: string, words: string): string => `<p><a href="${escapeHtml(url)}">${escapeHtml(words)}</a></p>`;
    const shiftText = (shift: Shift): string =>
      escapeHtml(
        `${t(shift.title)}, ${formatDate(shift.start_at, { dateStyle: 'long', timeStyle: 'short' })}${shift.place ? `, ${t(shift.place)}` : ''}`,
      );
    const tellHelper = async (helper: Helper, _: 'gone', shift: Shift): Promise<void> => {
      await withLanguage(mainLanguage(), true, () =>
        write(
          helper.email,
          t('Dyżur odwołany'),
          `<p>${escapeHtml(t('Ten dyżur się nie odbędzie:'))}<br>${shiftText(shift)}</p><p>${escapeHtml(t('Dziękujemy za gotowość do pomocy.'))}</p>`,
        ),
      );
    };
    api.addRoute('help', (context) =>
      opened(context, 'giving-help', async (read, form, back) => {
        const [name, email] = [read('name'), read('email').toLowerCase()];
        if (!name || !EMAIL.test(email)) return back('problem=help-data');
        const chosen = form.getAll('shift').map(Number).filter(Boolean).slice(0, 50);
        const shifts = chosen.length
          ? await all<Shift>(
              `SELECT * FROM {gv_shifts} WHERE start_at > ? AND id IN (${chosen.map(() => '?').join(', ')}) ORDER BY start_at`,
              now(),
              ...chosen,
            )
          : [];
        if (!shifts.length) return back('problem=help-shift');
        const helper = await askShifts(
          { name, email, phone: read('phone', 40) },
          shifts.map((shift) => shift.id),
        );
        const page = await postOf(read('page', 12));
        const url = siteUrl(`/pressa/giving/yes?helper=${markOf('helper', helper.id)}&page=${page?.id ?? 0}`);
        await write(
          email,
          t('Potwierdź swój dyżur'),
          `<p>${escapeHtml(t('Dziękujemy za zgłoszenie. Potwierdź, że przyjdziesz:'))}</p><ul>${shifts.map((shift) => `<li>${shiftText(shift)}</li>`).join('')}</ul>${link(url, t('Potwierdzam'))}<p>${escapeHtml(t('Jeśli to nie Ty, zignoruj tę wiadomość.'))}</p>`,
        );
        return back('said=help-letter');
      }),
    );
    api.addRoute('yes', async ({ url }) => {
      const id = Number(readMark('helper', url.searchParams.get('helper') ?? ''));
      const page = await postOf(url.searchParams.get('page'));
      if (!id) return go('/');
      await confirmShifts(id);
      return go(await helperUrl({ id }, page ? await permalink(page) : '/'));
    });
    api.addRoute('leave', async ({ request }) => {
      const form = request.method === 'POST' ? await request.formData() : new FormData();
      const id = Number(readMark('helper', String(form.get('helper') ?? '')));
      const at = request.headers.get('referer');
      if (id)
        await run(
          "UPDATE {gv_signups} SET status = 'no' WHERE id = ? AND helper_id = ? AND status = 'yes'",
          Number(form.get('signup')),
          id,
        );
      return go(id ? await helperUrl({ id }, at && URL.canParse(at) ? new URL(at).pathname : '/') : '/');
    });
    api.addRoute('hours', async ({ request, url }) => {
      const id = Number(readMark('helper', url.searchParams.get('helper') ?? ''));
      const helper = id ? await get<Helper>('SELECT * FROM {gv_helpers} WHERE id = ?', id) : undefined;
      const rows = helper
        ? await all<{ title: string; start_at: string; minutes: number }>(
            "SELECT s.title, s.start_at, g.minutes FROM {gv_signups} g JOIN {gv_shifts} s ON s.id = g.shift_id WHERE g.helper_id = ? AND g.status = 'done' ORDER BY s.start_at",
            id,
          )
        : [];
      if (!helper || !rows.length || !api.settings().name) return errorResponse(404, { request });
      return withLanguage(mainLanguage(), true, async () => pdf(await helperPaper(helper.name, await minutesOf(id), rows), 'wolontariat'));
    });

    /* Members */
    const memberPage = async (): Promise<string> => {
      const post = (
        await get(`SELECT id FROM {posts} WHERE status = 'publish' AND content LIKE '%data-block="giving-member"%' ORDER BY id LIMIT 1`)
      )?.id;
      const found = await postOf(post);
      return found ? permalink(found) : '/';
    };
    const memberUrl = async (member: Member): Promise<string> =>
      `${siteUrl(await memberPage())}?member=${markOf('member', member.id)}#giving`;
    api.addRoute('member', (context) =>
      opened(context, 'giving-member', async (read, _, back) => {
        const [name, email] = [read('name'), read('email').toLowerCase()];
        const member = await get<Member>('SELECT * FROM {gv_members} WHERE email = ?', email);
        if (read('wish', 10) === 'join' && api.settings().join) {
          if (!name || !EMAIL.test(email)) return back('problem=member-data');
          if (!member) {
            await insert('gv_members', {
              number: '',
              name,
              email,
              status: 'new',
              fee: 0,
              every: 'y1',
              since: today(),
              paid_until: null,
              told_on: '',
              note: read('note', 1000),
              created_at: now(),
              updated_at: now(),
            }).catch(() => undefined);
            const to = api.settings().notify || option('admin_email');
            if (to)
              await withLanguage(mainLanguage(), true, () =>
                write(
                  to,
                  t('Nowa deklaracja członkowska: {name}', { name }),
                  link(siteUrl('/admin/x/giving/members?status=new'), t('Otwórz w panelu')),
                ),
              );
          }
          return back('said=member-joined');
        }
        // The answer is the same whether the address is known or not, so nobody can find out who belongs here.
        if (member && member.status === 'active')
          await write(email, t('Twoje składki'), link(await memberUrl(member), t('Zobacz i zapłać składkę')));
        return back('said=member-letter');
      }),
    );
    api.addRoute('fee', (context) =>
      opened(context, 'giving-fee', async (read) => {
        const member = await findMember(Number(readMark('member', read('member', 120))));
        if (member?.status !== 'active' || !member.fee) return go('/');
        const active = await get("SELECT 1 AS found FROM {gv_plans} WHERE member_id = ? AND status = 'active'", member.id);
        try {
          return go(
            await give({
              key: keyOf('fee', member.id, member.paid_until ?? '', read('payment', 60)),
              post: null,
              amount: member.fee,
              way: read('payment', 60),
              every: read('regular') && !active ? member.every : '',
              name: member.name,
              email: member.email,
              shown: '',
              message: '',
              member: member.id,
              data: {
                language: isLanguage(read('language')) ? read('language') : mainLanguage(),
                street: '',
                postcode: '',
                city: '',
                nip: '',
                contact: false,
                page: Number(read('page')) || 0,
              },
            }),
          );
        } catch {
          return go(`${siteUrl(await memberPage())}?member=${read('member', 120)}&problem=member-pay#giving`);
        }
      }),
    );

    const on = (name: string, work: (order: Order) => Promise<void>): void => api.addAction(name as `${string}:${string}`, work);
    on('shop:status', follow);

    /* Every day */
    api.schedule('plans', 'Cykliczne wpłaty i składki', () => renewPlans()).cron('25 6-20 * * *');
    api.schedule('cards', 'Kartki z darowizn w czyimś imieniu', sendCards).dailyAt('08:10');
    api
      .schedule('years', 'Zestawienia darowizn za poprzedni rok', () => sendYears(String(Number(today().slice(0, 4)) - 1)))
      .dailyAt('09:20')
      .when(() => today().slice(5, 7) === '01' && today().slice(8) >= '10');
    api
      .schedule('shifts', 'Przypomnienia o dyżurach i składkach', async () => {
        let sent = 0;
        await withLanguage(mainLanguage(), true, async () => {
          for (const row of await all<Signup & Shift & { signup: number; email: string }>(
            "SELECT s.*, g.id AS signup, h.email FROM {gv_signups} g JOIN {gv_shifts} s ON s.id = g.shift_id JOIN {gv_helpers} h ON h.id = g.helper_id WHERE g.status = 'yes' AND g.reminded = 0 AND s.start_at > ? AND s.start_at < ?",
            now(),
            new Date(Date.now() + 36 * 36e5).toISOString(),
          ))
            if ((await run('UPDATE {gv_signups} SET reminded = 1 WHERE id = ? AND reminded = 0', row.signup)).changes) {
              await write(row.email, t('Przypomnienie o dyżurze'), `<p>${escapeHtml(t('Do zobaczenia:'))}<br>${shiftText(row)}</p>`);
              sent++;
            }
          const soon = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
          for (const member of await all<Member>(
            "SELECT * FROM {gv_members} m WHERE m.status = 'active' AND m.fee > 0 AND COALESCE(m.paid_until, m.since) <= ? AND NOT EXISTS (SELECT 1 FROM {gv_plans} p WHERE p.member_id = m.id AND p.status = 'active')",
            soon,
          )) {
            // Once before the day and once a fortnight after it, and no more.
            const end = member.paid_until ?? member.since;
            const mark = `${end}${owes(member, new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10)) ? '+' : ''}`;
            if (!(await run('UPDATE {gv_members} SET told_on = ? WHERE id = ? AND told_on < ?', mark, member.id, mark)).changes) continue;
            await write(
              member.email,
              mark.endsWith('+') ? t('Składka czeka na wpłatę') : t('Zbliża się termin składki'),
              `<p>${escapeHtml(t('Składka jest opłacona do: {day}.', { day: formatDate(`${end}T12:00:00.000Z`, { dateStyle: 'long' }) }))}</p>${link(await memberUrl(member), t('Zapłać składkę'))}`,
            );
            sent++;
          }
        });
        return sent;
      })
      .dailyAt('08:40');
    const blank = async (where: string, ...values: string[]): Promise<number> =>
      (
        await run(
          `UPDATE {gv_gifts} SET name = '', email = '', shown = '', message = '', data = '{"language":"","street":"","postcode":"","city":"","nip":"","contact":false,"page":0}' WHERE (email <> '' OR name <> '') AND ${where}`,
          ...values,
        )
      ).changes;
    api
      .schedule('names', 'Usuwanie nazwisk ze starych wpłat', () => {
        const years = Math.max(1, Number(api.settings().years) || 6);
        return blank('created_at < ?', `${Number(today().slice(0, 4)) - years}-01-01`);
      })
      .monthlyOn(3, '04:50');
    api.schedule('letters', 'Wiadomości do darczyńców', () => letters.send()).cron('*/5 * * * *');
    api
      .schedule('tries', 'Porządki w próbach wpłat', async () => {
        const before = new Date(Date.now() - 864e5).toISOString();
        await api.records.prune('try', before);
        await dropStatements(before);
        await letters.forget();
      })
      .dailyAt('04:55');
    api.addFilter('personal.export', async (data, email) => ({
      ...data,
      gifts: await all('SELECT receipt, status, amount, name, message, paid_on, data, created_at FROM {gv_gifts} WHERE email = ?', email),
      regular_gifts: await all('SELECT status, every, amount, next_on, created_at FROM {gv_plans} WHERE email = ?', email),
      volunteer: await all(
        'SELECT h.name, h.phone, h.status, h.note, s.title, s.start_at, g.status AS shift_status, g.minutes FROM {gv_helpers} h LEFT JOIN {gv_signups} g ON g.helper_id = h.id LEFT JOIN {gv_shifts} s ON s.id = g.shift_id WHERE h.email = ?',
        email,
      ),
      member: await all('SELECT number, name, status, fee, every, since, paid_until, note FROM {gv_members} WHERE email = ?', email),
    }));
    api.addAction('personal.erase', async (email, removed) => {
      await run("UPDATE {gv_plans} SET status = 'ended', email = '' WHERE email = ?", email);
      // Papers of the last years have to stay, so a gift with a number loses only what the books do not need.
      const kept = `${Number(today().slice(0, 4)) - 6}-01-01`;
      await quiet(email);
      await letters.forget(email);
      let total = await blank("(status <> 'paid' OR created_at < ?) AND email = ?", kept, email);
      total += (await run("UPDATE {gv_gifts} SET shown = '', message = '' WHERE email = ? AND (shown <> '' OR message <> '')", email))
        .changes;
      for (const table of ['gv_helpers', 'gv_members']) total += (await run(`DELETE FROM {${table}} WHERE email = ?`, email)).changes;
      removed(total);
    });
    api.addFilter('report.rows', async (rows, { from, to }) => {
      const row = await get(
        "SELECT SUM(amount) AS total, COUNT(*) AS gifts FROM {gv_gifts} WHERE status = 'paid' AND paid_on >= ? AND paid_on <= ?",
        from,
        to,
      );
      return Number(row?.gifts)
        ? [
            ...rows,
            { group: t('Darowizny'), label: t('Wpłaty'), value: String(row!.gifts) },
            {
              group: t('Darowizny'),
              label: t('Wpłynęło'),
              value: (Number(row!.total) / 100).toLocaleString('pl', { style: 'currency', currency: 'PLN' }),
            },
          ]
        : rows;
    });
    api.addAction('post.deleted', async (post) => {
      if (post.type === CAMPAIGN) await run('UPDATE {gv_gifts} SET post_id = NULL WHERE post_id = ?', post.id);
    });
    addScreens(api, tellHelper);
  },
} satisfies Plugin;
