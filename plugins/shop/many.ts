import { t } from '@/core/i18n';
import { option } from '@/core/options';
import { makeZip } from '@/core/zip';
import { carrierOf } from './carriers';
import { findOrder, moveOrder, NEXT, ORDER_STATUS, setTracking, sidesOf, type Order, type OrderStatus } from './orders';
import { labelOf, linkOf, pack, parcelsOf, unpacked } from './parcels';

export interface Outcome {
  done: number;
  /** What did not work, each with the number of the order. */ problems: string[];
}
async function each(ids: number[], work: (order: Order) => Promise<void>): Promise<Outcome> {
  const outcome: Outcome = { done: 0, problems: [] };
  for (const id of ids) {
    const order = await findOrder(id);
    if (!order) continue;
    try {
      await work(order);
      outcome.done++;
    } catch (error) {
      outcome.problems.push(`${order.number}: ${t((error as Error).message)}`);
    }
  }
  return outcome;
}
/** Moves many orders at once. One that may not go there stays as it is and is named. */
export const moveMany = (ids: number[], status: OrderStatus, userId: number): Promise<Outcome> =>
  each(ids, async (order) => {
    if (!NEXT[order.status].includes(status))
      throw new Error(t('stan „{status}” na to nie pozwala', { status: ORDER_STATUS[order.status] }));
    if (!(await moveOrder(order, status, userId))) throw new Error('Ktoś zmienił ten stan przed chwilą. Sprawdź zamówienie jeszcze raz.');
  });
/** Writes into an order the way to all its parcels, so that the message about sending carries it. */
export async function noteTracking(orderId: number): Promise<void> {
  const parcels = (await parcelsOf(orderId)).filter((one) => one.status !== 'cancelled');
  await setTracking(
    (await findOrder(orderId))!,
    parcels
      .map((one) => linkOf(one) || one.tracking)
      .filter(Boolean)
      .join(' '),
  );
}
/** Orders one parcel for each order, by the carrier, the size and the weight set for its way of delivery. */
export const packMany = (ids: number[], userId: number): Promise<Outcome> =>
  each(ids, async (order) => {
    if (!['paid', 'packing'].includes(order.status)) throw new Error('Tego zamówienia nie można teraz wysłać.');
    if ((await parcelsOf(order.id)).some((one) => one.status !== 'cancelled')) throw new Error('To zamówienie ma już przesyłkę.');
    const settings = option<Record<string, any>>('plugin_shop', {});
    const way = !order.shipping
      ? {}
      : ((Array.isArray(settings.shipping) ? settings.shipping : [])[Number(order.shipping.split('-')[0])] ?? {});
    const point = order.data.point && order.data.point.carrier !== 'own' ? order.data.point : null;
    const carrier = carrierOf(point?.carrier || String(way.carrier || ''));
    if (!carrier) throw new Error('Dostawa tego zamówienia nie ma przewoźnika.');
    const left = (await unpacked(order)).filter((line) => line.left);
    const cancelled = (await parcelsOf(order.id)).length;
    await pack(
      order,
      {
        carrier: carrier.id,
        // The same key for the same parcel, so a second press while the first one works orders nothing more.
        key: `many:${order.id}:${cancelled}`,
        weight: left.reduce((sum, line) => sum + line.weight * line.left, 0),
        size: (['S', 'M', 'L'] as const).find((size) => size === way.parcel) ?? 'S',
        sides: (sidesOf(way.parcel_size) ?? [30, 20, 10]) as [number, number, number],
        point: point?.code ?? '',
        insured: false,
        insurance: 0,
        pieces: new Map(left.map((line) => [line.line, line.left])),
      },
      userId,
    );
    await noteTracking(order.id);
  });
/** Labels of all parcels of these orders in one archive; null when there are none. */
export async function labelsOf(ids: number[]): Promise<Buffer | null> {
  const files: [string, Buffer | string][] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const order = await findOrder(id);
    if (!order) continue;
    for (const parcel of await parcelsOf(id)) {
      if (!parcel.outside_id || ['cancelled', 'unsure'].includes(parcel.status)) continue;
      const name = `${order.number.replace(/[^\w-]+/g, '-')}-${parcel.id}`;
      try {
        files.push([`${name}.pdf`, await labelOf(parcel)]);
      } catch (error) {
        missing.push(`${order.number}: ${t((error as Error).message)}`);
      }
    }
  }
  if (missing.length) files.push([`${t('brak')}.txt`, missing.join('\r\n')]);
  return files.length ? makeZip(files) : null;
}
