import type { Editor } from '@tiptap/core';
import { contrast } from '@/core/colors';
import type { Field } from '@/core/fields';
import { t } from '../t';
import type { Actions } from './actions';
import { PARTS } from './catalog';
import { choice, linkSwitches, named, row, section, selected, swatches, switcher, text } from './controls';
import { startDevices } from './devices';
import { $, h } from './dom';
import { fieldControls } from './field-control';
import { grounds, inks } from './palette';
import { pictureList } from './pictures';
import type { Tools } from './setup';
import { isPattern, slotFields, slotName } from './slot-control';
import type { Stock } from './stock';
import { columnAt, columnsOf, WIDTHS, widthAt, withWidth } from './table';
import { current, type Unit } from './units';
import { spotsControl } from './spots';
import { videoControls } from './video';
import { whenControls } from './when';

/** Languages whose code gets colours on the site. */
const CODES = [
  'bash',
  'c',
  'cpp',
  'csharp',
  'css',
  'diff',
  'go',
  'graphql',
  'html',
  'ini',
  'java',
  'javascript',
  'json',
  'kotlin',
  'less',
  'lua',
  'makefile',
  'markdown',
  'objectivec',
  'perl',
  'php',
  'python',
  'r',
  'ruby',
  'rust',
  'scss',
  'shell',
  'sql',
  'swift',
  'typescript',
  'vbnet',
  'wasm',
  'xml',
  'yaml',
];

/** Proportions that make sense for this many columns. */
const ratiosFor = (count: number): Record<string, string> =>
  count === 2
    ? { '3-1': '3 : 1', left: '2 : 1', '3-2': '3 : 2', '2-3': '2 : 3', right: '1 : 2', '1-3': '1 : 3' }
    : { '1-2-1': '1 : 2 : 1', '2-1-1': '2 : 1 : 1', '1-1-2': '1 : 1 : 2' };

/** Settings of the block in use. */
export function startSide(editor: Editor, { tools, stock, actions: { set } }: { tools: Tools; stock: Stock; actions: Actions }) {
  const { dynamic, infos, about } = stock;
  const side = $('#tab-block');
  const fieldControl = fieldControls(tools);
  const { now, devices, deviceControls } = startDevices(set, () => drawSide(current(editor.state)));
  const hexOf = (color: string): string => {
    const parts = color.match(/[\d.]+/g)?.map(Number) ?? [];
    return parts.length < 3 || parts[3] === 0
      ? ''
      : `#${parts
          .slice(0, 3)
          .map((one) => Math.round(one).toString(16).padStart(2, '0'))
          .join('')}`;
  };
  /** A word of warning when the text of a block is hard to read on its background. A picture behind it cannot be judged. */
  function weakText(unit: Unit): HTMLElement[] {
    const dom = editor.view.nodeDOM(unit.pos);
    if (!(dom instanceof HTMLElement) || dom.querySelector(':scope > img')) return [];
    let back = '';
    for (let step: HTMLElement | null = dom; step && !back; step = step.parentElement) {
      if (step !== dom && step.matches('.block-cover') && step.querySelector(':scope > img')) return [];
      back = hexOf(getComputedStyle(step).backgroundColor);
    }
    const color = hexOf(getComputedStyle(dom).color);
    const value = color && back ? contrast(color, back) : 21;
    return value < 4.5
      ? [
          h(
            'p',
            { className: 'ed-weak', role: 'status' },
            t('Tekst słabo widać na tym tle: kontrast {value}:1, a potrzeba 4,5:1. Zmień kolor tekstu albo tło.', {
              value: (Math.floor(value * 10) / 10).toLocaleString(),
            }),
          ),
        ]
      : [];
  }
  /** Caption of a table and the widths of its columns. The column of the caret is marked, because columns have no names. */
  function tableControls(node: Unit['node'], pos: number): HTMLElement[] {
    const count = columnsOf(node);
    const here = columnAt(editor);
    return [
      text(t('Podpis tabeli'), node.attrs.caption, (caption) => set({ caption }), {
        help: t('Pokaże się nad tabelą. Czytnik ekranu przeczyta go najpierw.'),
      }),
      h(
        'div',
        {},
        named(t('Szerokości kolumn'), !!node.attrs.widths, () => set({ widths: null })),
        h(
          'div',
          { className: 'ed-widths' },
          ...Array.from({ length: count }, (_, column) => {
            const list = h(
              'select',
              {
                'aria-label': t('Szerokość kolumny {value}', { value: column + 1 }),
                className: column === here ? 'is-here' : '',
              },
              h('option', { value: '' }, t('Sama')),
              ...WIDTHS.map((width) => h('option', { value: width, selected: widthAt(node.attrs.widths, column) === width }, `${width}%`)),
            );
            list.onchange = () => {
              const now = editor.state.doc.nodeAt(pos);
              if (now?.type.name === 'table') set({ widths: withWidth(now.attrs.widths, count, column, list.value) });
            };
            return list;
          }),
        ),
      ),
    ];
  }
  /** Draws the panel and gives the focus back to the control that was used, so the keyboard does not start from the top each time. */
  function drawSide(unit: Unit | undefined): void {
    const nameOf = (element: Element): string => `${element.tagName} ${element.getAttribute('aria-label') ?? element.textContent}`;
    const used = side.contains(document.activeElement) ? document.activeElement! : null;
    const within = (element: Element): string => element.closest('[role=group]')?.getAttribute('aria-label') ?? '';
    const [name, group] = used ? [nameOf(used), within(used)] : ['', ''];
    draw(unit);
    if (used && !used.isConnected)
      [...side.querySelectorAll<HTMLElement>(used.tagName)].find((one) => nameOf(one) === name && within(one) === group)?.focus();
  }
  function draw(unit: Unit | undefined): void {
    const device = now();
    if (side.contains(document.activeElement) && document.activeElement!.matches('input:not([type=checkbox]), textarea')) return;
    if (!unit) return side.replaceChildren(h('p', { className: 'ed-none' }, t('Kliknij blok, aby zobaczyć jego ustawienia.')));
    const { node } = unit;
    const { attrs } = node;
    const name = node.type.name;
    const info = infos.find((item) => item.name === (name === 'dynamic' ? attrs.block : name));
    if (device !== 'desktop' && attrs.block !== 'pattern')
      return side.replaceChildren(
        h(
          'div',
          { className: 'ed-about' },
          h('span', { icon: about(node).icon }),
          h(
            'div',
            {},
            h('strong', {}, about(node).label),
            h(
              'p',
              {},
              device === 'phone'
                ? t('Tylko to, co na telefonie ma być inaczej.')
                : t('Tylko to, co na tablecie i telefonie ma być inaczej.'),
            ),
          ),
        ),
        devices(),
        section(device === 'phone' ? t('Na telefonie') : t('Na tablecie'), ...deviceControls(name, attrs)),
      );
    const own: HTMLElement[] = [];
    if (name === 'heading')
      own.push(
        choice(
          t('Poziom'),
          String(attrs.level),
          { 1: 'H1', 2: 'H2', 3: 'H3', 4: 'H4' },
          (value) => set({ level: Number(value) }),
          String(attrs.level),
        ),
      );
    if (name === 'image')
      own.push(
        choice(t('Wielkość'), attrs.shape, { small: t('Mała'), medium: t('Średnia'), '': t('Pełna') }, (shape) => set({ shape })),
        choice(t('Tekst obok'), attrs.wrap, { '': t('Nie'), left: t('Obraz z lewej'), right: t('Obraz z prawej') }, (wrap) =>
          set({ wrap, ...(wrap ? { width: null } : {}) }),
        ),
        text(t('Odnośnik obrazu'), attrs.href, (href) => set({ href: href || null }), { placeholder: t('https:// albo /strona/') }),
        ...(attrs.href
          ? linkSwitches(attrs, set)
          : [switcher(t('Powiększaj po kliknięciu'), !!attrs.zoom, (value) => set({ zoom: value ? 'zoom' : null }))]),
      );
    if (['image', 'cover', 'mediaText'].includes(name) && attrs.src)
      own.push(text(t('Opis alternatywny'), attrs.alt, (alt) => set({ alt }), { help: t('Co widać na obrazie. Puste, gdy to ozdobnik.') }));
    if (name === 'video' && attrs.src) own.push(...videoControls(attrs, tools, set));
    if ((name === 'video' || name === 'embed') && attrs.src)
      own.push(
        fieldControl(
          {
            name: 'transcript',
            label: t('Transkrypcja'),
            type: 'textarea',
            help: t('Wszystko, co słychać w nagraniu. Pokażemy ją pod filmem, zwiniętą.'),
          } as Field,
          attrs.transcript,
          (transcript) => set({ transcript }),
        ),
      );
    if (name === 'cover')
      own.push(
        choice(t('Przyciemnienie obrazu'), attrs.dim, { '': t('Brak'), 30: '30%', 50: '50%', 70: '70%' }, (dim) => set({ dim })),
        choice(t('Wysokość'), attrs.height, { '': t('Zwykła'), tall: t('Wysoka') }, (height) => set({ height })),
        ...(attrs.src ? [h('button', { type: 'button', onclick: () => set({ src: null }) }, t('Usuń obraz'))] : []),
      );
    if (name === 'mediaText')
      own.push(choice(t('Obraz po stronie'), attrs.side, { '': t('Lewej'), right: t('Prawej') }, (value) => set({ side: value })));
    if (name === 'gallery')
      own.push(
        choice(t('Kolumny'), attrs.cols, { 2: '2', 3: '3', 4: '4' }, (cols) => set({ cols }), '3'),
        switcher(t('Powiększaj po kliknięciu'), !!attrs.zoom, (value) => set({ zoom: value ? 'zoom' : null })),
        pictureList(attrs.images, tools, (images) => set({ images })),
      );
    if (name === 'gallery')
      own.unshift(
        selected(
          t('Wygląd'),
          attrs.look,
          { '': t('Siatka'), mosaic: t('Mozaika'), slider: t('Karuzela'), compare: t('Przed i po'), logos: t('Logotypy') },
          (look) => set({ look }),
        ),
        ...(attrs.look === 'compare' && attrs.images.length !== 2
          ? [h('small', {}, t('Porównanie potrzebuje dokładnie dwóch zdjęć.'))]
          : []),
      );
    if (name === 'faq') own.push(choice(t('Wygląd'), attrs.look, { '': t('Lista'), tabs: t('Zakładki') }, (look) => set({ look })));
    if (name === 'table')
      own.push(
        ...tableControls(node, current(editor.state)!.pos),
        choice(t('Wykres nad tabelą'), attrs.chart, { '': t('Brak'), bar: t('Słupki'), line: t('Linia'), pie: t('Koło') }, (chart) =>
          set({ chart }),
        ),
        ...(attrs.chart ? [h('small', {}, t('Pierwsza kolumna to nazwy, pierwszy wiersz to serie. Wykres zobaczysz na stronie.'))] : []),
        switcher(t('Goście mogą sortować'), !!attrs.sort, (value) => set({ sort: value ? 'sort' : null })),
        switcher(t('Na telefonie wiersze jako karty'), !!attrs.cards, (value) => set({ cards: value ? 'cards' : null })),
      );
    if (name === 'codeBlock')
      own.push(
        row(
          t('Język'),
          (() => {
            const list = h(
              'select',
              {},
              h('option', { value: '' }, t('Bez kolorów')),
              ...CODES.map((code) => h('option', { value: code, selected: attrs.language === code }, code)),
            );
            list.onchange = () => set({ language: list.value || null });
            return list;
          })(),
        ),
      );
    if (name === 'columns')
      own.push(
        ...(node.childCount === 2 || node.childCount === 3
          ? [choice(t('Proporcje'), attrs.ratio, { '': t('Równe'), ...ratiosFor(node.childCount) }, (ratio) => set({ ratio }))]
          : []),
        choice(t('Odstęp między kolumnami'), attrs.gap, { none: t('Brak'), s: 'S', '': 'M', l: 'L' }, (gap) => set({ gap })),
        choice(t('W pionie'), attrs.middle, { '': t('Do góry'), centered: t('Do środka') }, (middle) => set({ middle })),
      );
    if (name === 'button')
      own.push(
        text(t('Adres'), attrs.href, (href) => set({ href }), { placeholder: t('https:// albo /strona/') }),
        ...linkSwitches(attrs, set),
        choice(t('Wygląd'), attrs.look, { '': t('Pełny'), outline: t('Obrys') }, (look) => set({ look })),
        choice(t('Wielkość'), attrs.size, { sm: 'S', '': 'M', lg: 'L', xl: 'XL' }, (size) => set({ size })),
        switcher(t('Na całą szerokość'), !!attrs.fill, (value) => set({ fill: value ? 'stretched' : null })),
        selected(
          t('Ikona'),
          attrs.icon,
          {
            '': t('Bez ikony'),
            arrow: t('Strzałka'),
            external: t('Nowa karta'),
            download: t('Pobieranie'),
            phone: t('Telefon'),
            mail: t('List'),
            calendar: t('Kalendarz'),
            cart: t('Koszyk'),
            play: t('Odtwarzanie'),
          },
          (value) => set({ icon: value }),
        ),
      );
    if (name === 'callout')
      own.push(
        choice(t('Rodzaj'), attrs.tone, { '': t('Informacja'), warning: t('Uwaga'), success: t('Sukces') }, (tone) => set({ tone })),
      );
    if (name === 'spacer')
      own.push(choice(t('Wysokość'), attrs.height, { s: t('Mała'), '': t('Średnia'), l: t('Duża') }, (height) => set({ height })));
    if (name === 'dynamic')
      own.push(
        ...(dynamic.find((item) => item.name === attrs.block)?.fields ?? [])
          .filter((field: Field) => !(attrs.block === 'pattern' && field.name === 'words'))
          .map((field: Field & { lists?: Record<string, Record<string, string>> }) =>
            (attrs.block === 'hotspots' && field.name === 'points' ? spotsControl(fieldControl, Number(attrs.data.image)) : fieldControl)(
              field.lists ? { ...field, options: field.lists[attrs.data.type ?? 'post'] ?? {} } : field,
              attrs.data[field.name],
              (value) => set({ data: { ...current(editor.state)!.node.attrs.data, [field.name]: value } }),
            ),
          ),
      );
    const placed = attrs.block === 'pattern';
    const { pos } = unit;
    if (placed && Number(attrs.data?.id))
      own.push(
        slotFields(Number(attrs.data.id), attrs.data.words, tools, (words) => {
          const place = editor.state.doc.nodeAt(pos);
          // The pattern of this place may have been exchanged while a field was open.
          if (place?.attrs.block === 'pattern' && place.attrs.data?.id === attrs.data.id) set({ data: { ...place.attrs.data, words } });
        }),
      );
    if (isPattern() && ['paragraph', 'heading', 'button', 'image'].includes(name))
      own.push(
        ...slotName(
          attrs.slot,
          node.textContent || about(node).label,
          () => {
            const names: string[] = [];
            editor.state.doc.descendants((one) => void (one.attrs.slot && names.push(one.attrs.slot)));
            return names;
          },
          (slot) => set({ slot }),
        ),
      );
    const boxed = ['group', 'cover', 'column', 'paragraph', 'heading'].includes(name);
    const look: HTMLElement[] = [];
    if (['paragraph', 'heading'].includes(name))
      look.push(
        choice(t('Wielkość tekstu'), attrs.size, { sm: 'S', '': 'M', lg: 'L', xl: 'XL' }, (size) => set({ size })),
        swatches(t('Kolor tekstu'), attrs.ink, inks(), (ink) => set({ ink })),
      );
    if (boxed) look.push(swatches(t('Tło'), attrs.bg, grounds(), (bg) => set({ bg })));
    if (['group', 'cover'].includes(name))
      look.push(choice(t('Odstęp wewnątrz'), attrs.pad, { '': t('Brak'), s: 'S', m: 'M', l: 'L' }, (pad) => set({ pad })));
    // A place of a pattern takes its look from the pattern.
    if (!placed && !(name in PARTS) && !['spacer', 'paragraph'].includes(name))
      look.push(choice(t('Szerokość'), attrs.width, { '': t('Tekst'), wide: t('Szeroka'), full: t('Pełna') }, (width) => set({ width })));
    if (!placed && !(name in PARTS) && name !== 'spacer')
      look.push(
        selected(
          t('Pojawianie się przy przewijaniu'),
          attrs.move,
          {
            '': t('Bez ruchu'),
            fade: t('Rozjaśnienie'),
            up: t('Od dołu'),
            left: t('Z lewej'),
            right: t('Z prawej'),
            zoom: t('Powiększenie'),
          },
          (move) => set({ move }),
        ),
      );
    side.replaceChildren(
      h(
        'div',
        { className: 'ed-about' },
        h('span', { icon: about(node).icon }),
        h('div', {}, h('strong', {}, about(node).label), ...(info?.description ? [h('p', {}, info.description)] : [])),
      ),
      ...(placed ? [] : [devices()]),
      ...weakText(unit),
      ...(own.length ? [section(t('Ustawienia'), ...own)] : []),
      ...(look.length ? [section(t('Wygląd'), ...look)] : []),
      ...(placed
        ? []
        : [
            section(
              t('Zaawansowane'),
              switcher(t('Ukryj na komputerze'), / wide-hide /.test(` ${attrs.on ?? ''} `), (value) =>
                set({
                  on:
                    [
                      ...String(attrs.on ?? '')
                        .split(' ')
                        .filter((item) => item && item !== 'wide-hide'),
                      ...(value ? ['wide-hide'] : []),
                    ].join(' ') || null,
                }),
              ),
              ...whenControls(String(attrs.when ?? ''), (when) => set({ when: when || null })),
              text(
                t('Kotwica'),
                attrs.anchor,
                (anchorName) => set({ anchor: anchorName.replace(/\s+/g, '-').replace(/[^\w-]/g, '') || null }),
                { help: t('Nazwa, do której prowadzi odnośnik #nazwa.') },
              ),
              text(t('Klasy CSS'), attrs.extra, (extra) => set({ extra: extra || null })),
            ),
          ]),
    );
  }
  return drawSide;
}
