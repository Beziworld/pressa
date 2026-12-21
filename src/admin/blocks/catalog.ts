import { t } from '../t';
export interface BlockInfo { name: string; label: string; icon: string; category: string; description?: string; keywords?: string; html: string }
export const CATEGORIES: Record<string, string> = { text: t('Tekst'), media: t('Media'), layout: t('Układ'), dynamic: t('Dynamiczne') };

const column = (content = '<p></p>'): string => `<div class="block-column">${content}</div>`;
export const CATALOG: BlockInfo[] = [
  { name: 'paragraph', label: t('Akapit'), icon: 'paragraph', category: 'text', html: '<p></p>', keywords: t('tekst'), description: t('Podstawowy blok każdej treści.') },
  { name: 'heading', label: t('Nagłówek'), icon: 'heading', category: 'text', html: '<h2></h2>', keywords: t('tytuł h2 h3'), description: t('Dzieli treść na części i buduje spis treści.') },
  { name: 'bulletList', label: t('Lista'), icon: 'list', category: 'text', html: '<ul><li><p></p></li></ul>', keywords: t('punkty wypunktowanie'), description: t('Lista punktowana.') },
  { name: 'orderedList', label: t('Lista numerowana'), icon: 'ordered', category: 'text', html: '<ol><li><p></p></li></ol>', keywords: t('kroki'), description: t('Kroki albo ranking.') },
  { name: 'blockquote', label: t('Cytat'), icon: 'quote', category: 'text', html: '<blockquote><p></p></blockquote>', keywords: t('opinia'), description: t('Wyróżniona wypowiedź.') },
  { name: 'callout', label: t('Ramka'), icon: 'info', category: 'text', html: '<div class="block-callout"><p></p></div>', keywords: t('uwaga informacja wskazówka'), description: t('Wskazówka, uwaga albo podsumowanie.') },
  { name: 'details', label: t('Rozwijana treść'), icon: 'question', category: 'text', html: '<details class="block-details"><summary></summary><div class="block-details-body"><p></p></div></details>', keywords: t('faq pytanie akordeon'), description: t('Pytanie z odpowiedzią po kliknięciu.') },
  { name: 'table', label: t('Tabela'), icon: 'table', category: 'text', html: `<table><tbody><tr>${'<th><p></p></th>'.repeat(3)}</tr>${`<tr>${'<td><p></p></td>'.repeat(3)}</tr>`.repeat(2)}</tbody></table>`, keywords: t('cennik porównanie'), description: t('Dane w wierszach i kolumnach.') },
  { name: 'codeBlock', label: t('Kod'), icon: 'code', category: 'text', html: '<pre><code></code></pre>', keywords: t('program'), description: t('Fragment kodu z zachowanym układem.') },
  { name: 'image', label: t('Obraz'), icon: 'image', category: 'media', html: '<figure class="block-image"><img><figcaption></figcaption></figure>', keywords: t('zdjęcie'), description: t('Obraz z biblioteki z podpisem.') },
  { name: 'gallery', label: t('Galeria'), icon: 'gallery', category: 'media', html: '<div class="block-gallery cols-3"></div>', keywords: t('zdjęcia'), description: t('Kilka obrazów w siatce.') },
  { name: 'mediaText', label: t('Obraz i tekst'), icon: 'media', category: 'media', html: '<div class="block-media"><div><h2></h2><p></p></div></div>', keywords: t('obok'), description: t('Obraz obok nagłówka i opisu.') },
  { name: 'cover', label: t('Okładka'), icon: 'cover', category: 'media', html: '<section class="block-cover bg-dark"><div class="block-cover-inner"><h2></h2><p></p></div></section>', keywords: t('baner hero tło'), description: t('Tekst na obrazie albo kolorze.') },
  { name: 'embed', label: t('YouTube i Vimeo'), icon: 'video', category: 'media', html: '<figure class="embed"></figure>', keywords: t('film wideo osadź'), description: t('Film z zewnętrznego serwisu.') },
  { name: 'video', label: t('Film'), icon: 'video', category: 'media', html: '<figure class="block-video"></figure>', keywords: t('wideo mp4'), description: t('Film wgrany do biblioteki.') },
  { name: 'file', label: t('Plik'), icon: 'file', category: 'media', html: '<div class="block-file"></div>', keywords: t('pobierz pdf'), description: t('Odnośnik do pobrania pliku.') },
  { name: 'columns', label: t('Kolumny'), icon: 'columns', category: 'layout', html: `<div class="block-columns">${column()}${column()}</div>`, keywords: t('układ siatka'), description: t('Bloki obok siebie.') },
  { name: 'group', label: t('Grupa'), icon: 'group', category: 'layout', html: '<section class="block-group bg-band pad-m"><p></p></section>', keywords: t('sekcja tło'), description: t('Sekcja ze wspólnym tłem i odstępem.') },
  { name: 'buttons', label: t('Przyciski'), icon: 'button', category: 'layout', html: `<div class="block-buttons"><a class="block-button" href="">${t('Przycisk')}</a></div>`, keywords: t('cta wezwanie'), description: t('Jeden lub kilka przycisków.') },
  { name: 'spacer', label: t('Odstęp'), icon: 'spacer', category: 'layout', html: '<div class="block-spacer"></div>', keywords: t('przerwa'), description: t('Pusta przestrzeń między blokami.') },
  { name: 'horizontalRule', label: t('Linia'), icon: 'line', category: 'layout', html: '<hr>', keywords: t('separator'), description: t('Oddziela części treści.') },
];
/** Parts of blocks that can be selected but not inserted on their own. */
export const PARTS: Record<string, { label: string; icon: string }> = { column: { label: t('Kolumna'), icon: 'columns' }, button: { label: t('Przycisk'), icon: 'button' } };

const three = (items: [string, string][]): string => `<div class="block-columns is-wide">${items.map(([title, text]) => column(`<h3>${title}</h3><p class="ink-muted">${text}</p>`)).join('')}</div>`;
const button = (label: string, look = ''): string => `<a class="block-button ${look}" href="/kontakt/">${label}</a>`;
export const PATTERNS: { label: string; category: string; html: string }[] = [
  { label: t('Otwarcie z obrazem'), category: t('Otwarcia'), html: `<div class="block-media is-right is-wide"><div><h2 class="size-xl">${t('Jedno zdanie o tym, co robisz')}</h2><p class="size-lg ink-muted">${t('Dopisz, dla kogo i co z tego mają.')}</p><div class="block-buttons">${button(t('Porozmawiajmy'))}${button(t('Zobacz ofertę'), 'is-outline')}</div></div></div>` },
  { label: t('Otwarcie na ciemnym tle'), category: t('Otwarcia'), html: `<section class="block-cover is-full bg-dark align-center pad-l"><div class="block-cover-inner"><h2 class="size-xl">${t('Nagłówek, który zatrzymuje')}</h2><p class="size-lg ink-muted">${t('Jedno zdanie wyjaśnienia.')}</p><div class="block-buttons align-center">${button(t('Zacznij'))}</div></div></section>` },
  { label: t('Trzy zalety'), category: t('Sekcje'), html: `<h2>${t('Dlaczego warto')}</h2>${three([[t('Pierwsza zaleta'), t('Konkret zamiast ogólnika.')], [t('Druga zaleta'), t('Liczba, termin albo przykład.')], [t('Trzecia zaleta'), t('To, co odróżnia Cię od innych.')]])}` },
  { label: t('Kroki współpracy'), category: t('Sekcje'), html: `<section class="block-group is-wide bg-band pad-m"><h2>${t('Jak pracujemy')}</h2><ol>${[[t('Rozmowa.'), t('Ustalamy cel i zakres.')], [t('Projekt.'), t('Dostajesz propozycję do akceptacji.')], [t('Realizacja.'), t('Wdrażamy i pokazujemy postępy.')]].map(([title, text]) => `<li><p><strong>${title}</strong> ${text}</p></li>`).join('')}</ol></section>` },
  { label: t('Pytania i odpowiedzi'), category: t('Sekcje'), html: `<h2>${t('Częste pytania')}</h2>${[t('Ile to trwa?'), t('Ile to kosztuje?'), t('Od czego zacząć?')].map((question) => `<details class="block-details"><summary>${question}</summary><div class="block-details-body"><p>${t('Odpowiedz krótko i konkretnie.')}</p></div></details>`).join('')}` },
  { label: t('Opinia klienta'), category: t('Sekcje'), html: `<section class="block-group is-wide bg-mint pad-m"><p class="size-xl">${t('„Wpisz tu prawdziwe słowa klienta.”')}</p><p class="ink-muted">${t('Imię i nazwisko, firma')}</p></section>` },
  { label: t('Cennik'), category: t('Oferta'), html: `<div class="block-columns is-wide">${[t('Podstawowy'), t('Standard'), t('Rozszerzony')].map((name, index) => column(`<section class="block-group ${index === 1 ? 'bg-dark' : 'bg-band'} pad-s"><h3>${name}</h3><p class="size-xl">0 zł</p><ul><li><p>${t('pierwsza pozycja')}</p></li><li><p>${t('druga pozycja')}</p></li></ul><div class="block-buttons">${button(t('Wybieram'))}</div></section>`)).join('')}</div>` },
  { label: t('Wezwanie do działania'), category: t('Oferta'), html: `<section class="block-group is-wide bg-accent pad-m"><h2>${t('Masz pytanie?')}</h2><p class="size-lg">${t('Napisz, a odpowiemy w dni robocze.')}</p><div class="block-buttons">${button(t('Napisz do nas'))}</div></section>` },
  { label: t('Najnowsze wpisy'), category: t('Oferta'), html: `<h2>${t('Ostatnio na blogu')}</h2><div class="block-dynamic is-wide" data-block="posts" data-attrs="{&quot;count&quot;:3}"></div>` },
];
