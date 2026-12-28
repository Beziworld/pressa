/** Money is counted in the smallest unit, as whole numbers, so nothing is lost by rounding along the way. */
export type Rate = '23' | '8' | '5' | '0' | 'zw';
export const RATES: Rate[] = ['23', '8', '5', '0', 'zw'];
/** Amount typed by a person, in the smallest unit; null when there is none. */
export function toCents(value: unknown): number | null {
  const text = String(value ?? '')
    .trim()
    .replace(/\s/g, '')
    .replace(',', '.');
  if (!/^\d{1,8}(\.\d+)?$/.test(text)) return null;
  const [whole, part = ''] = text.split('.');
  return Number(whole) * 100 + Math.round(Number(`0.${part || 0}`) * 100);
}
export const money = (cents: number, currency = 'PLN', language = 'pl'): string =>
  new Intl.NumberFormat(language, { style: 'currency', currency }).format(cents / 100);
/** Tax contained in a gross amount. */
export const taxIn = (gross: number, rate: string): number => {
  const part = Number(rate.includes(':') ? rate.split(':')[1] : rate);
  return part > 0 ? gross - Math.round((gross * 100) / (100 + part)) : 0;
};
/** A share of an amount, rounded to the smallest unit. */
export const percentOf = (amount: number, percent: number): number => Math.round((amount * percent) / 100);
/** Splits a discount over amounts in proportion, so that the parts add up to it exactly. */
export function spread(discount: number, amounts: number[]): number[] {
  const total = amounts.reduce((sum, item) => sum + item, 0);
  if (total <= 0) return amounts.map(() => 0);
  let [seen, given] = [0, 0];
  return amounts.map((amount) => {
    seen += amount;
    const upTo = Math.round((discount * seen) / total);
    const part = upTo - given;
    given = upTo;
    return part;
  });
}
export interface Line {
  total: number;
  rate: string;
}
/** Tax by rate, worked out from the sum of each rate, as invoices do. */
export function taxes(lines: Line[]): { rate: string; gross: number; tax: number }[] {
  const sums = new Map<string, number>();
  for (const { rate, total } of lines) sums.set(rate, (sums.get(rate) ?? 0) + total);
  return [...sums]
    .sort(([a], [b]) => (Number(b.split(':').at(-1)) || -1) - (Number(a.split(':').at(-1)) || -1))
    .map(([rate, gross]) => ({ rate, gross, tax: taxIn(gross, rate) }));
}
/** Checks the last digit of a Polish tax number. */
export function isNip(value: string): boolean {
  const digits = value.replace(/^PL/i, '').replace(/[\s-]/g, '');
  if (!/^\d{10}$/.test(digits)) return false;
  const sum = [6, 5, 7, 2, 3, 4, 5, 6, 7].reduce((all, weight, index) => all + weight * Number(digits[index]), 0) % 11;
  return sum === Number(digits[9]);
}
