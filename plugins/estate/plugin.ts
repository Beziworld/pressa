import { all, insert, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { labels, language, mainLanguage, t, withLanguage } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { renderBlock } from '@/core/blocks';
import { mapHtml } from '@/core/listing';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import type { Plugin } from '@/core/plugins';
import { findPost, meta, permalink, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { money } from '../shop/money';
import { around, dayText, describe, EMAIL, facts, gallery, say, styled, today } from '../shared/entry';

const OFFER = 'property';
const DEALS: Record<string, string> = labels({ sale: 'Sprzedaż', rent: 'Wynajem' });
const STATES: Record<string, string> = labels({ free: 'Dostępna', held: 'Zarezerwowana', gone: 'Nieaktualna' });
const FIELDS: Field[] = [
  { name: 'es_deal', label: 'Oferta', type: 'select', required: true, default: 'sale', options: DEALS },
  {
    name: 'es_kind',
    label: 'Rodzaj',
    type: 'select',
    required: true,
    default: 'flat',
    options: labels({ flat: 'Mieszkanie', house: 'Dom', plot: 'Działka', shop: 'Lokal użytkowy', garage: 'Garaż' }),
  },
  { name: 'es_state', label: 'Stan oferty', type: 'select', required: true, default: 'free', options: STATES },
  { name: 'es_number', label: 'Numer oferty', type: 'text', unique: true },
  { name: 'es_price', label: 'Cena', type: 'number', min: 0, unit: 'zł', required: true },
  { name: 'es_area', label: 'Powierzchnia', type: 'number', min: 0, step: 0.01, unit: 'm²' },
  { name: 'es_metre', label: 'Cena za m²', type: 'computed', formula: 'round(es_price / es_area; 0)', unit: 'zł' },
  { name: 'es_rent', label: 'Czynsz', type: 'number', min: 0, unit: 'zł' },
  { name: 'es_rooms', label: 'Pokoje', type: 'number', min: 0, max: 99 },
  { name: 'es_floor', label: 'Piętro', type: 'text' },
  { name: 'es_year', label: 'Rok budowy', type: 'number', min: 1200, max: 2200 },
  { name: 'es_market', label: 'Rynek', type: 'select', options: labels({ old: 'Wtórny', new: 'Pierwotny' }) },
  { name: 'es_energy', label: 'Klasa energetyczna', type: 'text', placeholder: 'A+' },
  {
    name: 'es_extras',
    label: 'Dodatkowo',
    type: 'checkbox',
    options: labels({
      balcony: 'Balkon albo taras',
      garden: 'Ogród',
      parking: 'Miejsce postojowe',
      cellar: 'Piwnica',
      lift: 'Winda',
      furniture: 'Umeblowane',
      pets: 'Zwierzęta mile widziane',
      access: 'Bez barier',
    }),
  },
  { name: 'es_place', label: 'Położenie', type: 'place', help: 'Możesz wskazać okolicę zamiast dokładnego adresu.' },
  { name: 'es_photos', label: 'Zdjęcia', type: 'gallery' },
  { name: 'es_plan', label: 'Rzut', type: 'gallery' },
  { name: 'es_film', label: 'Film albo spacer wirtualny', type: 'url' },
  { name: 'es_agent', label: 'Kto prowadzi ofertę', type: 'post', postType: 'person', help: 'Osoba z wtyczki Ludzie.' },
  {
    name: 'es_visit',
    label: 'Usługa oglądania',
    type: 'post',
    postType: 'service',
    help: 'Z wtyczki Rezerwacje: klient sam wybierze termin. Pusta: formularz.',
  },
];

/** Facts of an offer that show on its page; the rest has places of its own. */
const SHOWN = FIELDS.filter(
  (field) => !['es_state', 'es_place', 'es_photos', 'es_plan', 'es_film', 'es_agent', 'es_visit'].includes(field.name),
);
export interface PriceStep {
  price: number;
  day: string;
}
export const pricesOf = (post: number): Promise<PriceStep[]> =>
  all<PriceStep>('SELECT price, day FROM {x_estate_prices} WHERE post_id = ? ORDER BY day, id', post);
const dayOf = (at: string | null | undefined): string =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: option('timezone') }).format(at ? new Date(at) : new Date());
/** The offer whose page has this address, also when the site lives in a folder. */
async function offerAt(page: string): Promise<Post | null> {
  const plainPath = (address: string): string => decodeURI(new URL(address, siteUrl('/')).pathname).replace(/\/$/, '');
  const path = plainPath(page);
  for (const { id } of await all<{ id: number }>(
    "SELECT id FROM {posts} WHERE type = ? AND slug = ? AND status = 'publish' LIMIT 20",
    OFFER,
    path.split('/').at(-1) ?? '',
  )) {
    const post = await findPost(id);
    const own = post && (await permalink(post));
    if (own && [plainPath(own), plainPath(siteUrl(own))].includes(path)) return post;
  }
  return null;
}
const agentOf = async (values: Record<string, any>): Promise<Post | null> => {
  const agent = await findPost(Number([values.es_agent].flat()[0]) || null);
  return agent?.status === 'publish' ? agent : null;
};

export default {
  slug: 'estate',
  name: 'Nieruchomości',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Oferty z ceną za metr, mapą, rzutami i umawianiem oglądania. Listę z filtrami układa blok „Lista z filtrami”.',
  needs: { mail: true },
  tables: { prices: { columns: { post_id: 'int', price: 'number', day: 'text' }, index: ['post_id'] } },
  settings: [
    {
      title: 'Nieruchomości',
      fields: [
        {
          name: 'form',
          label: 'Formularz pod ofertą',
          type: 'text',
          default: 'kontakt',
          help: 'Identyfikator z wtyczki Formularze. Zgłoszenie pokaże adres oferty.',
        },
        {
          name: 'to_agent',
          label: 'Wysyłaj zapytania także do opiekuna oferty',
          type: 'toggle',
          default: true,
          help: 'Na adres e-mail z wpisu osoby, która prowadzi ofertę.',
        },
        {
          name: 'history',
          label: 'Pokazuj historię ceny',
          type: 'toggle',
          default: true,
          help: 'Lista pojawi się pod ofertą, gdy jej cena pierwszy raz się zmieni.',
        },
      ],
    },
  ],
  register(api) {
    api.addType({
      name: OFFER,
      label: t('Nieruchomości'),
      singular: t('Nieruchomość'),
      slug: 'oferty',
      archive: true,
      supports: ['editor', 'excerpt', 'thumbnail', 'revisions'],
      taxonomies: [],
    });
    api.addPostFields('Nieruchomość', FIELDS, { types: [OFFER] });
    styled(api);
    // The price from before the first change is known only until the change is saved.
    const before = new Map<number, PriceStep>();
    api.addFilter('post.data', async (data, previous) => {
      if (previous?.type === OFFER && previous.status === 'publish' && data.meta && 'es_price' in data.meta) {
        const price = Number((await meta(previous.id)).es_price);
        if (price > 0) before.set(previous.id, { price, day: dayOf(previous.published_at) });
      }
      return data;
    });
    api.addAction('post.saved', async (post) => {
      const old = before.get(post.id);
      before.delete(post.id);
      if (post.type !== OFFER || post.status !== 'publish') return;
      const price = Number((await meta(post.id)).es_price);
      if (!(price > 0)) return;
      const day = today(option('timezone'));
      const steps = await pricesOf(post.id);
      let last = steps.at(-1);
      if (!last && old) {
        await insert('x_estate_prices', { post_id: post.id, ...old });
        last = old;
      }
      if (Number(last?.price) === price) return;
      // A price corrected on the day it was set is no change of price for the readers.
      if (steps.length > 1 && last!.day === day) await run('DELETE FROM {x_estate_prices} WHERE post_id = ? AND day = ?', post.id, day);
      if (Number((await pricesOf(post.id)).at(-1)?.price) !== price) await insert('x_estate_prices', { post_id: post.id, price, day });
    });
    api.addAction('post.deleted', async (post) => {
      await run('DELETE FROM {x_estate_prices} WHERE post_id = ?', post.id);
    });
    api.addAction(
      'forms:sent' as 'post.saved',
      (async (form: string, { values, sender, page }: { values: { label: string; value: string }[]; sender?: string; page?: string }) => {
        if (!page || api.settings().to_agent === false) return;
        const post = await offerAt(page);
        const to = post ? String((await agentOf(await meta(post.id)).then((agent) => (agent ? meta(agent.id) : null)))?.pe_mail ?? '') : '';
        if (!post || !EMAIL.test(to)) return;
        await withLanguage(mainLanguage(), true, async () =>
          sendMail({
            to,
            ...(sender && EMAIL.test(sender) ? { replyTo: sender } : {}),
            subject: t('Zapytanie o ofertę: {title}', { title: post.title }),
            html: `<p><a href="${escapeHtml(siteUrl(await permalink(post)))}">${escapeHtml(post.title)}</a></p>${values.map((item) => `<p><strong>${escapeHtml(item.label)}</strong><br>${escapeHtml(item.value || '-').replace(/\n/g, '<br>')}</p>`).join('')}`,
          }),
        ).catch((error) => console.error('[estate]', error.message));
      }) as never,
    );
    api.addRoute('card', async ({ request, url }) => {
      const post = await findPost(Number(url.searchParams.get('id')) || null);
      if (post?.type !== OFFER || post.status !== 'publish' || post.password) return errorResponse(404, { request });
      const values = await meta(post.id);
      const agent = await agentOf(values);
      const own = agent ? await meta(agent.id) : {};
      const { offerCard } = await import('./card');
      const card = await withLanguage(post.language || mainLanguage(), true, () =>
        offerCard(post, {
          fields: SHOWN,
          values,
          photos: [
            ...new Set([post.featured_id, ...[values.es_photos ?? []].flat().flatMap((id: unknown) => String(id).split(','))].map(Number)),
          ].filter(Boolean),
          agent: agent
            ? [agent.title, own.pe_role, own.pe_phone, own.pe_mail].map((text) => String(text ?? '').trim()).filter(Boolean)
            : [],
          state: values.es_state && values.es_state !== 'free' ? t(STATES[values.es_state] ?? '') : '',
        }),
      );
      return new Response(new Uint8Array(card), {
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': `inline; filename="${post.slug || 'oferta'}.pdf"`,
          'cache-control': 'no-store',
          'x-robots-tag': 'noindex',
          'x-content-type-options': 'nosniff',
        },
      });
    });
    const historyHtml = async (post: Post): Promise<string> => {
      const steps = api.settings().history === false ? [] : await pricesOf(post.id);
      if (steps.length < 2) return '';
      return `<h2>${say('Historia ceny')}</h2><div class="kit-scroll"><table class="kit-table"><thead><tr><th>${say('Od dnia')}</th><th>${say('Cena')}</th><th>${say('Zmiana')}</th></tr></thead><tbody>${steps
        .map((step, index) => {
          const change = index ? Number(step.price) - Number(steps[index - 1].price) : 0;
          return `<tr><td>${escapeHtml(dayText(step.day))}</td><td>${escapeHtml(money(Math.round(Number(step.price) * 100), 'PLN', language()))}</td><td>${change ? `${change > 0 ? '+' : '-'}${escapeHtml(money(Math.round(Math.abs(change) * 100), 'PLN', language()))}` : ''}</td></tr>`;
        })
        .reverse()
        .join('')}</tbody></table></div>`;
    };
    around(api, OFFER, async (post, values) => {
      const [agent, visit] = await Promise.all(['es_agent', 'es_visit'].map((name) => findPost(Number([values[name]].flat()[0]) || null)));
      const spot = values.es_place as { lat?: unknown; lng?: unknown; label?: string } | undefined;
      const point =
        spot?.lat && spot.lng && Number.isFinite(Number(spot.lat))
          ? mapHtml({ points: [{ at: [Number(spot.lat), Number(spot.lng)], title: spot.label || post.title }] })
          : '';
      const gone = values.es_state === 'gone';
      return {
        before: `${values.es_state === 'free' || !values.es_state ? '' : `<p class="kit-note"><strong>${say(STATES[values.es_state] ?? '')}</strong></p>`}${await facts(
          SHOWN,
          values,
        )}<p><a href="/pressa/estate/card?id=${post.id}" target="_blank" rel="noopener">${say('Karta oferty (PDF)')}</a></p>${await gallery(values.es_photos)}`,
        after: `${await historyHtml(post)}${values.es_plan ? `<h2>${say('Rzut')}</h2>${await gallery(values.es_plan)}` : ''}${/^https:\/\//.test(String(values.es_film ?? '')) ? `<p><a class="kit-button" href="${escapeHtml(values.es_film)}" rel="noopener">${say('Zobacz film')}</a></p>` : ''}${point ? `<h2>${say('Położenie')}</h2>${point}` : ''}${agent?.status === 'publish' ? `<h2>${say('Kto prowadzi ofertę')}</h2><p><a href="${escapeHtml(await permalink(agent))}">${escapeHtml(agent.title)}</a>${await meta(agent.id).then((own) => (own.pe_phone ? `, <a href="tel:${escapeHtml(own.pe_phone)}">${escapeHtml(own.pe_phone)}</a>` : ''))}</p>` : ''}${gone ? '' : `<h2 id="ogladanie">${say('Umów oglądanie')}</h2>${visit?.status === 'publish' ? `<p><a class="kit-button" href="${escapeHtml(await permalink(visit))}">${say('Wybierz termin')}</a></p>` : await renderBlock('form', { form: String(api.settings().form || 'kontakt') }, post)}`}`,
      };
    });
    describe(api, OFFER, (post, values, url, image) => ({
      '@type': 'RealEstateListing',
      name: post.title,
      url,
      description: post.excerpt || undefined,
      datePosted: post.published_at?.slice(0, 10),
      ...(image ? { image } : {}),
      ...(values.es_price
        ? {
            offers: {
              '@type': 'Offer',
              price: Number(values.es_price),
              priceCurrency: 'PLN',
              businessFunction:
                values.es_deal === 'rent' ? 'http://purl.org/goodrelations/v1#LeaseOut' : 'http://purl.org/goodrelations/v1#Sell',
              availability: `https://schema.org/${values.es_state === 'gone' ? 'SoldOut' : values.es_state === 'held' ? 'LimitedAvailability' : 'InStock'}`,
            },
          }
        : {}),
    }));
  },
} satisfies Plugin;
