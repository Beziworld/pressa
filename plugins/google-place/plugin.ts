import { secret } from '@/core/fields';
import { language, t } from '@/core/i18n';
import { call } from '@/core/outbox';
import type { Plugin } from '@/core/plugins';
import { escapeHtml, safeUrl } from '@/core/util';

interface Place {
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  displayName?: { text: string };
  regularOpeningHours?: { weekdayDescriptions?: string[]; openNow?: boolean };
  reviews?: {
    rating: number;
    relativePublishTimeDescription?: string;
    text?: { text: string };
    originalText?: { text: string };
    authorAttribution?: { displayName: string; uri?: string };
  }[];
}
const FIELDS = 'displayName,rating,userRatingCount,googleMapsUri,regularOpeningHours,reviews';
/** The rules of Google allow keeping its content only for a moment, so it lives in the memory and never in the database. */
const HOUR = 36e5;

export const starsHtml = (rating: number): string =>
  `<span class="gp-stars" role="img" aria-label="${escapeHtml(t('{value} na 5', { value: rating.toLocaleString(language()) }))}"><span style="width:${Math.round((Math.min(5, Math.max(0, rating)) / 5) * 100)}%">★★★★★</span><span aria-hidden="true">★★★★★</span></span>`;
export function reviewsHtml(place: Place, count: number, lowest: number): string {
  const list = (place.reviews ?? [])
    .filter((review) => review.rating >= lowest && (review.text?.text ?? review.originalText?.text))
    .slice(0, count);
  const head = place.rating
    ? `<p class="gp-sum">${starsHtml(place.rating)} <strong>${place.rating.toLocaleString(language())}</strong> <a href="${escapeHtml(safeUrl(place.googleMapsUri ?? ''))}" rel="noopener nofollow" target="_blank">${escapeHtml(t('Opinie w Google: {count}', { count: place.userRatingCount ?? 0 }))}</a></p>`
    : '';
  const items = list
    .map(
      (review) =>
        `<li><p>${starsHtml(review.rating)}</p><blockquote>${escapeHtml((review.text?.text ?? review.originalText?.text ?? '').slice(0, 600))}</blockquote><p>${review.authorAttribution?.uri ? `<a href="${escapeHtml(safeUrl(review.authorAttribution.uri))}" rel="noopener nofollow" target="_blank">${escapeHtml(review.authorAttribution.displayName)}</a>` : escapeHtml(review.authorAttribution?.displayName ?? '')} <small>${escapeHtml(review.relativePublishTimeDescription ?? '')}</small></p></li>`,
    )
    .join('');
  return head || items
    ? `<div class="gp">${head}${items ? `<ul>${items}</ul>` : ''}${lowest > 1 && items ? `<p><small>${escapeHtml(t('Pokazujemy opinie od {count} gwiazdek. Wszystkie są w Google.', { count: lowest }))}</small></p>` : ''}</div>`
    : '';
}
const CSS =
  '.gp ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:18px;margin:20px 0 0;padding:0;list-style:none}.gp li{padding:18px 20px;border:1px solid var(--line);border-radius:var(--radius)}.gp blockquote{margin:8px 0;padding:0;border:0}.gp-stars{display:inline-grid;color:#8b93a5;letter-spacing:.08em}.gp-stars span{grid-area:1/1;overflow:hidden;white-space:nowrap}.gp-stars span:first-child{z-index:1;color:#b06000}.gp-hours{display:grid;gap:4px;padding:0;list-style:none}';

export default {
  slug: 'google-place',
  name: 'Wizytówka Google',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Opinie, ocena i godziny otwarcia z wizytówki Google jako bloki. Dane pobiera serwer, więc przeglądarka gościa nie łączy się z Google.',
  needs: { network: ['places.googleapis.com'] },
  settings: [
    {
      title: 'Wizytówka',
      fields: [
        {
          name: 'place',
          label: 'Identyfikator miejsca (Place ID)',
          type: 'text',
          help: 'Znajdziesz go w narzędziu Place ID Finder od Google.',
        },
        {
          name: 'key',
          label: 'Klucz API',
          type: 'secret',
          help: 'Klucz Google Cloud z włączonym Places API (New). Google liczy opłaty według swojego cennika, a my pytamy najwyżej raz na godzinę.',
        },
      ],
    },
  ],
  register(api) {
    const kept = new Map<string, { at: number; place: Place | null }>();
    async function read(): Promise<Place | null> {
      const { place: id = '', key = '' } = api.settings();
      const own = secret(String(key));
      if (!/^[\w-]{10,300}$/.test(id) || !own) return null;
      const mark = `${id}:${language()}`;
      const known = kept.get(mark);
      if (known && Date.now() - known.at < HOUR) return known.place;
      // A failure is remembered for a shorter while, and visitors still see what was known before.
      const place = await call(
        `https://places.googleapis.com/v1/places/${id}?${new URLSearchParams({ languageCode: language() })}`,
        { headers: { 'X-Goog-Api-Key': own, 'X-Goog-FieldMask': FIELDS } },
        5000,
      ).catch((error) => {
        console.error('[google-place]', (error as Error).message);
        return null;
      });
      kept.set(mark, {
        at: place ? Date.now() : Date.now() - HOUR + 5 * 6e4,
        place: place ?? (known && Date.now() - known.at < 3 * HOUR ? known.place : null),
      });
      return kept.get(mark)!.place;
    }
    api.addBlock({
      name: 'google-reviews',
      label: 'Opinie Google',
      icon: 'star',
      category: 'dynamic',
      description: 'Ocena i najnowsze opinie z wizytówki.',
      keywords: 'gwiazdki recenzje',
      fields: [
        { name: 'count', label: 'Liczba opinii', type: 'number', default: 3, min: 0, max: 5, help: 'Google udostępnia najwyżej pięć.' },
        {
          name: 'lowest',
          label: 'Od ilu gwiazdek',
          type: 'number',
          default: 1,
          min: 1,
          max: 5,
          help: 'Gdy pominiesz niższe oceny, napiszemy o tym pod opiniami, żeby nikogo nie wprowadzić w błąd.',
        },
      ],
      render: async (item) => {
        const place = await read();
        const html = place ? reviewsHtml(place, item.count, item.lowest) : '';
        return html ? `<style>${CSS}</style>${html}` : '';
      },
    });
    api.addBlock({
      name: 'google-hours',
      label: 'Godziny otwarcia z Google',
      icon: 'clock',
      category: 'dynamic',
      description: 'Godziny ustawione w wizytówce.',
      fields: [],
      render: async () => {
        const lines = (await read())?.regularOpeningHours?.weekdayDescriptions ?? [];
        return lines.length
          ? `<style>${CSS}</style><ul class="gp-hours">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`
          : '';
      },
    });
  },
} satisfies Plugin;
