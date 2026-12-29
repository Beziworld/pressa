/** Days shown for a month: whole weeks from Monday, as many as the month needs. */
export function monthDays(month: string): string[] {
  const first = new Date(`${month}-01T12:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return Array.from({ length: Math.ceil((lead + length) / 7) * 7 }, (_, index) =>
    new Date(first.getTime() + (index - lead) * 864e5).toISOString().slice(0, 10),
  );
}
export const nextMonth = (month: string, by: number): string => {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1, 12)).toISOString().slice(0, 7);
};
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const nextDay = (day: string, by: number): string =>
  new Date(Date.parse(`${day}T12:00:00Z`) + by * 864e5).toISOString().slice(0, 10);
/** The week a day belongs to, from Monday. */
export function weekDays(day: string): string[] {
  const lead = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, index) => nextDay(day, index - lead));
}
/** What a calendar shows: a month with `m`, or one week with `week`. Anything else in the address means the present month. */
export interface Span {
  days: string[];
  week: boolean;
  /** The month as `2026-05`; days of other months are paler. A week has none. */ month: string;
  /** Values of `m` and `week` in the addresses of the neighbours and of the other way of looking. */
  before: { m: string; week: string };
  after: { m: string; week: string };
  now: { m: string; week: string };
  other: { m: string; week: string };
}
export function spanOf(params: URLSearchParams, today: string): Span {
  const asked = params.get('week') ?? '';
  if (asked && DAY.test(asked) && !Number.isNaN(Date.parse(asked))) {
    const days = weekDays(asked);
    const to = (day: string): { m: string; week: string } => ({ m: '', week: day });
    // Thursday decides which month a week on the turn of two belongs to.
    return {
      days,
      week: true,
      month: '',
      before: to(nextDay(days[0], -7)),
      after: to(nextDay(days[0], 7)),
      now: to(today),
      other: { m: days[3].slice(0, 7), week: '' },
    };
  }
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('m') ?? '') ? params.get('m')! : today.slice(0, 7);
  const to = (value: string): { m: string; week: string } => ({ m: value, week: '' });
  return {
    days: monthDays(month),
    week: false,
    month,
    before: to(nextMonth(month, -1)),
    after: to(nextMonth(month, 1)),
    now: to(''),
    other: { m: '', week: today.startsWith(month) ? today : `${month}-01` },
  };
}
/** The heading of a calendar: a month with a year, or the first and the last day of a week. */
export function spanTitle(span: Span, language: string): string {
  const words = (day: string, format: Intl.DateTimeFormatOptions): string =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(language, { ...format, timeZone: 'UTC' });
  if (!span.week) return words(`${span.month}-01`, { month: 'long', year: 'numeric' });
  const [first, last] = [span.days[0], span.days[6]];
  return `${words(first, { day: 'numeric', month: 'long', ...(first.slice(0, 4) === last.slice(0, 4) ? {} : { year: 'numeric' }) })} - ${words(last, { day: 'numeric', month: 'long', year: 'numeric' })}`;
}
