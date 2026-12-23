import { all } from './db.ts';
import { option, setOption } from './options.ts';

/** When tasks that load the server start by default. */
const USUAL = 3;
/** The hour, by the clock of the site, from which the fewest people visit it. */
export function quietHour(): number {
  const chosen = option('quiet_hour');
  if (/^\d{1,2}$/.test(chosen)) return Math.min(23, Number(chosen));
  return option<number>('quiet_found', USUAL);
}
/** Finds the quietest two hours in the measurements of the last four weeks. A small number of visits says nothing yet. */
export async function findQuiet(): Promise<number> {
  const rows = await all<{ created_at: string }>("SELECT created_at FROM {vitals} WHERE metric = 'server' ORDER BY id DESC LIMIT 20000");
  if (rows.length < 300) return quietHour();
  const hours = new Array<number>(24).fill(0);
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: option('timezone'), hour: '2-digit', hourCycle: 'h23' });
  for (const row of rows) hours[Number(clock.format(new Date(row.created_at)))]++;
  const weight = (hour: number): number => hours[hour] + hours[(hour + 1) % 24];
  // The usual hour wins a draw, so nothing moves without a reason.
  let best = USUAL;
  for (let hour = 0; hour < 24; hour++) if (weight(hour) < weight(best) * 0.8) best = hour;
  if (best !== option<number>('quiet_found', USUAL)) await setOption('quiet_found', best);
  return best;
}
/** The nearest moment of the quiet time, for long work somebody has ordered for the night. */
export function nextQuiet(date = new Date()): string {
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: option('timezone'), hour: '2-digit', hourCycle: 'h23' });
  const at = new Date(Math.ceil((date.getTime() + 1) / 36e5) * 36e5);
  for (let hours = 0; hours < 25 && Number(clock.format(at)) !== quietHour(); hours++) at.setTime(at.getTime() + 36e5);
  return at.toISOString();
}
