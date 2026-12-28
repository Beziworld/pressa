import { randomBytes } from 'node:crypto';
import { judge, trapHtml, visitorKey } from '@/core/antispam';
import { language, mainLanguage, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { mapHtml } from '@/core/listing';
import { sendMail } from '@/core/mail';
import { imageTag } from '@/core/media';
import { option } from '@/core/options';
import { isActive, type Plugin } from '@/core/plugins';
import { findPost, meta, permalink, postTerms, savePost, terms } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { gatewayOf } from '../shop/gateways';
import { money, toCents } from '../shop/money';
import { fits, orderUrl, paymentsFor, placeOrder, type Order, type Payment } from '../shop/orders';
import { pageOf } from '../shop/pages';
import { startPayment } from '../shop/payments';
import { around, dayText, describe, EMAIL, entries, facts, go, isDay, later, newDay, reader, say, styled, today } from '../shared/entry';

const COMPANY = 'company';
const GROUP = 'company_group';
const FIELDS: Field[] = [
  { name: 'dr_phone', label: 'Telefon', type: 'text' },
  { name: 'dr_mail', label: 'E-mail', type: 'email' },
  { name: 'dr_www', label: 'Strona', type: 'url' },
  { name: 'dr_hours', label: 'Godziny otwarcia', type: 'textarea' },
  { name: 'dr_nip', label: 'NIP', type: 'text' },
  { name: 'dr_place', label: 'Adres', type: 'place' },
  {
    name: 'dr_star',
    label: 'Wyróżniona do dnia',
    type: 'date',
    inner: true,
    help: 'Wpisuje się sama po zapłaceniu. Możesz ją też ustawić ręcznie.',
  },
];
const settingsOf = (): Record<string, any> => option('plugin_directory', {});
export const prices = (): { days: number; price: number }[] =>
  (Array.isArray(settingsOf().prices) ? settingsOf().prices : []).flatMap((row: any) => {
    const [days, price] = [Number(row?.days), toCents(row?.price)];
    return Number.isInteger(days) && days > 0 && days <= 3660 && price ? [{ days, price }] : [];
  });
const waysFor = async (amount: number): Promise<Payment[]> =>
  isActive('shop')
    ? (await paymentsFor(option('plugin_shop', {}), null, toCents)).filter(
        (way) => !['cod', 'credit'].includes(way.id) && fits(way, amount),
      )
    : [];
const isStarred = (values: Record<string, any>, day: string): boolean => isDay(values.dr_star) && values.dr_star >= day;
/** Adds paid days to a highlight. An order counts once, whatever the operator repeats. */
export async function extend(order: Order): Promise<void> {
  const paid = order.data.highlight;
  if (!paid || !['paid', 'packing', 'sent', 'done'].includes(order.status)) return;
  const post = await findPost(paid.post);
  if (post?.type !== COMPANY) return;
  const values = await meta(post.id);
  const done: number[] = Array.isArray(values._dr_orders) ? values._dr_orders : [];
  if (done.includes(order.id)) return;
  const day = today(option('timezone'));
  await savePost(
    {
      meta: {
        dr_star: later(isStarred(values, day) ? values.dr_star : later(day, -1), paid.days),
        _dr_orders: [...done, order.id].slice(-200),
      },
    },
    post.id,
  );
}

export default {
  slug: 'directory',
  name: 'Katalog firm',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Firmy z adresem, mapą i grupami. Wyróżnienie na liście firma opłaca sama, a płatność przyjmuje wtyczka Sklep.',
  needs: { schedule: true, mail: true },
  settings: [
    {
      title: 'Katalog firm',
      fields: [
        {
          name: 'prices',
          label: 'Cennik wyróżnienia',
          type: 'repeater',
          button: 'Dodaj okres',
          max: 12,
          help: 'Pusty: wyróżnień nie sprzedajemy.',
          fields: [
            { name: 'days', label: 'Dni', type: 'number', required: true, min: 1, max: 3660 },
            { name: 'price', label: 'Cena brutto (zł)', type: 'text', required: true },
          ],
        },
        { name: 'rate', label: 'VAT', type: 'select', default: '23', options: { 23: '23%', 8: '8%', zw: 'zw.' } },
        {
          name: 'join',
          label: 'Przyjmuj zgłoszenia firm przez stronę',
          type: 'toggle',
          help: 'Zgłoszenie czeka na przegląd. Formularz wstawisz blokiem „Dodaj firmę”.',
        },
      ],
    },
  ],
  register(api) {
    api.addType({
      name: COMPANY,
      label: t('Firmy'),
      singular: t('Firma'),
      slug: 'firmy',
      archive: true,
      supports: ['editor', 'excerpt', 'thumbnail', 'revisions'],
      taxonomies: [GROUP],
    });
    api.addTaxonomy({ name: GROUP, label: t('Branże'), singular: t('Branża'), slug: 'branza', hierarchical: true });
    api.addPostFields('Firma', FIELDS, { types: [COMPANY] });
    styled(api, '.dr-star{border:2px solid var(--accent,#2145d6);border-radius:var(--radius,8px);padding:14px}');
    newDay(api);
    api.addFilter(
      'cache.page',
      (keep, url) =>
        keep && !url.searchParams.has('problem') && !/\/firmy\/[^/]+/.test(url.pathname) && !/\/dodaj-firme/.test(url.pathname),
    );
    const day = (): string => today(option('timezone'));
    const problems = (): Record<string, string> => ({
      data: t('Uzupełnij wymagane pola i poprawny e-mail.'),
      slow: t('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.'),
      many: t('Za dużo prób naraz. Spróbuj za kilka minut.'),
      pay: t('Nie udało się rozpocząć płatności. Spróbuj ponownie.'),
      ok: t('Dziękujemy. Firma pojawi się po sprawdzeniu.'),
    });
    const note = (): string => {
      const text = problems()[currentVisit()?.url.searchParams.get('problem') ?? ''];
      return text ? `<p class="kit-note" role="alert">${escapeHtml(text)}</p>` : '';
    };
    around(api, COMPANY, async (post, values) => {
      const spot = values.dr_place as { lat?: unknown; lng?: unknown; label?: string } | undefined;
      const list = prices();
      const ways = list.length ? await waysFor(Math.max(...list.map((one) => one.price))) : [];
      const buy =
        list.length && ways.length
          ? `<details><summary>${say('To Twoja firma? Wyróżnij ją na liście')}</summary><form class="kit-form" method="post" action="/pressa/directory/star"><p>${say('Wyróżniona firma stoi na początku listy, w ramce i z oznaczeniem „Wyróżnione”.')}</p>${isStarred(values, day()) ? `<p>${say('Wyróżnienie trwa do {date}. Nowe dni dopiszemy na końcu.', { date: dayText(values.dr_star) })}</p>` : ''}<fieldset><legend>${say('Na jak długo')}</legend>${list.map((one, index) => `<label class="kit-tick"><input type="radio" name="days" value="${one.days}"${index ? '' : ' checked'}>${say('Dni: {count}', { count: one.days })}, ${escapeHtml(money(one.price, 'PLN', language()))}</label>`).join('')}</fieldset><div class="kit-two"><label>${say('Imię i nazwisko')}<input name="name" required maxlength="200" autocomplete="name"></label><label>${say('E-mail')}<input name="email" type="email" required maxlength="200" autocomplete="email"></label><label>${say('NIP do faktury')}<input name="nip" maxlength="20"></label></div><fieldset><legend>${say('Płatność')}</legend>${ways.map((way, index) => `<label class="kit-tick"><input type="radio" name="way" value="${escapeHtml(way.id)}"${index ? '' : ' checked'}>${escapeHtml(way.name)}</label>`).join('')}</fieldset>${trapHtml('directory')}<input type="hidden" name="post" value="${post.id}"><input type="hidden" name="key" value="${randomBytes(18).toString('base64url')}"><button>${say('Zapłać i wyróżnij')}</button></form></details>`
          : '';
      return {
        before: `${note()}${await facts(
          FIELDS.filter((field) => field.name !== 'dr_place'),
          values,
        )}`,
        after: `${spot?.lat && spot.lng ? mapHtml({ points: [{ at: [Number(spot.lat), Number(spot.lng)], title: spot.label || post.title }] }) : ''}${buy}`,
      };
    });
    describe(api, COMPANY, (post, values, url, image) => ({
      '@type': 'LocalBusiness',
      name: post.title,
      url,
      description: post.excerpt || undefined,
      telephone: values.dr_phone || undefined,
      email: values.dr_mail || undefined,
      sameAs: values.dr_www || undefined,
      ...(image ? { image } : {}),
      ...(values.dr_place?.label ? { address: values.dr_place.label } : {}),
      ...(values.dr_place?.lat
        ? { geo: { '@type': 'GeoCoordinates', latitude: Number(values.dr_place.lat), longitude: Number(values.dr_place.lng) } }
        : {}),
    }));
    api.addBlock({
      name: 'directory-list',
      label: 'Katalog firm',
      icon: 'pages',
      category: 'dynamic',
      description: 'Firmy z wyróżnionymi na początku, z wyborem branży i szukaniem.',
      keywords: 'firmy lista branże ogłoszenia',
      fields: [{ name: 'group', label: 'Tylko branża', type: 'term', taxonomy: GROUP }],
      render: async (attributes) => {
        const query = currentVisit()?.url.searchParams ?? new URLSearchParams();
        const [words, wanted] = [
          (query.get('szukaj') ?? '').trim().toLowerCase().slice(0, 100),
          Number(attributes.group) || Number(query.get('branza')) || 0,
        ];
        const groups = await terms(GROUP);
        const now = day();
        const all = await Promise.all(
          (await entries(COMPANY, 1000)).map(async (item) => ({
            ...item,
            star: isStarred(item.values, now),
            groups: (await postTerms(item.post.id, GROUP)).map((term) => Number(term.id)),
          })),
        );
        const list = all
          .filter(
            (item) =>
              (!wanted || item.groups.includes(wanted)) &&
              (!words ||
                `${item.post.title} ${item.post.excerpt ?? ''} ${item.values.dr_place?.label ?? ''}`.toLowerCase().includes(words)),
          )
          .sort((a, b) => Number(b.star) - Number(a.star) || a.post.title.localeCompare(b.post.title, language()));
        const form = `<form class="kit-form" method="get"><div class="kit-two"><label>${say('Szukaj')}<input type="search" name="szukaj" value="${escapeHtml(words)}" maxlength="100"></label>${attributes.group ? '' : `<label>${say('Branża')}<select name="branza"><option value="">${say('Wszystkie')}</option>${groups.map((term) => `<option value="${term.id}"${Number(term.id) === wanted ? ' selected' : ''}>${escapeHtml(term.name)}</option>`).join('')}</select></label>`}</div><button>${say('Pokaż')}</button></form>`;
        return `${form}<p role="status">${say('Firmy: {count}', { count: list.length })}</p><ul class="kit-cards">${(await Promise.all(list.slice(0, 200).map(async ({ post, values, star }) => `<li${star ? ' class="dr-star"' : ''}>${post.featured_id ? await imageTag(post.featured_id, { size: 'medium', sizes: '300px', alt: '' }) : ''}${star ? `<p><span class="kit-tag">${say('Wyróżnione')}</span></p>` : ''}<h3><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a></h3>${post.excerpt ? `<p>${escapeHtml(post.excerpt)}</p>` : ''}<p><small>${escapeHtml([values.dr_place?.label, values.dr_phone].filter(Boolean).join(', '))}</small></p></li>`))).join('')}</ul>`;
      },
    });
    api.addBlock({
      name: 'directory-join',
      label: 'Dodaj firmę',
      icon: 'plus',
      category: 'dynamic',
      description: 'Formularz zgłoszenia firmy do katalogu.',
      keywords: 'katalog zgłoszenie',
      fields: [],
      render: async () =>
        settingsOf().join
          ? `${note()}<form class="kit-form" method="post" action="/pressa/directory/join"><div class="kit-two"><label>${say('Nazwa firmy')}<input name="title" required maxlength="200"></label><label>${say('Branża')}<select name="group">${(await terms(GROUP)).map((term) => `<option value="${term.id}">${escapeHtml(term.name)}</option>`).join('')}</select></label><label>${say('Adres')}<input name="address" maxlength="300"></label><label>${say('Telefon')}<input name="phone" type="tel" maxlength="40"></label><label>${say('E-mail')}<input name="email" type="email" required maxlength="200"></label><label>${say('Strona')}<input name="www" type="url" maxlength="300" placeholder="https://"></label></div><label>${say('Krótki opis')}<textarea name="about" rows="4" required maxlength="1000"></textarea></label>${trapHtml('directory')}<input type="hidden" name="page" value="${escapeHtml(currentVisit()?.url.pathname ?? '/')}"><button>${say('Wyślij do sprawdzenia')}</button></form>`
          : '',
    });
    async function opened(request: Request, address: string): Promise<{ read: ReturnType<typeof reader>; problem: string }> {
      const read = reader(await request.formData());
      if (judge('directory', read) !== 'human') return { read, problem: 'slow' };
      const visitor = visitorKey('directory', address);
      if ((await api.records.count('try', { ref: visitor, since: new Date(Date.now() - 6e5).toISOString() })) >= 6)
        return { read, problem: 'many' };
      await api.records.add('try', {}, visitor);
      return { read, problem: EMAIL.test(read('email')) ? '' : 'data' };
    }
    api.addRoute('join', async ({ request, address }) => {
      if (request.method !== 'POST' || !settingsOf().join) return go('/');
      const { read, problem } = await opened(request, address);
      const page = /^\/(?!\/)[^\s?#\\]*$/.test(read('page', 300)) ? read('page', 300) : '/';
      if (problem || !read('title') || !read('about', 1000)) return go(`${page}?problem=${problem || 'data'}`);
      const www = /^https?:\/\/[^\s]+$/.test(read('www', 300)) ? read('www', 300) : '';
      const group = (await terms(GROUP)).find((term) => Number(term.id) === Number(read('group')));
      const post = await savePost({
        type: COMPANY,
        status: 'pending',
        title: read('title'),
        excerpt: read('about', 1000),
        content: '',
        meta: {
          dr_phone: read('phone', 40),
          dr_mail: read('email'),
          dr_www: www,
          dr_place: read('address', 300) ? { label: read('address', 300) } : null,
        },
        ...(group ? { terms: { [GROUP]: [Number(group.id)] } } : {}),
      });
      await sendMail({
        to: option('admin_email'),
        subject: t('Nowa firma do sprawdzenia: {title}', { title: post.title }, mainLanguage()),
        html: `<p>${escapeHtml(read('about', 1000))}</p><p><a href="${siteUrl(`/admin/content/${COMPANY}/${post.id}`)}">${escapeHtml(t('Otwórz', {}, mainLanguage()))}</a></p>`,
      }).catch((error) => console.error('[directory]', error.message));
      return go(`${page}?problem=ok`);
    });
    api.addRoute('star', async ({ request, address }) => {
      if (request.method !== 'POST') return go('/');
      const { read, problem } = await opened(request, address);
      const post = await findPost(Number(read('post')) || null);
      if (post?.type !== COMPANY || post.status !== 'publish') return go('/');
      const back = await permalink(post);
      const chosen = prices().find((one) => one.days === Number(read('days')));
      const way = chosen && (await waysFor(chosen.price)).find((one) => one.id === read('way'));
      if (problem || !read('name') || !chosen || !way || !/^[\w-]{20,40}$/.test(read('key')))
        return go(`${back}?problem=${problem || (read('name') ? 'pay' : 'data')}`);
      try {
        const { order, token } = await placeOrder({
          key: `star:${read('key')}`,
          email: read('email'),
          userId: null,
          visitor: '',
          lines: [],
          loose: [
            {
              name: t('Wyróżnienie w katalogu: {title}, dni: {count}', { title: post.title, count: chosen.days }).slice(0, 180),
              sku: '',
              quantity: 1,
              total: chosen.price,
              rate: String(settingsOf().rate || '23'),
            },
          ],
          shipping: null,
          payment: way,
          currency: 'PLN',
          data: {
            address: { name: read('name'), street: '', postcode: '', city: '', country: 'PL' },
            phone: '',
            company: read('nip', 20) ? post.title : '',
            nip: read('nip', 20),
            note: '',
            language: language(),
            shippingName: '',
            paymentName: way.name,
            paymentText: way.text,
            extra: [],
            consents: [],
            highlight: { post: post.id, days: chosen.days },
          },
        });
        if (order.status === 'new' && gatewayOf(way.id)) return go(await startPayment(order, siteUrl(back)));
        return go(orderUrl((await pageOf(option('plugin_shop', {}), 'checkout_page', language()))?.path ?? '/', token));
      } catch (error) {
        console.error('[directory]', error);
        return go(`${back}?problem=pay`);
      }
    });
    api.addAction('shop:status' as never, ((order: Order) => extend(order)) as never);
  },
} satisfies Plugin;
