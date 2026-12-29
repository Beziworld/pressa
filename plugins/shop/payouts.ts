import { all, get, insert, json, now, run } from '@/core/db';
import { mainLanguage, t } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { GATEWAYS, type Payout, type PayoutRow } from './gateways';
import { money, toCents } from './money';
import type { PaymentRow } from './payments';

export interface PayoutLine {
  id: number;
  operator: string;
  outside_id: string;
  amount: number;
  fee: number;
  currency: string;
  arrived_on: string;
  problems: string[];
  created_at: string;
}
const NAMES: Record<string, string> = { stripe: 'Stripe', payu: 'PayU', p24: 'Przelewy24' };
const DAYS = 10;
const say = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());

/** Compares a payout with the shop and writes it down once. The words of the problems are kept, because the data behind them may change. */
export async function takePayout(operator: string, payout: Payout): Promise<string[] | null> {
  const key = `${operator}:${payout.id}`;
  if (await get('SELECT 1 AS found FROM {shop_payouts} WHERE make_key = ?', key)) return null;
  const problems: string[] = [];
  const cash = (cents: number): string => money(cents, payout.currency, mainLanguage());
  const paid: number[] = [];
  for (const row of payout.rows) {
    const name = row.reference || row.outside || '?';
    if (row.kind === 'refund') {
      const refund = await get<{ amount: number }>(
        'SELECT r.amount FROM {shop_refunds} r JOIN {shop_payments} p ON p.id = r.payment_id WHERE p.operator = ? AND ((r.reference = ? AND r.reference <> ?) OR (r.outside_id = ? AND r.outside_id <> ?))',
        operator,
        row.reference,
        '',
        row.outside,
        '',
      );
      if (!refund) problems.push(say('Zwrot {name} na {amount} nie wyszedł ze sklepu.', { name, amount: cash(row.amount) }));
      else if (Number(refund.amount) !== row.amount)
        problems.push(
          say('Zwrot {name}: u operatora {there}, w sklepie {here}.', { name, there: cash(row.amount), here: cash(Number(refund.amount)) }),
        );
      continue;
    }
    const found = await get<PaymentRow & { number: string }>(
      'SELECT p.*, o.number FROM {shop_payments} p JOIN {shop_orders} o ON o.id = p.order_id WHERE p.operator = ? AND ((p.reference = ? AND p.reference <> ?) OR (p.outside_id = ? AND p.outside_id <> ?))',
      operator,
      row.reference,
      '',
      row.outside,
      '',
    );
    if (!found) {
      problems.push(say('Wpłaty {name} na {amount} nie ma w sklepie.', { name, amount: cash(row.amount) }));
      continue;
    }
    paid.push(Number(found.id));
    if (found.status !== 'paid')
      problems.push(
        say('Zamówienie {number}: operator wypłacił {amount}, a sklep nie ma tej wpłaty za opłaconą.', {
          number: found.number,
          amount: cash(row.amount),
        }),
      );
    if (Number(found.amount) !== row.amount)
      problems.push(
        say('Zamówienie {number}: u operatora {there}, w sklepie {here}.', {
          number: found.number,
          there: cash(row.amount),
          here: cash(Number(found.amount)),
        }),
      );
  }
  const sum = payout.rows.reduce((all_, row) => all_ + (row.kind === 'payment' ? row.amount : -row.amount), 0) - payout.fee;
  if (sum !== payout.amount)
    problems.push(
      say('Suma wpłat bez zwrotów i prowizji to {sum}, a operator wypłacił {amount}.', { sum: cash(sum), amount: cash(payout.amount) }),
    );
  const id = await insert('shop_payouts', {
    make_key: key,
    operator,
    outside_id: payout.id.slice(0, 200),
    amount: payout.amount,
    fee: payout.fee,
    currency: payout.currency,
    arrived_on: payout.day,
    problems: JSON.stringify(problems.slice(0, 200)),
    created_at: now(),
  });
  for (const payment of paid) await run('UPDATE {shop_payments} SET payout_id = ? WHERE id = ?', id, payment);
  return problems;
}
/** Brings new payouts from operators that tell about them and lets the owner know when something does not agree. */
export async function bringPayouts(): Promise<number> {
  const settings = option<Record<string, any>>('plugin_shop', {});
  const wrong: string[] = [];
  let taken = 0;
  for (const gateway of GATEWAYS) {
    if (!gateway.payouts || !gateway.ready(settings)) continue;
    const known = new Set(
      (await all<{ outside_id: string }>('SELECT outside_id FROM {shop_payouts} WHERE operator = ?', gateway.id)).map(
        (row) => row.outside_id,
      ),
    );
    try {
      for (const payout of await gateway.payouts(settings, new Date(Date.now() - 30 * 864e5), (id) => known.has(id))) {
        const problems = await takePayout(gateway.id, payout);
        if (problems) taken++;
        if (problems?.length) wrong.push(...problems.map((one) => `${NAMES[gateway.id]}, ${payout.day}: ${one}`));
      }
    } catch (error) {
      console.error('[shop]', (error as Error).message);
    }
  }
  const to = settings.notify || option('admin_email');
  if (wrong.length && to)
    await sendMail({
      to,
      subject: say('Wypłaty nie zgadzają się ze sklepem'),
      html: `<ul>${wrong
        .slice(0, 50)
        .map((one) => `<li>${escapeHtml(one)}</li>`)
        .join('')}</ul><p><a href="${siteUrl('/admin/x/shop/payouts')}">${escapeHtml(say('Zobacz wypłaty'))}</a></p>`,
    }).catch((error) => console.error('[shop]', error.message));
  return taken;
}
/** Payments that should have come to the account by now, for operators whose payouts are known here. */
export const missingPayouts = (): Promise<(PaymentRow & { number: string })[]> =>
  all(
    "SELECT p.*, o.number FROM {shop_payments} p JOIN {shop_orders} o ON o.id = p.order_id WHERE p.status = 'paid' AND p.payout_id IS NULL AND p.refunded < p.amount AND p.created_at < ? AND EXISTS (SELECT 1 FROM {shop_payouts} f WHERE f.operator = p.operator AND f.arrived_on <= SUBSTR(p.created_at, 1, 10)) ORDER BY p.id LIMIT 200",
    new Date(Date.now() - DAYS * 864e5).toISOString(),
  );

const PAYMENT = /^\d+-[0-9a-f]{24}$/;
const REFUND = /^r\d+-[0-9a-f]{24}$/;
/** Reads a statement in CSV. Names of columns differ, so payments are known by the reference the shop has given them. */
export function readStatement(text: string): { rows: PayoutRow[]; fee: number } {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  const mark = [';', '\t', ','].map((one) => ({ one, times: text.split(one).length })).sort((a, b) => b.times - a.times)[0].one;
  const cut = (line: string): string[] => {
    const cells: string[] = [];
    let cell = '';
    let inside = false;
    for (const letter of line) {
      if (letter === '"') inside = !inside;
      else if (letter === mark && !inside) {
        cells.push(cell.trim());
        cell = '';
      } else cell += letter;
    }
    return [...cells, cell.trim()];
  };
  const cents = (value = ''): number | null => {
    const minus = /^\s*-/.test(value);
    const amount = toCents(value.replace(/[^\d.,]/g, ''));
    return amount === null ? null : minus ? -amount : amount;
  };
  // The names stand in the first line that names an amount; some statements begin with a few lines about the shop.
  const top = lines.findIndex((line) => cut(line).some((cell) => /kwota|amount|warto/i.test(cell)));
  if (top < 0) return { rows: [], fee: 0 };
  const names = cut(lines[top]);
  const feeAt = names.findIndex((name) => /prowizj|commission|fee|opłat/i.test(name));
  const amountAt = names.findIndex((name, index) => index !== feeAt && /kwota|amount|warto/i.test(name) && !/netto|net\b/i.test(name));
  const rows: PayoutRow[] = [];
  let fee = 0;
  for (const line of lines.slice(top + 1)) {
    const cells = cut(line);
    const reference = cells.find((cell) => PAYMENT.test(cell) || REFUND.test(cell));
    const amount = cents(cells[amountAt]);
    if (feeAt >= 0) fee += Math.abs(cents(cells[feeAt]) ?? 0);
    if (reference && amount !== null)
      rows.push({ kind: REFUND.test(reference) || amount < 0 ? 'refund' : 'payment', reference, outside: '', amount: Math.abs(amount) });
  }
  return { rows, fee };
}

export function addPayoutScreen(api: PluginApi): void {
  api.addScreen({
    slug: 'payouts',
    label: 'Wypłaty',
    icon: 'transfer',
    capability: 'shop_reports',
    group: 'shop',
    actions: {
      now: async () => t('Nowe wypłaty: {count}.', { count: await bringPayouts() }),
      statement: async (form) => {
        const [file, day, operator] = [form.get('file'), String(form.get('day') ?? ''), String(form.get('operator') ?? '')];
        const amount = toCents(String(form.get('amount') ?? ''));
        if (!(file instanceof File) || !file.size || file.size > 20e6 || !/^\d{4}-\d\d-\d\d$/.test(day) || !(operator in NAMES))
          throw new Error('Wybierz plik, operatora i dzień wypłaty.');
        const { rows, fee } = readStatement(await file.text());
        if (!rows.length) throw new Error('W tym pliku nie ma wpłat ze sklepu. Pobierz wyciąg w CSV razem z identyfikatorem zamówienia.');
        const total = rows.reduce((all_, row) => all_ + (row.kind === 'payment' ? row.amount : -row.amount), 0) - fee;
        const problems = await takePayout(operator, {
          id: `${day} ${file.name}`,
          day,
          amount: amount ?? total,
          fee,
          currency: 'PLN',
          rows,
        });
        if (!problems) throw new Error('Ten wyciąg jest już wczytany.');
        return problems.length
          ? t('Wyciąg wczytany. Niezgodności: {count}.', { count: problems.length })
          : 'Wyciąg wczytany. Wszystko się zgadza.';
      },
    },
    render: async () => {
      const list = (await all<any>('SELECT * FROM {shop_payouts} ORDER BY arrived_on DESC, id DESC LIMIT 100')).map((row): PayoutLine => ({
        ...row,
        problems: json(row.problems, []),
      }));
      const missing = await missingPayouts();
      const cash = (cents: number, currency: string): string => escapeHtml(money(Number(cents), currency));
      return `<form method="post" class="filters"><p class="muted">${t('Codziennie rano porównujemy wypłaty ze Stripe i Przelewy24 z zamówieniami. W Przelewy24 raporty przez API włącza opiekun handlowy. PayU nie podaje wypłat sam, więc wczytaj wyciąg.')}</p><button name="_action" value="now">${t('Sprawdź teraz')}</button></form>
        ${missing.length ? `<div class="notice warning"><p>${t('Opłacone ponad {days} dni temu, a nie było ich w żadnej wypłacie:', { days: DAYS })}</p><ul>${missing.map((row) => `<li><a href="/admin/x/shop/orders?id=${row.order_id}">${escapeHtml(row.number)}</a>, ${NAMES[row.operator]}, ${cash(row.amount, row.currency)}</li>`).join('')}</ul></div>` : ''}
        ${list.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Dzień')}</th><th>${t('Operator')}</th><th>${t('Kwota')}</th><th>${t('Prowizja')}</th><th>${t('Zgodność')}</th></tr></thead><tbody>${list.map((row) => `<tr><td class="num">${formatDate(`${row.arrived_on}T12:00:00Z`, { dateStyle: 'medium' })}</td><td>${NAMES[row.operator]}<br><small class="muted">${escapeHtml(row.outside_id)}</small></td><td class="num">${cash(row.amount, row.currency)}</td><td class="num">${cash(row.fee, row.currency)}</td><td>${row.problems.length ? `<ul class="plain-list">${row.problems.map((one) => `<li class="danger">${escapeHtml(one)}</li>`).join('')}</ul>` : t('Zgadza się')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma jeszcze żadnej wypłaty.')}</div>`}
        <form method="post" enctype="multipart/form-data" class="panel"><h2>${t('Wczytaj wyciąg')}</h2><div class="fields"><div><label class="label" for="p_operator">${t('Operator')}</label><select id="p_operator" name="operator">${['payu', 'p24', 'stripe'].map((id) => `<option value="${id}">${NAMES[id]}</option>`).join('')}</select></div><div><label class="label" for="p_day">${t('Dzień wypłaty')}</label><input type="date" id="p_day" name="day" required></div><div><label class="label" for="p_amount">${t('Kwota na koncie (zł)')}</label><input id="p_amount" name="amount" inputmode="decimal"></div><div><label class="label" for="p_file">${t('Plik CSV')}</label><input type="file" id="p_file" name="file" accept=".csv,text/csv" required></div></div><div class="form-foot"><button name="_action" value="statement" class="primary">${t('Porównaj')}</button></div></form>`;
    },
  });
}
