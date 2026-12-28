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
