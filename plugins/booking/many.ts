import type { PluginApi } from '@/core/plugins';
import { findPost, setMeta } from '@/core/posts';
import { t } from '@/core/i18n';
import { MORE } from '@/core/queue';
import { about, bookingsWhere, callOff, eventOf, findBooking, writeDates, zoneOf } from './model';
import { addDays, iso, local, moment } from './time';

interface Work {
  ids: number[];
  word: string;
  refund: boolean;
}
/** Calls off many bookings at once: every one of them gives the money back and writes to its customer, so it is a long work. */
export function watchMany(api: PluginApi): void {
  api.handleJob('cancel', async ({ data, state, until, report }) => {
    const { ids, word, refund } = data as Work;
    state.at ??= 0;
    state.done ??= 0;
    for (; state.at < ids.length; state.at++) {
      if (Date.now() > until) return MORE;
      const one = await findBooking(ids[state.at]);
      if (one && one.status !== 'cancelled') {
        if (await callOff(one, word, refund)) state.done++;
      }
      await report(state.at + 1, ids.length);
    }
    return t('Odwołane rezerwacje: {count}.', { count: state.done });
  });
}
const start = async (api: PluginApi, label: string, work: Work, user: number | null): Promise<number> => {
  if (work.ids.length) await api.addJob('cancel', label, work, user);
  return work.ids.length;
};
/** Calls off a whole date of an event. The date leaves the calendar first, so nobody signs up in the meantime. */
export async function cancelDate(
  api: PluginApi,
  postId: number,
  at: string,
  word: string,
  refund: boolean,
  user: number | null,
): Promise<number> {
  const shown = await findPost(postId);
  if (!shown) throw new Error('Nie ma takiego wydarzenia.');
  const { post, fields } = await about(shown);
  const zone = eventOf(fields)?.rule.zone;
  if (!zone || Number.isNaN(Date.parse(at))) throw new Error('Nie ma takiego wydarzenia.');
  const day = local(Date.parse(at), zone).slice(0, 10);
  const skip = String(fields.bk_skip ?? '');
  if (!skip.includes(day)) await setMeta(post.id, 'bk_skip', `${skip}\n${day}`.trim());
  await writeDates(post);
  // Those who only wait go first, or they would be offered the places of the others.
  const rows = await bookingsWhere(
    "post_id = ? AND start_at = ? AND status <> 'cancelled' ORDER BY CASE WHEN status = 'queued' THEN 0 ELSE 1 END, id",
    post.id,
    at,
  );
  return start(api, `${t('Odwołany termin')}: ${post.title}, ${day}`, { ids: rows.map((one) => one.id), word, refund }, user);
}
/** Calls off visits of a day, of one person or of everybody. */
export async function cancelDay(
  api: PluginApi,
  day: string,
  source: number,
  word: string,
  refund: boolean,
  user: number | null,
): Promise<number> {
  const rows = await bookingsWhere(
    `kind = 'visit' AND status IN ('held', 'confirmed') AND start_at >= ? AND start_at < ? AND start_at > ? ${source ? 'AND source_id = ?' : ''} ORDER BY start_at, id`,
    iso(moment(`${day}T00:00`, zoneOf())),
    iso(moment(`${addDays(day, 1)}T00:00`, zoneOf())),
    iso(Date.now()),
    ...(source ? [source] : []),
  );
  return start(api, `${t('Odwołane wizyty')}: ${day}`, { ids: rows.map((one) => one.id), word, refund }, user);
}
