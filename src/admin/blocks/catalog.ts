import { t } from '../t';
export interface BlockInfo { name: string; label: string; icon: string; category: string; description?: string; keywords?: string; html: string }
export const CATEGORIES: Record<string, string> = { text: t('Tekst'), media: t('Media'), layout: t('Układ'), dynamic: t('Dynamiczne'), site: t('Witryna i wpis') };

const column = (content = '<p></p>'): string => `<div class="block-column">${content}</div>`;
export const CATALOG: BlockInfo[] = [
  { name: 'paragraph', label: t('Akapit'), icon: 'paragraph', category: 'text', html: '<p></p>', keywords: t('tekst'), description: t('Podstawowy blok każdej treści.') },
  { name: 'heading', label: t('Nagłówek'), icon: 'heading', category: 'text', html: '<h2></h2>', keywords: t('tytuł h2 h3'), description: t('Dzieli treść na części i buduje spis treści.') },
  { name: 'bulletList', label: t('Lista'), icon: 'list', category: 'text', html: '<ul><li><p></p></li></ul>', keywords: t('punkty wypunktowanie'), description: t('Lista punktowana.') },
  { name: 'orderedList', label: t('Lista numerowana'), icon: 'ordered', category: 'text', html: '<ol><li><p></p></li></ol>', keywords: t('kroki'), description: t('Kroki albo ranking.') },
  { name: 'blockquote', label: t('Cytat'), icon: 'quote', category: 'text', html: '<blockquote><p></p></blockquote>', keywords: t('opinia'), description: t('Wyróżniona wypowiedź.') },
  { name: 'callout', label: t('Ramka'), icon: 'info', category: 'text', html: '<div class="block-callout"><p></p></div>', keywords: t('uwaga informacja wskazówka'), description: t('Wskazówka, uwaga albo podsumowanie.') },
  { name: 'details', label: t('Rozwijana treść'), icon: 'question', category: 'text', html: '<details class="block-details"><summary></summary><div class="block-details-body"><p></p></div></details>', keywords: t('faq pytanie akordeon'), description: t('Pytanie z odpowiedzią po kliknięciu.') },
  { name: 'faq', label: t('Pytania i odpowiedzi'), icon: 'question', category: 'text', html: `<div class="block-faq">${'<details class="block-details"><summary></summary><div class="block-details-body"><p></p></div></details>'.repeat(2)}</div>`, keywords: t('faq pytanie akordeon'), description: t('Lista pytań, którą wyszukiwarki i asystenci AI rozpoznają jako FAQ.') },
  { name: 'howto', label: t('Jak to zrobić'), icon: 'ordered', category: 'text', html: '<section class="block-howto"><h2></h2><p></p><ol><li><p></p></li></ol></section>', keywords: t('instrukcja kroki poradnik'), description: t('Instrukcja w krokach z danymi strukturalnymi. Pogrubiony początek kroku będzie jego nazwą.') },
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
