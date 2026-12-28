import { randomBytes } from 'node:crypto';
import { all, get, json, now, run } from '@/core/db';
import { mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { digest } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { fullLines, type CartData } from './cart';
import { money } from './money';

export const resumeMark = (id: number): string => `${id}.${sign(`cart:${id}`)}`;
/**
 * Writes once to people who asked to be reminded of an order they did not finish. Nobody else is
 * written to, and the wish goes together with the basket or with the order.
 */
export async function remindCarts(cartPath: (code: string) => Promise<string>): Promise<number> {
  const settings = option<Record<string, any>>('plugin_shop', {});
  if (!settings.remind) return 0;
  const hours = Math.max(1, Number(settings.remind_hours) || 4);
  const rows = await all<{ id: number; data: string }>(
    'SELECT id, data FROM {shop_carts} WHERE data LIKE \'%"remind"%\' AND updated_at <= ? AND updated_at >= ? ORDER BY id LIMIT 100',
    new Date(Date.now() - hours * 36e5).toISOString(),
    new Date(Date.now() - 7 * 864e5).toISOString(),
  );
  let sent = 0;
  for (const row of rows) {
    const data = json<CartData>(row.data, { lines: [] });
    const { remind, ...rest } = data;
    if (!remind) continue;
    // The wish is used up before the message goes, so a fault never turns into a second one.
    if (!(await run('UPDATE {shop_carts} SET data = ? WHERE id = ? AND data = ?', JSON.stringify(rest), row.id, row.data)).changes)
      continue;
    const { lines } = await fullLines(data);
    if (!lines.length || !lines.some((line) => !line.problem)) continue;
    const code = remind.language || mainLanguage();
    await withLanguage(code, true, async () =>
      sendMail({
        to: remind.email,
        subject: t('Twój koszyk czeka: {site}', { site: option('site_title') }),
        html: `<p>${escapeHtml(t('Prosisz o przypomnienie, gdyby coś przerwało Ci zakupy. W koszyku są:'))}</p><ul>${lines.map((line) => `<li>${escapeHtml(line.post.title)}${line.item.name ? `, ${escapeHtml(t(line.item.name))}` : ''}, ${line.quantity} × ${escapeHtml(money(line.price.now, 'PLN', code))}</li>`).join('')}</ul><p><a href="${escapeHtml(siteUrl(`/pressa/shop/resume?cart=${resumeMark(Number(row.id))}&to=${encodeURIComponent(await cartPath(code))}`))}">${escapeHtml(t('Wróć do koszyka'))}</a></p><p>${escapeHtml(t('To jedyne przypomnienie. Koszyk nie rezerwuje produktów.'))}</p>`,
      }),
    ).catch((error) => console.error('[shop]', error.message));
    sent++;
  }
  return sent;
}
/** Opens the basket from a message on whatever device it is read, with a fresh secret for that browser. */
export async function resumeCart(mark: string): Promise<string | null> {
  const [id, signature = ''] = mark.split('.');
  if (!signedEquals(`cart:${id}`, signature)) return null;
  const row = await get<{ user_id: number | null }>('SELECT user_id FROM {shop_carts} WHERE id = ?', Number(id));
  // A basket of an account opens only after signing in.
  if (!row || row.user_id !== null) return null;
  const token = randomBytes(24).toString('base64url');
  await run('UPDATE {shop_carts} SET token = ?, updated_at = ? WHERE id = ?', digest(token), now(), Number(id));
  return token;
}
