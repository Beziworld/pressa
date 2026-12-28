import { t } from '@/core/i18n';
import type { FullLine } from './cart';
import { askVies } from './lookup';
import { taxIn } from './money';

type Settings = Record<string, any>;
export const UNION = [
  'AT',
  'BE',
  'BG',
  'HR',
  'CY',
  'CZ',
  'DK',
  'EE',
  'FI',
  'FR',
  'GR',
  'ES',
  'IE',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'DE',
  'PT',
  'RO',
  'SK',
  'SI',
  'SE',
  'HU',
  'IT',
  'PL',
];
/** Standard rates to begin with. Countries change them, so the owner keeps the list and confirms it. */
export const RATES_NOW =
  'AT = 20\nBE = 21\nBG = 20\nHR = 25\nCY = 19\nCZ = 21\nDK = 25\nEE = 24\nFI = 25.5\nFR = 20\nGR = 24\nES = 21\nNL = 21\nIE = 23\nLT = 21\nLU = 17\nLV = 21\nMT = 18\nDE = 19\nPT = 23\nRO = 21\nSK = 23\nSI = 22\nSE = 25\nHU = 27\nIT = 22';
/** Rates of a country in place of the Polish 23, 8 and 5 percent; one number stands for all three. */
export function ratesOf(settings: Settings, country: string): Record<string, number> | null {
  for (const line of String(settings.oss_rates || RATES_NOW).split('\n')) {
    const [code, list = ''] = line.split('=');
    if (code.trim().toUpperCase() !== country) continue;
    const [standard, middle = standard, low = middle] = list
      .split(/[;/]/)
      .map((part) => Number(part.trim().replace(',', '.')))
      .filter((rate) => Number.isFinite(rate) && rate >= 0 && rate <= 50);
    return standard === undefined ? null : { 23: standard, 8: middle, 5: low };
  }
  return null;
}
export interface Taxing {
  kind: 'home' | 'oss' | 'wdt';
  country: string;
}
/**
 * How the tax of an order works. A firm from another country of the Union with a number confirmed
 * by the register pays none here; people there pay the rate of their own country once the shop is
 * in the OSS procedure; everybody else pays as at home.
 */
export async function taxingOf(settings: Settings, country: string, vat: string): Promise<Taxing> {
  const home: Taxing = { kind: 'home', country: 'PL' };
  if (country === 'PL' || !UNION.includes(country) || settings.seller_exempt) return home;
  if (settings.wdt && vat.trim()) {
    // Without an answer of the register the tax is charged, because the shop would have to pay it otherwise.
    const firm = await askVies(country, vat).catch((error) => {
      console.error('[shop]', (error as Error).message);
      return null;
    });
    if (firm) return { kind: 'wdt', country };
  }
  return settings.oss && ratesOf(settings, country) ? { kind: 'oss', country } : home;
}
/** Rate of a line under these rules: a Polish one, `wdt`, or the country and its percent. */
export function rateUnder(taxing: Taxing, rate: string, settings: Settings): string {
  if (taxing.kind === 'home' || rate === 'np' || rate === 'zw') return rate;
  if (taxing.kind === 'wdt') return 'wdt';
  return rate === '0' ? `${taxing.country}:0` : `${taxing.country}:${ratesOf(settings, taxing.country)?.[rate] ?? rate}`;
}
/** The amount to pay under these rules. People pay what they saw; for a firm without tax the Polish one is taken off. */
export const amountUnder = (taxing: Taxing, gross: number, rate: string): number =>
  taxing.kind === 'wdt' ? gross - taxIn(gross, rate) : gross;
export function linesUnder(taxing: Taxing, lines: FullLine[], settings: Settings): FullLine[] {
  if (taxing.kind === 'home') return lines;
  return lines.map((line) => {
    const { rate } = line.item;
    const now = amountUnder(taxing, line.price.now, rate);
    const total = now * line.quantity;
    const discount = Math.min(total, amountUnder(taxing, line.discount ?? 0, rate));
    return { ...line, item: { ...line.item, rate: rateUnder(taxing, rate, settings) }, price: { ...line.price, now }, total, discount };
  });
}
/** How a rate is written for people. */
export const rateLabel = (rate: string): string =>
  rate === 'zw'
    ? t('zw.')
    : rate === 'wdt'
      ? t('0% WDT')
      : rate === 'np'
        ? t('nie podlega')
        : rate.includes(':')
          ? `${rate.split(':')[1].replace('.', ',')}% ${rate.split(':')[0]}`
          : `${rate}%`;
