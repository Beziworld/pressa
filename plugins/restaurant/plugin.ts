import { judge, visitorKey } from '@/core/antispam';
import { get, now, run } from '@/core/db';
import { option } from '@/core/options';
import { isLanguage, labels, language, mainLanguage, t, withLanguage } from '@/core/i18n';
import type { Plugin } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { money, toCents } from '../shop/money';
import type { Order } from '../shop/orders';
import { around, describe, EMAIL, facts, go, reader, say, styled } from '../shared/entry';
import {
  ALLERGENS,
  cardOf,
  DIETS,
  DISH,
  followMeal,
  mealsWhere,
  moveMeal,
  SECTION,
  STATUS,
  takeMeal,
  tidyMeals,
  type Status,
} from './model';
import { cardHtml, orderHtml } from './pages';

const CSS =
  '.rs-dishes{display:grid;gap:0;padding:0;list-style:none}.rs-dishes li{display:flex;gap:16px;padding:14px 0;border-bottom:1px solid var(--line,#d9dde5)}.rs-dishes li>div:not(.rs-price){flex:1;min-width:0}.rs-dishes h3{margin:0;font-size:1.1em}.rs-dishes p{margin:.25em 0 0}.rs-dishes img{width:96px;height:96px;object-fit:cover;border-radius:var(--radius,8px)}.rs-price{display:grid;align-content:start;gap:4px;text-align:end;white-space:nowrap}.is-out{opacity:.72}.rs-filter{display:flex;flex-wrap:wrap;align-items:end;gap:14px;margin-bottom:1.5em}.rs-filter select{min-height:44px;padding:8px 12px;font:inherit}.rs-filter summary{min-height:44px;padding:9px 0;cursor:pointer}.rs-filter details>div{display:flex;flex-wrap:wrap;gap:8px 18px}.rs-row{display:grid!important;grid-template-columns:minmax(0,1fr) auto 84px;align-items:center;gap:12px!important;font-weight:400!important}.rs-row small{display:block}.rs-sum{margin:0;font-size:1.4em;font-weight:700}[data-delivery][hidden]{display:none}';
const FIELDS = [
  { name: 'rs_price', label: 'Cena (zł)', type: 'text' as const, placeholder: '32,00' },
  {
    name: 'rs_sizes',
    label: 'Porcje i rozmiary',
    type: 'repeater' as const,
    button: 'Dodaj rozmiar',
    max: 12,
    help: 'Zastąpią cenę wyżej, na przykład mała i duża.',
    fields: [
      { name: 'name', label: 'Nazwa', type: 'text' as const, required: true },
      { name: 'price', label: 'Cena (zł)', type: 'text' as const, required: true },
    ],
  },
  {
    name: 'rs_allergens',
    label: 'Alergeny',
    type: 'checkbox' as const,
    options: ALLERGENS,
    help: 'Prawo wymaga podania tych czternastu grup.',
  },
  { name: 'rs_diets', label: 'Oznaczenia', type: 'checkbox' as const, options: DIETS },
  { name: 'rs_away', label: 'Można zamówić na wynos', type: 'toggle' as const, default: true },
  { name: 'rs_out', label: 'Dziś niedostępne', type: 'toggle' as const },
];

export default {
  slug: 'restaurant',
  name: 'Restauracja',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Karta dań z alergenami i zamówienia na wynos albo z dostawą. Stoliki rezerwuje wtyczka Rezerwacje.',
  needs: { mail: true, schedule: true },
  settings: [
    {
      title: 'Zamówienia na wynos',
      fields: [
        {
          name: 'hours',
          label: 'Kiedy wydajemy zamówienia',
          type: 'textarea',
          default: 'pn-nd 12:00-21:00',
          help: 'Każdy zakres dni w osobnej linii, na przykład: pn-czw 12:00-20:00.',
        },
        { name: 'lead', label: 'Ile minut potrzebuje kuchnia', type: 'number', default: 40, min: 0, max: 1440 },
        { name: 'step', label: 'Godziny co (min)', type: 'number', default: 15, min: 5, max: 120 },
        { name: 'most', label: 'Najwięcej zamówień na jedną godzinę wydania', type: 'number', default: 6, min: 1, max: 500 },
        { name: 'ahead', label: 'Na ile dni z góry', type: 'number', default: 2, min: 1, max: 14 },
        { name: 'least', label: 'Najmniejsze zamówienie (zł)', type: 'text' },
        { name: 'notify', label: 'Powiadomienia dla Ciebie', type: 'email', help: 'Puste: adres administratora.' },
        {
          name: 'rate',
          label: 'VAT',
          type: 'select',
          default: '8',
          options: labels({ 23: '23%', 8: '8%', 5: '5%', zw: 'Zwolniony z VAT' }),
          help: 'Trafi na fakturę ze sklepu przy płatności przez stronę.',
        },
      ],
    },
    {
      title: 'Dostawa',
      fields: [
        { name: 'deliver', label: 'Dowozimy', type: 'toggle' },
        { name: 'fee', label: 'Koszt dostawy (zł)', type: 'text', when: { field: 'deliver', is: ['1'] } },
        { name: 'free', label: 'Za darmo od kwoty (zł)', type: 'text', when: { field: 'deliver', is: ['1'] } },
        {
          name: 'areas',
          label: 'Kody pocztowe',
          type: 'text',
          placeholder: '30-0, 31-1',
          help: 'Początki kodów, do których dowozisz. Puste: wszędzie.',
          when: { field: 'deliver', is: ['1'] },
        },
      ],
    },
  ],
  register(api) {
    api.addType({
      name: DISH,
      label: t('Dania'),
      singular: t('Danie'),
      slug: 'dania',
      archive: false,
      supports: ['editor', 'excerpt', 'thumbnail', 'revisions'],
      taxonomies: [SECTION],
    });
    api.addTaxonomy({ name: SECTION, label: t('Części karty'), singular: t('Część karty'), slug: 'karta', hierarchical: true });
    api.addPostFields('Karta dań', FIELDS, { types: [DISH] });
    api.addCapability({ name: 'meals', label: 'Zamówienia na wynos', help: 'Lista zamówień z danymi klientów i zmiana ich stanu.' });
    styled(api, CSS);
    around(api, DISH, async (_, values) => ({
      before: await facts([{ name: 'rs_price', label: 'Cena (zł)', type: 'text' }, ...FIELDS.slice(2, 4)], values),
    }));
    describe(api, DISH, (post, values, url, image) => ({
      '@type': 'MenuItem',
      name: post.title,
      url,
      description: post.excerpt || undefined,
      ...(image ? { image } : {}),
      ...(toCents(values.rs_price) !== null
        ? { offers: { '@type': 'Offer', price: (toCents(values.rs_price)! / 100).toFixed(2), priceCurrency: 'PLN' } }
        : {}),
      ...([values.rs_diets ?? []].flat().includes('vegan')
        ? { suitableForDiet: 'https://schema.org/VeganDiet' }
        : [values.rs_diets ?? []].flat().includes('vegetarian')
          ? { suitableForDiet: 'https://schema.org/VegetarianDiet' }
          : {}),
    }));
    api.addBlock({
      name: 'restaurant-card',
      label: 'Karta dań',
      icon: 'recipe',
      category: 'dynamic',
      description: 'Dania z cenami i alergenami, podzielone na części karty.',
      keywords: 'menu restauracja jedzenie alergeny',
      fields: [
        { name: 'only', label: 'Tylko część karty', type: 'text', placeholder: 'Zupy', help: 'Pusta: cała karta.' },
        { name: 'pictures', label: 'Zdjęcia', type: 'toggle', default: true },
        { name: 'filter', label: 'Wybór diety i alergenów', type: 'toggle', default: true },
      ],
      render: (attributes) =>
        cardHtml({
          only: String(attributes.only ?? '').trim(),
          pictures: attributes.pictures !== false,
          filter: attributes.filter !== false,
        }),
    });
    // Hours that are still free change by themselves, so a page with this form is made anew for everybody.
    const shown = new Set<string>();
    api.addBlock({
      name: 'restaurant-order',
      label: 'Zamówienie na wynos',
      icon: 'truck',
      category: 'dynamic',
      description: 'Formularz zamówienia z odbiorem albo dostawą.',
      keywords: 'dowóz jedzenie zamów',
      fields: [],
      render: async (_, post) => {
        if (post) shown.add(String(post.slug));
        return orderHtml();
      },
    });
    api.addFilter('cache.page', async (keep, url) => {
      if (!keep) return keep;
      const slug = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? '');
      return (
        !shown.has(slug) &&
        !(await get(
          `SELECT 1 AS found FROM {posts} WHERE ${slug ? 'slug = ?' : 'id = ?'} AND content LIKE '%data-block="restaurant-order"%'`,
          slug || option<number>('front_page', 0) || 0,
        ))
      );
    });

    api.addRoute('order', async ({ request, address }) => {
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const read = reader(form);
      const page = /^\/(?!\/)[^\s?#\\]*$/.test(read('page', 300)) ? read('page', 300) : '/';
      const fail = (problem: string): Response => go(`${page}?problem=${problem}#order`);
      if (judge('meal', read) !== 'human') return fail('slow');
      if (!read('name') || read('phone').replace(/\D/g, '').length < 7 || !EMAIL.test(read('email'))) return fail('data');
      const visitor = visitorKey('meal', address);
      if ((await api.records.count('try', { ref: visitor, since: new Date(Date.now() - 6e5).toISOString() })) >= 10) return fail('many');
      await api.records.add('try', {}, visitor);
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      const wanted = [...form].flatMap(([name, value]) => {
        const [, dish, portion] = /^d(\d{1,10})-(\d{1,2})$/.exec(name) ?? [];
        const quantity = Number(value);
        return dish && quantity > 0 ? [{ dish: Number(dish), portion: Number(portion), quantity }] : [];
      });
      return withLanguage(code, true, async () => {
        try {
          return go(
            await takeMeal(
              {
                key: /^[\w-]{20,40}$/.test(read('key')) ? read('key') : `x-${now()}`,
                kind: read('kind') === 'delivery' ? 'delivery' : 'pickup',
                at: read('at', 40),
                name: read('name'),
                phone: read('phone', 40),
                email: read('email'),
                note: read('note', 500),
                language: code,
                address: { street: read('street'), postcode: read('postcode', 12), city: read('city', 100) },
                way: read('way', 40) || 'place',
                wanted,
              },
              siteUrl(page),
            ),
          );
        } catch (error) {
          const { message } = error as Error;
          if (!/^(dish|empty|least|area|pay|time)$/.test(message)) console.error('[restaurant]', error);
          return fail(/^\w{3,5}$/.test(message) ? message : 'other');
        }
      });
    });
    api.addAction('shop:status' as never, ((order: Order) => followMeal(order)) as never);
    api
      .schedule('tidy', 'Porządki w zamówieniach', async () => {
        await tidyMeals();
        await api.records.prune('try', new Date(Date.now() - 864e5).toISOString());
      })
      .dailyAt('04:10');
    api.addFilter('personal.export', async (data, email) => ({
      ...data,
      meals: (await mealsWhere('email = ?', email)).map(({ status, name, phone, ready_at, total, data: more }) => ({
        status,
        name,
        phone,
        ready_at,
        total,
        ...more,
      })),
    }));
    api.addAction('personal.erase', async (email, removed) => {
      const { changes } = await run("DELETE FROM {rs_orders} WHERE email = ? AND status IN ('done', 'cancelled')", email);
      removed(changes);
    });

    const NEXT: Partial<Record<Status, Status>> = { new: 'cooking', cooking: 'ready', ready: 'done' };
    api.addScreen({
      slug: 'orders',
      label: 'Zamówienia na wynos',
      icon: 'truck',
      capability: 'meals',
      group: 'content',
      actions: {
        move: async (form) => {
          const status = String(form.get('to')) as Status;
          if (!Object.hasOwn(STATUS, status)) throw new Error('Nieznana operacja.');
          await moveMeal(
            Number(form.get('id')),
            status,
            String(form.get('reason') ?? '')
              .trim()
              .slice(0, 300),
          );
          return 'Zapisano.';
        },
      },
      render: async ({ params }) => {
        const past = params.get('view') === 'past';
        const list = past
          ? await mealsWhere("status IN ('done', 'cancelled') ORDER BY ready_at DESC LIMIT 100")
          : await mealsWhere("status IN ('new', 'cooking', 'ready') ORDER BY ready_at LIMIT 200");
        const row = (meal: (typeof list)[number]): string =>
          `<tr><td><b>${escapeHtml(formatDate(meal.ready_at, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</b><br><span class="status ${meal.status === 'new' ? 'pending' : meal.status === 'cancelled' ? 'bad' : 'ok'}">${say(STATUS[meal.status])}</span></td><td>${meal.data.lines.map((line) => `<b>${line.quantity} ×</b> ${escapeHtml(line.name)}`).join('<br>')}${meal.data.note ? `<br><small>${escapeHtml(meal.data.note)}</small>` : ''}</td><td>${escapeHtml(meal.name)}<br><a href="tel:${escapeHtml(meal.phone)}">${escapeHtml(meal.phone)}</a>${meal.data.address ? `<br><small>${escapeHtml(`${meal.data.address.street}, ${meal.data.address.postcode} ${meal.data.address.city}`)}</small>` : ''}</td><td>${escapeHtml(money(meal.total, 'PLN', language()))}<br><small>${meal.data.paid ? say('zapłacone') : say('przy odbiorze')}</small></td><td>${NEXT[meal.status] ? `<form method="post" class="actions"><input type="hidden" name="id" value="${meal.id}"><input type="hidden" name="to" value="${NEXT[meal.status]}"><button class="primary" name="_action" value="move">${say(STATUS[NEXT[meal.status]!])}</button></form><details><summary>${say('Anuluj')}</summary><form method="post"><input type="hidden" name="id" value="${meal.id}"><input type="hidden" name="to" value="cancelled"><label class="label" for="why-${meal.id}">${say('Powód dla klienta')}</label><input id="why-${meal.id}" name="reason" maxlength="300"><button class="danger" name="_action" value="move">${say('Anuluj zamówienie')}</button></form></details>` : ''}</td></tr>`;
        return `<nav class="tabs"><a href="?"${past ? '' : ' aria-current="page"'}>${say('Bieżące')}</a><a href="?view=past"${past ? ' aria-current="page"' : ''}>${say('Zakończone')}</a></nav>${list.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${say('Na kiedy')}</th><th>${say('Zamówienie')}</th><th>${say('Klient')}</th><th>${say('Razem')}</th><th>${say('Dalej')}</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>` : `<div class="panel empty">${say('Nie ma tu zamówień.')}</div>`}`;
      },
    });
    api.addTile({
      name: 'today',
      label: 'Zamówienia na wynos',
      column: 'main',
      capability: 'meals',
      render: async () => {
        const list = await mealsWhere("status IN ('new', 'cooking') ORDER BY ready_at LIMIT 5");
        return list.length
          ? `<ul class="plain-list">${list.map((meal) => `<li><span>${escapeHtml(formatDate(meal.ready_at, { hour: '2-digit', minute: '2-digit' }))} ${escapeHtml(meal.name)}</span><small>${say(STATUS[meal.status])}</small></li>`).join('')}</ul><p><a href="/admin/x/restaurant/orders">${say('Wszystkie zamówienia')}</a></p>`
          : `<p class="muted">${say('Kuchnia ma wolne.')}</p>`;
      },
    });
    api.addTool({
      name: 'card',
      title: 'Menu of the restaurant',
      description: 'Dishes with prices, allergens and diets.',
      run: async () =>
        (await cardOf()).map(({ section, dishes }) => ({
          section,
          dishes: dishes.map(({ title, about, portions, allergens, diets, out }) => ({
            title,
            about,
            prices: portions.map((portion) => ({ portion: portion.name, price: portion.price / 100 })),
            allergens,
            diets,
            available: !out,
          })),
        })),
    });
  },
} satisfies Plugin;
