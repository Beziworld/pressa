import { t } from '../t';
export interface BlockInfo { name: string; label: string; icon: string; category: string; description?: string; keywords?: string; html: string }
export const CATEGORIES: Record<string, string> = { text: t('Tekst'), media: t('Media'), layout: t('Układ'), dynamic: t('Dynamiczne') };

const column = (content = '<p></p>'): string => `<div class="block-column">${content}</div>`;
export const CATALOG: BlockInfo[] = [
  { name: 'paragraph', label: t('Akapit'), icon: 'paragraph', category: 'text', html: '<p></p>', keywords: 'tekst', description: t('Podstawowy blok każdej treści.') },
  { name: 'heading', label: t('Nagłówek'), icon: 'heading', category: 'text', html: '<h2></h2>', keywords: 'tytuł h2 h3', description: t('Dzieli treść na części i buduje spis treści.') },
  { name: 'bulletList', label: t('Lista'), icon: 'list', category: 'text', html: '<ul><li><p></p></li></ul>', keywords: 'punkty wypunktowanie', description: t('Lista punktowana.') },
  { name: 'orderedList', label: t('Lista numerowana'), icon: 'ordered', category: 'text', html: '<ol><li><p></p></li></ol>', keywords: 'kroki', description: t('Kroki albo ranking.') },
  { name: 'blockquote', label: t('Cytat'), icon: 'quote', category: 'text', html: '<blockquote><p></p></blockquote>', keywords: 'opinia', description: t('Wyróżniona wypowiedź.') },
  { name: 'callout', label: t('Ramka'), icon: 'info', category: 'text', html: '<div class="block-callout"><p></p></div>', keywords: 'uwaga informacja wskazówka', description: t('Wskazówka, uwaga albo podsumowanie.') },
  { name: 'details', label: t('Rozwijana treść'), icon: 'question', category: 'text', html: '<details class="block-details"><summary></summary><div class="block-details-body"><p></p></div></details>', keywords: 'faq pytanie akordeon', description: t('Pytanie z odpowiedzią po kliknięciu.') },
  { name: 'table', label: 'Tabela', icon: 'table', category: 'text', html: `<table><tbody><tr>${'<th><p></p></th>'.repeat(3)}</tr>${`<tr>${'<td><p></p></td>'.repeat(3)}</tr>`.repeat(2)}</tbody></table>`, keywords: 'cennik porównanie', description: t('Dane w wierszach i kolumnach.') },
  { name: 'codeBlock', label: t('Kod'), icon: 'code', category: 'text', html: '<pre><code></code></pre>', keywords: 'program', description: t('Fragment kodu z zachowanym układem.') },
  { name: 'image', label: t('Obraz'), icon: 'image', category: 'media', html: '<figure class="block-image"><img><figcaption></figcaption></figure>', keywords: 'zdjęcie', description: t('Obraz z biblioteki z podpisem.') },
  { name: 'gallery', label: t('Galeria'), icon: 'gallery', category: 'media', html: '<div class="block-gallery cols-3"></div>', keywords: 'zdjęcia', description: t('Kilka obrazów w siatce.') },
  { name: 'mediaText', label: t('Obraz i tekst'), icon: 'media', category: 'media', html: '<div class="block-media"><div><h2></h2><p></p></div></div>', keywords: 'obok', description: t('Obraz obok nagłówka i opisu.') },
  { name: 'cover', label: t('Okładka'), icon: 'cover', category: 'media', html: '<section class="block-cover bg-dark"><div class="block-cover-inner"><h2></h2><p></p></div></section>', keywords: 'baner hero tło', description: t('Tekst na obrazie albo kolorze.') },
  { name: 'embed', label: t('YouTube i Vimeo'), icon: 'video', category: 'media', html: '<figure class="embed"></figure>', keywords: 'film wideo osadź', description: t('Film z zewnętrznego serwisu.') },
  { name: 'video', label: t('Film'), icon: 'video', category: 'media', html: '<figure class="block-video"></figure>', keywords: 'wideo mp4', description: t('Film wgrany do biblioteki.') },
  { name: 'file', label: t('Plik'), icon: 'file', category: 'media', html: '<div class="block-file"></div>', keywords: 'pobierz pdf', description: t('Odnośnik do pobrania pliku.') },
  { name: 'columns', label: t('Kolumny'), icon: 'columns', category: 'layout', html: `<div class="block-columns">${column()}${column()}</div>`, keywords: 'układ siatka', description: t('Bloki obok siebie.') },
  { name: 'group', label: t('Grupa'), icon: 'group', category: 'layout', html: '<section class="block-group bg-band pad-m"><p></p></section>', keywords: 'sekcja tło', description: t('Sekcja ze wspólnym tłem i odstępem.') },
  { name: 'buttons', label: t('Przyciski'), icon: 'button', category: 'layout', html: '<div class="block-buttons"><a class="block-button" href="">Przycisk</a></div>', keywords: 'cta wezwanie', description: t('Jeden lub kilka przycisków.') },
  { name: 'spacer', label: t('Odstęp'), icon: 'spacer', category: 'layout', html: '<div class="block-spacer"></div>', keywords: 'przerwa', description: t('Pusta przestrzeń między blokami.') },
  { name: 'horizontalRule', label: t('Linia'), icon: 'line', category: 'layout', html: '<hr>', keywords: 'separator', description: t('Oddziela części treści.') },
];
/** Parts of blocks that can be selected but not inserted on their own. */
export const PARTS: Record<string, { label: string; icon: string }> = { column: { label: t('Kolumna'), icon: 'columns' }, button: { label: t('Przycisk'), icon: 'button' } };

const three = (items: [string, string][]): string => `<div class="block-columns is-wide">${items.map(([title, text]) => column(`<h3>${title}</h3><p class="ink-muted">${text}</p>`)).join('')}</div>`;
const button = (label: string, look = ''): string => `<a class="block-button ${look}" href="/kontakt/">${label}</a>`;
export const PATTERNS: { label: string; category: string; html: string }[] = [
  { label: t('Otwarcie z obrazem'), category: 'Otwarcia', html: `<div class="block-media is-right is-wide"><div><h2 class="size-xl">${t('Jedno zdanie o tym, co robisz')}</h2><p class="size-lg ink-muted">${t('Dopisz, dla kogo i co z tego mają.')}</p><div class="block-buttons">${button(t('Porozmawiajmy'))}${button(t('Zobacz ofertę'), 'is-outline')}</div></div></div>` },
  { label: t('Otwarcie na ciemnym tle'), category: 'Otwarcia', html: `<section class="block-cover is-full bg-dark align-center pad-l"><div class="block-cover-inner"><h2 class="size-xl">${t('Nagłówek, który zatrzymuje')}</h2><p class="size-lg ink-muted">${t('Jedno zdanie wyjaśnienia.')}</p><div class="block-buttons align-center">${button(t('Zacznij'))}</div></div></section>` },
  { label: t('Trzy zalety'), category: 'Sekcje', html: `<h2>${t('Dlaczego warto')}</h2>${three([[t('Pierwsza zaleta'), 'Konkret zamiast ogólnika.'], [t('Druga zaleta'), 'Liczba, termin albo przykład.'], [t('Trzecia zaleta'), 'To, co odróżnia Cię od innych.']])}` },
  { label: t('Kroki współpracy'), category: 'Sekcje', html: '<section class="block-group is-wide bg-band pad-m"><h2>Jak pracujemy</h2><ol><li><p><strong>Rozmowa.</strong> Ustalamy cel i zakres.</p></li><li><p><strong>Projekt.</strong> Dostajesz propozycję do akceptacji.</p></li><li><p><strong>Realizacja.</strong> Wdrażamy i pokazujemy postępy.</p></li></ol></section>' },
  { label: t('Pytania i odpowiedzi'), category: 'Sekcje', html: `<h2>${t('Częste pytania')}</h2>${[t('Ile to trwa?'), 'Ile to kosztuje?', 'Od czego zacząć?'].map((question) => `<details class="block-details"><summary>${question}</summary><div class="block-details-body"><p>${t('Odpowiedz krótko i konkretnie.')}</p></div></details>`).join('')}` },
  { label: t('Opinia klienta'), category: 'Sekcje', html: '<section class="block-group is-wide bg-mint pad-m"><p class="size-xl">„Wpisz tu prawdziwe słowa klienta.”</p><p class="ink-muted">Imię i nazwisko, firma</p></section>' },
  { label: t('Cennik'), category: 'Oferta', html: `<div class="block-columns is-wide">${[t('Podstawowy'), 'Standard', 'Rozszerzony'].map((name, index) => column(`<section class="block-group ${index === 1 ? 'bg-dark' : 'bg-band'} pad-s"><h3>${name}</h3><p class="size-xl">0 zł</p><ul><li><p>${t('pierwsza pozycja')}</p></li><li><p>${t('druga pozycja')}</p></li></ul><div class="block-buttons">${button(t('Wybieram'))}</div></section>`)).join('')}</div>` },
  { label: t('Wezwanie do działania'), category: 'Oferta', html: `<section class="block-group is-wide bg-accent pad-m"><h2>${t('Masz pytanie?')}</h2><p class="size-lg">${t('Napisz, a odpowiemy w dni robocze.')}</p><div class="block-buttons">${button(t('Napisz do nas'))}</div></section>` },
  { label: t('Najnowsze wpisy'), category: 'Oferta', html: '<h2>Ostatnio na blogu</h2><div class="block-dynamic is-wide" data-block="posts" data-attrs="{&quot;count&quot;:3}"></div>' },
];
