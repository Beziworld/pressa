import { t } from '../t';
import { PARTS } from './catalog';
import { choice, swatches, switcher } from './controls';
import { $, h } from './dom';

export type Device = 'desktop' | 'tablet' | 'phone';
/** Settings for a tablet and a phone, with the text shown as on that screen. */
export function startDevices(set: (attributes: Record<string, any>) => void, redraw: () => void) {
  let device: Device = 'desktop';
  const WIDTHS: Record<Device, number> = { desktop: Infinity, tablet: 820, phone: 390 };
  const queries = new Map<CSSMediaRule, string>();
  /** Shows the text as on another screen: narrower, with the rules of the theme for that width working as if the window had it. */
  function lookAs(next: Device): void {
    device = next;
    $('.canvas').style.maxWidth = next === 'desktop' ? '' : `${WIDTHS[next]}px`;
    $('.canvas').dataset.device = next;
    if (!queries.size) {
      // Rules of the panel itself stay as they are; only those of the theme and of blocks follow the chosen width.
      const mine = (rule: CSSMediaRule): boolean =>
        [...rule.cssRules].some(
          (inner) => inner instanceof CSSStyleRule && /\.(?:block-|phone-|tablet-|wide-hide)/.test(inner.selectorText),
        );
      const collect = (rules: CSSRuleList, whole: boolean): void => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule && /\bwidth\b|-width/.test(rule.media.mediaText) && (whole || mine(rule)))
            queries.set(rule, rule.media.mediaText);
          if (rule instanceof CSSImportRule && rule.styleSheet) collect(rule.styleSheet.cssRules, whole);
        }
      };
      for (const sheet of document.styleSheets)
        try {
          collect(sheet.cssRules, sheet.ownerNode instanceof HTMLElement && sheet.ownerNode.id === 'theme-editor');
        } catch {
          /* A sheet of another server cannot be read; it stays as it is. */
        }
    }
    for (const [rule, text] of queries) {
      const [most, least] = [
        /(?:max-width:|width\s*<=?)\s*([\d.]+)px/.exec(text)?.[1],
        /(?:min-width:|width\s*>=?)\s*([\d.]+)px/.exec(text)?.[1],
      ].map((one) => (one ? Number(one) : undefined));
      rule.media.mediaText =
        next === 'desktop'
          ? text
          : (most === undefined || WIDTHS[next] <= most) && (least === undefined || WIDTHS[next] >= least)
            ? 'all'
            : 'not all';
    }
    redraw();
  }
  const ownOn = (attrs: Record<string, any>, name: string): string =>
    new RegExp(`(?:^| )${device}-${name}-([a-z0-9]+)`).exec(attrs.on ?? '')?.[1] ?? '';
  const setOn = (attrs: Record<string, any>, name: string, value: string | null): void =>
    set({
      on:
        [
          ...String(attrs.on ?? '')
            .split(' ')
            .filter(
              (item) =>
                item && !(value === null || value === '' ? item.startsWith(`${device}-${name}`) : item.startsWith(`${device}-${name}-`)),
            ),
          ...(value ? [name === 'hide' ? `${device}-hide` : `${device}-${name}-${value}`] : []),
        ].join(' ') || null,
    });
  function deviceControls(name: string, attrs: Record<string, any>): HTMLElement[] {
    const as = t('Bez zmian');
    const pick = (label: string, key: string, options: Record<string, string>): HTMLElement =>
      choice(label, ownOn(attrs, key), { '': as, ...options }, (value) => setOn(attrs, key, value));
    const text = ['paragraph', 'heading'].includes(name);
    const list = [
      switcher(
        device === 'phone' ? t('Ukryj na telefonie') : t('Ukryj na tablecie'),
        new RegExp(`(?:^| )${device}-hide`).test(attrs.on ?? ''),
        (value) => setOn(attrs, 'hide', value ? 'yes' : null),
      ),
    ];
    if (!['spacer', 'horizontalRule', 'dynamic', 'embed', 'video'].includes(name))
      list.push(pick(t('Wyrównanie'), 'align', { left: t('Lewo'), center: t('Środek'), right: t('Prawo') }));
    if (text)
      list.push(
        pick(t('Wielkość tekstu'), 'size', { sm: 'S', md: 'M', lg: 'L', xl: 'XL' }),
        swatches(
          t('Kolor tekstu'),
          ownOn(attrs, 'ink'),
          { '': as, text: t('Domyślny'), muted: t('Stonowany'), accent: t('Główny'), light: t('Biały'), dark: t('Ciemny') },
          (value) => setOn(attrs, 'ink', value),
        ),
      );
    if (text || ['group', 'cover', 'column'].includes(name))
      list.push(
        swatches(
          t('Tło'),
          ownOn(attrs, 'bg'),
          {
            '': as,
            none: t('Brak'),
            band: t('Jasne'),
            accent: t('Główne'),
            dark: t('Ciemne'),
            sun: t('Żółte'),
            coral: t('Koralowe'),
            mint: t('Miętowe'),
          },
          (value) => setOn(attrs, 'bg', value),
        ),
      );
    if (['group', 'cover'].includes(name)) list.push(pick(t('Odstęp wewnątrz'), 'pad', { none: t('Brak'), s: 'S', m: 'M', l: 'L' }));
    if (['gallery', 'columns'].includes(name)) list.push(pick(t('Kolumny'), 'cols', { 1: '1', 2: '2', 3: '3', 4: '4' }));
    if (name === 'column') list.push(pick(t('Kolejność'), 'order', { first: t('Najpierw'), last: t('Na końcu') }));
    if (['spacer', 'cover'].includes(name)) list.push(pick(t('Wysokość'), 'height', { s: t('Mała'), m: t('Średnia'), l: t('Duża') }));
    if (name === 'mediaText') list.push(pick(t('Najpierw'), 'first', { image: t('Obraz'), text: t('Tekst') }));
    if (!(name in PARTS) && !['spacer', 'paragraph'].includes(name))
      list.push(pick(t('Szerokość'), 'width', { text: t('Tekst'), wide: t('Szeroka'), full: t('Pełna') }));
    return list;
  }
  const devices = (): HTMLElement =>
    h(
      'div',
      { className: 'segments ed-devices', role: 'group', 'aria-label': t('Ustawienia dla urządzenia') },
      ...(['desktop', 'tablet', 'phone'] as Device[]).map((key) =>
        h(
          'button',
          { type: 'button', 'aria-pressed': String(device === key), onclick: () => lookAs(key) },
          { desktop: t('Komputer'), tablet: t('Tablet'), phone: t('Telefon') }[key],
        ),
      ),
    );
  return { now: () => device, devices, deviceControls };
}
