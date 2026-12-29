import { secret } from '@/core/fields';
import { isLanguage, language, t, withLanguage } from '@/core/i18n';
import { call } from '@/core/outbox';
import { option } from '@/core/options';
import type { Plugin } from '@/core/plugins';
import { escapeHtml, safeUrl, slugify } from '@/core/util';
import { currentVisit } from '@/core/visit';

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
const PLACE = /^[\w-]{10,300}$/;
interface Branch {
  key: string;
  name: string;
  place: string;
}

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
  '.gp ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:18px;margin:20px 0 0;padding:0;list-style:none}.gp li{padding:18px 20px;border:1px solid var(--line);border-radius:var(--radius)}.gp blockquote{margin:8px 0;padding:0;border:0}.gp-stars{display:inline-grid;color:#8b93a5;letter-spacing:.08em}.gp-stars span{grid-area:1/1;overflow:hidden;white-space:nowrap}.gp-stars span:first-child{z-index:1;color:#b06000}.gp-place section+section{margin-top:32px}.gp-hours{display:grid;gap:4px;padding:0;list-style:none}';

export default {
  slug: 'google-place',
  name: 'Wizytówka Google',
  version: '1.1.0',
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
          name: 'branches',
          label: 'Inne oddziały',
          type: 'repeater',
          button: 'Dodaj oddział',
          help: 'W bloku wybierzesz, który oddział pokazać, albo wszystkie naraz.',
          fields: [
            { name: 'name', label: 'Nazwa', type: 'text', required: true },
            { name: 'place', label: 'Identyfikator miejsca (Place ID)', type: 'text', required: true },
          ],
        },
        {
          name: 'key',
          label: 'Klucz API',
          type: 'secret',
          help: 'Klucz Google Cloud z włączonym Places API (New). Google liczy opłaty według swojego cennika, a my pytamy najwyżej raz na godzinę o każdy oddział i tylko wtedy, gdy ktoś ogląda blok.',
        },
      ],
    },
  ],
  register(api) {
    const kept = new Map<string, { at: number; place: Place | null }>();
    const asked = new Map<string, Promise<Place | null>>();
    const branches = (): Branch[] => {
      const { place = '', branches: others = [] } = api.settings() as { place?: string; branches?: { name: string; place: string }[] };
      return [
        { key: 'main', name: '', place },
        ...others.map((one) => ({ key: slugify(one.name), name: one.name, place: String(one.place ?? '').trim() })),
      ].filter((one) => PLACE.test(one.place));
    };
    const chosen = (key: string): Branch[] => {
      const list = branches();
      return key === 'all' ? list : [list.find((one) => one.key === key) ?? list[0]].filter(Boolean);
    };
    /** Asks Google. However many people wait for the answer, the question is one. */
    function ask(id: string, code: string): Promise<Place | null> {
      const mark = `${id}:${code}`;
      const going = asked.get(mark);
      if (going) return going;
      const known = kept.get(mark);
      const work = call(
        `https://places.googleapis.com/v1/places/${id}?${new URLSearchParams({ languageCode: code })}`,
        { headers: { 'X-Goog-Api-Key': secret(String(api.settings().key ?? '')), 'X-Goog-FieldMask': FIELDS } },
        5000,
      )
        .catch((error) => {
          console.error('[google-place]', (error as Error).message);
          return null;
        })
        .then((place: Place | null) => {
          // A failure is remembered for a shorter while, and visitors still see what was known before.
          const one = place ? { at: Date.now(), place } : { at: Date.now() - HOUR + 5 * 6e4, place: known?.place ?? null };
          kept.set(mark, one);
          return one.place;
        })
        .finally(() => asked.delete(mark));
      asked.set(mark, work);
      return work;
    }
    async function read({ place: id }: Branch): Promise<Place | null> {
      if (!secret(String(api.settings().key ?? ''))) return null;
      const known = kept.get(`${id}:${language()}`);
      if (known && Date.now() - known.at < HOUR) return known.place;
      const fresh = ask(id, language());
      // What is a little old is shown at once, and the new version waits for the next person.
      return known?.place && Date.now() - known.at < 3 * HOUR ? known.place : fresh;
    }
    const BLOCKS: Record<string, (place: Place, item: Record<string, any>) => string> = {
      reviews: (place, item) =>
        reviewsHtml(place, Math.min(5, Math.max(0, Number(item.count) || 0)), Math.min(5, Math.max(1, Number(item.lowest) || 1))),
      hours: (place) => {
        const lines = place.regularOpeningHours?.weekdayDescriptions ?? [];
        return lines.length ? `<ul class="gp-hours">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : '';
      },
    };
    const contentOf = async (kind: string, item: Record<string, any>): Promise<string> => {
      const list = chosen(String(item.branch ?? ''));
      const parts = await Promise.all(
        list.map(async (branch) => {
          const place = await read(branch);
          const html = place ? BLOCKS[kind](place, item) : '';
          return html && list.length > 1
            ? `<section><h3>${escapeHtml(branch.name || place?.displayName?.text || '')}</h3>${html}</section>`
            : html;
        }),
      );
      return parts.join('');
    };
    /**
     * A page kept for later must not hold the content of Google, and nobody should wait for it, so
     * the page leaves a place for it. The editor, which runs no scripts of blocks, shows it at once.
     */
    const block = async (kind: string, item: Record<string, any>): Promise<string> => {
      const list = chosen(String(item.branch ?? ''));
      if (!list.length || !api.settings().key) return '';
      if (!currentVisit()) return `<style>${CSS}</style>${await contentOf(kind, item)}`;
      const query = {
        block: kind,
        branch: String(item.branch ?? ''),
        ...(kind === 'reviews' ? { count: String(item.count ?? 3), lowest: String(item.lowest ?? 1) } : {}),
      };
      const link = `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: list[0].name || option('site_title'), query_place_id: list[0].place })}`;
      return `<style>${CSS}</style><div class="gp-place" data-plugin="google-place" data-google="${escapeHtml(JSON.stringify(query))}" aria-busy="true"><a href="${escapeHtml(link)}" rel="noopener nofollow" target="_blank">${escapeHtml(kind === 'hours' ? t('Godziny otwarcia w Google') : t('Opinie w Google'))}</a></div>`;
    };
    api.addRoute('show', async ({ url }) => {
      const kind = url.searchParams.get('block') ?? '';
      const code = url.searchParams.get('lang') ?? '';
      if (!Object.hasOwn(BLOCKS, kind) || !isLanguage(code)) return new Response(null, { status: 404 });
      const html = await withLanguage(code, true, () => contentOf(kind, Object.fromEntries(url.searchParams)));
      return new Response(html || null, {
        status: html ? 200 : 204,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' },
      });
    });
    const branch = {
      name: 'branch',
      label: 'Oddział',
      type: 'select' as const,
      get options(): Record<string, string> {
        return { ...Object.fromEntries(branches().map((one) => [one.key, one.name || t('Główny')])), all: t('Wszystkie oddziały') };
      },
      help: 'Puste: główny.',
    };
    api.addBlock({
      name: 'google-reviews',
      label: 'Opinie Google',
      icon: 'star',
      category: 'dynamic',
      description: 'Ocena i najnowsze opinie z wizytówki.',
      keywords: 'gwiazdki recenzje',
      fields: [
        branch,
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
      render: (item) => block('reviews', item),
    });
    api.addBlock({
      name: 'google-hours',
      label: 'Godziny otwarcia z Google',
      icon: 'clock',
      category: 'dynamic',
      description: 'Godziny ustawione w wizytówce.',
      fields: [branch],
      render: (item) => block('hours', item),
    });
  },
} satisfies Plugin;
