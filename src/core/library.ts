import { contactPath, t } from './i18n.ts';
import { escapeHtml } from './util.ts';

/** Ready sections and whole pages. They are ordinary blocks, so everything in them can be changed after they are put in. */
export interface Section {
  id: string;
  label: string;
  group: string;
  html: string;
}
export interface ReadyPage {
  id: string;
  label: string;
  about: string;
  sections: string[];
}

type Back = '' | 'band' | 'accent' | 'dark' | 'sun' | 'coral' | 'mint';
const p = (text: string, look = ''): string => `<p${look && ` class="${look}"`}>${escapeHtml(text)}</p>`;
const h2 = (text: string, look = ''): string => `<h2${look && ` class="${look}"`}>${escapeHtml(text)}</h2>`;
const h3 = (text: string): string => `<h3>${escapeHtml(text)}</h3>`;
const soft = (text: string, more = ''): string => p(text, `ink-muted${more && ` ${more}`}`);
const link = (label: string, look = '', href = contactPath()): string =>
  `<a class="block-button${look && ` ${look}`}" href="${href}">${escapeHtml(label)}</a>`;
const buttons = (items: string[], look = ''): string => `<div class="block-buttons${look && ` ${look}`}">${items.join('')}</div>`;
const column = (html: string): string => `<div class="block-column">${html}</div>`;
const columns = (items: string[], look = ''): string =>
  `<div class="block-columns is-wide${look && ` ${look}`}${items.length > 3 ? ' tablet-cols-2 phone-cols-1' : ''}">${items.map(column).join('')}</div>`;
const inside = (items: string[], look = ''): string => columns(items, look).replace(' is-wide', '');
const group = (html: string, back: Back = 'band', width: 'wide' | 'full' | '' = 'wide', look = ''): string =>
  `<section class="block-group${width && ` is-${width}`}${back && ` bg-${back}`} pad-${width === 'full' ? 'l' : 'm'}${look && ` ${look}`}">${html}</section>`;
const card = (html: string, back: Back = 'band'): string => `<section class="block-group${back && ` bg-${back}`} pad-s">${html}</section>`;
const cover = (html: string, back: Back = 'dark', look = 'is-full align-center'): string =>
  `<section class="block-cover ${look} bg-${back} pad-l"><div class="block-cover-inner">${html}</div></section>`;
const media = (html: string, right = false): string =>
  `<div class="block-media is-wide${right ? ' is-right' : ''}"><div>${html}</div></div>`;
const list = (items: string[]): string => `<ul>${items.map((item) => `<li><p>${escapeHtml(item)}</p></li>`).join('')}</ul>`;
const steps = (items: [string, string][]): string =>
  `<ol>${items.map(([name, text]) => `<li><p><strong>${escapeHtml(name)}</strong> ${escapeHtml(text)}</p></li>`).join('')}</ol>`;
const faq = (items: [string, string][]): string =>
  `<div class="block-faq">${items.map(([question, answer]) => `<details class="block-details"><summary>${escapeHtml(question)}</summary><div class="block-details-body"><p>${escapeHtml(answer)}</p></div></details>`).join('')}</div>`;
const table = (rows: string[][]): string =>
  `<table><tbody>${rows.map((row, index) => `<tr>${row.map((cell) => (index ? `<td><p>${escapeHtml(cell)}</p></td>` : `<th><p>${escapeHtml(cell)}</p></th>`)).join('')}</tr>`).join('')}</tbody></table>`;
const quote = (text: string, who: string): string =>
  `<blockquote><p>${escapeHtml(text)}</p><p class="size-sm ink-muted">${escapeHtml(who)}</p></blockquote>`;
const block = (name: string, settings: Record<string, unknown> = {}, wide = true): string =>
  `<div class="block-dynamic${wide ? ' is-wide' : ''}" data-block="${name}" data-attrs="${escapeHtml(JSON.stringify(settings))}"></div>`;
const gallery = (count: 2 | 3 | 4): string => `<div class="block-gallery is-wide cols-${count} tablet-cols-2"></div>`;
const image = '<figure class="block-image is-wide"><img><figcaption></figcaption></figure>';
const number = (value: string, about: string): string => `<p class="size-xl"><strong>${escapeHtml(value)}</strong></p>${soft(about)}`;

/** Words that many sections share. */
const words = () => ({
  claim: t('Jedno zdanie o tym, co robisz'),
  lead: t('Dopisz, dla kogo i co z tego mają.'),
  talk: t('Porozmawiajmy'),
  offer: t('Zobacz ofertę'),
  write: t('Napisz do nas'),
  more: t('Czytaj dalej'),
  book: t('Zarezerwuj'),
  start: t('Zacznij'),
  check: t('Sprawdź terminy'),
  buy: t('Kup teraz'),
  why: t('Dlaczego warto'),
  first: t('Pierwsza zaleta'),
  second: t('Druga zaleta'),
  third: t('Trzecia zaleta'),
  fourth: t('Czwarta zaleta'),
  fact: t('Konkret zamiast ogólnika.'),
  figure: t('Liczba, termin albo przykład.'),
  differ: t('To, co odróżnia Cię od innych.'),
  proof: t('Dowód, który można sprawdzić.'),
  words: t('„Wpisz tu prawdziwe słowa klienta.”'),
  who: t('Imię i nazwisko, firma'),
  short: t('„Jedno mocne zdanie z opinii.”'),
  person: t('Imię i nazwisko'),
  role: t('Stanowisko i czym się zajmuje.'),
  service: t('Nazwa usługi'),
  result: t('Co klient dostaje i w jakim czasie.'),
  name: t('Nazwa produktu'),
  about: t('Dla kogo jest i do czego służy.'),
  price: t('0 zł'),
  item: t('pierwsza pozycja'),
  item2: t('druga pozycja'),
  item3: t('trzecia pozycja'),
  answer: t('Odpowiedz krótko i konkretnie.'),
  date: t('1 stycznia, 18:00'),
  place: t('Miasto, miejsce'),
});

/** Every ready section, in the language of the person who opens the library. */
export function library(): Section[] {
  const w = words();
  const three = (back: Back = ''): string =>
    columns(
      (
        [
          [w.first, w.fact],
          [w.second, w.figure],
          [w.third, w.differ],
        ] as const
      ).map(([name, text]) => (back ? card(h3(name) + soft(text), back) : h3(name) + soft(text))),
    );
  const four: [string, string][] = [
    [w.first, w.fact],
    [w.second, w.figure],
    [w.third, w.differ],
    [w.fourth, w.proof],
  ];
  const way: [string, string][] = [
    [t('Rozmowa.'), t('Ustalamy cel i zakres.')],
    [t('Projekt.'), t('Dostajesz propozycję do akceptacji.')],
    [t('Realizacja.'), t('Wdrażamy i pokazujemy postępy.')],
  ];
  const asked: [string, string][] = [
    [t('Ile to trwa?'), w.answer],
    [t('Ile to kosztuje?'), w.answer],
    [t('Od czego zacząć?'), w.answer],
  ];
  const plans = [t('Podstawowy'), t('Standard'), t('Rozszerzony')];
  const people = (count: number, back: Back = ''): string =>
    columns(
      Array.from({ length: count }, () => {
        const inner = `<figure class="block-image"><img><figcaption></figcaption></figure>${h3(w.person)}${soft(w.role)}`;
        return back ? card(inner, back) : inner;
      }),
    );
  const hours = [
    [t('Dzień'), t('Godziny')],
    [t('Poniedziałek - piątek'), '9:00 - 17:00'],
    [t('Sobota'), '10:00 - 14:00'],
    [t('Niedziela'), t('zamknięte')],
  ];
  const contact = `${p(t('Ulica 1, 00-000 Miasto'))}${p('+48 000 000 000')}${p('kontakt@example.com')}`;
  const dish = (name: string, about: string): string => `${h3(`${name}, 0 zł`)}${soft(about)}`;
  const groups: [string, string, [string, string, string][]][] = [
    [
      'hero',
      t('Otwarcia'),
      [
        [
          'image-right',
          t('Tekst z obrazem po prawej'),
          media(h2(w.claim, 'size-xl') + soft(w.lead, 'size-lg') + buttons([link(w.talk), link(w.offer, 'is-outline')]), true),
        ],
        ['image-left', t('Tekst z obrazem po lewej'), media(h2(w.claim, 'size-xl') + soft(w.lead, 'size-lg') + buttons([link(w.start)]))],
        [
          'dark',
          t('Na ciemnym tle, na środku'),
          cover(
            h2(t('Nagłówek, który zatrzymuje'), 'size-xl') +
              soft(t('Jedno zdanie wyjaśnienia.'), 'size-lg') +
              buttons([link(w.start)], 'align-center'),
          ),
        ],
        [
          'accent',
          t('Na kolorze głównym'),
          cover(h2(w.claim, 'size-xl') + soft(w.lead, 'size-lg') + buttons([link(w.write)]), 'accent', 'is-full'),
        ],
        [
          'tall',
          t('Na wysokość ekranu'),
          cover(
            h2(t('Nagłówek, który zatrzymuje'), 'size-xl') + soft(w.lead, 'size-lg') + buttons([link(w.offer), link(w.talk, 'is-outline')]),
            'dark',
            'is-full is-tall',
          ),
        ],
        ['plain', t('Sam tekst'), h2(w.claim, 'size-xl') + soft(w.lead, 'size-lg') + buttons([link(w.talk)])],
        [
          'centred',
          t('Tekst na środku i zdjęcie pod nim'),
          h2(w.claim, 'size-xl align-center') +
            soft(w.lead, 'size-lg align-center') +
            buttons([link(w.start), link(w.offer, 'is-outline')], 'align-center') +
            image,
        ],
        [
          'numbers',
          t('Hasło i trzy liczby'),
          group(
            h2(w.claim, 'size-xl') +
              soft(w.lead, 'size-lg') +
              inside([number('12', t('lat na rynku')), number('340', t('zakończonych projektów')), number('4,9', t('średnia ocen'))]),
            'band',
            'full',
          ),
        ],
        [
          'form',
          t('Hasło obok formularza'),
          columns(
            [
              h2(w.claim, 'size-xl') + soft(w.lead, 'size-lg') + list([w.item, w.item2, w.item3]),
              card(h3(w.write) + block('form', {}, false)),
            ],
            'is-centered',
          ),
        ],
        [
          'sun',
          t('Na żółtym, z listą'),
          cover(h2(w.claim, 'size-xl') + list([w.first, w.second, w.third]) + buttons([link(w.buy)]), 'sun', 'is-full'),
        ],
      ],
    ],
    [
      'values',
      t('Zalety'),
      [
        ['three', t('Trzy kolumny'), h2(w.why) + three()],
        ['cards', t('Trzy karty'), h2(w.why) + three('band')],
        [
          'colours',
          t('Trzy kolorowe karty'),
          h2(w.why) +
            columns([
              card(h3(w.first) + soft(w.fact), 'sun'),
              card(h3(w.second) + soft(w.figure), 'coral'),
              card(h3(w.third) + soft(w.differ), 'mint'),
            ]),
        ],
        ['four', t('Cztery kolumny'), h2(w.why, 'align-center') + columns(four.map(([name, text]) => h3(name) + soft(text)))],
        [
          'two-by-two',
          t('Dwa na dwa'),
          h2(w.why) +
            columns(four.slice(0, 2).map(([name, text]) => card(h3(name) + soft(text)))) +
            columns(four.slice(2).map(([name, text]) => card(h3(name) + soft(text)))),
        ],
        ['image', t('Lista obok zdjęcia'), media(h2(w.why) + list([w.first, w.second, w.third, w.fourth]), true)],
        [
          'dark',
          t('Na ciemnym tle'),
          group(h2(w.why) + inside(four.slice(0, 3).map(([name, text]) => h3(name) + soft(text))), 'dark', 'full'),
        ],
        [
          'side',
          t('Nagłówek z boku'),
          columns(
            [
              h2(w.why) + soft(w.lead),
              four
                .slice(0, 3)
                .map(([name, text]) => h3(name) + soft(text))
                .join(''),
            ],
            'ratio-right',
          ),
        ],
        [
          'before',
          t('Przed i po'),
          columns([
            card(h3(t('Bez nas')) + list([w.item, w.item2, w.item3])),
            card(h3(t('Z nami')) + list([w.item, w.item2, w.item3]), 'mint'),
          ]),
        ],
      ],
    ],
    [
      'about',
      t('O nas'),
      [
        [
          'story',
          t('Historia ze zdjęciem'),
          media(
            h2(t('Skąd się wzięliśmy')) +
              p(t('Rok, miejsce i powód, dla którego to robicie. Dwa albo trzy zdania.')) +
              p(t('Co zmieniło się od tamtej pory.')),
          ),
        ],
        [
          'letter',
          t('List od właściciela'),
          group(h2(t('Dzień dobry')) + p(t('Napisz tak, jak mówisz do klienta przy stole. Kim jesteś i co obiecujesz.')) + soft(w.person)),
        ],
        [
          'mission',
          t('Jedno duże zdanie'),
          h2(t('Wierzymy, że…'), 'size-xl align-center') + soft(t('Dokończ zdanie i dodaj przykład z życia.'), 'size-lg align-center'),
        ],
        [
          'timeline',
          t('Najważniejsze daty'),
          h2(t('Nasza droga')) +
            table([
              [t('Rok'), t('Co się stało')],
              ['2015', t('Początek w małym pokoju.')],
              ['2019', t('Pierwszy duży klient.')],
              ['2026', t('Miejsce, w którym jesteśmy dziś.')],
            ]),
        ],
        [
          'values',
          t('Zasady'),
          group(h2(t('Czego się trzymamy')) + inside(four.slice(0, 3).map(([name, text]) => h3(name) + soft(text))), 'mint'),
        ],
        [
          'two-images',
          t('Tekst między zdjęciami'),
          gallery(2) + h2(t('Miejsce, w którym pracujemy')) + p(t('Krótko o tym, co widać na zdjęciach.')),
        ],
        [
          'certificates',
          t('Uprawnienia i nagrody'),
          h2(t('Uprawnienia i nagrody')) +
            columns([
              card(h3(t('Nazwa dokumentu')) + soft(t('Kto go wydał i kiedy.'))),
              card(h3(t('Nazwa nagrody')) + soft(t('Za co i w którym roku.'))),
            ]),
        ],
        [
          'numbers-side',
          t('Opis obok liczb'),
          columns(
            [
              h2(t('Kim jesteśmy')) + p(t('Rok, miejsce i powód, dla którego to robicie. Dwa albo trzy zdania.')),
              card(number('12', t('lat na rynku')) + number('25', t('osób w zespole')), 'band'),
            ],
            'ratio-left',
          ),
        ],
      ],
    ],
    [
      'services',
      t('Oferta'),
      [
        [
          'three',
          t('Trzy usługi'),
          h2(t('Co robimy')) + columns([1, 2, 3].map(() => card(h3(w.service) + soft(w.result) + buttons([link(w.more, 'is-outline')])))),
        ],
        [
          'rows',
          t('Usługi jedna pod drugą'),
          media(h2(w.service) + soft(w.result) + buttons([link(w.more, 'is-outline')])) +
            media(h2(w.service) + soft(w.result) + buttons([link(w.more, 'is-outline')]), true),
        ],
        [
          'list',
          t('Spis usług z cenami'),
          h2(t('Co robimy')) +
            table([
              [t('Usługa'), t('Czas'), t('Cena')],
              [w.service, t('1 godzina'), w.price],
              [w.service, t('2 dni'), w.price],
              [w.service, t('do ustalenia'), t('wycena')],
            ]),
        ],
        [
          'dark',
          t('Dwie usługi na ciemnym tle'),
          group(
            h2(t('Co robimy')) +
              inside([h3(w.service) + soft(w.result) + buttons([link(w.more)]), h3(w.service) + soft(w.result) + buttons([link(w.more)])]),
            'dark',
            'full',
          ),
        ],
        [
          'fold',
          t('Usługi do rozwinięcia'),
          h2(t('Co robimy')) +
            faq([
              [w.service, w.result],
              [w.service, w.result],
              [w.service, w.result],
            ]),
        ],
        [
          'product',
          t('Jeden produkt'),
          media(
            h2(w.name) + soft(w.about, 'size-lg') + list([w.item, w.item2, w.item3]) + p(w.price, 'size-lg') + buttons([link(w.buy)]),
            true,
          ),
        ],
        ['pages', t('Podstrony w kartach'), h2(t('Co robimy')) + block('pages', { scope: 'children' })],
        [
          'four',
          t('Cztery krótkie'),
          group(h2(t('Co robimy')) + inside([1, 2, 3, 4].map(() => h3(w.service) + soft(w.result))), 'band', 'full'),
        ],
      ],
    ],
    [
      'pricing',
      t('Cennik'),
      [
        [
          'three',
          t('Trzy pakiety'),
          h2(t('Cennik'), 'align-center') +
            columns(
              plans.map((name, index) =>
                card(
                  h3(name) +
                    p(w.price, 'size-xl') +
                    list([w.item, w.item2, w.item3]) +
                    buttons([link(t('Wybierz'), index === 1 ? '' : 'is-outline')]),
                  index === 1 ? 'dark' : 'band',
                ),
              ),
            ),
        ],
        [
          'two',
          t('Dwa pakiety'),
          h2(t('Cennik')) +
            columns(
              plans
                .slice(0, 2)
                .map((name, index) =>
                  card(
                    h3(name) + p(w.price, 'size-xl') + list([w.item, w.item2]) + buttons([link(t('Wybierz'))]),
                    index ? 'accent' : 'band',
                  ),
                ),
            ),
        ],
        [
          'one',
          t('Jedna cena'),
          group(
            h2(t('Jedna cena, wszystko w środku'), 'align-center') +
              p(w.price, 'size-xl align-center') +
              soft(t('Bez dopłat i umów na lata.'), 'align-center') +
              buttons([link(w.buy)], 'align-center'),
            'sun',
          ),
        ],
        [
          'table',
          t('Porównanie w tabeli'),
          h2(t('Porównaj pakiety')) +
            table([
              [t('Co dostajesz'), ...plans],
              [w.item, t('tak'), t('tak'), t('tak')],
              [w.item2, t('nie'), t('tak'), t('tak')],
              [w.item3, t('nie'), t('nie'), t('tak')],
              [t('Cena'), w.price, w.price, w.price],
            ]),
        ],
        [
          'list',
          t('Prosty cennik'),
          h2(t('Cennik')) +
            table([
              [t('Usługa'), t('Cena')],
              [w.service, w.price],
              [w.service, w.price],
              [w.service, w.price],
            ]) +
            soft(t('Ceny brutto. Ostatnia zmiana: 1 stycznia.'), 'size-sm'),
        ],
        [
          'ask',
          t('Wycena na zapytanie'),
          columns(
            [
              h2(t('Wycena w jeden dzień roboczy')) + soft(t('Napisz, czego potrzebujesz. Odpowiemy z ceną i terminem.')),
              card(block('form', {}, false)),
            ],
            'is-centered',
          ),
        ],
      ],
    ],
    [
      'reviews',
      t('Opinie'),
      [
        ['big', t('Jedna duża'), group(p(w.words, 'size-xl') + soft(w.who), 'mint')],
        [
          'three',
          t('Trzy obok siebie'),
          h2(t('Co mówią klienci')) + columns([1, 2, 3].map(() => card(p(w.short) + soft(w.who, 'size-sm')))),
        ],
        ['photo', t('Opinia ze zdjęciem'), media(p(w.words, 'size-xl') + soft(w.who))],
        ['dark', t('Na ciemnym tle, na środku'), cover(p(w.words, 'size-xl') + soft(w.who))],
        ['two', t('Dwa cytaty'), columns([quote(w.words, w.who), quote(w.words, w.who)])],
        [
          'score',
          t('Ocena i opinia'),
          columns([number('4,9 / 5', t('średnia z 120 ocen')), p(w.words, 'size-lg') + soft(w.who)], 'ratio-right'),
        ],
        [
          'case',
          t('Historia klienta'),
          h2(t('Jak pomogliśmy')) +
            columns([
              h3(t('Problem')) + soft(t('Z czym przyszedł klient.')),
              h3(t('Rozwiązanie')) + soft(t('Co zrobiliśmy i ile to trwało.')),
              h3(t('Wynik')) + soft(t('Liczba, którą można sprawdzić.')),
            ]),
        ],
      ],
    ],
    [
      'numbers',
      t('Liczby'),
      [
        [
          'three',
          t('Trzy liczby'),
          columns([number('12', t('lat na rynku')), number('340', t('zakończonych projektów')), number('4,9', t('średnia ocen'))]),
        ],
        [
          'four',
          t('Cztery na ciemnym tle'),
          group(
            inside([
              number('12', t('lat na rynku')),
              number('340', t('zakończonych projektów')),
              number('25', t('osób w zespole')),
              number('98%', t('klientów wraca')),
            ]),
            'dark',
            'full',
          ),
        ],
        [
          'one',
          t('Jedna największa'),
          group(p('340', 'size-xl align-center') + soft(t('zakończonych projektów'), 'size-lg align-center'), 'accent'),
        ],
        [
          'cards',
          t('Liczby w kartach'),
          columns([
            card(number('12', t('lat na rynku')), 'sun'),
            card(number('340', t('zakończonych projektów')), 'coral'),
            card(number('98%', t('klientów wraca')), 'mint'),
          ]),
        ],
        [
          'text',
          t('Liczby obok tekstu'),
          columns([
            h2(t('Wyniki, nie obietnice')) + soft(t('Napisz, skąd są te liczby i z jakiego okresu.')),
            number('340', t('zakończonych projektów')) + number('98%', t('klientów wraca')),
          ]),
        ],
      ],
    ],
    [
      'steps',
      t('Kroki'),
      [
        ['band', t('Lista w ramce'), group(h2(t('Jak pracujemy')) + steps(way))],
        [
          'three',
          t('Trzy kolumny z numerami'),
          h2(t('Jak pracujemy')) +
            columns(
              way.map(([name, text], index) => p(String(index + 1), 'size-xl ink-accent') + h3(name.replace(/\.$/, '')) + soft(text)),
            ),
        ],
        ['image', t('Kroki obok zdjęcia'), media(h2(t('Jak pracujemy')) + steps(way), true)],
        [
          'dark',
          t('Na ciemnym tle'),
          group(
            h2(t('Trzy kroki do startu')) +
              inside(way.map(([name, text], index) => p(String(index + 1), 'size-xl') + h3(name.replace(/\.$/, '')) + soft(text))),
            'dark',
            'full',
          ),
        ],
        [
          'howto',
          t('Instrukcja dla wyszukiwarek'),
          `<section class="block-howto">${h2(t('Jak to zrobić'))}${p(t('Co będzie potrzebne i ile to zajmie.'))}${steps(way)}</section>`,
        ],
        [
          'cards',
          t('Kroki w kartach'),
          h2(t('Co dzieje się po zamówieniu')) + columns(way.map(([name, text]) => card(h3(name.replace(/\.$/, '')) + soft(text)))),
        ],
      ],
    ],
    [
      'faq',
      t('Pytania'),
      [
        ['list', t('Lista pytań'), h2(t('Częste pytania')) + faq(asked)],
        [
          'side',
          t('Pytania obok nagłówka'),
          columns(
            [h2(t('Częste pytania')) + soft(t('Nie ma Twojego? Napisz.')) + buttons([link(w.write, 'is-outline')]), faq(asked)],
            'ratio-right',
          ),
        ],
        [
          'two',
          t('W dwóch kolumnach'),
          h2(t('Częste pytania'), 'align-center') +
            columns([asked, asked].map((items) => items.map(([question, answer]) => h3(question) + soft(answer)).join(''))),
        ],
        ['band', t('W ramce'), group(h2(t('Zanim kupisz')) + faq(asked))],
        ['short', t('Trzy krótkie odpowiedzi'), columns(asked.map(([question, answer]) => card(h3(question) + soft(answer))))],
      ],
    ],
    [
      'team',
      t('Zespół'),
      [
        ['three', t('Trzy osoby'), h2(t('Nasz zespół')) + people(3)],
        ['four', t('Cztery osoby'), h2(t('Nasz zespół'), 'align-center') + people(4)],
        ['cards', t('Osoby w kartach'), h2(t('Z kim porozmawiasz')) + people(3, 'band')],
        [
          'one',
          t('Jedna osoba'),
          media(h2(w.person) + soft(w.role) + p(t('Dwa zdania o doświadczeniu i o tym, z czym można przyjść.')) + buttons([link(w.write)])),
        ],
        [
          'jobs',
          t('Szukamy ludzi'),
          group(
            h2(t('Szukamy ludzi')) +
              table([
                [t('Stanowisko'), t('Gdzie'), t('Widełki')],
                [t('Nazwa stanowiska'), w.place, w.price],
              ]) +
              buttons([link(w.write)]),
            'sun',
          ),
        ],
      ],
    ],
    [
      'gallery',
      t('Galerie'),
      [
        ['three', t('Trzy w rzędzie'), h2(t('Zobacz z bliska')) + gallery(3)],
        ['four', t('Cztery w rzędzie'), gallery(4)],
        ['two', t('Dwa duże zdjęcia'), gallery(2)],
        ['big', t('Jedno szerokie zdjęcie'), image],
        [
          'text',
          t('Galeria z opisem'),
          columns(
            [h2(t('Realizacja')) + soft(t('Miejsce, zakres i czas pracy.')), '<div class="block-gallery cols-2"></div>'],
            'ratio-right',
          ),
        ],
        [
          'video',
          t('Film z opisem'),
          h2(t('Zobacz, jak to działa')) + soft(t('Dwa zdania o tym, co jest na filmie.')) + '<figure class="embed is-wide"></figure>',
        ],
      ],
    ],
    [
      'cta',
      t('Wezwania'),
      [
        [
          'accent',
          t('Na kolorze głównym'),
          group(h2(t('Masz pytanie?')) + p(t('Napisz, a odpowiemy w dni robocze.'), 'size-lg') + buttons([link(w.write)]), 'accent'),
        ],
        [
          'full',
          t('Na całą szerokość'),
          cover(h2(t('Zacznijmy od rozmowy'), 'size-xl') + buttons([link(w.talk)], 'align-center'), 'accent'),
        ],
        [
          'split',
          t('Tekst i przycisk obok siebie'),
          group(inside([h2(t('Gotowe na start?')), buttons([link(w.start)], 'align-right phone-align-left')], 'is-centered'), 'dark'),
        ],
        ['sun', t('Na żółtym'), group(h2(t('Wolne terminy w tym miesiącu')) + buttons([link(w.check)]), 'sun')],
        [
          'phone',
          t('Z numerem telefonu'),
          group(
            h2(t('Wolisz zadzwonić?'), 'align-center') +
              p('+48 000 000 000', 'size-xl align-center') +
              soft(t('Dni robocze, 9:00 - 17:00'), 'align-center'),
            'band',
          ),
        ],
        [
          'letter',
          t('Zapis na listę'),
          group(
            h2(t('Jeden list w miesiącu')) +
              soft(t('Napisz, co w nim będzie. Bez obietnic o niespodziankach.')) +
              block('newsletter-form', {}, false),
            'mint',
          ),
        ],
        [
          'small',
          t('Mała ramka w tekście'),
          `<div class="block-callout"><p><strong>${escapeHtml(t('Chcesz wiedzieć więcej?'))}</strong> ${escapeHtml(t('Napisz do nas, a przyślemy szczegóły.'))}</p></div>`,
        ],
        [
          'two',
          t('Dwie drogi'),
          columns([
            card(h3(t('Mam konkretne pytanie')) + buttons([link(w.write)])),
            card(h3(t('Chcę się rozejrzeć')) + buttons([link(w.offer, 'is-outline')])),
          ]),
        ],
      ],
    ],
    [
      'contact',
      t('Kontakt'),
      [
        ['form', t('Dane i formularz'), columns([h2(t('Kontakt')) + contact, block('form', {}, false)])],
        ['hours', t('Dane i godziny'), columns([h2(t('Kontakt')) + contact, h2(t('Godziny otwarcia')) + table(hours)])],
        [
          'cards',
          t('Trzy sposoby'),
          h2(t('Jak się skontaktować')) +
            columns([
              card(h3(t('Telefon')) + p('+48 000 000 000')),
              card(h3(t('E-mail')) + p('kontakt@example.com')),
              card(h3(t('Na miejscu')) + p(t('Ulica 1, 00-000 Miasto'))),
            ]),
        ],
        ['dark', t('Na ciemnym tle'), group(inside([h2(t('Kontakt')), contact, buttons([link(w.write)])]), 'dark', 'full')],
        [
          'way',
          t('Jak dojechać'),
          h2(t('Jak dojechać')) +
            columns([
              h3(t('Autem')) + soft(t('Gdzie zaparkować i ile to kosztuje.')),
              h3(t('Komunikacją')) + soft(t('Przystanek i numery linii.')),
              h3(t('Pieszo')) + soft(t('Wejście, piętro i domofon.')),
            ]),
        ],
        ['places', t('Kilka adresów'), h2(t('Gdzie nas znajdziesz')) + columns([1, 2, 3].map(() => card(h3(w.place) + contact)))],
        [
          'company',
          t('Dane firmy'),
          h2(t('Dane firmy')) +
            table([
              [t('Nazwa'), t('Pełna nazwa firmy')],
              ['NIP', '000-000-00-00'],
              ['REGON', '000000000'],
              [t('Konto'), '00 0000 0000 0000 0000 0000 0000'],
            ]),
        ],
      ],
    ],
    [
      'blog',
      t('Blog'),
      [
        ['three', t('Trzy najnowsze'), h2(t('Ostatnio na blogu')) + block('posts', { count: 3 })],
        ['six', t('Sześć najnowszych'), h2(t('Ostatnio na blogu')) + block('posts', { count: 6 })],
        ['list', t('Lista ze zdjęciami'), h2(t('Ostatnio na blogu')) + block('posts', { count: 4, layout: 'list' })],
        [
          'titles',
          t('Same tytuły'),
          h2(t('Ostatnio na blogu')) + block('posts', { count: 6, layout: 'list', image: false, excerpt: false }, false),
        ],
        ['band', t('W ramce'), group(h2(t('Warto przeczytać')) + block('posts', { count: 3 }, false))],
        ['topics', t('Tematy'), h2(t('O czym piszemy')) + block('terms', { taxonomy: 'category' })],
      ],
    ],
    [
      'food',
      t('Restauracja'),
      [
        [
          'menu',
          t('Karta w dwóch kolumnach'),
          h2(t('Karta'), 'align-center') +
            columns([
              h3(t('Przystawki')) + dish(t('Nazwa dania'), t('Składniki i alergeny.')) + dish(t('Nazwa dania'), t('Składniki i alergeny.')),
              h3(t('Dania główne')) +
                dish(t('Nazwa dania'), t('Składniki i alergeny.')) +
                dish(t('Nazwa dania'), t('Składniki i alergeny.')),
            ]),
        ],
        [
          'day',
          t('Danie dnia'),
          group(h2(t('Dziś polecamy')) + p(t('Nazwa dania'), 'size-lg') + soft(t('Składniki i alergeny.')) + p(w.price, 'size-lg'), 'sun'),
        ],
        [
          'table',
          t('Rezerwacja stolika'),
          cover(
            h2(t('Zarezerwuj stolik'), 'size-xl') +
              soft(t('Dla większych grup zadzwoń dzień wcześniej.')) +
              buttons([link(w.book)], 'align-center'),
          ),
        ],
        [
          'week',
          t('Menu na tydzień'),
          h2(t('Obiady w tym tygodniu')) +
            table([
              [t('Dzień'), t('Zupa'), t('Drugie danie')],
              [t('Poniedziałek'), t('Nazwa dania'), t('Nazwa dania')],
              [t('Wtorek'), t('Nazwa dania'), t('Nazwa dania')],
              [t('Środa'), t('Nazwa dania'), t('Nazwa dania')],
            ]),
        ],
        ['chef', t('O kuchni'), media(h2(t('Skąd mamy składniki')) + p(t('Dostawca, odległość i to, co zmienia się z porą roku.')))],
      ],
    ],
    [
      'school',
      t('Szkoła i kursy'),
      [
        [
          'course',
          t('Opis kursu'),
          columns(
            [
              h2(t('Nazwa kursu')) +
                p(t('Dla kogo jest i co uczestnik będzie umiał po ostatnich zajęciach.')) +
                list([w.item, w.item2, w.item3]),
              card(h3(t('Najbliższy termin')) + p(w.date) + p(w.price, 'size-lg') + buttons([link(t('Zapisz się'))]), 'sun'),
            ],
            'ratio-left',
          ),
        ],
        [
          'plan',
          t('Program zajęć'),
          h2(t('Program')) +
            faq([
              [t('Tydzień pierwszy'), t('Temat, ćwiczenie i zadanie domowe.')],
              [t('Tydzień drugi'), t('Temat, ćwiczenie i zadanie domowe.')],
              [t('Tydzień trzeci'), t('Temat, ćwiczenie i zadanie domowe.')],
            ]),
        ],
        [
          'bells',
          t('Plan dnia'),
          h2(t('Plan dnia')) +
            table([
              [t('Godziny'), t('Zajęcia')],
              ['8:00 - 8:45', t('Nazwa zajęć')],
              ['8:55 - 9:40', t('Nazwa zajęć')],
            ]),
        ],
        [
          'notice',
          t('Ważne dla rodziców'),
          group(
            h2(t('Ważne dla rodziców')) +
              list([t('Data i godzina zebrania.'), t('Dokument, który trzeba przynieść.'), t('Osoba, do której można zadzwonić.')]),
            'coral',
          ),
        ],
        [
          'papers',
          t('Dokumenty do pobrania'),
          h2(t('Dokumenty do pobrania')) + '<div class="block-file"></div><div class="block-file"></div>',
        ],
      ],
    ],
    [
      'events',
      t('Wydarzenia'),
      [
        [
          'one',
          t('Zapowiedź'),
          cover(
            p(w.date, 'size-lg') +
              h2(t('Nazwa wydarzenia'), 'size-xl') +
              soft(w.place, 'size-lg') +
              buttons([link(t('Weź udział'))], 'align-center'),
            'accent',
          ),
        ],
        [
          'list',
          t('Najbliższe terminy'),
          h2(t('Najbliższe terminy')) +
            table([
              [t('Kiedy'), t('Co'), t('Gdzie')],
              [w.date, t('Nazwa wydarzenia'), w.place],
              [w.date, t('Nazwa wydarzenia'), w.place],
            ]),
        ],
        [
          'programme',
          t('Program dnia'),
          h2(t('Program')) +
            table([
              [t('Godzina'), t('Temat'), t('Kto')],
              ['10:00', t('Tytuł wystąpienia'), w.person],
              ['11:00', t('Tytuł wystąpienia'), w.person],
              ['12:00', t('Przerwa'), ''],
            ]),
        ],
        ['speakers', t('Prelegenci'), h2(t('Kogo usłyszysz')) + people(4)],
        ['booking', t('Kalendarz rezerwacji'), h2(t('Wybierz termin')) + block('booking-events')],
      ],
    ],
  ];
  return groups.flatMap(([key, group, items]) => items.map(([id, label, html]) => ({ id: `${key}/${id}`, label, group, html })));
}

/** Whole pages put together from ready sections. */
export const readyPages = (): ReadyPage[] => [
  {
    id: 'company',
    label: t('Strona główna firmy'),
    about: t('Hasło, usługi, opinie i kontakt.'),
    sections: ['hero/image-right', 'values/three', 'services/three', 'numbers/four', 'reviews/three', 'cta/accent', 'blog/three'],
  },
  {
    id: 'landing',
    label: t('Jedna oferta'),
    about: t('Długa strona, która prowadzi do jednego przycisku.'),
    sections: ['hero/centred', 'values/before', 'steps/three', 'reviews/big', 'pricing/one', 'faq/list', 'cta/full'],
  },
  {
    id: 'about',
    label: t('O firmie'),
    about: t('Historia, zasady i ludzie.'),
    sections: ['about/mission', 'about/story', 'about/values', 'about/timeline', 'team/three', 'cta/small'],
  },
  {
    id: 'services',
    label: t('Usługi'),
    about: t('Co robisz, jak i za ile.'),
    sections: ['hero/plain', 'services/rows', 'steps/band', 'pricing/list', 'cta/split'],
  },
  {
    id: 'service',
    label: t('Jedna usługa'),
    about: t('Szczegóły jednej usługi.'),
    sections: ['hero/image-left', 'values/image', 'steps/howto', 'reviews/case', 'faq/side', 'cta/phone'],
  },
  {
    id: 'pricing',
    label: t('Cennik'),
    about: t('Pakiety, porównanie i pytania.'),
    sections: ['pricing/three', 'pricing/table', 'faq/band', 'cta/two'],
  },
  {
    id: 'contact',
    label: t('Kontakt'),
    about: t('Dane, godziny, dojazd i formularz.'),
    sections: ['contact/form', 'contact/hours', 'contact/way', 'contact/company'],
  },
  {
    id: 'team',
    label: t('Zespół'),
    about: t('Ludzie i praca u Was.'),
    sections: ['about/letter', 'team/four', 'gallery/two', 'team/jobs'],
  },
  {
    id: 'portfolio',
    label: t('Portfolio'),
    about: t('Realizacje w dużych zdjęciach.'),
    sections: ['hero/plain', 'gallery/big', 'gallery/text', 'gallery/three', 'reviews/photo', 'cta/full'],
  },
  {
    id: 'project',
    label: t('Opis realizacji'),
    about: t('Problem, rozwiązanie i wynik.'),
    sections: ['gallery/big', 'reviews/case', 'gallery/two', 'numbers/text', 'cta/split'],
  },
  {
    id: 'restaurant',
    label: t('Restauracja'),
    about: t('Karta, stolik i dojazd.'),
    sections: ['hero/tall', 'food/day', 'food/menu', 'food/chef', 'gallery/four', 'food/table', 'contact/hours'],
  },
  { id: 'menu', label: t('Karta dań'), about: t('Karta i obiady tygodnia.'), sections: ['food/menu', 'food/week', 'food/day'] },
  {
    id: 'school',
    label: t('Szkoła'),
    about: t('Ogłoszenia, plan i dokumenty.'),
    sections: ['hero/accent', 'school/notice', 'blog/three', 'school/bells', 'school/papers', 'contact/cards'],
  },
  {
    id: 'course',
    label: t('Kurs'),
    about: t('Opis, program, prowadzący i zapisy.'),
    sections: ['school/course', 'values/side', 'school/plan', 'team/one', 'reviews/two', 'faq/list', 'cta/sun'],
  },
  {
    id: 'event',
    label: t('Wydarzenie'),
    about: t('Zapowiedź, program i prelegenci.'),
    sections: ['events/one', 'events/programme', 'events/speakers', 'contact/way', 'faq/short', 'cta/accent'],
  },
  {
    id: 'product',
    label: t('Premiera produktu'),
    about: t('Jeden produkt od każdej strony.'),
    sections: ['services/product', 'values/colours', 'gallery/video', 'numbers/cards', 'pricing/two', 'faq/list'],
  },
  {
    id: 'booking',
    label: t('Rezerwacje'),
    about: t('Usługi i kalendarz.'),
    sections: ['hero/image-right', 'services/list', 'events/booking', 'faq/band', 'contact/hours'],
  },
  {
    id: 'ngo',
    label: t('Fundacja'),
    about: t('Cel, wyniki i jak pomóc.'),
    sections: ['hero/dark', 'about/mission', 'numbers/three', 'reviews/case', 'cta/two', 'cta/letter'],
  },
  {
    id: 'doctor',
    label: t('Gabinet'),
    about: t('Specjaliści, usługi i wizyta.'),
    sections: ['hero/form', 'team/cards', 'services/fold', 'pricing/list', 'contact/hours'],
  },
  { id: 'faq', label: t('Pomoc'), about: t('Pytania i droga do człowieka.'), sections: ['faq/two', 'faq/list', 'contact/cards'] },
  {
    id: 'blog',
    label: t('Blog'),
    about: t('Najnowsze wpisy i tematy.'),
    sections: ['hero/plain', 'blog/six', 'blog/topics', 'cta/letter'],
  },
];
