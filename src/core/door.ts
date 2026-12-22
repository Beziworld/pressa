import { createHmac, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import { count } from './db.ts';
import { t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { instanceKey, option } from './options.ts';
import { formatDate } from './posts.ts';
import { siteUrl } from './render.ts';
import type { User } from './users.ts';
import { escapeHtml } from './util.ts';

/** Who may come near the panel: addresses it is limited to, and news about devices not seen before. */
const bare = (address: string): string => address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
const lines = (list: string): string[] => list.split(/[\s,;]+/).filter(Boolean);
/** Lines of a list that are neither an address nor a range such as 203.0.113.0/24. */
export const wrongAddresses = (list: string): string[] => lines(list).filter((line) => {
  const [address, size, more] = line.split('/');
  const kind = isIP(address);
  return !kind || more !== undefined || (size !== undefined && (!/^\d{1,3}$/.test(size) || Number(size) > (kind === 4 ? 32 : 128)));
});
/** Whether an address is on the list; an empty list lets everybody in. */
export function isListed(address: string, list: string): boolean {
  if (!lines(list).length) return true;
  const known = new BlockList();
  for (const line of lines(list)) {
    if (wrongAddresses(line).length) continue;
    const [from, size] = line.split('/');
    const kind = isIP(from) === 4 ? 'ipv4' : 'ipv6';
    if (size === undefined) known.addAddress(from, kind); else known.addSubnet(from, Number(size), kind);
  }
  const own = bare(address);
  return !!isIP(own) && known.check(own, isIP(own) === 4 ? 'ipv4' : 'ipv6');
}
/** The variable of the server is the way back for an owner whose address has changed. */
export const mayEnter = (address: string): boolean => process.env.PRESSA_OPEN_PANEL === '1' || isListed(address, option('panel_addresses'));

/** A device is known by a cookie nobody can make up; another account on the same device has its own. */
export const deviceCookie = (user: User): string => `pressa_device_${user.id}`;
export const deviceMark = (user: User): string => createHmac('sha256', instanceKey()).update(`device:${user.id}:${user.created_at}`).digest('base64url');
export function isKnownDevice(user: User, mark = ''): boolean {
  const [given, real] = [Buffer.from(mark), Buffer.from(deviceMark(user))];
  return given.length === real.length && timingSafeEqual(given, real);
}
/** Whether the account has signed in from this address before, or is new and signs in for the first time; then a lost cookie is no news. Asked before the present sign-in is written down. */
export const isUsualPlace = async (user: User, address: string): Promise<boolean> =>
  Date.now() - Date.parse(user.created_at) < 864e5 && (await count("SELECT COUNT(*) FROM {activity} WHERE user_id = ? AND path = '/admin/login'", user.id)) === 0 || (await count("SELECT COUNT(*) FROM {activity} WHERE user_id = ? AND path = '/admin/login' AND address = ? AND text = 'Zalogowano.'", user.id, address)) > 0;
export async function tellOfDevice(user: User, address: string, agent: string): Promise<void> {
  const say = (text: string, values?: Record<string, string>): string => t(text, values, user.language || undefined);
  const rows = [[say('Kiedy'), formatDate(new Date().toISOString(), { dateStyle: 'medium', timeStyle: 'short' })], [say('Adres IP'), address], [say('Przeglądarka'), agent.slice(0, 200)]];
  await sendMail({
    to: user.email, subject: say('Nowe urządzenie na Twoim koncie: {site}', { site: option('site_title') }),
    html: `<p>${escapeHtml(say('Ktoś zalogował się na konto {login} z urządzenia, którego nie znamy.', { login: user.login }))}</p><p>${rows.map(([label, value]) => `${escapeHtml(label)}: ${escapeHtml(value)}`).join('<br>')}</p><p>${escapeHtml(say('Jeśli to Ty, nic nie rób. Jeśli nie, zmień hasło i zakończ inne sesje:'))} <a href="${siteUrl('/admin/security')}">${siteUrl('/admin/security')}</a></p>`,
  });
}
