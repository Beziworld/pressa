import { randomBytes } from 'node:crypto';
import { language, mainLanguage, t } from '@/core/i18n';
import { mapHtml } from '@/core/listing';
import { sendMail } from '@/core/mail';
import { imageTag } from '@/core/media';
import { option } from '@/core/options';
import { isActive, type Plugin } from '@/core/plugins';
import { findPost, meta, permalink, queryPosts, savePost, terms } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { gatewayOf } from '../shop/gateways';
import { money, toCents } from '../shop/money';
import { fits, orderUrl, paymentsFor, placeOrder, type Order, type Payment } from '../shop/orders';
import { pageOf } from '../shop/pages';
import { startPayment } from '../shop/payments';
import { around, dayText, describe, EMAIL, facts, go, later, newDay, say, styled, today, withValues } from '../shared/entry';
import { asked, askedPage, choiceField, narrowHtml, pagerHtml, withWords, wordsField } from '../shared/find';
import { ownPath, publicForms } from '../shared/public-form';
import { addressOf, COMPANY, FIELDS, GROUP, isStarred, loosePlaces, movePlaces, settingsOf } from './model';
import { addMessages, addOwners } from './owner';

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
        {
          name: 'edit',
          label: 'Firmy same zmieniają swoje dane',
          type: 'select',
          required: true,
          default: 'no',
          options: { no: 'Nie', review: 'Tak, po sprawdzeniu', live: 'Tak, od razu na stronie' },
          help: 'Link do zmiany przychodzi na e-mail firmy albo właściciela. Zmiany do sprawdzenia czekają na ekranie Zmiany od firm.',
        },
        {
          name: 'talk',
          label: 'Goście piszą do firm przez formularz',
          type: 'toggle',
          help: 'Wiadomość trafia na e-mail firmy, a samego adresu nie pokazujemy.',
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
    const day = (): string => today(option('timezone'));
    const forms = publicForms(api, 'directory', {
      pay: () => say('Nie udało się rozpocząć płatności. Spróbuj ponownie.'),
      ok: () => say('Dziękujemy. Firma pojawi się po sprawdzeniu.'),
      company: () => say('Sprawdź nazwę, e-mail, NIP i adres strony, który zaczyna się od https://.'),
      crowd: () => say('Ta firma dostała dziś bardzo dużo wiadomości. Napisz jutro.'),
      told: () => say('Wiadomość wysłana.'),
      key: () => say('Jeśli to adres tej firmy, za chwilę przyjdzie na niego link.'),
      old: () => say('Ten link już nie działa. Poproś o nowy.'),
      same: () => say('Nic się nie zmieniło.'),
      waits: () => say('Dziękujemy. Zmiany pojawią się po sprawdzeniu.'),
      saved: () => say('Dane firmy są zmienione.'),
    });
    forms.uncached(['directory-join'], ['firmy']);
    const ownerPart = addOwners(api, forms);
    const messagePart = addMessages(api, forms);
    api
      .schedule('places', 'Adresy firm bez miejsca na mapie', movePlaces)
      .everyMinutes(5)
      .when(async () => (await loosePlaces()).length > 0);
    api
      .schedule('counts', 'Porządki w katalogu firm', async () => {
        const ago = new Date(Date.now() - 2 * 864e5).toISOString();
        await api.records.prune('message', ago);
        await api.records.prune('key', ago);
      })
      .dailyAt('03:20');
    around(api, COMPANY, async (post, values) => {
      const typed = await forms.typed();
      const spot = values.dr_place as { lat?: unknown; lng?: unknown; label?: string } | undefined;
      const list = prices();
      const ways = list.length ? await waysFor(Math.max(...list.map((one) => one.price))) : [];
      const buy =
        list.length && ways.length
          ? `<details><summary>${say('To Twoja firma? Wyróżnij ją na liście')}</summary><form class="kit-form" method="post" action="/pressa/directory/star"><p>${say('Wyróżniona firma stoi na początku listy, w ramce i z oznaczeniem „Wyróżnione”.')}</p>${isStarred(values, day()) ? `<p>${say('Wyróżnienie trwa do {date}. Nowe dni dopiszemy na końcu.', { date: dayText(values.dr_star) })}</p>` : ''}<fieldset><legend>${say('Na jak długo')}</legend>${list.map((one, index) => `<label class="kit-tick"><input type="radio" name="days" value="${one.days}"${(typed('days') ? typed('days') === String(one.days) : !index) ? ' checked' : ''}>${say('Dni: {count}', { count: one.days })}, ${escapeHtml(money(one.price, 'PLN', language()))}</label>`).join('')}</fieldset><div class="kit-two"><label>${say('Imię i nazwisko')}<input name="name" required maxlength="200" autocomplete="name" value="${typed('name')}"></label><label>${say('E-mail')}<input name="email" type="email" required maxlength="200" autocomplete="email" value="${typed('email')}"></label><label>${say('NIP do faktury')}<input name="nip" maxlength="20" value="${typed('nip')}"></label></div><fieldset><legend>${say('Płatność')}</legend>${ways.map((way, index) => `<label class="kit-tick"><input type="radio" name="way" value="${escapeHtml(way.id)}"${(typed('way') ? typed('way') === escapeHtml(way.id) : !index) ? ' checked' : ''}>${escapeHtml(way.name)}</label>`).join('')}</fieldset>${forms.guard()}<input type="hidden" name="post" value="${post.id}"><input type="hidden" name="key" value="${randomBytes(18).toString('base64url')}"><button>${say('Zapłać i wyróżnij')}</button></form></details>`
          : '';
      return {
        before: `${forms.note()}${await facts(
          FIELDS.filter((field) => field.name !== 'dr_place' && !(field.name === 'dr_mail' && settingsOf().talk)),
          { ...values, dr_address: addressOf(values) },
        )}`,
        after: `${spot?.lat && spot.lng ? mapHtml({ points: [{ at: [Number(spot.lat), Number(spot.lng)], title: spot.label || post.title }] }) : ''}${await messagePart(post, values)}${await ownerPart(post, values)}${buy}`,
      };
    });
    describe(api, COMPANY, (post, values, url, image) => ({
      '@type': 'LocalBusiness',
      name: post.title,
      url,
      description: post.excerpt || undefined,
      telephone: values.dr_phone || undefined,
      email: (!settingsOf().talk && values.dr_mail) || undefined,
      sameAs: values.dr_www || undefined,
      ...(image ? { image } : {}),
      ...(addressOf(values) ? { address: addressOf(values) } : {}),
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
      fields: [
        { name: 'group', label: 'Tylko branża', type: 'term', taxonomy: GROUP },
        { name: 'count', label: 'Firm na stronie listy', type: 'number', default: 30, min: 6, max: 200 },
      ],
      render: async (attributes) => {
        const words = asked('szukaj');
        const chosen = Number(asked('branza')) || 0;
        const now = day();
        const { posts, total, pages, page } = await queryPosts({
          type: COMPANY,
          open: true,
          perPage: attributes.count || 30,
          page: askedPage(),
          ...(attributes.group || chosen ? { term: Number(attributes.group) || chosen } : {}),
          only: withWords(words, ['dr_address', 'dr_place']),
          by: {
            sql: "CASE WHEN p.id IN (SELECT post_id FROM {field_facts} WHERE name = 'dr_star' AND word >= ?) THEN 0 ELSE 1 END",
            params: [now],
          },
          order: 'title',
          direction: 'asc',
        });
        const groups = attributes.group ? [] : await terms(GROUP);
        const form = narrowHtml(
          [
            wordsField(),
            choiceField(
              'branza',
              'Branża',
              groups.map((term) => [String(term.id), term.name]),
            ),
          ],
          ['szukaj', 'branza'],
        );
        if (!posts.length)
          return `${form}<p role="status">${words || chosen ? say('Żadna firma nie pasuje do tych warunków.') : say('Nie ma tu jeszcze żadnych firm.')}</p>`;
        const cards = await Promise.all(
          (await withValues(posts)).map(async ({ post, values }) => {
            const star = isStarred(values, now);
            return `<li${star ? ' class="dr-star"' : ''}>${post.featured_id ? await imageTag(post.featured_id, { size: 'medium', sizes: '300px', alt: '' }) : ''}${star ? `<p><span class="kit-tag">${say('Wyróżnione')}</span></p>` : ''}<h3><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a></h3>${post.excerpt ? `<p>${escapeHtml(post.excerpt)}</p>` : ''}<p><small>${escapeHtml([addressOf(values), values.dr_phone].filter(Boolean).join(', '))}</small></p></li>`;
          }),
        );
        return `${form}<p role="status">${say('Firmy: {count}', { count: total })}</p><ul class="kit-cards">${cards.join('')}</ul>${pagerHtml(page, pages)}`;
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
      render: async () => {
        if (!settingsOf().join) return '';
        const typed = await forms.typed();
        const field = (name: string, label: string, most: number, more = ''): string =>
          `<label>${say(label)}<input name="${name}" maxlength="${most}" value="${typed(name)}"${more}></label>`;
        return `${forms.note()}<form class="kit-form" method="post" action="/pressa/directory/join"><div class="kit-two">${field('title', 'Nazwa firmy', 200, ' required')}<label>${say('Branża')}<select name="group">${(await terms(GROUP)).map((term) => `<option value="${term.id}"${String(term.id) === typed('group') ? ' selected' : ''}>${escapeHtml(term.name)}</option>`).join('')}</select></label>${field('address', 'Adres', 300)}${field('phone', 'Telefon', 40, ' type="tel"')}${field('email', 'E-mail', 200, ' type="email" required')}${field('www', 'Strona', 300, ' type="url" placeholder="https://"')}</div><label>${say('Krótki opis')}<textarea name="about" rows="4" required maxlength="1000">${typed('about')}</textarea></label>${forms.guard()}${forms.origin()}<button>${say('Wyślij do sprawdzenia')}</button></form>`;
      },
    });
    api.addRoute('join', async ({ request, address }) => {
      if (request.method !== 'POST' || !settingsOf().join) return go('/');
      const { read, problem } = await forms.open(request, address);
      const page = ownPath(read('page', 300));
      if (problem || !read('title') || !read('about', 1000) || !EMAIL.test(read('email')))
        return forms.refuse(page, problem || 'data', read, ['title', 'group', 'address', 'phone', 'email', 'www', 'about']);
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
          dr_address: read('address', 300),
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
      const { read, problem } = await forms.open(request, address);
      const post = await findPost(Number(read('post')) || null);
      if (post?.type !== COMPANY || post.status !== 'publish') return go('/');
      const back = await permalink(post);
      const chosen = prices().find((one) => one.days === Number(read('days')));
      const way = chosen && (await waysFor(chosen.price)).find((one) => one.id === read('way'));
      const PAID = ['name', 'email', 'nip', 'days', 'way'];
      if (problem || !read('name') || !EMAIL.test(read('email'))) return forms.refuse(back, problem || 'data', read, PAID);
      if (!chosen || !way || !/^[\w-]{20,40}$/.test(read('key'))) return forms.refuse(back, 'pay', read, PAID);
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
        return forms.refuse(back, 'pay', read, PAID);
      }
    });
    api.addAction('shop:status' as never, ((order: Order) => extend(order)) as never);
  },
} satisfies Plugin;
