import { option, setOption } from '@/core/options';

/** How many rows a person wants on one page of the lists in the panel. */
export const ROWS = [25, 50, 100, 200];
export const rowsOf = (user: number, usual = 25): number => {
  const own = Number(option<number>(`prefs_rows_${user}`, 0));
  return ROWS.includes(own) ? own : usual;
};
export async function saveRows(user: number, value: number): Promise<void> {
  if (!ROWS.includes(value)) throw new Error('Wybierz liczbę z listy.');
  await setOption(`prefs_rows_${user}`, value);
}
