import type { Block } from './blocks.ts';
import type { Field } from './fields.ts';
import { readLines } from './field-lines.ts';
import { formula, TOC } from './finish-text.ts';
import { locate } from './geocode.ts';
import { language, t } from './i18n.ts';
import { mapHtml, type MapPoint } from './listing.ts';
import { option } from './options.ts';
import { formatDate, permalink } from './posts.ts';
import { hasVoted, isOver, pollId, votes } from './polls.ts';
import { siteUrl } from './render.ts';
import { networkOf, socialPost } from './social-card.ts';
import { escapeHtml, safeUrl } from './util.ts';
import { currentVisit } from './visit.ts';
import { fromLocalDate } from './when.ts';
import { imageTag } from './media.ts';

/** Blocks for everyday writing. Each of them says everything without scripts and works with a keyboard. */
const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
const lines = (value: unknown): string[] =>
  String(value ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
const parts = (line: string): string[] => line.split('|').map((part) => part.trim());
const facts = (data: Record<string, unknown>): string =>
  `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c')}</script>`;
/** A list with one thing in a line. */
const each: Pick<Field, 'type' | 'lines'> = { type: 'textarea', lines: { fields: [{ name: 'text', label: 'Pozycja', type: 'text' }] } };
const hint = (text: string): string => `<p>${say(text)}</p>`;
const minutes = (value: unknown): string => {
  const all = Math.max(0, Math.round(Number(value) || 0));
  const [hours, rest] = [Math.floor(all / 60), all % 60];
  return [hours && t('{count} godz.', { count: hours }), rest && t('{count} min', { count: rest })].filter(Boolean).join(' ');
};
const duration = (value: unknown): string | undefined => (Number(value) > 0 ? `PT${Math.round(Number(value))}M` : undefined);
const stars = (value: number, most = 5): string =>
  `<span class="stars" role="img" aria-label="${say('Ocena: {value} na {most}', { value, most })}" style="--share:${Math.round((value / most) * 100)}%"></span>`;
const number = (value: unknown): number | null => {
  const text = String(value ?? '')
    .replace(/\s/g, '')
    .replace(',', '.');
  return text && Number.isFinite(Number(text)) ? Number(text) : null;
};
const day = (value: unknown): string => (/^\d{4}-\d\d-\d\d$/.test(String(value ?? '')) ? String(value) : '');

async function points(source: unknown): Promise<MapPoint[]> {
  const found = await Promise.all(
    lines(source)
      .slice(0, 50)
      .map(async (line): Promise<MapPoint | null> => {
        const [title, address = '', text = '', url = ''] = parts(line);
        const place = address || title;
        // One bad address must not take the others off the map.
        const spot = await locate(place).catch(() => null);
        return spot ? { at: [spot.lat, spot.lng], title, ...(text ? { text } : {}), ...(safeUrl(url) ? { url: safeUrl(url) } : {}) } : null;
      }),
  );
  return found.filter((point): point is MapPoint => !!point);
}
interface Question {
  text: string;
  answers: { text: string; right: boolean }[];
  why: string;
}
/** Questions of a quiz: a line with the question, answers from new lines with `-` or `*` for the right one, and `>` for the explanation. */
export function questionsOf(source: unknown): Question[] {
  const list = readLines(source, { format: 'quiz', fields: [] }).map(({ question, answers, why }): Question => ({
    text: question,
    answers,
    why,
  }));
  return list.filter((item) => item.answers.length > 1);
}
export const pollAnswers = (source: unknown): string[] => [...new Set(lines(source))].slice(0, 20);
export async function pollHtml(question: string, answers: string[], address: string, back: string, until = ''): Promise<string> {
  const over = isOver(until);
  const ends =
    day(until) &&
    ` ${say(over ? 'Głosowanie skończyło się {date}.' : 'Głosowanie trwa do {date}.', { date: formatDate(`${until}T12:00:00Z`) })}`;
  const id = pollId(question, answers);
  const counts = await votes(id);
  const total = answers.reduce((sum, answer) => sum + (counts.get(answer) ?? 0), 0);
  if (!over && !(await hasVoted(id, address)))
    return `<form method="post" action="/pressa/poll"><input type="hidden" name="poll" value="${id}"><input type="hidden" name="back" value="${escapeHtml(back)}"><fieldset><legend>${escapeHtml(question)}</legend>${answers.map((answer, index) => `<label><input type="radio" name="answer" value="${index}" required> ${escapeHtml(answer)}</label>`).join('')}</fieldset><button>${say('Głosuję')}</button>${ends && `<p class="muted">${ends.trim()}</p>`}</form>`;
  return `<div role="group" aria-label="${escapeHtml(question)}"><p class="poll-question">${escapeHtml(question)}</p><ul class="poll-results">${answers
    .map((answer) => {
      const share = total ? Math.round(((counts.get(answer) ?? 0) / total) * 100) : 0;
      return `<li style="--share:${share}%"><span>${escapeHtml(answer)}</span> <b>${share}%</b></li>`;
    })
    .join('')}</ul><p class="muted">${say('Głosów: {count}', { count: total })}${ends && `.${ends}`}</p></div>`;
}

export const moreBlocks = (): Block[] => [
  {
    name: 'toc',
    label: 'Spis treści',
    icon: 'tree',
    category: 'text',
    description: 'Odnośniki do nagłówków tej treści.',
    keywords: 'nawigacja nagłówki',
    fields: [
      {
        name: 'title',
        label: 'Tytuł',
        type: 'text',
        get default() {
          return t('W tym artykule');
        },
      },
      { name: 'depth', label: 'Nagłówki', type: 'select', required: true, default: '3', options: { 2: 'Tylko H2', 3: 'H2 i H3' } },
    ],
    render: ({ title, depth }, post) =>
      (post ? '' : `<p><b>${escapeHtml(title ?? '')}</b><br>${say('Tu będzie spis nagłówków tej treści.')}</p>`) ||
      `${TOC}${depth === '2' ? 2 : 3}" data-title="${escapeHtml(title ?? '')}"></nav>`,
  },
  {
    name: 'notes',
    label: 'Przypisy',
    icon: 'notes',
    category: 'text',
    description: 'Miejsce na listę przypisów. Bez tego bloku stoją na końcu.',
    keywords: 'źródła bibliografia odnośniki',
    fields: [],
    render: (_, post) => (post ? '<div data-notes=""></div>' : hint('Tu będzie lista przypisów.')),
  },
  {
    name: 'math',
    label: 'Wzór matematyczny',
    icon: 'math',
    category: 'text',
    description: 'Wzór w zapisie TeX. W tekście wpisz go między \\( i \\).',
    keywords: 'równanie latex tex matematyka',
    fields: [{ name: 'tex', label: 'Wzór w TeX', type: 'textarea', default: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}' }],
    render: ({ tex }) =>
      tex ? `<div class="block-math" tabindex="0" role="group" aria-label="${say('Wzór matematyczny')}">${formula(tex, true)}</div>` : '',
  },
  {
    name: 'map',
    label: 'Mapa',
    icon: 'map',
    category: 'media',
    description: 'Miejsca na mapie, którą gość włącza sam.',
    keywords: 'dojazd adres lokalizacja openstreetmap',
    fields: [
      {
        name: 'places',
        label: 'Miejsca',
        type: 'textarea',
        max: 50,
        lines: {
          button: 'Dodaj miejsce',
          fields: [
            { name: 'title', label: 'Nazwa', type: 'text', placeholder: 'Biuro' },
            { name: 'place', label: 'Adres albo współrzędne', type: 'text', placeholder: 'Rynek 1, Kraków' },
            { name: 'text', label: 'Opis', type: 'text', placeholder: 'pn.-pt. 9:00-17:00' },
            { name: 'url', label: 'Odnośnik', type: 'url', placeholder: 'https://' },
          ],
        },
      },
      { name: 'zoom', label: 'Przybliżenie', type: 'number', default: 15, min: 3, max: 18 },
    ],
    render: async ({ places, zoom }) => {
      const list = await points(places);
      return list.length
        ? mapHtml({ points: list, zoom: list.length === 1 ? zoom : undefined })
        : hint('Wpisz miejsca w ustawieniach bloku. Pokażemy te, które uda się znaleźć.');
    },
  },
  {
    name: 'countdown',
    label: 'Odliczanie',
    icon: 'clock',
    category: 'dynamic',
    description: 'Ile zostało do premiery, wydarzenia albo końca promocji.',
    keywords: 'zegar licznik termin promocja wydarzenie premiera',
    fields: [
      { name: 'date', label: 'Dzień', type: 'date', required: true },
      { name: 'time', label: 'Godzina', type: 'time', default: '12:00', help: 'Według strefy czasowej witryny, tak samo dla każdego.' },
      { name: 'title', label: 'Nad zegarem', type: 'text', placeholder: 'Do końca promocji' },
      { name: 'done', label: 'Tekst po terminie', type: 'text', placeholder: 'Promocja się skończyła', help: 'Puste: blok zniknie.' },
    ],
    render: ({ date, time, title, done }) => {
      const end = day(date) && fromLocalDate(`${date}T${/^\d\d:\d\d/.test(time) ? time.slice(0, 5) : '00:00'}`, option('timezone'));
      if (!end) return hint('Wybierz dzień w ustawieniach bloku.');
      const over = Date.parse(end) <= Date.now();
      // Kept pages may be a while older than the end, so both texts are there and the script changes one for the other on time.
      return `<div class="block-countdown${over ? ' is-over' : ''}${done ? '' : ' has-no-end'}" data-use="countdown" data-until="${end}"><div class="countdown-left"${over ? ' hidden' : ''}>${title ? `<p class="countdown-title">${escapeHtml(title)}</p>` : ''}<div class="countdown-clock" aria-hidden="true"></div><p class="countdown-date"><time datetime="${end}">${escapeHtml(formatDate(end, { dateStyle: 'full', timeStyle: 'short' }))}</time></p></div>${done ? `<p class="countdown-done"${over ? '' : ' hidden'}>${escapeHtml(done)}</p>` : ''}</div>`;
    },
  },
  {
    name: 'hotspots',
    label: 'Punkty na obrazie',
    icon: 'map',
    category: 'media',
    description: 'Obraz z numerami, a pod każdym opis.',
    keywords: 'hotspot produkt plan mapa schemat',
    fields: [
      { name: 'image', label: 'Obraz', type: 'image' },
      {
        name: 'points',
        label: 'Punkty',
        type: 'textarea',
        max: 20,
        lines: {
          button: 'Dodaj punkt',
          fields: [
            { name: 'x', label: 'Od lewej (%)', type: 'number', min: 0, max: 100 },
            { name: 'y', label: 'Od góry (%)', type: 'number', min: 0, max: 100 },
            { name: 'title', label: 'Nazwa', type: 'text' },
            { name: 'text', label: 'Opis', type: 'textarea' },
            { name: 'url', label: 'Adres odnośnika', type: 'text', placeholder: 'https:// albo /strona/' },
          ],
        },
      },
    ],
    render: async ({ image, points: source }) => {
      const picture = await imageTag(Number(image) || null, { sizes: '(max-width: 60rem) 100vw, 60rem' });
      if (!picture) return hint('Wybierz obraz w ustawieniach bloku.');
      const place = (value: string): number => Math.min(100, Math.max(0, number(value) ?? 50));
      const list = lines(source)
        .slice(0, 20)
        .map((line) => {
          const [x = '', y = '', title = '', text = '', url = ''] = parts(line);
          return { x: place(x), y: place(y), title, text, url: safeUrl(url) };
        });
      const group = pollId(String(source ?? ''), []).slice(0, 8);
      return `<div class="block-hotspots" data-use="hotspots">${picture}${list
        .map(({ x, y, title, text, url }, index) => {
          const name = title || t('Punkt {number}', { number: index + 1 });
          return `<details name="spots-${group}" class="hotspot${y > 55 ? ' is-up' : ''}" style="--x:${x}%;--y:${y}%"><summary aria-label="${escapeHtml(name)}"><span aria-hidden="true">${index + 1}</span></summary><div><strong>${escapeHtml(name)}</strong>${text ? `<p>${escapeHtml(text)}</p>` : ''}${url ? `<a href="${escapeHtml(url)}">${say('Zobacz więcej')}</a>` : ''}</div></details>`;
        })
        .join('')}</div>`;
    },
  },
  {
    name: 'counters',
    label: 'Liczniki',
    icon: 'timer',
    category: 'text',
    description: 'Duże liczby z podpisami.',
    keywords: 'statystyki liczby osiągnięcia',
    fields: [
      {
        name: 'items',
        label: 'Liczby',
        type: 'textarea',
        get default() {
          return `250 | ${t('zadowolonych klientów')}\n12 | ${t('lat na rynku')}`;
        },
        max: 8,
        lines: {
          button: 'Dodaj liczbę',
          fields: [
            { name: 'value', label: 'Liczba', type: 'text', placeholder: '250' },
            { name: 'text', label: 'Podpis', type: 'text' },
          ],
        },
      },
    ],
    render: ({ items }) =>
      `<dl class="block-counters" data-use="counters">${lines(items)
        .slice(0, 8)
        .map((line) => {
          const [value, text = ''] = parts(line);
          return `<div><dt>${escapeHtml(text)}</dt><dd>${escapeHtml(value)}</dd></div>`;
        })
        .join('')}</dl>`,
  },
  {
    name: 'social-post',
    label: 'Wpis z mediów społecznościowych',
    icon: 'social',
    category: 'media',
    description: 'Wpis jako zwykły tekst z odnośnikiem, bez skryptów śledzących.',
    keywords: 'twitter x facebook instagram tiktok mastodon bluesky linkedin',
    fields: [
      {
        name: 'url',
        label: 'Adres wpisu',
        type: 'url',
        placeholder: 'https://',
        help: 'Treść z X, Bluesky, Mastodona, Reddita i TikToka pobierzemy raz i zapamiętamy. Z innych serwisów przepisz ją niżej.',
      },
      { name: 'author', label: 'Autor', type: 'text' },
      { name: 'text', label: 'Treść', type: 'textarea' },
      { name: 'date', label: 'Data', type: 'date' },
    ],
    render: async ({ url, author, text, date }) => {
      if (!url) return hint('Wklej adres wpisu w ustawieniach bloku.');
      const post = text ? null : await socialPost(url);
      const [who, words, when] = [author || post?.author || '', text || post?.text || '', day(date) || day(post?.date)];
      const network = networkOf(url);
      return `<figure class="block-post-card">${words ? `<blockquote cite="${escapeHtml(url)}"><p>${escapeHtml(words).replace(/\n/g, '<br>')}</p></blockquote>` : ''}<figcaption>${who ? `<b>${escapeHtml(who)}</b> ` : ''}<a href="${escapeHtml(url)}" rel="noopener">${say('Zobacz w serwisie {name}', { name: network })}</a>${when ? ` <time datetime="${when}">${formatDate(`${when}T12:00:00.000Z`)}</time>` : ''}</figcaption></figure>`;
    },
  },
  {
    name: 'recipe',
    label: 'Przepis',
    icon: 'recipe',
    category: 'text',
    description: 'Składniki i kroki z danymi dla wyszukiwarek.',
    keywords: 'kulinarny gotowanie składniki',
    fields: [
      { name: 'name', label: 'Nazwa', type: 'text', required: true },
      { name: 'about', label: 'Opis', type: 'textarea' },
      { name: 'image', label: 'Zdjęcie', type: 'text', pick: 'image/' },
      { name: 'servings', label: 'Porcje', type: 'text', placeholder: '4' },
      { name: 'prep', label: 'Przygotowanie (min)', type: 'number', min: 0 },
      { name: 'cook', label: 'Gotowanie (min)', type: 'number', min: 0 },
      { name: 'calories', label: 'Kalorie w porcji', type: 'number', min: 0 },
      { name: 'ingredients', label: 'Składniki', ...each },
      { name: 'steps', label: 'Kroki', ...each },
    ],
    render: async ({ name, about, image, servings, prep, cook, calories, ingredients, steps }, post) => {
      const [needed, todo] = [lines(ingredients), lines(steps)];
      if (!name) return hint('Podaj nazwę przepisu w ustawieniach bloku.');
      const src = safeUrl(image ?? '');
      const times = [
        [t('Porcje'), servings],
        [t('Przygotowanie'), minutes(prep)],
        [t('Gotowanie'), minutes(cook)],
        [t('W porcji'), calories ? `${calories} kcal` : ''],
      ].filter(([, value]) => value);
      return `<section class="block-recipe"><h2>${escapeHtml(name)}</h2>${about ? `<p>${escapeHtml(about)}</p>` : ''}${src ? `<img src="${escapeHtml(src)}" alt="" loading="lazy">` : ''}${times.length ? `<dl class="block-facts">${times.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`).join('')}</dl>` : ''}${needed.length ? `<h3>${say('Składniki')}</h3><ul class="recipe-list">${needed.map((item) => `<li><label><input type="checkbox"> <span>${escapeHtml(item)}</span></label></li>`).join('')}</ul>` : ''}${todo.length ? `<h3>${say('Przygotowanie')}</h3><ol>${todo.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>` : ''}</section>${needed.length && todo.length ? facts({ '@type': 'Recipe', name, description: about || undefined, image: src ? [siteUrl(src)] : undefined, datePublished: post?.published_at ?? undefined, author: { '@type': 'Organization', name: option('site_title') }, recipeYield: servings || undefined, prepTime: duration(prep), cookTime: duration(cook), totalTime: duration((Number(prep) || 0) + (Number(cook) || 0)), nutrition: calories ? { '@type': 'NutritionInformation', calories: `${calories} kcal` } : undefined, recipeIngredient: needed, recipeInstructions: todo.map((text) => ({ '@type': 'HowToStep', text })) }) : ''}`;
    },
  },
  {
    name: 'job',
    label: 'Oferta pracy',
    icon: 'job',
    category: 'text',
    description: 'Ogłoszenie z danymi, które czyta Google dla szukających pracy.',
    keywords: 'rekrutacja etat zatrudnienie',
    fields: [
      { name: 'title', label: 'Stanowisko', type: 'text', required: true },
      { name: 'text', label: 'Opis', type: 'textarea', help: 'Pusty wiersz zaczyna nowy akapit.' },
      { name: 'duties', label: 'Zadania', ...each },
      { name: 'needs', label: 'Wymagania', ...each },
      { name: 'offer', label: 'Co dajemy', ...each },
      {
        name: 'kind',
        label: 'Wymiar',
        type: 'select',
        required: true,
        default: 'FULL_TIME',
        options: {
          FULL_TIME: 'Cały etat',
          PART_TIME: 'Część etatu',
          CONTRACTOR: 'Zlecenie lub B2B',
          TEMPORARY: 'Na czas określony',
          INTERN: 'Staż',
        },
      },
      { name: 'low', label: 'Wynagrodzenie od', type: 'text' },
      { name: 'high', label: 'Wynagrodzenie do', type: 'text' },
      { name: 'currency', label: 'Waluta', type: 'text', default: 'PLN' },
      {
        name: 'per',
        label: 'Za',
        type: 'select',
        required: true,
        default: 'MONTH',
        options: { HOUR: 'godzinę', MONTH: 'miesiąc', YEAR: 'rok' },
      },
      { name: 'company', label: 'Firma', type: 'text', help: 'Puste: nazwa witryny.' },
      { name: 'street', label: 'Ulica', type: 'text' },
      { name: 'city', label: 'Miejscowość', type: 'text' },
      { name: 'postcode', label: 'Kod pocztowy', type: 'text' },
      { name: 'country', label: 'Kraj (kod)', type: 'text', default: 'PL' },
      { name: 'remote', label: 'Praca zdalna', type: 'toggle' },
      { name: 'until', label: 'Zgłoszenia do', type: 'date' },
      { name: 'apply', label: 'Adres zgłoszenia', type: 'text', placeholder: 'mailto:praca@example.com' },
    ],
    render: (data, post) => {
      if (!data.title) return hint('Podaj stanowisko w ustawieniach bloku.');
      const [low, high] = [number(data.low), number(data.high)];
      const kind = (
        {
          FULL_TIME: t('Cały etat'),
          PART_TIME: t('Część etatu'),
          CONTRACTOR: t('Zlecenie lub B2B'),
          TEMPORARY: t('Na czas określony'),
          INTERN: t('Staż'),
        } as Record<string, string>
      )[data.kind];
      const per = ({ HOUR: t('za godzinę'), MONTH: t('miesięcznie'), YEAR: t('rocznie') } as Record<string, string>)[data.per];
      const money =
        low || high
          ? `${[low, high]
              .filter((item) => item !== null)
              .map((item) => new Intl.NumberFormat(language()).format(item!))
              .join('-')} ${data.currency} ${per}`
          : '';
      const until = day(data.until);
      const over = !!until && until < new Date().toISOString().slice(0, 10);
      const list = (label: string, source: unknown): string =>
        lines(source).length
          ? `<h3>${escapeHtml(label)}</h3><ul>${lines(source)
              .map((item) => `<li>${escapeHtml(item)}</li>`)
              .join('')}</ul>`
          : '';
      const text = String(data.text ?? '')
        .split(/\n{2,}/)
        .filter((part) => part.trim())
        .map((part) => `<p>${escapeHtml(part.trim()).replace(/\n/g, '<br>')}</p>`)
        .join('');
      const body = `${text}${list(t('Zadania'), data.duties)}${list(t('Wymagania'), data.needs)}${list(t('Co dajemy'), data.offer)}`;
      const apply = safeUrl(data.apply ?? '');
      const rows = [
        [t('Wymiar'), kind],
        [t('Wynagrodzenie'), money],
        [t('Miejsce'), [data.city, data.remote ? t('praca zdalna') : ''].filter(Boolean).join(', ')],
        [t('Zgłoszenia do'), until ? formatDate(`${until}T12:00:00.000Z`) : ''],
      ].filter(([, value]) => value);
      const place = data.city
        ? {
            '@type': 'Place',
            address: {
              '@type': 'PostalAddress',
              streetAddress: data.street || undefined,
              addressLocality: data.city,
              postalCode: data.postcode || undefined,
              addressCountry: data.country || undefined,
            },
          }
        : undefined;
      return `<section class="block-job"><h2>${escapeHtml(data.title)}</h2><dl class="block-facts">${rows.map(([label, value]) => `<div><dt>${escapeHtml(label!)}</dt><dd>${escapeHtml(value!)}</dd></div>`).join('')}</dl>${body}${over ? `<p><strong>${say('Ta rekrutacja już się skończyła.')}</strong></p>` : apply ? `<div class="block-buttons"><a class="block-button" href="${escapeHtml(apply)}">${say('Aplikuj')}</a></div>` : ''}</section>${!over && body && (place || data.remote) ? facts({ '@type': 'JobPosting', title: data.title, description: body, datePosted: (post?.published_at ?? new Date().toISOString()).slice(0, 10), validThrough: until ? `${until}T23:59` : undefined, employmentType: data.kind, hiringOrganization: { '@type': 'Organization', name: data.company || option('site_title'), sameAs: siteUrl('/') }, jobLocation: place, ...(data.remote ? { jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: data.country || 'PL' } } : {}), baseSalary: low || high ? { '@type': 'MonetaryAmount', currency: data.currency, value: { '@type': 'QuantitativeValue', minValue: low ?? undefined, maxValue: high ?? undefined, unitText: data.per } } : undefined }) : ''}`;
    },
  },
  {
    name: 'review',
    label: 'Recenzja',
    icon: 'star',
    category: 'text',
    description: 'Ocena z plusami, minusami i danymi dla wyszukiwarek.',
    keywords: 'ocena gwiazdki test',
    fields: [
      { name: 'item', label: 'Co oceniasz', type: 'text', required: true },
      {
        name: 'kind',
        label: 'Rodzaj',
        type: 'select',
        required: true,
        default: 'Product',
        options: {
          Product: 'Produkt',
          Book: 'Książka',
          Movie: 'Film',
          Restaurant: 'Restauracja',
          SoftwareApplication: 'Program',
          LocalBusiness: 'Firma',
          Course: 'Kurs',
        },
      },
      { name: 'rating', label: 'Ocena od 1 do 5', type: 'number', default: 4, min: 1, max: 5, step: 0.5 },
      { name: 'summary', label: 'Podsumowanie', type: 'textarea' },
      { name: 'pros', label: 'Plusy', ...each },
      { name: 'cons', label: 'Minusy', ...each },
      { name: 'author', label: 'Autor recenzji', type: 'text', help: 'Puste: autor wpisu.' },
    ],
    render: async ({ item, kind, rating, summary, pros, cons, author }, post) => {
      if (!item) return hint('Podaj, co oceniasz, w ustawieniach bloku.');
      const { findUser } = await import('./users.ts');
      const who = author || (await findUser(post?.author_id ?? null))?.name || option('site_title');
      const [good, weak] = [lines(pros), lines(cons)];
      const list = (label: string, items: string[], look: string): string =>
        items.length
          ? `<div class="${look}"><h3>${escapeHtml(label)}</h3><ul>${items.map((one) => `<li>${escapeHtml(one)}</li>`).join('')}</ul></div>`
          : '';
      const notes = (items: string[]) =>
        items.length
          ? { '@type': 'ItemList', itemListElement: items.map((name, index) => ({ '@type': 'ListItem', position: index + 1, name })) }
          : undefined;
      return `<section class="block-review"><h2>${escapeHtml(item)}</h2><p class="review-mark">${stars(rating)} <b>${new Intl.NumberFormat(language()).format(rating)}</b> <span>/ 5</span></p>${summary ? `<p>${escapeHtml(summary)}</p>` : ''}<div class="review-sides">${list(t('Plusy'), good, 'is-good')}${list(t('Minusy'), weak, 'is-weak')}</div></section>${facts({ '@type': 'Review', itemReviewed: { '@type': kind, name: item }, reviewRating: { '@type': 'Rating', ratingValue: rating, bestRating: 5, worstRating: 1 }, author: { '@type': 'Person', name: who }, reviewBody: summary || undefined, datePublished: post?.published_at?.slice(0, 10), positiveNotes: notes(good), negativeNotes: notes(weak), ...(post && post.status === 'publish' ? { url: siteUrl(await permalink(post)) } : {}) })}`;
    },
  },
  {
    name: 'poll',
    label: 'Ankieta',
    icon: 'poll',
    category: 'dynamic',
    description: 'Jedno pytanie, a po głosie wyniki.',
    keywords: 'głosowanie sonda',
    fields: [
      { name: 'question', label: 'Pytanie', type: 'text', required: true },
      {
        name: 'answers',
        label: 'Odpowiedzi',
        type: 'textarea',
        help: 'Zmiana pytania albo odpowiedzi zaczyna liczenie od nowa.',
        max: 20,
        lines: { button: 'Dodaj odpowiedź', fields: [{ name: 'text', label: 'Odpowiedź', type: 'text' }] },
      },
      {
        name: 'until',
        label: 'Ostatni dzień głosowania',
        type: 'date',
        help: 'Po tym dniu zostają same wyniki. Puste: bez końca.',
      },
    ],
    render: async ({ question, answers, until }) => {
      const list = pollAnswers(answers);
      if (!question || list.length < 2) return hint('Wpisz pytanie i co najmniej dwie odpowiedzi w ustawieniach bloku.');
      const visit = currentVisit();
      // Kept pages are the same for everybody, so whether this person has voted is asked for by the script or shown after a vote.
      const known = visit?.url.searchParams.has('poll');
      return `<div class="block-poll" id="poll-${pollId(question, list)}" data-use="poll" data-poll="${pollId(question, list)}">${await pollHtml(question, list, known ? visit!.address : '', visit?.url.pathname ?? '/', day(until))}</div>`;
    },
  },
  {
    name: 'quiz',
    label: 'Quiz',
    icon: 'question',
    category: 'dynamic',
    description: 'Pytania z odpowiedziami i wynikiem.',
    keywords: 'test wiedzy pytania',
    fields: [
      {
        name: 'questions',
        label: 'Pytania',
        type: 'textarea',
        get default() {
          return `${t('Ile nóg ma pająk?')}\n- 6\n* 8\n> ${t('Pająki mają cztery pary nóg.')}`;
        },
        max: 50,
        lines: {
          format: 'quiz',
          button: 'Dodaj pytanie',
          fields: [
            { name: 'question', label: 'Pytanie', type: 'text' },
            { name: 'answers', label: 'Odpowiedzi', type: 'repeater', button: 'Dodaj odpowiedź' },
            { name: 'why', label: 'Wyjaśnienie', type: 'text' },
          ],
        },
      },
    ],
    render: ({ questions }) => {
      const list = questionsOf(questions).slice(0, 50);
      if (!list.length) return hint('Wpisz pytania w ustawieniach bloku.');
      const id = pollId(JSON.stringify(list), []).slice(0, 8);
      return `<div class="block-quiz" data-use="quiz" data-words="${escapeHtml(JSON.stringify({ check: t('Sprawdź odpowiedzi'), again: t('Jeszcze raz'), good: t('Dobrze.'), bad: t('Źle.'), result: t('Twój wynik: {right} z {all}', { right: '{right}', all: '{all}' }), missing: t('Odpowiedz na wszystkie pytania.') }))}">${list
        .map((item, index) => {
          const right = item.answers.filter((answer) => answer.right);
          const many = right.length > 1;
          return `<fieldset data-right="${item.answers.flatMap((answer, at) => (answer.right ? [at] : [])).join(',')}"><legend>${index + 1}. ${escapeHtml(item.text)}</legend>${item.answers.map((answer, at) => `<label><input type="${many ? 'checkbox' : 'radio'}" name="quiz-${id}-${index}" value="${at}"> ${escapeHtml(answer.text)}</label>`).join('')}<details><summary>${say('Pokaż odpowiedź')}</summary><p><b>${escapeHtml(right.map((answer) => answer.text).join(', '))}</b>${item.why ? ` ${escapeHtml(item.why)}` : ''}</p></details></fieldset>`;
        })
        .join('')}</div>`;
    },
  },
];
