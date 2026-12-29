import { all } from '@/core/db';
import { language, t } from '@/core/i18n';
import { option } from '@/core/options';
import { escapeHtml as e } from '@/core/util';
import { today } from '../shop/catalog';
import { money } from '../shop/money';
import { PLAN } from './model';
import { after } from './money';

/** What plans and courses bring in and how many people stay, month by month. */
export interface Month {
  month: string;
  /** Money that came in this month less what was given back. */ income: number;
  joined: number;
  left: number;
  /** People who paid for a plan when the month began. */ start: number;
  /** Share of them that left, in percent, or null when there was nobody. */ churn: number | null;
}
export interface Numbers {
  months: Month[];
  paying: number;
  /** What the plans that renew by themselves are worth in a month. */ monthly: number;
  byThing: { title: string; people: number; monthly: number }[];
}
const monthOf = (at: string): string => today(new Date(at)).slice(0, 7);
const shift = (month: string, by: number): string => {
  const date = new Date(`${month}-15T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + by);
  return date.toISOString().slice(0, 7);
};
const AVERAGE_MONTH = 30.4375;
const perMonth = (price: number, every: string): number => (every ? (price * AVERAGE_MONTH * 864e5) / Date.parse(after(0, every)) : 0);
/**
 * Counts plans that were really paid for: not trials, not places given by hand and not beginnings
 * nobody paid for. A person who has left and come back counts both times.
 */
export async function numbers(back = 12, at = today()): Promise<Numbers> {
  const last = at.slice(0, 7);
  const months = Array.from({ length: back }, (_, index) => shift(last, index + 1 - back));
  const income = new Map(months.map((month) => [month, 0]));
  const since = new Date(Date.parse(`${months[0]}-01T00:00:00Z`) - 864e5).toISOString();
  const add = (day: string, amount: number): void => {
    const month = monthOf(day);
    if (income.has(month)) income.set(month, income.get(month)! + amount);
  };
  for (const order of await all<{ total: number; paid_at: string }>(
    `SELECT total, paid_at FROM {shop_orders} WHERE paid_at >= ? AND data LIKE '%"access":%' AND status NOT IN ('new', 'held', 'cancelled')`,
    since,
  ))
    add(order.paid_at, Number(order.total));
  for (const back of await all<{ amount: number; created_at: string }>(
    `SELECT r.amount, r.created_at FROM {shop_refunds} r JOIN {shop_payments} p ON p.id = r.payment_id JOIN {shop_orders} o ON o.id = p.order_id WHERE r.status <> 'failed' AND r.created_at >= ? AND o.data LIKE '%"access":%'`,
    since,
  ))
    add(back.created_at, -Number(back.amount));
  const rows = await all<{
    status: string;
    price: number;
    every: string;
    renew: number;
    until: string | null;
    created_at: string;
    updated_at: string;
    title: string | null;
    source: string;
  }>(
    "SELECT a.status, a.price, a.every, a.renew, a.until, a.created_at, a.updated_at, a.source, p.title FROM {mb_access} a LEFT JOIN {posts} p ON p.id = a.ref WHERE a.kind = ? AND a.price > 0 AND a.order_id IS NOT NULL AND a.status IN ('active', 'ended') AND NOT (a.status = 'ended' AND a.until IS NULL)",
    PLAN,
  );
  const people = rows.map((row) => ({
    from: monthOf(row.created_at),
    to: row.status === 'ended' ? monthOf(row.until! < row.updated_at ? row.until! : row.updated_at) : '',
  }));
  const things = new Map<string, { title: string; people: number; monthly: number }>();
  for (const row of rows.filter((one) => one.status === 'active')) {
    const title = row.title ?? row.source;
    const one = things.get(title) ?? { title, people: 0, monthly: 0 };
    one.people++;
    if (row.renew) one.monthly += perMonth(Number(row.price), row.every);
    things.set(title, one);
  }
  const byThing = [...things.values()]
    .map((one) => ({ ...one, monthly: Math.round(one.monthly) }))
    .sort((a, b) => b.monthly - a.monthly || b.people - a.people);
  return {
    months: months.map((month): Month => {
      const start = people.filter((one) => one.from < month && (!one.to || one.to >= month)).length;
      const gone = people.filter((one) => one.to === month);
      // Whoever joined and left within one month was not there when it began.
      const lost = gone.filter((one) => one.from < month).length;
      return {
        month,
        income: income.get(month)!,
        joined: people.filter((one) => one.from === month).length,
        left: gone.length,
        start,
        churn: start ? Math.round((lost / start) * 1000) / 10 : null,
      };
    }),
    paying: rows.filter((one) => one.status === 'active').length,
    monthly: byThing.reduce((sum, one) => sum + one.monthly, 0),
    byThing,
  };
}
export async function numbersScreen(): Promise<string> {
  const { months, paying, monthly, byThing } = await numbers();
  if (!paying && months.every((one) => !one.income && !one.joined && !one.left))
    return `<div class="panel empty">${t('Liczby pojawią się tu po pierwszym opłaconym planie albo kursie.')}</div>`;
  const cash = (cents: number): string => e(money(cents, 'PLN', language()));
  const most = Math.max(1, ...months.map((one) => one.income));
  const name = (month: string): string =>
    e(new Date(`${month}-15T12:00:00Z`).toLocaleDateString(language(), { month: 'long', year: 'numeric', timeZone: option('timezone') }));
  const percent = (value: number | null): string => (value === null ? '-' : `${value.toLocaleString(language())}%`);
  return `<div class="panel"><p>${t('Płacący teraz')}: <strong>${paying}</strong> · ${t('Odnawiane plany dają miesięcznie')}: <strong>${cash(monthly)}</strong></p></div>
    <h2>${t('Miesiące')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Miesiąc')}</th><th>${t('Przychód')}</th><th>${t('Nowi')}</th><th>${t('Odeszli')}</th><th>${t('Odejścia')}</th></tr></thead><tbody>${[
      ...months,
    ]
      .reverse()
      .map(
        (one) =>
          `<tr><td>${name(one.month)}</td><td class="num">${cash(one.income)}<div class="progress" aria-hidden="true"><i style="width:${Math.max(0, Math.round((one.income / most) * 100))}%"></i></div></td><td class="num">${one.joined}</td><td class="num">${one.left}</td><td class="num">${percent(one.churn)}</td></tr>`,
      )
      .join(
        '',
      )}</tbody></table></div><p class="muted">${t('Przychód to wpłaty za plany i kursy bez zwrotów. Odejścia to część płacących na początku miesiąca, która w nim zrezygnowała.')}</p>
    ${byThing.length ? `<h2>${t('Plany')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Plan')}</th><th>${t('Osoby')}</th><th>${t('Miesięcznie')}</th></tr></thead><tbody>${byThing.map((one) => `<tr><td>${e(one.title)}</td><td class="num">${one.people}</td><td class="num">${cash(one.monthly)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}
