import { language, t } from '@/core/i18n';
import { escapeHtml } from '@/core/util';
import notices from './lists/guarantee.json';

/**
 * Notice on the legal guarantee of conformity and the label of a commercial guarantee of durability,
 * both set by Implementing Regulation (EU) 2025/1960 and in use since 27 September 2026.
 *
 * Nothing on the notice may be changed, so the pictures are those printed in the Official Journal and
 * the texts below only repeat what they say, for people who listen to a page.
 */
const NOTICES: Record<string, { title: string; text: string; link: string }> = notices;
/** A language without its own copy here gets the English one. */
const codeOf = (code: string): string => (Object.hasOwn(NOTICES, code) ? code : 'en');

/** The notice as printed in the Official Journal. */
export async function noticePicture(code: string): Promise<Buffer> {
  const name = codeOf(code);
  const { default: data } =
    name === 'pl'
      ? await import('./lists/guarantee-pl.webp?inline')
      : name === 'de'
        ? await import('./lists/guarantee-de.webp?inline')
        : await import('./lists/guarantee-en.webp?inline');
  return Buffer.from(data.split(',')[1], 'base64');
}
/** It has to be easy to see before the order is sent, so the checkout shows it open. */
export function noticeHtml(open: boolean): string {
  const code = codeOf(language());
  const { title, text, link } = NOTICES[code];
  const picture = `/pressa/shop/guarantee?language=${code}`;
  return `<details class="block-details shop-guarantee" lang="${code}"${open ? ' open' : ''}><summary>${escapeHtml(title)}</summary><div class="block-details-body"><a href="${picture}" target="_blank"><img src="${picture}" alt="${escapeHtml(text)}" width="1152" height="1623" loading="lazy"></a><p><a href="https://${link}" target="_blank" rel="noopener">${link}</a></p></div></details>`;
}

export interface Durability {
  years: number;
  brand: string;
  model: string;
}
/**
 * Guarantee of durability given by the producer. The label is only for one that costs nothing more,
 * covers the whole product and lasts longer than two years.
 */
export function durabilityOf(fields: Record<string, any>, sku = ''): Durability | null {
  const years = Math.trunc(Number(fields.shop_durable_years) || 0);
  const brand = String(fields.shop_durable_brand || fields.shop_brand || '').trim();
  const model = String(fields.shop_durable_model || sku || '').trim();
  return years > 2 && years < 100 && brand && model ? { years, brand: brand.slice(0, 60), model: model.slice(0, 60) } : null;
}
/** The font of the label has to be Inter. Letters of Central Europe are in a file of their own, added only when needed. */
async function fontOf(text: string): Promise<string> {
  const face = (data: string, range: string): string =>
    `@font-face{font-family:Inter;font-weight:100 900;src:url(data:font/woff2;base64,${data.split(',')[1]}) format('woff2');unicode-range:${range}}`;
  const plain = face((await import('./lists/inter.woff2?inline')).default, 'U+0000-00FF,U+2013-2014,U+2018-201E,U+2022,U+2122');
  return /[\u0100-\u1eff]/.test(text)
    ? plain + face((await import('./lists/inter-ext.woff2?inline')).default, 'U+0100-02BA,U+1E00-1EFF')
    : plain;
}
/** The label with its three open fields filled in, or its short form for a page. */
export async function durabilitySvg({ years, brand, model }: Durability, short: boolean): Promise<string> {
  const [width, height] = short ? [1030, 162] : [741, 780];
  const picture = (short ? await import('./lists/garan-short.webp?inline') : await import('./lists/garan.webp?inline')).default;
  // A long name is drawn closer together instead of running into the other one.
  const name = (text: string, more: string): string =>
    `<text y="205" font-size="24" ${more}${text.length > 24 ? ' textLength="340" lengthAdjust="spacingAndGlyphs"' : ''}>${escapeHtml(text)}</text>`;
  const filled = short
    ? `<text x="193" y="131" text-anchor="end" font-size="115" font-weight="800">${years}</text>`
    : `${name(brand, 'x="19"')}${name(model, 'x="722" text-anchor="end"')}<text x="326" y="414" text-anchor="end" font-size="220" font-weight="800">${years}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><style>${await fontOf(short ? '' : brand + model)}text{font-family:Inter,Arial,sans-serif;fill:#231f20}</style><image href="${picture}" width="${width}" height="${height}"/>${filled}</svg>`;
}
/** The short form is shown at once, and the first click opens the whole label, as the rules ask. */
export function durabilityHtml(id: number, { years, brand, model }: Durability): string {
  const address = (short: boolean): string =>
    `/pressa/shop/guarantee?product=${id}${short ? '&amp;short=1' : ''}&amp;v=${encodeURIComponent(`${years}-${brand}-${model}`)}`;
  const said = escapeHtml(t('Gwarancja producenta w latach: {years}. {brand}, {model}', { years, brand, model }));
  return `<details class="shop-garan"><summary><img src="${address(true)}" alt="GARAN: ${said}" width="1030" height="162"></summary><img src="${address(false)}" alt="${said}" width="741" height="780" loading="lazy"></details>`;
}
