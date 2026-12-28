import { labels, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { renderBlock } from '@/core/blocks';
import { mapHtml } from '@/core/listing';
import type { Plugin } from '@/core/plugins';
import { findPost, meta, permalink } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { around, describe, facts, gallery, say, styled } from '../shared/entry';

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

export default {
  slug: 'estate',
  name: 'Nieruchomości',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Oferty z ceną za metr, mapą, rzutami i umawianiem oglądania. Listę z filtrami układa blok „Lista z filtrami”.',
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
          FIELDS.filter(
            (field) => !['es_state', 'es_place', 'es_photos', 'es_plan', 'es_film', 'es_agent', 'es_visit'].includes(field.name),
          ),
          values,
        )}${await gallery(values.es_photos)}`,
        after: `${values.es_plan ? `<h2>${say('Rzut')}</h2>${await gallery(values.es_plan)}` : ''}${/^https:\/\//.test(String(values.es_film ?? '')) ? `<p><a class="kit-button" href="${escapeHtml(values.es_film)}" rel="noopener">${say('Zobacz film')}</a></p>` : ''}${point ? `<h2>${say('Położenie')}</h2>${point}` : ''}${agent?.status === 'publish' ? `<h2>${say('Kto prowadzi ofertę')}</h2><p><a href="${escapeHtml(await permalink(agent))}">${escapeHtml(agent.title)}</a>${await meta(agent.id).then((own) => (own.pe_phone ? `, <a href="tel:${escapeHtml(own.pe_phone)}">${escapeHtml(own.pe_phone)}</a>` : ''))}</p>` : ''}${gone ? '' : `<h2 id="ogladanie">${say('Umów oglądanie')}</h2>${visit?.status === 'publish' ? `<p><a class="kit-button" href="${escapeHtml(await permalink(visit))}">${say('Wybierz termin')}</a></p>` : await renderBlock('form', { form: String(api.settings().form || 'kontakt') }, post)}`}`,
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
