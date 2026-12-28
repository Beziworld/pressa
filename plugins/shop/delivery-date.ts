/** Days off work in Poland. Easter moves the others that move. */
export function isHoliday(day: string): boolean {
  if (['01-01', '01-06', '05-01', '05-03', '08-15', '11-01', '11-11', '12-24', '12-25', '12-26'].includes(day.slice(5))) return true;
  const year = Number(day.slice(0, 4));
  const [a, b, c] = [year % 19, Math.floor(year / 100), year % 100];
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const rest = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  const easter = Date.UTC(year, Math.floor(rest / 31) - 1, (rest % 31) + 1);
  return [1, 60].some((after) => new Date(easter + after * 864e5).toISOString().slice(0, 10) === day);
}
export const isWorking = (day: string): boolean => ![0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay()) && !isHoliday(day);
const next = (day: string): string => new Date(Date.parse(`${day}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
/** The day that comes after this many working days. */
export function addWorking(day: string, days: number): string {
  let at = day;
  for (let left = days; left > 0;) {
    at = next(at);
    if (isWorking(at)) left--;
  }
  return at;
}
/** When a parcel ordered now should come: packed the same day before the hour, otherwise on the next working one. */
export function expected({
  today,
  hour,
  cutoff,
  packing,
  from,
  to,
  release = '',
}: {
  today: string;
  hour: number;
  cutoff: number;
  packing: number;
  from: number;
  to: number;
  /** Pieces sold before their premiere leave on this day at the earliest. */ release?: string;
}): { from: string; to: string } | null {
  if (!to) return null;
  let start = release > today ? release : today;
  while (!isWorking(start) || (start === today && hour >= cutoff)) start = next(start);
  const sent = addWorking(start, packing);
  return { from: addWorking(sent, Math.min(from || to, to)), to: addWorking(sent, to) };
}
